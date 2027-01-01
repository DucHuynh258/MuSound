import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  MAX_UPLOAD_SIZE_BYTES,
  type NonMusicSegment,
  STREAM_UNAVAILABLE,
  cacheTriggerResponseSchema,
  computeNonMusicDurationSec,
  extractYouTubeVideoId,
  getAudioExtension,
  getDefaultMimeTypeForExtension,
  lyricsSearchResponseSchema,
  prefetchTrackResponseSchema,
  relatedTracksResponseSchema,
  resolveYouTubeInputSchema,
  selectTrackLyricsInputSchema,
  trackLyricsResponseSchema,
  trackResponseSchema,
  updateTrackLyricsOffsetInputSchema,
  uploadTrackMetadataSchema,
} from "@musound/shared";
import { and, desc, eq, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { type NextFunction, type Request, type Response, Router, raw } from "express";
import { LRUCache } from "lru-cache";
import multer from "multer";
import { z } from "zod";
import { db } from "../db/index.js";
import {
  likes,
  playHistory,
  playlistTracks,
  playlists,
  trackLyrics,
  tracks,
} from "../db/schema.js";
import { env } from "../lib/env.js";
import { deriveTitleFromFilename, toPublicTrack } from "../lib/tracks.js";
import { requireAuth, requireStreamAuth } from "../middleware/auth.js";
import {
  type CacheManager,
  MAX_CACHEABLE_YOUTUBE_DURATION_SEC,
  createCacheManager,
  isYouTubeTrackTooLongToCache,
} from "../services/cacheManager.js";
import { recordPlayHistory, shouldRecordStreamHistory } from "../services/history.js";
import {
  type LyricsProvider,
  createLyricsProvider,
  isNotFoundLyricsExpired,
  isPlainLyricsStaleForUpgrade,
  toPublicTrackLyrics,
} from "../services/lyrics.js";
import {
  type MusicProvider,
  StreamUnavailableError,
  isAppleWebKitAudioClient,
} from "../services/music.js";
import {
  DEFAULT_RECOMMENDATION_LIMIT,
  MAX_RECOMMENDATION_LIMIT,
  getRecommendations,
} from "../services/recommendations.js";
import { type SponsorBlockProvider, createSponsorBlockProvider } from "../services/sponsorblock.js";
import {
  DEFAULT_SIGNED_URL_EXPIRES_SEC,
  type StorageProvider,
  parseByteRange,
} from "../services/storage.js";

class InvalidAudioFormatError extends Error {
  constructor() {
    super("Định dạng không được hỗ trợ. Chỉ chấp nhận .mp3, .m4a, .flac, .wav");
    this.name = "InvalidAudioFormatError";
  }
}

const trackIdParamSchema = z.string().uuid();
const DEFAULT_RELATED_LIMIT = DEFAULT_RECOMMENDATION_LIMIT;
const MAX_RELATED_LIMIT = MAX_RECOMMENDATION_LIMIT;

function parseRelatedLimit(raw: unknown): number {
  const first = Array.isArray(raw) ? raw[0] : raw;
  const num = Number(first);
  if (!Number.isFinite(num) || num <= 0) {
    return DEFAULT_RELATED_LIMIT;
  }
  return Math.min(MAX_RELATED_LIMIT, Math.max(1, Math.floor(num)));
}

function parseExcludeTrackIds(raw: unknown): string[] {
  if (!raw) {
    return [];
  }
  const tokens = (Array.isArray(raw) ? raw : [raw]).flatMap((item) =>
    typeof item === "string" ? item.split(",") : []
  );
  const ids: string[] = [];
  for (const token of tokens) {
    const trimmed = token.trim();
    if (trimmed && trackIdParamSchema.safeParse(trimmed).success) {
      ids.push(trimmed);
    }
  }
  return ids;
}

const DEFAULT_TRACKS_LIST_LIMIT = 200;
const MAX_TRACKS_LIST_LIMIT = 500;
const UPLOAD_TEMP_DIR = path.join(os.tmpdir(), "musound-uploads");

function isValidMp4Buffer(buf: Buffer): boolean {
  return (
    buf.length >= 1024 &&
    buf.length <= MAX_UPLOAD_SIZE_BYTES &&
    buf.subarray(4, 8).toString("ascii") === "ftyp"
  );
}

const uploadStorage = multer.diskStorage({
  destination(_req, _file, callback) {
    fs.mkdir(UPLOAD_TEMP_DIR, { recursive: true }, (err) => {
      if (err) {
        callback(err, UPLOAD_TEMP_DIR);
        return;
      }
      callback(null, UPLOAD_TEMP_DIR);
    });
  },
  filename(_req, file, callback) {
    const ext = getAudioExtension(file.originalname) ?? "";
    callback(null, `${randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: {
    fileSize: MAX_UPLOAD_SIZE_BYTES,
    files: 1,
  },
  fileFilter(_req, file, callback) {
    const ext = getAudioExtension(file.originalname);
    if (!ext) {
      callback(new InvalidAudioFormatError());
      return;
    }
    callback(null, true);
  },
});

function handleSingleUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single("file")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof InvalidAudioFormatError) {
      res.status(400).json({
        error: err.message,
        code: "INVALID_AUDIO_FORMAT",
      });
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: "Tệp âm thanh vượt quá giới hạn tối đa 50 MB",
          code: "FILE_TOO_LARGE",
        });
        return;
      }
      res.status(400).json({
        error: "Không thể xử lý tệp tải lên",
        code: "UPLOAD_ERROR",
      });
      return;
    }
    next(err);
  });
}

export interface TracksRouterOptions {
  maxUserUploadBytes?: number;
  onUserActivity?: (userId: string) => void;
  youtubeServerStreamEnabled?: boolean;
  rapidApiEnabled?: boolean;
}

interface StreamTrackMeta {
  id: string;
  sourceType: string;
  sourceId: string | null;
  durationSec: number;
  storageKey: string | null;
  mimeType: string | null;
  cacheStatus: string;
  uploadedBy: string | null;
}

const STREAM_TRACK_CACHE_MAX_ITEMS = 1000;
const STREAM_TRACK_CACHE_TTL_MS = 5 * 60 * 1000;

export function createTracksRouter(
  storageProvider: StorageProvider,
  musicProvider: MusicProvider,
  cacheManager?: CacheManager,
  lyricsProvider?: LyricsProvider,
  sponsorBlockProvider?: SponsorBlockProvider,
  options: TracksRouterOptions = {}
): Router {
  const router = Router();
  const maxUserUploadBytes = Math.max(
    0,
    Math.floor(options.maxUserUploadBytes ?? env.MAX_USER_UPLOAD_BYTES)
  );
  const youtubeServerStreamEnabled =
    options.youtubeServerStreamEnabled ?? env.YOUTUBE_SERVER_STREAM_ENABLED;
  const rapidApiEnabled = options.rapidApiEnabled ?? Boolean(env.RAPIDAPI_KEY);
  const canServerStreamYouTube = youtubeServerStreamEnabled || rapidApiEnabled;
  const resolvedCacheManager =
    cacheManager ?? createCacheManager({ storageProvider, musicProvider });
  const resolvedLyricsProvider =
    lyricsProvider ??
    createLyricsProvider(
      musicProvider.getLyrics
        ? { fallbackPlainLyrics: (sourceId) => musicProvider.getLyrics!(sourceId) }
        : undefined
    );
  const resolvedSponsorBlockProvider = sponsorBlockProvider ?? createSponsorBlockProvider();
  const inFlightLyricsRevalidations = new Set<string>();
  const streamTrackCache = new LRUCache<string, StreamTrackMeta>({
    max: STREAM_TRACK_CACHE_MAX_ITEMS,
    ttl: STREAM_TRACK_CACHE_TTL_MS,
  });

  if (typeof resolvedCacheManager.onTrackInvalidated === "function") {
    resolvedCacheManager.onTrackInvalidated((trackId) => {
      streamTrackCache.delete(trackId);
    });
  }

  async function dispatchPlayHistory(userId: string, trackId: string): Promise<void> {
    options.onUserActivity?.(userId);
    const task = recordPlayHistory(userId, trackId).catch(() => {});
    if (env.NODE_ENV === "test") {
      await task;
    }
  }

  function primeStreamTrackCache(track: StreamTrackMeta): void {
    streamTrackCache.set(track.id, {
      id: track.id,
      sourceType: track.sourceType,
      sourceId: track.sourceId,
      durationSec: track.durationSec,
      storageKey: track.storageKey,
      mimeType: track.mimeType,
      cacheStatus: track.cacheStatus,
      uploadedBy: track.uploadedBy,
    });
  }

  async function resolveEffectiveDurationSec(
    track: { sourceType: string; sourceId: string | null; durationSec: number },
    existingSegments?: NonMusicSegment[]
  ): Promise<{ nonMusicSegments: NonMusicSegment[]; effectiveDurationSec: number }> {
    const nonMusicSegments =
      existingSegments ??
      (track.sourceType === "youtube" && track.sourceId
        ? await resolvedSponsorBlockProvider.getNonMusicSegments(track.sourceId)
        : []);
    const adjustedDurationSec =
      nonMusicSegments.length > 0 && track.durationSec > 0
        ? Math.round(
            track.durationSec - computeNonMusicDurationSec(nonMusicSegments, track.durationSec)
          )
        : track.durationSec;
    const effectiveDurationSec =
      nonMusicSegments.length > 0 && track.durationSec > 0 && adjustedDurationSec >= 30
        ? adjustedDurationSec
        : track.durationSec;
    return { nonMusicSegments, effectiveDurationSec };
  }

  router.get("/", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const rawLimit = Array.isArray(req.query.limit) ? req.query.limit[0] : req.query.limit;
    const parsedLimit = Number(rawLimit);
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(MAX_TRACKS_LIST_LIMIT, Math.max(1, Math.floor(parsedLimit)))
        : DEFAULT_TRACKS_LIST_LIMIT;

    const rawSourceType = Array.isArray(req.query.sourceType)
      ? req.query.sourceType[0]
      : req.query.sourceType;
    const filterUploadsOnly = rawSourceType === "upload";

    const userId = req.user!.id;
    const rows = await db
      .select()
      .from(tracks)
      .where(
        filterUploadsOnly
          ? and(eq(tracks.sourceType, "upload"), eq(tracks.uploadedBy, userId))
          : or(
              eq(tracks.uploadedBy, userId),
              and(eq(tracks.sourceType, "youtube"), eq(tracks.cacheStatus, "cached"))
            )
      )
      .orderBy(desc(tracks.createdAt))
      .limit(limit);

    res.status(200).json({
      tracks: rows.map(toPublicTrack),
    });
  });

  // Registered before /:id routes so "cache-queue" is not parsed as a UUID param.
  router.get("/cache-queue", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const rawLimit = Array.isArray(req.query.limit) ? req.query.limit[0] : req.query.limit;
    const parsedLimit = Number(rawLimit);
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(15, Math.max(1, Math.floor(parsedLimit)))
        : 5;

    const userId = req.user!.id;
    const uncachedYtCondition = and(
      eq(tracks.sourceType, "youtube"),
      isNotNull(tracks.sourceId),
      lte(tracks.durationSec, MAX_CACHEABLE_YOUTUBE_DURATION_SEC),
      ne(tracks.cacheStatus, "cached"),
      isNull(tracks.storageKey)
    );
    const selectFields = {
      id: tracks.id,
      sourceId: tracks.sourceId,
      title: tracks.title,
      artist: tracks.artist,
      durationSec: tracks.durationSec,
    };

    const selected: Array<{
      id: string;
      sourceId: string;
      title: string;
      artist: string;
      durationSec: number;
    }> = [];
    const seen = new Set<string>();
    const pushRows = (
      rows: Array<{
        id: string;
        sourceId: string | null;
        title: string;
        artist: string;
        durationSec: number;
      }>
    ) => {
      for (const row of rows) {
        if (selected.length >= limit) {
          break;
        }
        if (!row.sourceId || seen.has(row.id)) {
          continue;
        }
        seen.add(row.id);
        selected.push({
          id: row.id,
          sourceId: row.sourceId,
          title: row.title,
          artist: row.artist,
          durationSec: row.durationSec,
        });
      }
    };

    const pendingIds = resolvedCacheManager.getPendingRemoteTrackIds().reverse();
    if (pendingIds.length > 0 && selected.length < limit) {
      const pendingRows = await db
        .select(selectFields)
        .from(tracks)
        .where(and(uncachedYtCondition, inArray(tracks.id, pendingIds)));
      const byId = new Map(pendingRows.map((row) => [row.id, row]));
      pushRows(
        pendingIds
          .map((id) => byId.get(id))
          .filter((row): row is NonNullable<typeof row> => Boolean(row))
      );
    }

    if (selected.length < limit) {
      const likedRows = await db
        .select(selectFields)
        .from(likes)
        .innerJoin(tracks, eq(likes.trackId, tracks.id))
        .where(and(eq(likes.userId, userId), uncachedYtCondition))
        .orderBy(desc(likes.createdAt))
        .limit(limit * 2);
      pushRows(likedRows);
    }

    if (selected.length < limit) {
      const playlistRows = await db
        .select(selectFields)
        .from(playlistTracks)
        .innerJoin(playlists, eq(playlistTracks.playlistId, playlists.id))
        .innerJoin(tracks, eq(playlistTracks.trackId, tracks.id))
        .where(and(eq(playlists.userId, userId), uncachedYtCondition))
        .orderBy(desc(playlistTracks.addedAt))
        .limit(limit * 2);
      pushRows(playlistRows);
    }

    if (selected.length < limit) {
      const historyRows = await db
        .select(selectFields)
        .from(playHistory)
        .innerJoin(tracks, eq(playHistory.trackId, tracks.id))
        .where(and(eq(playHistory.userId, userId), uncachedYtCondition))
        .orderBy(desc(playHistory.playedAt))
        .limit(limit * 3);
      pushRows(historyRows);
    }

    res.status(200).json({ tracks: selected });
  });

  router.post(
    "/:id/cache-upload",
    requireAuth,
    raw({
      type: ["audio/mp4", "audio/m4a", "audio/x-m4a", "application/octet-stream"],
      limit: MAX_UPLOAD_SIZE_BYTES,
    }),
    async (req, res) => {
      if (!db) {
        res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
        return;
      }

      const parsedId = trackIdParamSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
        return;
      }

      const [track] = await db
        .select()
        .from(tracks)
        .where(eq(tracks.id, parsedId.data))
        .limit(1);

      if (!track) {
        res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
        return;
      }

      if (track.sourceType !== "youtube" || !track.sourceId) {
        res.status(400).json({
          error: "Chỉ hỗ trợ tải bộ nhớ đệm cho bài hát YouTube",
          code: "INVALID_TRACK_SOURCE",
        });
        return;
      }

      if (isYouTubeTrackTooLongToCache(track)) {
        resolvedCacheManager.clearPendingRemoteTrack(track.id);
        res.status(422).json({
          error: "Không lưu bộ nhớ đệm cho video dài trên 15 phút",
          code: "TRACK_TOO_LONG_TO_CACHE",
        });
        return;
      }

      if (track.cacheStatus === "cached" && track.storageKey) {
        resolvedCacheManager.clearPendingRemoteTrack(track.id);
        res.status(200).json({ cached: true, track: toPublicTrack(track) });
        return;
      }

      if (!Buffer.isBuffer(req.body) || !isValidMp4Buffer(req.body)) {
        res.status(400).json({
          error: "Tệp âm thanh MP4/M4A không hợp lệ",
          code: "INVALID_AUDIO_FORMAT",
        });
        return;
      }

      const updated = await resolvedCacheManager.cacheFromUploadedBuffer(
        track.id,
        req.body,
        "audio/mp4"
      );
      if (!updated) {
        res.status(500).json({
          error: "Không thể lưu bộ nhớ đệm bài hát lúc này",
          code: "INTERNAL_ERROR",
        });
        return;
      }

      primeStreamTrackCache(updated);
      res.status(200).json({ cached: true, track: toPublicTrack(updated) });
    }
  );

  router.post("/resolve-youtube", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsed = resolveYouTubeInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const flattened = parsed.error.flatten();
      const firstErr =
        Object.values(flattened.fieldErrors).flat().find(Boolean) ??
        "Đường dẫn YouTube không hợp lệ";
      res.status(400).json({
        error: firstErr,
        code: "VALIDATION_ERROR",
        fieldErrors: flattened.fieldErrors,
      });
      return;
    }

    const sanitizeThumbnailUrl = (raw: string | null | undefined, sourceId: string): string => {
      if (typeof raw === "string" && raw.trim()) {
        try {
          const parsedThumb = new URL(raw.trim());
          if (parsedThumb.protocol === "http:" || parsedThumb.protocol === "https:") {
            return parsedThumb.toString();
          }
        } catch {
          // Fallback below
        }
      }
      return `https://i.ytimg.com/vi/${encodeURIComponent(sourceId)}/hqdefault.jpg`;
    };

    const prewarmTrackStream = (track: { sourceType: string; sourceId: string | null; cacheStatus: string }) => {
      if (
        youtubeServerStreamEnabled &&
        track.sourceType === "youtube" &&
        track.sourceId &&
        track.cacheStatus !== "cached"
      ) {
        void musicProvider.getDirectStreamUrl(track.sourceId).catch(() => {});
      }
    };

    const extractedId = extractYouTubeVideoId(parsed.data.url);
    const upsertYouTubeCandidate = async (candidate: {
      sourceId: string;
      title: string;
      artist: string;
      durationSec: number;
      thumbnailUrl: string | null;
    }) => {
      const [row] = await db!
        .insert(tracks)
        .values({
          sourceType: "youtube",
          sourceId: candidate.sourceId,
          title: candidate.title,
          artist: candidate.artist,
          durationSec: candidate.durationSec,
          thumbnailUrl: candidate.thumbnailUrl,
          storageKey: null,
          mimeType: null,
          fileSizeBytes: null,
          cacheStatus: "none",
          uploadedBy: null,
        })
        .onConflictDoUpdate({
          target: tracks.sourceId,
          set: {
            sourceId: sql`${tracks.sourceId}`,
          },
        })
        .returning({
          id: tracks.id,
          sourceType: tracks.sourceType,
          sourceId: tracks.sourceId,
          title: tracks.title,
          artist: tracks.artist,
          durationSec: tracks.durationSec,
          thumbnailUrl: tracks.thumbnailUrl,
          storageKey: tracks.storageKey,
          mimeType: tracks.mimeType,
          fileSizeBytes: tracks.fileSizeBytes,
          cacheStatus: tracks.cacheStatus,
          uploadedBy: tracks.uploadedBy,
          createdAt: tracks.createdAt,
          inserted: sql<boolean>`(xmax = 0)`,
        });

      if (!row) {
        return null;
      }
      const { inserted, ...trackRow } = row;
      return { trackRow, inserted: Boolean(inserted) };
    };

    if (extractedId && parsed.data.title && parsed.data.artist) {
      const result = await upsertYouTubeCandidate({
        sourceId: extractedId,
        title: parsed.data.title,
        artist: parsed.data.artist,
        durationSec: parsed.data.durationSec ?? 0,
        thumbnailUrl: sanitizeThumbnailUrl(parsed.data.thumbnailUrl, extractedId),
      });

      if (!result) {
        res.status(500).json({
          error: "Không thể lưu thông tin bài hát YouTube lúc này",
          code: "INTERNAL_ERROR",
        });
        return;
      }

      primeStreamTrackCache(result.trackRow);
      prewarmTrackStream(result.trackRow);
      res
        .status(result.inserted ? 201 : 200)
        .json(trackResponseSchema.parse({ track: toPublicTrack(result.trackRow) }));
      return;
    }

    if (extractedId) {
      const [existing] = await db
        .select()
        .from(tracks)
        .where(eq(tracks.sourceId, extractedId))
        .limit(1);
      if (existing) {
        primeStreamTrackCache(existing);
        prewarmTrackStream(existing);
        res.status(200).json(trackResponseSchema.parse({ track: toPublicTrack(existing) }));
        return;
      }
    }

    let candidate;
    try {
      candidate = await musicProvider.resolveUrl(parsed.data.url);
    } catch (error) {
      if (error instanceof StreamUnavailableError) {
        res.status(503).json({
          code: STREAM_UNAVAILABLE,
          message: error.message,
          error: error.message,
        });
        return;
      }
      throw error;
    }

    const result = await upsertYouTubeCandidate(candidate);
    if (!result) {
      res.status(500).json({
        error: "Không thể lưu thông tin bài hát YouTube lúc này",
        code: "INTERNAL_ERROR",
      });
      return;
    }

    primeStreamTrackCache(result.trackRow);
    prewarmTrackStream(result.trackRow);
    res
      .status(result.inserted ? 201 : 200)
      .json(trackResponseSchema.parse({ track: toPublicTrack(result.trackRow) }));
  });

  router.post("/upload", requireAuth, handleSingleUpload, async (req, res) => {
    const file = req.file;
    let readStream: fs.ReadStream | null = null;
    try {
      if (!db) {
        res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
        return;
      }

      if (!file) {
        res.status(400).json({
          error: "Vui lòng chọn tệp âm thanh (.mp3, .m4a, .flac, .wav)",
          code: "FILE_REQUIRED",
        });
        return;
      }

      const ext = getAudioExtension(file.originalname);
      if (!ext) {
        res.status(400).json({
          error: "Định dạng không được hỗ trợ. Chỉ chấp nhận .mp3, .m4a, .flac, .wav",
          code: "INVALID_AUDIO_FORMAT",
        });
        return;
      }

      const parsedMeta = uploadTrackMetadataSchema.safeParse(req.body ?? {});
      if (!parsedMeta.success) {
        const flattened = parsedMeta.error.flatten();
        const firstErr =
          Object.values(flattened.fieldErrors).flat().find(Boolean) ??
          "Thông tin bài hát không hợp lệ";
        res.status(400).json({
          error: firstErr,
          code: "VALIDATION_ERROR",
          fieldErrors: flattened.fieldErrors,
        });
        return;
      }

      const userId = req.user!.id;
      if (maxUserUploadBytes > 0) {
        const [usageRow] = await db
          .select({
            usedBytes: sql<string>`COALESCE(SUM(${tracks.fileSizeBytes}), 0)`,
          })
          .from(tracks)
          .where(and(eq(tracks.sourceType, "upload"), eq(tracks.uploadedBy, userId)));
        const usedBytes = Number(usageRow?.usedBytes ?? 0);
        if (Number.isFinite(usedBytes) && usedBytes + file.size > maxUserUploadBytes) {
          res.status(413).json({
            error: "Bạn đã vượt quá hạn mức dung lượng tải lên cá nhân",
            code: "UPLOAD_QUOTA_EXCEEDED",
          });
          return;
        }
      }

      const title = parsedMeta.data.title?.trim() || deriveTitleFromFilename(file.originalname);
      const artist = parsedMeta.data.artist?.trim() || "Nghệ sĩ chưa rõ";
      const durationSec = parsedMeta.data.durationSec ?? 0;

      const rawMime = file.mimetype?.trim().toLowerCase();
      const mimeType =
        rawMime && rawMime !== "application/octet-stream"
          ? rawMime
          : getDefaultMimeTypeForExtension(ext);

      const storageKey = `uploads/${userId}/${randomUUID()}${ext}`;
      readStream = fs.createReadStream(file.path);

      await storageProvider.putObject({
        key: storageKey,
        body: readStream,
        contentType: mimeType,
        contentLength: file.size,
      });

      try {
        const [created] = await db
          .insert(tracks)
          .values({
            sourceType: "upload",
            sourceId: null,
            title,
            artist,
            durationSec,
            thumbnailUrl: null,
            storageKey,
            mimeType,
            fileSizeBytes: file.size,
            cacheStatus: "cached",
            uploadedBy: userId,
          })
          .returning();

        if (!created) {
          await storageProvider.deleteObject(storageKey).catch(() => {});
          res.status(500).json({
            error: "Không thể lưu thông tin bài hát lúc này",
            code: "INTERNAL_ERROR",
          });
          return;
        }

        primeStreamTrackCache(created);
        res.status(201).json({ track: toPublicTrack(created) });
      } catch (error) {
        await storageProvider.deleteObject(storageKey).catch(() => {});
        throw error;
      }
    } finally {
      if (readStream && !readStream.destroyed) {
        readStream.destroy();
      }
      if (file?.path) {
        await fsp.rm(file.path, { force: true }).catch(() => {});
      }
    }
  });

  router.get("/:id/stream", requireStreamAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsedId = trackIdParamSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    let track = streamTrackCache.get(parsedId.data);
    if (!track) {
      const [row] = await db
        .select({
          id: tracks.id,
          sourceType: tracks.sourceType,
          sourceId: tracks.sourceId,
          durationSec: tracks.durationSec,
          storageKey: tracks.storageKey,
          mimeType: tracks.mimeType,
          cacheStatus: tracks.cacheStatus,
          uploadedBy: tracks.uploadedBy,
        })
        .from(tracks)
        .where(eq(tracks.id, parsedId.data))
        .limit(1);

      if (!row) {
        res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
        return;
      }
      track = row;
      streamTrackCache.set(parsedId.data, row);
    }

    if (track.sourceType === "upload" && track.uploadedBy !== req.user!.id) {
      res.status(403).json({
        error: "Bạn không có quyền truy cập bài hát này",
        code: "FORBIDDEN",
      });
      return;
    }

    const isProbe = req.query.probe === "1" || req.headers["x-musound-probe"] === "1";
    const isPreload = req.query.preload === "1" || req.headers["x-musound-preload"] === "1";
    const skipHistory = isProbe || isPreload;

    if (!track.storageKey || track.cacheStatus !== "cached") {
      if (track.sourceType === "youtube" && !track.storageKey) {
        if (!track.sourceId) {
          res.status(404).json({
            error: "Thiếu mã nguồn YouTube của bài hát",
            code: "TRACK_SOURCE_MISSING",
          });
          return;
        }

        const tooLongForRapidApi = isYouTubeTrackTooLongToCache(track);
        if (!canServerStreamYouTube || (!youtubeServerStreamEnabled && tooLongForRapidApi)) {
          const message = tooLongForRapidApi
            ? "Video dài trên 15 phút phát trực tiếp qua trình phát YouTube."
            : "Luồng trực tiếp từ máy chủ đang tạm tắt, đang phát qua trình phát dự phòng YouTube.";
          res.status(503).json({
            code: STREAM_UNAVAILABLE,
            message,
            error: message,
          });
          return;
        }

        if (req.method === "HEAD" && musicProvider.probeStream) {
          let probeInfo;
          try {
            probeInfo = tooLongForRapidApi
              ? await musicProvider.probeStream(track.sourceId, { skipRapidApi: true })
              : await musicProvider.probeStream(track.sourceId);
          } catch (error) {
            if (error instanceof StreamUnavailableError) {
              res.status(503).json({
                code: STREAM_UNAVAILABLE,
                message: error.message,
                error: error.message,
              });
              return;
            }
            throw error;
          }

          res.status(200);
          res.setHeader("Accept-Ranges", "bytes");
          res.setHeader("Content-Type", probeInfo.contentType || "audio/mp4");
          res.setHeader("Cache-Control", "no-store");
          if (probeInfo.contentLength !== undefined) {
            res.setHeader("Content-Length", String(probeInfo.contentLength));
          }
          res.end();
          return;
        }

        const preferAppleSafeM4a = isAppleWebKitAudioClient(req.headers["user-agent"]);
        const proxyOptions =
          preferAppleSafeM4a || tooLongForRapidApi
            ? {
                ...(preferAppleSafeM4a ? { preferAppleSafeM4a: true } : {}),
                ...(tooLongForRapidApi ? { skipRapidApi: true } : {}),
              }
            : undefined;
        let proxyResult;
        try {
          proxyResult = await musicProvider.openStreamProxy(
            track.sourceId,
            req.headers.range,
            proxyOptions
          );
        } catch (error) {
          if (error instanceof StreamUnavailableError) {
            res.status(503).json({
              code: STREAM_UNAVAILABLE,
              message: error.message,
              error: error.message,
            });
            return;
          }
          throw error;
        }

        if (proxyResult.statusCode === 416) {
          proxyResult.cleanup?.();
          proxyResult.stream.destroy();
          if (proxyResult.contentRange) {
            res.setHeader("Content-Range", proxyResult.contentRange);
          }
          res.status(416).end();
          return;
        }

        res.status(proxyResult.statusCode === 206 ? 206 : 200);
        res.setHeader("Accept-Ranges", proxyResult.acceptRanges || "bytes");
        res.setHeader("Content-Type", proxyResult.contentType || "audio/mp4");
        res.setHeader("Cache-Control", "no-store");
        if (proxyResult.contentRange) {
          res.setHeader("Content-Range", proxyResult.contentRange);
        }
        if (proxyResult.contentLength !== undefined) {
          res.setHeader("Content-Length", String(proxyResult.contentLength));
        }

        if (req.method === "HEAD") {
          proxyResult.cleanup?.();
          proxyResult.stream.destroy();
          res.end();
          return;
        }

        if (shouldRecordStreamHistory(req.method, req.headers.range, skipHistory)) {
          await dispatchPlayHistory(req.user!.id, track.id);
        }

        res.on("close", () => {
          if (!res.writableEnded) {
            proxyResult.cleanup?.();
            proxyResult.stream.destroy();
          }
        });

        proxyResult.stream.on("error", () => {
          proxyResult.cleanup?.();
          if (!res.headersSent) {
            res.status(503).json({
              code: STREAM_UNAVAILABLE,
              message: "Luồng phát YouTube bị gián đoạn",
              error: "Luồng phát YouTube bị gián đoạn",
            });
          } else {
            res.end();
          }
        });

        proxyResult.stream.pipe(res);
        return;
      }

      res.status(404).json({
        error: "Bài hát chưa sẵn sàng để phát trực tiếp",
        code: "TRACK_NOT_CACHED",
      });
      return;
    }

    const signedUrl = await storageProvider.getSignedReadUrl(
      track.storageKey,
      DEFAULT_SIGNED_URL_EXPIRES_SEC
    );
    if (signedUrl) {
      if (shouldRecordStreamHistory(req.method, req.headers.range, skipHistory)) {
        await dispatchPlayHistory(req.user!.id, track.id);
      }
      res.redirect(302, signedUrl);
      return;
    }

    const stat = await storageProvider.statObject(track.storageKey);
    if (!stat) {
      res.status(404).json({
        error: "Không tìm thấy tệp âm thanh trong kho lưu trữ",
        code: "STORAGE_OBJECT_MISSING",
      });
      return;
    }

    const parsedRange = parseByteRange(req.headers.range, stat.size);
    if (parsedRange === "invalid") {
      res.status(416).set("Content-Range", `bytes */${stat.size}`).end();
      return;
    }

    const contentType = track.mimeType || stat.contentType || "audio/mpeg";
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "private, max-age=3600");

    if (parsedRange) {
      res.status(206);
      res.setHeader("Content-Range", `bytes ${parsedRange.start}-${parsedRange.end}/${stat.size}`);
      res.setHeader("Content-Length", String(parsedRange.end - parsedRange.start + 1));
    } else {
      res.status(200);
      res.setHeader("Content-Length", String(stat.size));
    }

    if (req.method === "HEAD") {
      res.end();
      return;
    }

    if (shouldRecordStreamHistory(req.method, req.headers.range, skipHistory)) {
      await dispatchPlayHistory(req.user!.id, track.id);
    }

    const streamResult = await storageProvider.openReadStream(
      track.storageKey,
      parsedRange ?? undefined
    );

    res.on("close", () => {
      if (!res.writableEnded) {
        streamResult.stream.destroy();
      }
    });

    streamResult.stream.on("error", () => {
      if (!res.headersSent) {
        res.status(500).json({
          error: "Không thể đọc luồng âm thanh",
          code: "STREAM_READ_ERROR",
        });
      } else {
        res.end();
      }
    });

    streamResult.stream.pipe(res);
  });

  router.get("/:id/related", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsedId = trackIdParamSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    const [seedTrack] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.id, parsedId.data))
      .limit(1);

    if (!seedTrack) {
      res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
      return;
    }

    const userId = req.user!.id;
    if (seedTrack.sourceType === "upload" && seedTrack.uploadedBy !== userId) {
      res.status(403).json({
        error: "Bạn không có quyền truy cập bài hát này",
        code: "FORBIDDEN",
      });
      return;
    }

    const limit = parseRelatedLimit(req.query.limit);
    const excludeIds = parseExcludeTrackIds(req.query.exclude);

    const result = await getRecommendations({
      database: db,
      musicProvider,
      userId,
      seedTracks: [seedTrack],
      excludeIds,
      limit,
    });

    res.status(200).json(
      relatedTracksResponseSchema.parse({
        seedTrackId: result.seedTrackId,
        source: result.source,
        tracks: result.tracks.map(toPublicTrack),
        reasonSeedByTrackId: result.reasonSeedByTrackId,
      })
    );
  });

  router.get("/:id/lyrics", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsedId = trackIdParamSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    const [track] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.id, parsedId.data))
      .limit(1);

    if (!track) {
      res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
      return;
    }

    if (track.sourceType === "upload" && track.uploadedBy !== req.user!.id) {
      res.status(403).json({
        error: "Bạn không có quyền truy cập bài hát này",
        code: "FORBIDDEN",
      });
      return;
    }

    const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
    const database = db;

    if (!forceRefresh) {
      const [cached] = await database
        .select()
        .from(trackLyrics)
        .where(eq(trackLyrics.trackId, track.id))
        .limit(1);

      if (cached && !isNotFoundLyricsExpired(cached)) {
        res.status(200).json(trackLyricsResponseSchema.parse({ lyrics: toPublicTrackLyrics(cached) }));

        if (isPlainLyricsStaleForUpgrade(cached) && !inFlightLyricsRevalidations.has(track.id)) {
          inFlightLyricsRevalidations.add(track.id);
          void (async () => {
            try {
              const { effectiveDurationSec } = await resolveEffectiveDurationSec(
                track,
                cached.nonMusicSegments
              );
              const upgraded = await resolvedLyricsProvider.lookup({
                title: track.title,
                artist: track.artist,
                durationSec: effectiveDurationSec,
                sourceId: null,
              });
              const now = new Date();
              if (upgraded.status === "synced" && upgraded.syncedLyrics) {
                await database
                  .update(trackLyrics)
                  .set({
                    status: "synced",
                    syncedLyrics: upgraded.syncedLyrics,
                    plainLyrics: upgraded.plainLyrics,
                    source: upgraded.source,
                    offsetMs: 0,
                    fetchedAt: now,
                  })
                  .where(
                    and(
                      eq(trackLyrics.trackId, track.id),
                      sql`${trackLyrics.source} <> 'manual'`
                    )
                  );
              } else {
                await database
                  .update(trackLyrics)
                  .set({ fetchedAt: now })
                  .where(
                    and(
                      eq(trackLyrics.trackId, track.id),
                      eq(trackLyrics.status, "plain"),
                      sql`${trackLyrics.source} <> 'manual'`
                    )
                  );
              }
            } catch {
              // Keep existing plain lyrics silently on background refresh failure
            } finally {
              inFlightLyricsRevalidations.delete(track.id);
            }
          })();
        }
        return;
      }
    }

    const { nonMusicSegments, effectiveDurationSec } = await resolveEffectiveDurationSec(track);

    let lookupResult;
    try {
      lookupResult = await resolvedLyricsProvider.lookup({
        title: track.title,
        artist: track.artist,
        durationSec: effectiveDurationSec,
        sourceId: track.sourceType === "youtube" ? track.sourceId : null,
      });
    } catch {
      res.status(503).json({
        error: "Không thể tải lời bài hát lúc này",
        code: "LYRICS_UNAVAILABLE",
      });
      return;
    }

    const fetchedAt = new Date();
    const [saved] = await db
      .insert(trackLyrics)
      .values({
        trackId: track.id,
        status: lookupResult.status,
        syncedLyrics: lookupResult.syncedLyrics,
        plainLyrics: lookupResult.plainLyrics,
        source: lookupResult.source,
        offsetMs: 0,
        nonMusicSegments,
        fetchedAt,
      })
      .onConflictDoUpdate({
        target: trackLyrics.trackId,
        set: {
          status: lookupResult.status,
          syncedLyrics: lookupResult.syncedLyrics,
          plainLyrics: lookupResult.plainLyrics,
          source: lookupResult.source,
          offsetMs: 0,
          nonMusicSegments,
          fetchedAt,
        },
      })
      .returning();

    res.status(200).json(
      trackLyricsResponseSchema.parse({
        lyrics: toPublicTrackLyrics(
          saved ?? {
            trackId: track.id,
            status: lookupResult.status,
            syncedLyrics: lookupResult.syncedLyrics,
            plainLyrics: lookupResult.plainLyrics,
            source: lookupResult.source,
            offsetMs: 0,
            nonMusicSegments,
            fetchedAt,
          }
        ),
      })
    );
  });

  router.get("/:id/lyrics/search", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsedId = trackIdParamSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    const rawQuery = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (!rawQuery) {
      res.status(400).json({ error: "Vui lòng nhập từ khóa tìm lời bài hát", code: "INVALID_QUERY" });
      return;
    }

    const [track] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.id, parsedId.data))
      .limit(1);

    if (!track) {
      res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
      return;
    }

    if (track.sourceType === "upload" && track.uploadedBy !== req.user!.id) {
      res.status(403).json({
        error: "Bạn không có quyền truy cập bài hát này",
        code: "FORBIDDEN",
      });
      return;
    }

    if (!resolvedLyricsProvider.searchCandidates) {
      res.status(200).json(lyricsSearchResponseSchema.parse({ candidates: [] }));
      return;
    }

    try {
      const candidates = await resolvedLyricsProvider.searchCandidates(rawQuery);
      res.status(200).json(lyricsSearchResponseSchema.parse({ candidates }));
    } catch {
      res.status(503).json({
        error: "Không thể tìm kiếm lời bài hát lúc này",
        code: "LYRICS_UNAVAILABLE",
      });
    }
  });

  router.put("/:id/lyrics", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsedId = trackIdParamSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    const parsedBody = selectTrackLyricsInputSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: "Dữ liệu lời bài hát không hợp lệ", code: "INVALID_LYRICS" });
      return;
    }

    const [track] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.id, parsedId.data))
      .limit(1);

    if (!track) {
      res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
      return;
    }

    if (track.sourceType === "upload" && track.uploadedBy !== req.user!.id) {
      res.status(403).json({
        error: "Bạn không có quyền truy cập bài hát này",
        code: "FORBIDDEN",
      });
      return;
    }

    const status = parsedBody.data.status;
    const syncedLyrics = status === "synced" ? parsedBody.data.syncedLyrics?.trim() || null : null;
    const plainLyrics =
      status === "instrumental" ? null : parsedBody.data.plainLyrics?.trim() || null;

    if (status === "synced" && !syncedLyrics) {
      res.status(400).json({ error: "Thiếu nội dung lời đồng bộ", code: "INVALID_LYRICS" });
      return;
    }
    if (status === "plain" && !plainLyrics) {
      res.status(400).json({ error: "Thiếu nội dung lời bài hát", code: "INVALID_LYRICS" });
      return;
    }

    const [existingLyrics] = await db
      .select({ nonMusicSegments: trackLyrics.nonMusicSegments })
      .from(trackLyrics)
      .where(eq(trackLyrics.trackId, track.id))
      .limit(1);

    const nonMusicSegments = existingLyrics
      ? existingLyrics.nonMusicSegments
      : track.sourceType === "youtube" && track.sourceId
        ? await resolvedSponsorBlockProvider.getNonMusicSegments(track.sourceId)
        : [];

    const fetchedAt = new Date();
    const [saved] = await db
      .insert(trackLyrics)
      .values({
        trackId: track.id,
        status,
        syncedLyrics,
        plainLyrics,
        source: "manual",
        offsetMs: 0,
        nonMusicSegments,
        fetchedAt,
      })
      .onConflictDoUpdate({
        target: trackLyrics.trackId,
        set: {
          status,
          syncedLyrics,
          plainLyrics,
          source: "manual",
          offsetMs: 0,
          nonMusicSegments,
          fetchedAt,
        },
      })
      .returning();

    res.status(200).json(
      trackLyricsResponseSchema.parse({
        lyrics: toPublicTrackLyrics(
          saved ?? {
            trackId: track.id,
            status,
            syncedLyrics,
            plainLyrics,
            source: "manual",
            offsetMs: 0,
            nonMusicSegments,
            fetchedAt,
          }
        ),
      })
    );
  });

  router.patch("/:id/lyrics/offset", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsedId = trackIdParamSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    const parsedBody = updateTrackLyricsOffsetInputSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: "Độ lệch thời gian lời bài hát không hợp lệ", code: "INVALID_OFFSET" });
      return;
    }

    const [track] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.id, parsedId.data))
      .limit(1);

    if (!track) {
      res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
      return;
    }

    if (track.sourceType === "upload" && track.uploadedBy !== req.user!.id) {
      res.status(403).json({
        error: "Bạn không có quyền truy cập bài hát này",
        code: "FORBIDDEN",
      });
      return;
    }

    const offsetMs = Math.round(parsedBody.data.offsetSec * 1000);
    const [updated] = await db
      .update(trackLyrics)
      .set({ offsetMs })
      .where(eq(trackLyrics.trackId, track.id))
      .returning();

    if (!updated) {
      res.status(404).json({ error: "Chưa có lời bài hát để căn chỉnh", code: "LYRICS_NOT_FOUND" });
      return;
    }

    res.status(200).json(trackLyricsResponseSchema.parse({ lyrics: toPublicTrackLyrics(updated) }));
  });

  router.get("/:id", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsedId = trackIdParamSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    const [track] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.id, parsedId.data))
      .limit(1);

    if (!track) {
      res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
      return;
    }

    if (track.sourceType === "upload" && track.uploadedBy !== req.user!.id) {
      res.status(403).json({
        error: "Bạn không có quyền truy cập bài hát này",
        code: "FORBIDDEN",
      });
      return;
    }

    res.status(200).json(trackResponseSchema.parse({ track: toPublicTrack(track) }));
  });

  router.post("/:id/cache", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsedId = trackIdParamSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    const [track] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.id, parsedId.data))
      .limit(1);

    if (!track) {
      res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
      return;
    }

    if (track.sourceType === "upload" && track.uploadedBy !== req.user!.id) {
      res.status(403).json({
        error: "Bạn không có quyền truy cập bài hát này",
        code: "FORBIDDEN",
      });
      return;
    }

    const publicTrack = toPublicTrack(track);
    if (
      track.sourceType !== "youtube" ||
      !track.sourceId ||
      publicTrack.isCached ||
      isYouTubeTrackTooLongToCache(track)
    ) {
      res.status(202).json(
        cacheTriggerResponseSchema.parse({
          accepted: false,
          track: publicTrack,
        })
      );
      return;
    }

    void resolvedCacheManager.triggerBackgroundCache(track.id);

    if (!canServerStreamYouTube) {
      res.status(202).json(
        cacheTriggerResponseSchema.parse({
          accepted: false,
          track: publicTrack,
        })
      );
      return;
    }

    res.status(202).json(
      cacheTriggerResponseSchema.parse({
        accepted: true,
        track: {
          ...publicTrack,
          cacheStatus: resolvedCacheManager.isCaching(track.id)
            ? "caching"
            : publicTrack.cacheStatus,
        },
      })
    );
  });

  router.post("/:id/prefetch", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsedId = trackIdParamSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    const [track] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.id, parsedId.data))
      .limit(1);

    if (!track) {
      res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
      return;
    }

    if (track.sourceType === "upload" && track.uploadedBy !== req.user!.id) {
      res.status(403).json({
        error: "Bạn không có quyền truy cập bài hát này",
        code: "FORBIDDEN",
      });
      return;
    }

    if (
      !youtubeServerStreamEnabled ||
      track.sourceType !== "youtube" ||
      !track.sourceId ||
      track.cacheStatus === "cached" ||
      isYouTubeTrackTooLongToCache(track)
    ) {
      res.status(200).json(prefetchTrackResponseSchema.parse({ warmed: false }));
      return;
    }

    try {
      await musicProvider.getDirectStreamUrl(track.sourceId);
      res.status(200).json(prefetchTrackResponseSchema.parse({ warmed: true }));
    } catch {
      res.status(200).json(prefetchTrackResponseSchema.parse({ warmed: false }));
    }
  });

  return router;
}

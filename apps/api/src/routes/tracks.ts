import { randomUUID } from "node:crypto";
import {
  MAX_UPLOAD_SIZE_BYTES,
  STREAM_UNAVAILABLE,
  cacheTriggerResponseSchema,
  computeNonMusicDurationSec,
  extractYouTubeVideoId,
  getAudioExtension,
  getDefaultMimeTypeForExtension,
  lyricsSearchResponseSchema,
  relatedTracksResponseSchema,
  resolveYouTubeInputSchema,
  selectTrackLyricsInputSchema,
  trackLyricsResponseSchema,
  trackResponseSchema,
  updateTrackLyricsOffsetInputSchema,
  uploadTrackMetadataSchema,
} from "@musound/shared";
import { and, desc, eq, notInArray, or, sql } from "drizzle-orm";
import { type NextFunction, type Request, type Response, Router } from "express";
import multer from "multer";
import { z } from "zod";
import { db } from "../db/index.js";
import { type TrackRow, likes, playHistory, trackLyrics, tracks } from "../db/schema.js";
import { deriveTitleFromFilename, toPublicTrack, upsertYouTubeTracks } from "../lib/tracks.js";
import { requireAuth } from "../middleware/auth.js";
import { type CacheManager, createCacheManager } from "../services/cacheManager.js";
import { recordPlayHistory, shouldRecordStreamHistory } from "../services/history.js";
import {
  type LyricsProvider,
  createLyricsProvider,
  isNotFoundLyricsExpired,
  toPublicTrackLyrics,
} from "../services/lyrics.js";
import { type MusicProvider, StreamUnavailableError } from "../services/music.js";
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
const DEFAULT_RELATED_LIMIT = 10;
const MAX_RELATED_LIMIT = 25;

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

async function queryFallbackRelatedTracks(
  seedTrack: TrackRow,
  userId: string,
  excludeIds: Set<string>,
  needed: number
): Promise<TrackRow[]> {
  if (!db || needed <= 0) {
    return [];
  }

  const picked: TrackRow[] = [];
  const visibleToUser = or(eq(tracks.sourceType, "youtube"), eq(tracks.uploadedBy, userId));
  const seedArtistLower = seedTrack.artist.trim().toLowerCase();

  const appendUnique = (rows: TrackRow[]) => {
    for (const row of rows) {
      if (picked.length >= needed) {
        break;
      }
      if (!excludeIds.has(row.id)) {
        excludeIds.add(row.id);
        picked.push(row);
      }
    }
  };

  // 1. Same artist (prefer cached tracks, then newest)
  if (seedArtistLower && picked.length < needed) {
    const sameArtistRows = await db
      .select()
      .from(tracks)
      .where(
        and(
          visibleToUser,
          sql`lower(btrim(${tracks.artist})) = ${seedArtistLower}`,
          notInArray(tracks.id, Array.from(excludeIds))
        )
      )
      .orderBy(
        sql`CASE WHEN ${tracks.cacheStatus} = 'cached' THEN 0 ELSE 1 END`,
        desc(tracks.createdAt)
      )
      .limit(needed - picked.length);
    appendUnique(sameArtistRows);
  }

  // 2. User's Library tracks (liked tracks, then user's uploads)
  if (picked.length < needed) {
    const likedRows = await db
      .select({ track: tracks })
      .from(likes)
      .innerJoin(tracks, eq(likes.trackId, tracks.id))
      .where(
        and(
          eq(likes.userId, userId),
          visibleToUser,
          notInArray(tracks.id, Array.from(excludeIds))
        )
      )
      .orderBy(desc(likes.createdAt))
      .limit(needed - picked.length);
    appendUnique(likedRows.map((entry) => entry.track));
  }

  if (picked.length < needed) {
    const uploadedRows = await db
      .select()
      .from(tracks)
      .where(
        and(
          eq(tracks.sourceType, "upload"),
          eq(tracks.uploadedBy, userId),
          notInArray(tracks.id, Array.from(excludeIds))
        )
      )
      .orderBy(desc(tracks.createdAt))
      .limit(needed - picked.length);
    appendUnique(uploadedRows);
  }

  // 3. User's recent play history
  if (picked.length < needed) {
    const historyRows = await db
      .select({ track: tracks })
      .from(playHistory)
      .innerJoin(tracks, eq(playHistory.trackId, tracks.id))
      .where(
        and(
          eq(playHistory.userId, userId),
          visibleToUser,
          notInArray(tracks.id, Array.from(excludeIds))
        )
      )
      .groupBy(tracks.id)
      .orderBy(desc(sql`max(${playHistory.playedAt})`))
      .limit(needed - picked.length);
    appendUnique(historyRows.map((entry) => entry.track));
  }

  // 4. Recently cached tracks visible to user
  if (picked.length < needed) {
    const cachedRows = await db
      .select()
      .from(tracks)
      .where(
        and(
          visibleToUser,
          eq(tracks.cacheStatus, "cached"),
          notInArray(tracks.id, Array.from(excludeIds))
        )
      )
      .orderBy(desc(tracks.createdAt))
      .limit(needed - picked.length);
    appendUnique(cachedRows);
  }

  return picked;
}

const upload = multer({
  storage: multer.memoryStorage(),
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

export function createTracksRouter(
  storageProvider: StorageProvider,
  musicProvider: MusicProvider,
  cacheManager?: CacheManager,
  lyricsProvider?: LyricsProvider,
  sponsorBlockProvider?: SponsorBlockProvider
): Router {
  const router = Router();
  const resolvedCacheManager =
    cacheManager ?? createCacheManager({ storageProvider, musicProvider });
  const resolvedLyricsProvider = lyricsProvider ?? createLyricsProvider();
  const resolvedSponsorBlockProvider = sponsorBlockProvider ?? createSponsorBlockProvider();

  router.get("/", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const userId = req.user!.id;
    const rows = await db
      .select()
      .from(tracks)
      .where(
        or(
          eq(tracks.uploadedBy, userId),
          and(eq(tracks.sourceType, "youtube"), eq(tracks.cacheStatus, "cached"))
        )
      )
      .orderBy(desc(tracks.createdAt));

    res.status(200).json({
      tracks: rows.map(toPublicTrack),
    });
  });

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

    const extractedId = extractYouTubeVideoId(parsed.data.url);
    if (extractedId) {
      const [existing] = await db
        .select()
        .from(tracks)
        .where(eq(tracks.sourceId, extractedId))
        .limit(1);
      if (existing) {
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

    const [existingByResolvedId] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.sourceId, candidate.sourceId))
      .limit(1);
    if (existingByResolvedId) {
      res
        .status(200)
        .json(trackResponseSchema.parse({ track: toPublicTrack(existingByResolvedId) }));
      return;
    }

    const [upserted] = await db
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
          title: candidate.title,
          artist: candidate.artist,
          durationSec: candidate.durationSec,
          thumbnailUrl: candidate.thumbnailUrl,
        },
      })
      .returning();

    if (!upserted) {
      res.status(500).json({
        error: "Không thể lưu thông tin bài hát YouTube lúc này",
        code: "INTERNAL_ERROR",
      });
      return;
    }

    res.status(201).json(trackResponseSchema.parse({ track: toPublicTrack(upserted) }));
  });

  router.post("/upload", requireAuth, handleSingleUpload, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const file = req.file;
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

    const title = parsedMeta.data.title?.trim() || deriveTitleFromFilename(file.originalname);
    const artist = parsedMeta.data.artist?.trim() || "Nghệ sĩ chưa rõ";
    const durationSec = parsedMeta.data.durationSec ?? 0;

    const rawMime = file.mimetype?.trim().toLowerCase();
    const mimeType =
      rawMime && rawMime !== "application/octet-stream"
        ? rawMime
        : getDefaultMimeTypeForExtension(ext);

    const userId = req.user!.id;
    const storageKey = `uploads/${userId}/${randomUUID()}${ext}`;

    await storageProvider.putObject({
      key: storageKey,
      body: file.buffer,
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

      res.status(201).json({ track: toPublicTrack(created) });
    } catch (error) {
      await storageProvider.deleteObject(storageKey).catch(() => {});
      throw error;
    }
  });

  router.get("/:id/stream", requireAuth, async (req, res) => {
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

    const isProbe = req.query.probe === "1" || req.headers["x-musound-probe"] === "1";

    if (!track.storageKey || track.cacheStatus !== "cached") {
      if (track.sourceType === "youtube" && !track.storageKey) {
        if (!track.sourceId) {
          res.status(404).json({
            error: "Thiếu mã nguồn YouTube của bài hát",
            code: "TRACK_SOURCE_MISSING",
          });
          return;
        }

        let proxyResult;
        try {
          proxyResult = await musicProvider.openStreamProxy(track.sourceId, req.headers.range);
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

        if (shouldRecordStreamHistory(req.method, req.headers.range, isProbe)) {
          await recordPlayHistory(req.user!.id, track.id).catch(() => {});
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
      if (shouldRecordStreamHistory(req.method, req.headers.range, isProbe)) {
        await recordPlayHistory(req.user!.id, track.id).catch(() => {});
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

    if (shouldRecordStreamHistory(req.method, req.headers.range, isProbe)) {
      await recordPlayHistory(req.user!.id, track.id).catch(() => {});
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
    const excludeIds = new Set<string>([seedTrack.id, ...parseExcludeTrackIds(req.query.exclude)]);
    const selectedTracks: TrackRow[] = [];
    let gotFromProvider = false;
    let gotFromFallback = false;

    if (seedTrack.sourceType === "youtube" && seedTrack.sourceId) {
      try {
        const providerLimit = Math.min(MAX_RELATED_LIMIT, limit + excludeIds.size);
        const candidates = await musicProvider.getRelated(seedTrack.sourceId, providerLimit);
        const upsertedRows = await upsertYouTubeTracks(
          db,
          candidates.filter((candidate) => candidate.sourceId.trim() !== seedTrack.sourceId)
        );
        for (const row of upsertedRows) {
          if (selectedTracks.length >= limit) {
            break;
          }
          if (!excludeIds.has(row.id)) {
            excludeIds.add(row.id);
            selectedTracks.push(row);
            gotFromProvider = true;
          }
        }
      } catch {
        // Fall through to PostgreSQL fallback when YouTube Mix/Radio fails
      }
    }

    if (selectedTracks.length < limit) {
      const fallbackRows = await queryFallbackRelatedTracks(
        seedTrack,
        userId,
        excludeIds,
        limit - selectedTracks.length
      );
      if (fallbackRows.length > 0) {
        selectedTracks.push(...fallbackRows);
        gotFromFallback = true;
      }
    }

    const source =
      gotFromProvider && gotFromFallback
        ? "mixed"
        : gotFromProvider
          ? "youtube_radio"
          : "library_fallback";

    res.status(200).json(
      relatedTracksResponseSchema.parse({
        seedTrackId: seedTrack.id,
        source,
        tracks: selectedTracks.map(toPublicTrack),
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

    if (!forceRefresh) {
      const [cached] = await db
        .select()
        .from(trackLyrics)
        .where(eq(trackLyrics.trackId, track.id))
        .limit(1);

      if (cached && !isNotFoundLyricsExpired(cached)) {
        res.status(200).json(trackLyricsResponseSchema.parse({ lyrics: toPublicTrackLyrics(cached) }));
        return;
      }
    }

    const nonMusicSegments =
      track.sourceType === "youtube" && track.sourceId
        ? await resolvedSponsorBlockProvider.getNonMusicSegments(track.sourceId)
        : [];
    const adjustedDurationSec =
      nonMusicSegments.length > 0 && track.durationSec > 0
        ? Math.round(track.durationSec - computeNonMusicDurationSec(nonMusicSegments, track.durationSec))
        : track.durationSec;
    const effectiveDurationSec =
      nonMusicSegments.length > 0 && track.durationSec > 0 && adjustedDurationSec >= 30
        ? adjustedDurationSec
        : track.durationSec;

    let lookupResult;
    try {
      lookupResult = await resolvedLyricsProvider.lookup({
        title: track.title,
        artist: track.artist,
        durationSec: effectiveDurationSec,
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
        source: "lrclib",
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
          source: "lrclib",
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
            source: "lrclib",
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
    if (track.sourceType !== "youtube" || !track.sourceId || publicTrack.isCached) {
      res.status(202).json(
        cacheTriggerResponseSchema.parse({
          accepted: false,
          track: publicTrack,
        })
      );
      return;
    }

    void resolvedCacheManager.triggerBackgroundCache(track.id);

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

  return router;
}

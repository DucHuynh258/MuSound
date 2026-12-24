import {
  MAX_IMPORT_PLAYLIST_TRACKS,
  type Playlist,
  type PlaylistDetail,
  type PlaylistTrack,
  STREAM_UNAVAILABLE,
  type SearchCandidate,
  addPlaylistTrackInputSchema,
  createPlaylistInputSchema,
  deletePlaylistResponseSchema,
  importCollectionInputSchema,
  importYouTubePlaylistInputSchema,
  importYouTubePlaylistResponseSchema,
  playlistDetailResponseSchema,
  playlistResponseSchema,
  playlistsListResponseSchema,
  reorderPlaylistTracksInputSchema,
  updatePlaylistInputSchema,
} from "@musound/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { type Response, Router } from "express";
import { z } from "zod";
import { db } from "../db/index.js";
import { type PlaylistRow, playlistTracks, playlists, tracks } from "../db/schema.js";
import { toPublicTrack, upsertYouTubeTracks } from "../lib/tracks.js";
import { requireAuth } from "../middleware/auth.js";
import type { CacheManager } from "../services/cacheManager.js";
import { type MusicProvider, StreamUnavailableError } from "../services/music.js";

const uuidParamSchema = z.string().uuid();

function sendDbUnavailable(res: Response): void {
  res.status(503).json({
    error: "Cơ sở dữ liệu chưa được cấu hình",
    code: "DB_UNAVAILABLE",
  });
}

function sendValidationError(
  res: Response,
  error: z.ZodError,
  fallbackMessage: string
): void {
  const flattened = error.flatten();
  const firstErr =
    Object.values(flattened.fieldErrors).flat().find(Boolean) ??
    flattened.formErrors.find(Boolean) ??
    fallbackMessage;
  res.status(400).json({
    error: firstErr,
    code: "VALIDATION_ERROR",
    fieldErrors: flattened.fieldErrors,
  });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

function toPublicPlaylist(
  row: PlaylistRow,
  stats: { trackCount: number; firstTrackThumbnailUrl: string | null }
): Playlist {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    description: row.description,
    coverUrl: row.coverUrl ?? stats.firstTrackThumbnailUrl,
    trackCount: stats.trackCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function requireOwnedPlaylist(
  playlistIdRaw: unknown,
  userId: string,
  res: Response
): Promise<PlaylistRow | null> {
  if (!db) {
    sendDbUnavailable(res);
    return null;
  }

  const parsedId = uuidParamSchema.safeParse(playlistIdRaw);
  if (!parsedId.success) {
    res.status(400).json({ error: "Mã playlist không hợp lệ", code: "INVALID_PLAYLIST_ID" });
    return null;
  }

  const [playlist] = await db
    .select()
    .from(playlists)
    .where(eq(playlists.id, parsedId.data))
    .limit(1);

  if (!playlist) {
    res.status(404).json({ error: "Không tìm thấy playlist", code: "PLAYLIST_NOT_FOUND" });
    return null;
  }

  if (playlist.userId !== userId) {
    res.status(403).json({
      error: "Bạn không có quyền truy cập playlist này",
      code: "FORBIDDEN",
    });
    return null;
  }

  return playlist;
}

async function loadPlaylistDetail(
  playlistId: string,
  preloaded?: PlaylistRow
): Promise<PlaylistDetail | null> {
  if (!db) {
    return null;
  }

  let playlist = preloaded;
  if (!playlist) {
    const [row] = await db
      .select()
      .from(playlists)
      .where(eq(playlists.id, playlistId))
      .limit(1);
    playlist = row;
  }

  if (!playlist) {
    return null;
  }

  const joinedRows = await db
    .select({
      position: playlistTracks.position,
      addedAt: playlistTracks.addedAt,
      track: tracks,
    })
    .from(playlistTracks)
    .innerJoin(tracks, eq(playlistTracks.trackId, tracks.id))
    .where(eq(playlistTracks.playlistId, playlistId))
    .orderBy(asc(playlistTracks.position));

  const items: PlaylistTrack[] = joinedRows.map((entry) => ({
    ...toPublicTrack(entry.track),
    position: entry.position,
    addedAt: entry.addedAt.toISOString(),
  }));

  const firstThumb = items[0]?.thumbnailUrl ?? null;

  return {
    id: playlist.id,
    userId: playlist.userId,
    name: playlist.name,
    description: playlist.description,
    coverUrl: playlist.coverUrl ?? firstThumb,
    trackCount: items.length,
    createdAt: playlist.createdAt.toISOString(),
    updatedAt: playlist.updatedAt.toISOString(),
    tracks: items,
  };
}

async function importCandidatesIntoPlaylist(params: {
  userId: string;
  targetPlaylist: PlaylistRow | null;
  defaultName: string;
  overrideName?: string;
  description: string | null;
  coverUrl?: string | null;
  entries: SearchCandidate[];
  truncated: boolean;
  res: Response;
}): Promise<void> {
  if (!db) {
    sendDbUnavailable(params.res);
    return;
  }

  const truncated = params.truncated || params.entries.length > MAX_IMPORT_PLAYLIST_TRACKS;
  const cappedEntries = params.entries.slice(0, MAX_IMPORT_PLAYLIST_TRACKS);

  const seenSourceIds = new Set<string>();
  const uniqueEntries: SearchCandidate[] = [];
  let skippedCount = 0;

  for (const entry of cappedEntries) {
    if (seenSourceIds.has(entry.sourceId)) {
      skippedCount += 1;
      continue;
    }
    seenSourceIds.add(entry.sourceId);
    uniqueEntries.push(entry);
  }

  const txResult = await db.transaction(async (tx) => {
    const trackIdBySourceId = new Map<string, string>();
    if (uniqueEntries.length > 0) {
      const upsertedTracks = await upsertYouTubeTracks(tx, uniqueEntries);
      for (const row of upsertedTracks) {
        if (row.sourceId) {
          trackIdBySourceId.set(row.sourceId, row.id);
        }
      }
    }

    let playlistRow: PlaylistRow;
    let existingTrackIds = new Set<string>();
    let nextPosition = 0;

    if (params.targetPlaylist) {
      const existingEntries = await tx
        .select({ trackId: playlistTracks.trackId, position: playlistTracks.position })
        .from(playlistTracks)
        .where(eq(playlistTracks.playlistId, params.targetPlaylist.id));

      existingTrackIds = new Set(existingEntries.map((row) => row.trackId));
      nextPosition =
        existingEntries.length > 0
          ? Math.max(...existingEntries.map((row) => row.position)) + 1
          : 0;

      const [touched] = await tx
        .update(playlists)
        .set({ updatedAt: new Date() })
        .where(eq(playlists.id, params.targetPlaylist.id))
        .returning();
      playlistRow = touched ?? params.targetPlaylist;
    } else {
      const playlistName = (
        params.overrideName?.trim() ||
        params.defaultName.trim() ||
        "Playlist YouTube"
      ).slice(0, 120);
      const playlistDescription = params.description?.trim()
        ? params.description.trim().slice(0, 500)
        : null;

      const [created] = await tx
        .insert(playlists)
        .values({
          userId: params.userId,
          name: playlistName,
          description: playlistDescription,
          coverUrl: params.coverUrl ?? null,
        })
        .returning();

      if (!created) {
        throw new Error("Không thể tạo playlist khi nhập từ YouTube");
      }
      playlistRow = created;
    }

    const rowsToInsert: Array<{ playlistId: string; trackId: string; position: number }> = [];
    for (const entry of uniqueEntries) {
      const trackId = trackIdBySourceId.get(entry.sourceId);
      if (!trackId) {
        continue;
      }
      if (existingTrackIds.has(trackId)) {
        skippedCount += 1;
        continue;
      }
      existingTrackIds.add(trackId);
      rowsToInsert.push({
        playlistId: playlistRow.id,
        trackId,
        position: nextPosition,
      });
      nextPosition += 1;
    }

    let importedCount = 0;
    if (rowsToInsert.length > 0) {
      const inserted = await tx
        .insert(playlistTracks)
        .values(rowsToInsert)
        .onConflictDoNothing()
        .returning({ trackId: playlistTracks.trackId });
      importedCount = inserted.length;
      skippedCount += rowsToInsert.length - importedCount;
    }

    return { playlistRow, importedCount, skippedCount };
  });

  const detail = await loadPlaylistDetail(txResult.playlistRow.id, txResult.playlistRow);
  if (!detail) {
    params.res.status(404).json({ error: "Không tìm thấy playlist", code: "PLAYLIST_NOT_FOUND" });
    return;
  }

  params.res.status(params.targetPlaylist ? 200 : 201).json(
    importYouTubePlaylistResponseSchema.parse({
      playlist: detail,
      importedCount: txResult.importedCount,
      skippedCount: txResult.skippedCount,
      truncated,
    })
  );
}

export function createPlaylistsRouter(
  cacheManager?: CacheManager,
  musicProvider?: MusicProvider
): Router {
  const router = Router();

  router.get("/", requireAuth, async (req, res) => {
    if (!db) {
      sendDbUnavailable(res);
      return;
    }

    const userId = req.user!.id;
    const rows = await db
      .select()
      .from(playlists)
      .where(eq(playlists.userId, userId))
      .orderBy(desc(playlists.updatedAt), desc(playlists.createdAt));

    if (rows.length === 0) {
      res.status(200).json(playlistsListResponseSchema.parse({ playlists: [] }));
      return;
    }

    const playlistIds = rows.map((row) => row.id);
    const trackEntries = await db
      .select({
        playlistId: playlistTracks.playlistId,
        position: playlistTracks.position,
        thumbnailUrl: tracks.thumbnailUrl,
      })
      .from(playlistTracks)
      .innerJoin(tracks, eq(playlistTracks.trackId, tracks.id))
      .where(inArray(playlistTracks.playlistId, playlistIds))
      .orderBy(asc(playlistTracks.position));

    const statsByPlaylist = new Map<
      string,
      { trackCount: number; firstTrackThumbnailUrl: string | null }
    >();

    for (const entry of trackEntries) {
      const current = statsByPlaylist.get(entry.playlistId);
      if (!current) {
        statsByPlaylist.set(entry.playlistId, {
          trackCount: 1,
          firstTrackThumbnailUrl: entry.thumbnailUrl,
        });
      } else {
        current.trackCount += 1;
      }
    }

    const payload = rows.map((row) =>
      toPublicPlaylist(
        row,
        statsByPlaylist.get(row.id) ?? { trackCount: 0, firstTrackThumbnailUrl: null }
      )
    );

    res.status(200).json(playlistsListResponseSchema.parse({ playlists: payload }));
  });

  router.post("/", requireAuth, async (req, res) => {
    if (!db) {
      sendDbUnavailable(res);
      return;
    }

    const parsed = createPlaylistInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error, "Thông tin playlist không hợp lệ");
      return;
    }

    const normalizedDescription =
      parsed.data.description && parsed.data.description.length > 0
        ? parsed.data.description
        : null;

    const [created] = await db
      .insert(playlists)
      .values({
        userId: req.user!.id,
        name: parsed.data.name,
        description: normalizedDescription,
        coverUrl: null,
      })
      .returning();

    if (!created) {
      res.status(500).json({ error: "Không thể tạo playlist lúc này", code: "INTERNAL_ERROR" });
      return;
    }

    res.status(201).json(
      playlistResponseSchema.parse({
        playlist: toPublicPlaylist(created, { trackCount: 0, firstTrackThumbnailUrl: null }),
      })
    );
  });

  router.post("/import-youtube", requireAuth, async (req, res) => {
    if (!db) {
      sendDbUnavailable(res);
      return;
    }

    const parsed = importYouTubePlaylistInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error, "Thông tin nhập playlist không hợp lệ");
      return;
    }

    if (!musicProvider) {
      res.status(503).json({
        error: "Nguồn phát YouTube chưa sẵn sàng",
        code: STREAM_UNAVAILABLE,
      });
      return;
    }

    let targetPlaylist: PlaylistRow | null = null;
    if (parsed.data.targetPlaylistId) {
      targetPlaylist = await requireOwnedPlaylist(parsed.data.targetPlaylistId, req.user!.id, res);
      if (!targetPlaylist) {
        return;
      }
    }

    let resolved;
    try {
      resolved = await musicProvider.resolvePlaylist(parsed.data.url, MAX_IMPORT_PLAYLIST_TRACKS);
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

    await importCandidatesIntoPlaylist({
      userId: req.user!.id,
      targetPlaylist,
      defaultName: resolved.title,
      overrideName: parsed.data.name,
      description: resolved.description,
      entries: resolved.entries,
      truncated: resolved.truncated,
      res,
    });
  });

  router.post("/import-collection", requireAuth, async (req, res) => {
    if (!db) {
      sendDbUnavailable(res);
      return;
    }

    const parsed = importCollectionInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error, "Thông tin lưu bộ sưu tập không hợp lệ");
      return;
    }

    if (!musicProvider || typeof musicProvider.getCollectionDetail !== "function") {
      res.status(503).json({
        error: "Nguồn dữ liệu YouTube Music chưa sẵn sàng",
        code: STREAM_UNAVAILABLE,
      });
      return;
    }

    let targetPlaylist: PlaylistRow | null = null;
    if (parsed.data.targetPlaylistId) {
      targetPlaylist = await requireOwnedPlaylist(parsed.data.targetPlaylistId, req.user!.id, res);
      if (!targetPlaylist) {
        return;
      }
    }

    let detail;
    try {
      detail = await musicProvider.getCollectionDetail(parsed.data.kind, parsed.data.id);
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

    await importCandidatesIntoPlaylist({
      userId: req.user!.id,
      targetPlaylist,
      defaultName: detail.title,
      overrideName: parsed.data.name,
      description: detail.description ?? detail.subtitle,
      coverUrl: detail.thumbnailUrl,
      entries: detail.tracks,
      truncated: detail.tracks.length > MAX_IMPORT_PLAYLIST_TRACKS,
      res,
    });
  });

  router.get("/:id", requireAuth, async (req, res) => {
    const owned = await requireOwnedPlaylist(req.params.id, req.user!.id, res);
    if (!owned) {
      return;
    }

    const detail = await loadPlaylistDetail(owned.id, owned);
    if (!detail) {
      res.status(404).json({ error: "Không tìm thấy playlist", code: "PLAYLIST_NOT_FOUND" });
      return;
    }

    res.status(200).json(playlistDetailResponseSchema.parse({ playlist: detail }));
  });

  router.patch("/:id", requireAuth, async (req, res) => {
    const owned = await requireOwnedPlaylist(req.params.id, req.user!.id, res);
    if (!owned || !db) {
      return;
    }

    const parsed = updatePlaylistInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error, "Thông tin cập nhật playlist không hợp lệ");
      return;
    }

    const updates: Partial<typeof playlists.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (parsed.data.name !== undefined) {
      updates.name = parsed.data.name;
    }
    if (parsed.data.description !== undefined) {
      updates.description =
        parsed.data.description && parsed.data.description.length > 0
          ? parsed.data.description
          : null;
    }

    const [updated] = await db
      .update(playlists)
      .set(updates)
      .where(and(eq(playlists.id, owned.id), eq(playlists.userId, req.user!.id)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: "Không tìm thấy playlist", code: "PLAYLIST_NOT_FOUND" });
      return;
    }

    const detail = await loadPlaylistDetail(updated.id, updated);
    if (!detail) {
      res.status(404).json({ error: "Không tìm thấy playlist", code: "PLAYLIST_NOT_FOUND" });
      return;
    }

    res.status(200).json(playlistResponseSchema.parse({ playlist: detail }));
  });

  router.delete("/:id", requireAuth, async (req, res) => {
    const owned = await requireOwnedPlaylist(req.params.id, req.user!.id, res);
    if (!owned || !db) {
      return;
    }

    await db
      .delete(playlists)
      .where(and(eq(playlists.id, owned.id), eq(playlists.userId, req.user!.id)));

    res.status(200).json(deletePlaylistResponseSchema.parse({ ok: true, id: owned.id }));
  });

  router.post("/:id/tracks", requireAuth, async (req, res) => {
    const owned = await requireOwnedPlaylist(req.params.id, req.user!.id, res);
    if (!owned || !db) {
      return;
    }

    const parsed = addPlaylistTrackInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error, "Mã bài hát không hợp lệ");
      return;
    }

    const [track] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.id, parsed.data.trackId))
      .limit(1);

    if (!track) {
      res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
      return;
    }

    if (track.sourceType === "upload" && track.uploadedBy !== req.user!.id) {
      res.status(403).json({
        error: "Bạn không có quyền thêm bài hát riêng tư này",
        code: "FORBIDDEN",
      });
      return;
    }

    const [existingEntry] = await db
      .select({ trackId: playlistTracks.trackId })
      .from(playlistTracks)
      .where(
        and(eq(playlistTracks.playlistId, owned.id), eq(playlistTracks.trackId, track.id))
      )
      .limit(1);

    if (existingEntry) {
      res.status(409).json({
        error: "Bài hát này đã có trong playlist",
        code: "DUPLICATE_PLAYLIST_TRACK",
      });
      return;
    }

    let updatedPlaylist: PlaylistRow | undefined;
    try {
      updatedPlaylist = await db.transaction(async (tx) => {
        const [maxRow] = await tx
          .select({
            maxPosition: sql<number>`coalesce(max(${playlistTracks.position}), -1)`,
          })
          .from(playlistTracks)
          .where(eq(playlistTracks.playlistId, owned.id));

        const nextPosition = Number(maxRow?.maxPosition ?? -1) + 1;

        await tx.insert(playlistTracks).values({
          playlistId: owned.id,
          trackId: track.id,
          position: nextPosition,
        });

        const [touched] = await tx
          .update(playlists)
          .set({ updatedAt: new Date() })
          .where(eq(playlists.id, owned.id))
          .returning();

        return touched;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        res.status(409).json({
          error: "Bài hát này đã có trong playlist",
          code: "DUPLICATE_PLAYLIST_TRACK",
        });
        return;
      }
      throw error;
    }

    if (
      cacheManager &&
      track.sourceType === "youtube" &&
      track.sourceId &&
      !(track.cacheStatus === "cached" && track.storageKey)
    ) {
      void cacheManager.triggerBackgroundCache(track.id);
    }

    const detail = await loadPlaylistDetail(owned.id, updatedPlaylist ?? owned);
    if (!detail) {
      res.status(404).json({ error: "Không tìm thấy playlist", code: "PLAYLIST_NOT_FOUND" });
      return;
    }

    res.status(201).json(playlistDetailResponseSchema.parse({ playlist: detail }));
  });

  router.delete("/:id/tracks/:trackId", requireAuth, async (req, res) => {
    const owned = await requireOwnedPlaylist(req.params.id, req.user!.id, res);
    if (!owned || !db) {
      return;
    }

    const parsedTrackId = uuidParamSchema.safeParse(req.params.trackId);
    if (!parsedTrackId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    const updatedPlaylist = await db.transaction(async (tx) => {
      const [deleted] = await tx
        .delete(playlistTracks)
        .where(
          and(
            eq(playlistTracks.playlistId, owned.id),
            eq(playlistTracks.trackId, parsedTrackId.data)
          )
        )
        .returning({ trackId: playlistTracks.trackId });

      if (!deleted) {
        return null;
      }

      await tx.execute(sql`
        WITH ranked AS (
          SELECT track_id, (ROW_NUMBER() OVER (ORDER BY position ASC) - 1)::int AS new_pos
          FROM playlist_tracks
          WHERE playlist_id = ${owned.id}::uuid
        )
        UPDATE playlist_tracks pt
        SET position = ranked.new_pos
        FROM ranked
        WHERE pt.playlist_id = ${owned.id}::uuid
          AND pt.track_id = ranked.track_id
          AND pt.position <> ranked.new_pos
      `);

      const [touched] = await tx
        .update(playlists)
        .set({ updatedAt: new Date() })
        .where(eq(playlists.id, owned.id))
        .returning();

      return touched ?? owned;
    });

    if (!updatedPlaylist) {
      res.status(404).json({
        error: "Bài hát không có trong playlist",
        code: "PLAYLIST_TRACK_NOT_FOUND",
      });
      return;
    }

    const detail = await loadPlaylistDetail(owned.id, updatedPlaylist);
    if (!detail) {
      res.status(404).json({ error: "Không tìm thấy playlist", code: "PLAYLIST_NOT_FOUND" });
      return;
    }

    res.status(200).json(playlistDetailResponseSchema.parse({ playlist: detail }));
  });

  router.patch("/:id/tracks/reorder", requireAuth, async (req, res) => {
    const owned = await requireOwnedPlaylist(req.params.id, req.user!.id, res);
    if (!owned || !db) {
      return;
    }

    const parsed = reorderPlaylistTracksInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error, "Danh sách thứ tự bài hát không hợp lệ");
      return;
    }

    const currentRows = await db
      .select({ trackId: playlistTracks.trackId })
      .from(playlistTracks)
      .where(eq(playlistTracks.playlistId, owned.id));

    const currentSet = new Set(currentRows.map((row) => row.trackId));
    const incomingIds = parsed.data.trackIds;
    const uniqueIncoming = new Set(incomingIds);

    const exactMatch =
      incomingIds.length === currentSet.size &&
      uniqueIncoming.size === currentSet.size &&
      incomingIds.every((id) => currentSet.has(id));

    if (!exactMatch) {
      res.status(400).json({
        error: "Danh sách bài hát sắp xếp không khớp với playlist hiện tại",
        code: "INVALID_REORDER_TRACKS",
      });
      return;
    }

    const updatedPlaylist = await db.transaction(async (tx) => {
      if (incomingIds.length > 0) {
        await tx.execute(sql`
          UPDATE playlist_tracks
          SET position = CASE track_id
            ${sql.join(
              incomingIds.map((id, idx) => sql`WHEN ${id}::uuid THEN ${idx}`),
              sql` `
            )}
            ELSE position
          END
          WHERE playlist_id = ${owned.id}::uuid
        `);
      }

      const [touched] = await tx
        .update(playlists)
        .set({ updatedAt: new Date() })
        .where(eq(playlists.id, owned.id))
        .returning();

      return touched ?? owned;
    });

    const detail = await loadPlaylistDetail(owned.id, updatedPlaylist);
    if (!detail) {
      res.status(404).json({ error: "Không tìm thấy playlist", code: "PLAYLIST_NOT_FOUND" });
      return;
    }

    res.status(200).json(playlistDetailResponseSchema.parse({ playlist: detail }));
  });

  return router;
}

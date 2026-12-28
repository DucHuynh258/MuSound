import {
  historyListResponseSchema,
  likesListResponseSchema,
  recordHistoryInputSchema,
  recordHistoryResponseSchema,
  recordTrackFeedbackInputSchema,
  recordTrackFeedbackResponseSchema,
  toggleLikeResponseSchema,
} from "@musound/shared";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { type Response, Router } from "express";
import { z } from "zod";
import { db } from "../db/index.js";
import { type TrackRow, likes, playHistory, tracks } from "../db/schema.js";
import { toPublicTrack } from "../lib/tracks.js";
import { requireAuth } from "../middleware/auth.js";
import type { CacheManager } from "../services/cacheManager.js";
import { applyTrackFeedback, clearTrackFeedback } from "../services/feedback.js";
import { recordPlayHistory } from "../services/history.js";

const trackIdParamSchema = z.string().uuid();
const HISTORY_LIMIT = 50;
const DEFAULT_HISTORY_PAGE_SIZE = 20;

async function findAccessibleTrack(
  trackId: string,
  userId: string,
  res: Response
): Promise<TrackRow | null> {
  if (!db) {
    res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
    return null;
  }

  const [track] = await db.select().from(tracks).where(eq(tracks.id, trackId)).limit(1);
  if (!track) {
    res.status(404).json({ error: "Không tìm thấy bài hát", code: "TRACK_NOT_FOUND" });
    return null;
  }

  if (track.sourceType === "upload" && track.uploadedBy !== userId) {
    res.status(403).json({
      error: "Bạn không có quyền truy cập bài hát này",
      code: "FORBIDDEN",
    });
    return null;
  }

  return track;
}

export interface LibraryRouterOptions {
  onUserActivity?: (userId: string) => void;
}

export function createLibraryRouter(
  cacheManager: CacheManager,
  options: LibraryRouterOptions = {}
): Router {
  const router = Router();

  router.get("/likes", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const userId = req.user!.id;
    const rows = await db
      .select({
        track: tracks,
      })
      .from(likes)
      .innerJoin(tracks, eq(likes.trackId, tracks.id))
      .where(
        and(
          eq(likes.userId, userId),
          or(eq(tracks.sourceType, "youtube"), eq(tracks.uploadedBy, userId))
        )
      )
      .orderBy(desc(likes.createdAt));

    const publicTracks = rows.map((row) => toPublicTrack(row.track));
    res.status(200).json(
      likesListResponseSchema.parse({
        tracks: publicTracks,
        likedTrackIds: publicTracks.map((t) => t.id),
      })
    );
  });

  router.post("/tracks/:id/like", requireAuth, async (req, res) => {
    const parsedId = trackIdParamSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    const userId = req.user!.id;
    const track = await findAccessibleTrack(parsedId.data, userId, res);
    if (!track || !db) {
      return;
    }

    await db
      .insert(likes)
      .values({ userId, trackId: track.id })
      .onConflictDoNothing();

    await clearTrackFeedback(userId, track.id);
    options.onUserActivity?.(userId);

    let responseTrack = toPublicTrack(track);
    let cacheTriggered = false;

    if (track.sourceType === "youtube" && track.sourceId && !responseTrack.isCached) {
      cacheTriggered = true;
      void cacheManager.triggerBackgroundCache(track.id);
      if (cacheManager.isCaching(track.id)) {
        responseTrack = {
          ...responseTrack,
          cacheStatus: "caching",
        };
      }
    }

    res.status(200).json(
      toggleLikeResponseSchema.parse({
        liked: true,
        trackId: track.id,
        track: responseTrack,
        cacheTriggered,
      })
    );
  });

  router.delete("/tracks/:id/like", requireAuth, async (req, res) => {
    const parsedId = trackIdParamSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: "Mã bài hát không hợp lệ", code: "INVALID_TRACK_ID" });
      return;
    }

    const userId = req.user!.id;
    const track = await findAccessibleTrack(parsedId.data, userId, res);
    if (!track || !db) {
      return;
    }

    await db
      .delete(likes)
      .where(and(eq(likes.userId, userId), eq(likes.trackId, track.id)));
    options.onUserActivity?.(userId);

    res.status(200).json(
      toggleLikeResponseSchema.parse({
        liked: false,
        trackId: track.id,
        track: toPublicTrack(track),
        cacheTriggered: false,
      })
    );
  });

  router.get("/history", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const userId = req.user!.id;
    const latestPlayedAt = sql<Date | string>`max(${playHistory.playedAt})`.as("latest_played_at");
    const hasPagination = req.query.page !== undefined || req.query.pageSize !== undefined;
    const visibilityFilter = and(
      eq(playHistory.userId, userId),
      or(eq(tracks.sourceType, "youtube"), eq(tracks.uploadedBy, userId))
    );

    if (hasPagination) {
      const rawPage = Number(Array.isArray(req.query.page) ? req.query.page[0] : req.query.page);
      const rawPageSize = Number(
        Array.isArray(req.query.pageSize) ? req.query.pageSize[0] : req.query.pageSize
      );
      const pageSize =
        Number.isFinite(rawPageSize) && rawPageSize > 0
          ? Math.min(HISTORY_LIMIT, Math.max(1, Math.floor(rawPageSize)))
          : DEFAULT_HISTORY_PAGE_SIZE;

      const [countRow] = await db
        .select({ total: sql<number>`count(distinct ${tracks.id})::int` })
        .from(playHistory)
        .innerJoin(tracks, eq(playHistory.trackId, tracks.id))
        .where(visibilityFilter);
      const total = countRow?.total ?? 0;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const requestedPage =
        Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
      const page = Math.min(requestedPage, totalPages);
      const offset = (page - 1) * pageSize;

      const rows = await db
        .select({
          track: tracks,
          playedAt: latestPlayedAt,
        })
        .from(playHistory)
        .innerJoin(tracks, eq(playHistory.trackId, tracks.id))
        .where(visibilityFilter)
        .groupBy(tracks.id)
        .orderBy(desc(latestPlayedAt))
        .limit(pageSize)
        .offset(offset);

      const entries = rows.map((row) => ({
        track: toPublicTrack(row.track),
        playedAt: new Date(row.playedAt).toISOString(),
      }));

      res.status(200).json(
        historyListResponseSchema.parse({
          tracks: entries.map((entry) => entry.track),
          entries,
          page,
          pageSize,
          total,
        })
      );
      return;
    }

    const rows = await db
      .select({
        track: tracks,
        playedAt: latestPlayedAt,
      })
      .from(playHistory)
      .innerJoin(tracks, eq(playHistory.trackId, tracks.id))
      .where(visibilityFilter)
      .groupBy(tracks.id)
      .orderBy(desc(latestPlayedAt))
      .limit(HISTORY_LIMIT);

    const entries = rows.map((row) => ({
      track: toPublicTrack(row.track),
      playedAt: new Date(row.playedAt).toISOString(),
    }));

    res.status(200).json(
      historyListResponseSchema.parse({
        tracks: entries.map((entry) => entry.track),
        entries,
      })
    );
  });

  router.post("/history", requireAuth, async (req, res) => {
    const parsed = recordHistoryInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const flattened = parsed.error.flatten();
      const firstErr =
        Object.values(flattened.fieldErrors).flat().find(Boolean) ?? "Mã bài hát không hợp lệ";
      res.status(400).json({
        error: firstErr,
        code: "VALIDATION_ERROR",
        fieldErrors: flattened.fieldErrors,
      });
      return;
    }

    const userId = req.user!.id;
    const track = await findAccessibleTrack(parsed.data.trackId, userId, res);
    if (!track) {
      return;
    }

    const recorded = await recordPlayHistory(userId, track.id);
    options.onUserActivity?.(userId);
    res.status(201).json(
      recordHistoryResponseSchema.parse({
        recorded: true,
        trackId: track.id,
        playedAt: (recorded?.playedAt ?? new Date()).toISOString(),
      })
    );
  });

  router.post("/library/feedback", requireAuth, async (req, res) => {
    const parsed = recordTrackFeedbackInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const flattened = parsed.error.flatten();
      const firstErr =
        Object.values(flattened.fieldErrors).flat().find(Boolean) ??
        "Dữ liệu phản hồi không hợp lệ";
      res.status(400).json({
        error: firstErr,
        code: "VALIDATION_ERROR",
        fieldErrors: flattened.fieldErrors,
      });
      return;
    }

    const userId = req.user!.id;
    const track = await findAccessibleTrack(parsed.data.trackId, userId, res);
    if (!track) {
      return;
    }

    const result = await applyTrackFeedback(userId, track.id, parsed.data.event);
    options.onUserActivity?.(userId);
    res.status(200).json(recordTrackFeedbackResponseSchema.parse(result));
  });

  return router;
}

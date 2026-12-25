import {
  discoveryModeSchema,
  homeFeedResponseSchema,
  relatedTracksResponseSchema,
} from "@musound/shared";
import { inArray } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db/index.js";
import { type TrackRow, tracks } from "../db/schema.js";
import { toPublicTrack } from "../lib/tracks.js";
import { requireAuth } from "../middleware/auth.js";
import {
  DEFAULT_COMMUNITY_TRENDING_LIMIT,
  getCommunityTrending,
} from "../services/communityTrending.js";
import type { MusicProvider } from "../services/music.js";
import { getUserPreferences } from "../services/preferences.js";
import {
  DEFAULT_RECOMMENDATION_LIMIT,
  MAX_RECOMMENDATION_LIMIT,
  MAX_RECOMMENDATION_SEEDS,
  getRecommendations,
} from "../services/recommendations.js";

const uuidSchema = z.string().uuid();

function parseUuidList(raw: unknown): string[] {
  if (!raw) {
    return [];
  }
  const tokens = (Array.isArray(raw) ? raw : [raw]).flatMap((item) =>
    typeof item === "string" ? item.split(",") : []
  );
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const token of tokens) {
    const trimmed = token.trim();
    if (trimmed && !seen.has(trimmed) && uuidSchema.safeParse(trimmed).success) {
      seen.add(trimmed);
      ids.push(trimmed);
    }
  }
  return ids;
}

function parseLimit(raw: unknown, fallback = DEFAULT_RECOMMENDATION_LIMIT): number {
  const first = Array.isArray(raw) ? raw[0] : raw;
  const num = Number(first);
  if (!Number.isFinite(num) || num <= 0) {
    return fallback;
  }
  return Math.min(MAX_RECOMMENDATION_LIMIT, Math.max(1, Math.floor(num)));
}

export function createRecommendationsRouter(musicProvider: MusicProvider): Router {
  const router = Router();

  router.get("/home", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const userId = req.user!.id;
    const limit = parseLimit(req.query.limit, DEFAULT_COMMUNITY_TRENDING_LIMIT);
    const [prefs, community] = await Promise.all([
      getUserPreferences(userId),
      getCommunityTrending({ userId, limit }),
    ]);

    const communityShelf =
      community.entries.length > 0
        ? {
            title: "Đang thịnh hành trên MuSound",
            subtitle:
              community.window === "30d"
                ? "Được nghe và yêu thích nhiều trong 30 ngày qua"
                : "Những bài hát được cộng đồng MuSound yêu thích",
            tracks: community.entries.map((entry) => toPublicTrack(entry.track)),
          }
        : null;

    res.status(200).json(
      homeFeedResponseSchema.parse({
        stage: "cold",
        activityScore: 0,
        onboardingStatus: prefs.onboardingStatus,
        primaryShelf: {
          title: "",
          tracks: [],
        },
        genreShelves: [],
        communityShelf,
        regionalShelf: null,
        moods: [],
      })
    );
  });

  router.get("/", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const seedIds = parseUuidList(req.query.seeds).slice(0, MAX_RECOMMENDATION_SEEDS);
    if (seedIds.length === 0) {
      res.status(400).json({ error: "Thiếu danh sách seed hợp lệ", code: "INVALID_SEEDS" });
      return;
    }

    const userId = req.user!.id;
    const rows = await db.select().from(tracks).where(inArray(tracks.id, seedIds));
    const rowById = new Map<string, TrackRow>();
    for (const row of rows) {
      if (row.sourceType === "upload" && row.uploadedBy !== userId) {
        continue;
      }
      rowById.set(row.id, row);
    }

    const orderedSeeds = seedIds
      .map((id) => rowById.get(id))
      .filter((row): row is TrackRow => Boolean(row));

    if (orderedSeeds.length === 0) {
      res.status(404).json({ error: "Không tìm thấy bài hát seed", code: "TRACK_NOT_FOUND" });
      return;
    }

    const excludeIds = parseUuidList(req.query.exclude);
    const limit = parseLimit(req.query.limit);
    const radio = req.query.radio === "1" || req.query.radio === "true";

    const rawMode = typeof req.query.mode === "string" ? req.query.mode.trim() : "";
    const parsedMode = rawMode ? discoveryModeSchema.safeParse(rawMode) : null;
    const mode =
      parsedMode && parsedMode.success
        ? parsedMode.data
        : (await getUserPreferences(userId)).discoveryMode;

    const result = await getRecommendations({
      database: db,
      musicProvider,
      userId,
      seedTracks: radio ? orderedSeeds.slice(0, 1) : orderedSeeds,
      excludeIds,
      limit,
      mode,
      radio,
    });

    res.status(200).json(
      relatedTracksResponseSchema.parse({
        seedTrackId: result.seedTrackId,
        source: result.source,
        mode: result.mode,
        tracks: result.tracks.map(toPublicTrack),
        reasonSeedByTrackId: result.reasonSeedByTrackId,
        reasonByTrackId: result.reasonByTrackId,
      })
    );
  });

  return router;
}

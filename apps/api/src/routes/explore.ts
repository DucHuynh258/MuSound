import {
  type ExploreRegion,
  STREAM_UNAVAILABLE,
  exploreMoodResponseSchema,
  exploreOverviewResponseSchema,
  exploreRegionSchema,
  externalCollectionDetailResponseSchema,
  externalCollectionKindSchema,
  homeAlbumsResponseSchema,
} from "@musound/shared";
import { desc, eq } from "drizzle-orm";
import { Router } from "express";
import { db } from "../db/index.js";
import { likes, playHistory, tracks } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { type MusicProvider, StreamUnavailableError } from "../services/music.js";
import { getUserPreferences } from "../services/preferences.js";
import type { UserFeedCache } from "../services/userFeedCache.js";

async function resolveRegion(rawRegion: unknown, userId: string): Promise<ExploreRegion> {
  if (typeof rawRegion === "string" && rawRegion.trim()) {
    const parsed = exploreRegionSchema.safeParse(rawRegion.trim().toUpperCase());
    if (parsed.success) {
      return parsed.data;
    }
  }
  const prefs = await getUserPreferences(userId);
  return prefs.exploreRegion;
}

export function createExploreRouter(
  musicProvider: MusicProvider,
  userFeedCache?: UserFeedCache
): Router {
  const router = Router();

  router.get("/", requireAuth, async (req, res) => {
    const region = await resolveRegion(req.query.region, req.user!.id);

    if (typeof musicProvider.getExploreOverview !== "function") {
      res.status(200).json(
        exploreOverviewResponseSchema.parse({
          region,
          moods: [],
          shelves: [],
        })
      );
      return;
    }

    try {
      const overview = await musicProvider.getExploreOverview(region);
      res.status(200).json(exploreOverviewResponseSchema.parse(overview));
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
  });

  router.get("/mood", requireAuth, async (req, res) => {
    const params = typeof req.query.params === "string" ? req.query.params.trim() : "";
    if (!params) {
      res.status(400).json({
        error: "Thiếu tham số danh mục tâm trạng/thể loại",
        code: "VALIDATION_ERROR",
      });
      return;
    }

    const region = await resolveRegion(req.query.region, req.user!.id);

    if (typeof musicProvider.getMoodCategory !== "function") {
      res.status(200).json(
        exploreMoodResponseSchema.parse({
          region,
          params,
          title: "",
          shelves: [],
        })
      );
      return;
    }

    try {
      const moodData = await musicProvider.getMoodCategory(params, region);
      res.status(200).json(exploreMoodResponseSchema.parse(moodData));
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
  });

  router.get("/home-albums", requireAuth, async (req, res) => {
    if (!db || typeof musicProvider.getAlbumsForArtists !== "function") {
      res.status(200).json(homeAlbumsResponseSchema.parse({ albums: [] }));
      return;
    }

    const userId = req.user!.id;
    const cachedAlbums = userFeedCache?.getHomeAlbums(userId);
    if (cachedAlbums) {
      res.status(200).json(homeAlbumsResponseSchema.parse({ albums: cachedAlbums }));
      return;
    }

    const [recentRows, likedRows, prefs] = await Promise.all([
      db
        .select({
          sourceType: tracks.sourceType,
          sourceId: tracks.sourceId,
          artist: tracks.artist,
        })
        .from(playHistory)
        .innerJoin(tracks, eq(playHistory.trackId, tracks.id))
        .where(eq(playHistory.userId, userId))
        .orderBy(desc(playHistory.playedAt))
        .limit(20),
      db
        .select({
          sourceType: tracks.sourceType,
          sourceId: tracks.sourceId,
          artist: tracks.artist,
        })
        .from(likes)
        .innerJoin(tracks, eq(likes.trackId, tracks.id))
        .where(eq(likes.userId, userId))
        .orderBy(desc(likes.createdAt))
        .limit(20),
      getUserPreferences(userId),
    ]);

    const seedSourceIds: string[] = [];
    const seenSeeds = new Set<string>();
    const artistNames: string[] = [];
    const seenArtists = new Set<string>();
    const artistIds: string[] = [];
    const seenArtistIds = new Set<string>();

    for (const row of [...likedRows, ...recentRows]) {
      if (row.sourceType === "youtube" && row.sourceId && !seenSeeds.has(row.sourceId)) {
        seenSeeds.add(row.sourceId);
        if (seedSourceIds.length < 3) {
          seedSourceIds.push(row.sourceId);
        }
      }
      const cleanArtist = row.artist.trim();
      const artistKey = cleanArtist.toLowerCase();
      if (
        cleanArtist &&
        artistKey !== "youtube" &&
        artistKey !== "youtube music" &&
        !seenArtists.has(artistKey)
      ) {
        seenArtists.add(artistKey);
        if (artistNames.length < 4) {
          artistNames.push(cleanArtist);
        }
      }
    }

    for (const artist of prefs.tasteArtists) {
      const cleanId = artist.id.trim();
      if (cleanId.startsWith("UC") && !seenArtistIds.has(cleanId) && artistIds.length < 4) {
        seenArtistIds.add(cleanId);
        artistIds.push(cleanId);
      }
      const cleanName = artist.name.trim();
      const artistKey = cleanName.toLowerCase();
      if (
        cleanName &&
        artistKey !== "youtube" &&
        artistKey !== "youtube music" &&
        !seenArtists.has(artistKey) &&
        artistNames.length < 4
      ) {
        seenArtists.add(artistKey);
        artistNames.push(cleanName);
      }
    }

    if (seedSourceIds.length === 0 && artistNames.length === 0 && artistIds.length === 0) {
      res.status(200).json(homeAlbumsResponseSchema.parse({ albums: [] }));
      return;
    }

    const albums =
      artistIds.length > 0
        ? await musicProvider.getAlbumsForArtists(seedSourceIds, artistNames, artistIds)
        : await musicProvider.getAlbumsForArtists(seedSourceIds, artistNames);
    userFeedCache?.setHomeAlbums(userId, albums);
    res.status(200).json(homeAlbumsResponseSchema.parse({ albums }));
  });

  router.get("/collections/:kind/:id", requireAuth, async (req, res) => {
    const parsedKind = externalCollectionKindSchema.safeParse(req.params.kind);
    if (!parsedKind.success) {
      res.status(400).json({
        error: "Loại bộ sưu tập không hợp lệ (chỉ hỗ trợ album hoặc playlist)",
        code: "INVALID_COLLECTION_KIND",
      });
      return;
    }

    const rawId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!rawId || rawId.length > 200) {
      res.status(400).json({
        error: "Mã bộ sưu tập không hợp lệ",
        code: "INVALID_COLLECTION_ID",
      });
      return;
    }

    if (typeof musicProvider.getCollectionDetail !== "function") {
      res.status(503).json({
        error: "Nguồn dữ liệu YouTube Music chưa sẵn sàng",
        code: STREAM_UNAVAILABLE,
      });
      return;
    }

    try {
      const collection = await musicProvider.getCollectionDetail(parsedKind.data, rawId);
      res.status(200).json(externalCollectionDetailResponseSchema.parse({ collection }));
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
  });

  return router;
}

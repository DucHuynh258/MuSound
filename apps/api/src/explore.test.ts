import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  type ExploreMoodResponse,
  type ExploreOverviewResponse,
  type ExploreRegion,
  type ExternalCollectionDetail,
  type ExternalCollectionKind,
  type SearchCollectionCandidate,
  exploreMoodResponseSchema,
  exploreOverviewResponseSchema,
  externalCollectionDetailResponseSchema,
  homeAlbumsResponseSchema,
  importYouTubePlaylistResponseSchema,
} from "@musound/shared";
import { count, eq, inArray } from "drizzle-orm";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { likes, playHistory, playlists, tracks, users } from "./db/schema.js";
import type { MusicProvider } from "./services/music.js";
import type { StorageProvider, StorageStreamResult } from "./services/storage.js";

class StubStorage implements StorageProvider {
  readonly mode = "local" as const;
  async putObject() {}
  async exists() {
    return false;
  }
  async deleteObject() {}
  async getSignedReadUrl() {
    return null;
  }
  async statObject() {
    return null;
  }
  async openReadStream(): Promise<StorageStreamResult> {
    return {
      stream: Readable.from([]),
      contentLength: 0,
      totalSize: 0,
      start: 0,
      end: 0,
      isRange: false,
      contentType: "audio/mpeg",
    };
  }
}

function createMockExploreMusic(tag: string) {
  const getExploreOverview = vi.fn(
    async (region: ExploreRegion = "VN"): Promise<ExploreOverviewResponse> => ({
      region,
      moods: [
        { id: "mood-chill-0", title: "Thư giãn", params: "ggMPOg1uX1JOQWZFeDByc2Jm", section: "mood", color: "#1d4ed8" },
        { id: "genre-pop-1", title: "V-Pop", params: "ggMPOg1uX1JOQWZFeDByc3Bn", section: "genre", color: "#be123c" },
      ],
      shelves: [
        {
          id: `trending-${region}`,
          title: `Thịnh hành ${region}`,
          items: [
            {
              kind: "track",
              track: {
                sourceId: `tr-${region}-${tag}`,
                title: `Top Hit ${region}`,
                artist: "Artist Top",
                durationSec: 205,
                thumbnailUrl: null,
                webpageUrl: `https://www.youtube.com/watch?v=tr-${region}-${tag}`,
              },
            },
          ],
        },
      ],
    })
  );

  const getMoodCategory = vi.fn(
    async (params: string, region: ExploreRegion = "VN"): Promise<ExploreMoodResponse> => ({
      region,
      params,
      title: "Thư giãn",
      shelves: [
        {
          id: `mood-shelf-${region}`,
          title: "Giai điệu nhẹ nhàng",
          items: [
            {
              kind: "collection",
              collection: {
                kind: "playlist",
                id: `PL-mood-${tag}`,
                title: "Chill Vibes",
                subtitle: "YouTube Music",
                thumbnailUrl: null,
              },
            },
          ],
        },
      ],
    })
  );

  const getCollectionDetail = vi.fn(
    async (kind: ExternalCollectionKind, id: string): Promise<ExternalCollectionDetail> => ({
      kind,
      id,
      title: kind === "album" ? `Album ${tag}` : `Playlist ${tag}`,
      subtitle: "Nghệ sĩ Demo",
      description: "Mô tả demo",
      thumbnailUrl: "https://img.test/cover.jpg",
      year: "2026",
      trackCount: 2,
      tracks: [
        {
          sourceId: `col-t1-${tag}`,
          title: `Track 1 ${tag}`,
          artist: "Nghệ sĩ Demo",
          durationSec: 200,
          thumbnailUrl: "https://img.test/t1.jpg",
          webpageUrl: `https://www.youtube.com/watch?v=col-t1-${tag}`,
        },
        {
          sourceId: `col-t2-${tag}`,
          title: `Track 2 ${tag}`,
          artist: "Nghệ sĩ Demo",
          durationSec: 215,
          thumbnailUrl: "https://img.test/t2.jpg",
          webpageUrl: `https://www.youtube.com/watch?v=col-t2-${tag}`,
        },
      ],
    })
  );

  const getAlbumsForArtists = vi.fn(
    async (
      _seedSourceIds: readonly string[],
      artistNames: readonly string[],
      artistIds?: readonly string[]
    ): Promise<SearchCollectionCandidate[]> => [
      ...(artistIds ?? []).map((id, i) => ({
        kind: "album" as const,
        id: `MPREb_id_${i}_${tag}`,
        title: `Album by ID ${id}`,
        subtitle: artistNames[i] ?? id,
        thumbnailUrl: null,
        year: "2026",
      })),
      ...artistNames.map((name, i) => ({
        kind: "album" as const,
        id: `MPREb_home_${i}_${tag}`,
        title: `Album of ${name}`,
        subtitle: name,
        thumbnailUrl: null,
        year: "2026",
      })),
    ]
  );

  const provider: MusicProvider = {
    search: async () => [],
    resolveUrl: async () => ({
      sourceId: "stub",
      title: "Stub",
      artist: "Artist",
      durationSec: 180,
      thumbnailUrl: null,
      webpageUrl: "https://www.youtube.com/watch?v=stub",
    }),
    resolvePlaylist: async () => ({
      playlistId: "PL",
      title: "PL",
      description: null,
      entries: [],
      truncated: false,
    }),
    getRelated: async () => [],
    getExploreOverview,
    getMoodCategory,
    getCollectionDetail,
    getAlbumsForArtists,
    getDirectStreamUrl: async () => ({ url: "https://cdn.example.test/a.m4a", contentType: "audio/mp4" }),
    openStreamProxy: async () => ({ stream: Readable.from([]), contentType: "audio/mp4", contentLength: 0 }),
    downloadLightweightAudio: async () => ({ mimeType: "audio/mp4", fileSizeBytes: 0 }),
  };

  return { provider, getExploreOverview, getMoodCategory, getCollectionDetail, getAlbumsForArtists };
}

describe.skipIf(!db)("explore routes and import-collection", () => {
  const createdEmails: string[] = [];
  const createdSourceIds: string[] = [];
  const createdPlaylistIds: string[] = [];

  afterEach(async () => {
    if (!db) {
      return;
    }
    if (createdPlaylistIds.length > 0) {
      await db.delete(playlists).where(inArray(playlists.id, createdPlaylistIds));
      createdPlaylistIds.length = 0;
    }
    if (createdSourceIds.length > 0) {
      await db.delete(tracks).where(inArray(tracks.sourceId, createdSourceIds));
      createdSourceIds.length = 0;
    }
    if (createdEmails.length > 0) {
      await db.delete(users).where(inArray(users.email, createdEmails));
      createdEmails.length = 0;
    }
  });

  async function registerUser(app: ReturnType<typeof createApp>, tag: string) {
    const agent = request.agent(app);
    const email = `explore-${tag}-${randomUUID().slice(0, 6)}@example.com`;
    createdEmails.push(email);
    const res = await agent.post("/api/auth/register").send({
      email,
      password: "password123",
      displayName: "Explorer",
    });
    expect(res.status).toBe(201);
    return { agent, userId: res.body.user.id as string };
  }

  it("supports overview, mood filtering, regional defaults, home-albums, preview without DB writes, and import-collection", async () => {
    const tag = randomUUID().slice(0, 8);
    createdSourceIds.push(`col-t1-${tag}`, `col-t2-${tag}`, `seed-home-${tag}`);
    const mock = createMockExploreMusic(tag);
    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const { agent, userId } = await registerUser(app, tag);

    // Update user region preference to KR
    await agent.patch("/api/preferences").send({ exploreRegion: "KR" });

    // GET /api/explore defaults to persisted exploreRegion (KR)
    const overviewRes = await agent.get("/api/explore");
    expect(overviewRes.status).toBe(200);
    const overview = exploreOverviewResponseSchema.parse(overviewRes.body);
    expect(overview.region).toBe("KR");
    expect(overview.moods).toHaveLength(2);
    expect(mock.getExploreOverview).toHaveBeenCalledWith("KR");

    // GET /api/explore/mood validates params
    const badMood = await agent.get("/api/explore/mood");
    expect(badMood.status).toBe(400);

    const moodRes = await agent.get("/api/explore/mood").query({ params: "ggMPOg1u", region: "JP" });
    expect(moodRes.status).toBe(200);
    const mood = exploreMoodResponseSchema.parse(moodRes.body);
    expect(mood.region).toBe("JP");
    expect(mood.shelves).toHaveLength(1);

    // Preview collection MUST NOT insert rows into tracks table
    const [beforeCount] = await db!.select({ value: count() }).from(tracks);
    const previewRes = await agent.get(`/api/explore/collections/album/MPREb_test_${tag}`);
    expect(previewRes.status).toBe(200);
    const preview = externalCollectionDetailResponseSchema.parse(previewRes.body);
    expect(preview.collection.tracks).toHaveLength(2);
    const [afterCount] = await db!.select({ value: count() }).from(tracks);
    expect(Number(afterCount?.value)).toBe(Number(beforeCount?.value));

    // Invalid collection kind returns 400
    const badKind = await agent.get("/api/explore/collections/podcast/abc");
    expect(badKind.status).toBe(400);

    // Import collection saves as personal playlist and persists tracks
    const importRes = await agent.post("/api/playlists/import-collection").send({
      kind: "album",
      id: `MPREb_test_${tag}`,
    });
    expect(importRes.status).toBe(201);
    const imported = importYouTubePlaylistResponseSchema.parse(importRes.body);
    createdPlaylistIds.push(imported.playlist.id);
    expect(imported.importedCount).toBe(2);
    expect(imported.playlist.name).toBe(`Album ${tag}`);

    // GET /api/explore/home-albums uses user's liked/history artists
    const [seedTrack] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `seed-home-${tag}`,
        title: `Home Seed ${tag}`,
        artist: "Wren Evans",
        durationSec: 200,
        cacheStatus: "none",
      })
      .returning();
    await db!.insert(likes).values({ userId, trackId: seedTrack.id });
    await db!.insert(playHistory).values({ userId, trackId: seedTrack.id });

    const homeRes = await agent.get("/api/explore/home-albums");
    expect(homeRes.status).toBe(200);
    const home = homeAlbumsResponseSchema.parse(homeRes.body);
    expect(home.albums.length).toBeGreaterThanOrEqual(1);
    expect(home.albums[0]?.subtitle).toBe("Wren Evans");
  });

  it("home-albums includes onboarding tasteArtists (UC channel IDs and names) when user has 0 history and 0 likes", async () => {
    const tag = randomUUID().slice(0, 8);
    const mock = createMockExploreMusic(tag);
    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const { agent } = await registerUser(app, `taste-${tag}`);

    const onboardRes = await agent.post("/api/onboarding/complete").send({
      exploreRegion: "VN",
      tasteArtists: [
        { id: "UC_sontung_123", name: "Sơn Tùng M-TP", thumbnailUrl: null },
        { id: "fallback:vn:den", name: "Đen", thumbnailUrl: null },
      ],
      tasteGenres: [],
    });
    expect(onboardRes.status).toBe(200);

    const homeRes = await agent.get("/api/explore/home-albums");
    expect(homeRes.status).toBe(200);
    const home = homeAlbumsResponseSchema.parse(homeRes.body);
    expect(home.albums.length).toBeGreaterThanOrEqual(2);
    expect(mock.getAlbumsForArtists).toHaveBeenCalledWith(
      [],
      ["Sơn Tùng M-TP", "Đen"],
      ["UC_sontung_123"]
    );
    expect(home.albums[0]?.id).toBe(`MPREb_id_0_${tag}`);
  });
});

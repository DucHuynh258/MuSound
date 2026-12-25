import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  type ExploreMoodResponse,
  type ExploreOverviewResponse,
  type ExploreRegion,
  type MoodGenreItem,
  type SearchCandidate,
  type SearchCollectionCandidate,
  homeAlbumsResponseSchema,
  homeFeedResponseSchema,
  recordHistoryResponseSchema,
  relatedTracksResponseSchema,
  userPreferencesResponseSchema,
} from "@musound/shared";
import { inArray } from "drizzle-orm";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { likes, playHistory, trackFeedback, tracks, users } from "./db/schema.js";
import { clearCommunityTrendingCache } from "./services/communityTrending.js";
import { clearHomeFeedRotationCache } from "./services/homeFeed.js";
import type { MusicProvider } from "./services/music.js";
import type { StorageProvider, StorageStreamResult } from "./services/storage.js";
import type { ArtistProfile, DiscoveryPool } from "./services/ytMusicMetadata.js";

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

function makeCandidate(
  sourceId: string,
  title: string,
  artist: string,
  durationSec = 210
): SearchCandidate {
  return {
    sourceId,
    title,
    artist,
    durationSec,
    thumbnailUrl: `https://img.test/${sourceId}.jpg`,
    webpageUrl: `https://www.youtube.com/watch?v=${sourceId}`,
  };
}

function createFakeE2EMusic(config: {
  profiles?: Record<string, ArtistProfile>;
  pools?: Record<string, DiscoveryPool>;
  moods?: Record<string, ExploreMoodResponse>;
  overviewByRegion?: Partial<Record<ExploreRegion, ExploreOverviewResponse>>;
  albumsByArtistId?: Record<string, SearchCollectionCandidate[]>;
}) {
  const getArtistProfile = vi.fn(
    async (
      artistId: string,
      _options?: { artistName?: string; region?: ExploreRegion }
    ): Promise<ArtistProfile> => config.profiles?.[artistId] ?? { topTracks: [], albums: [] }
  );

  const getDiscoveryPool = vi.fn(async (sourceId: string): Promise<DiscoveryPool> => {
    return (
      config.pools?.[sourceId] ?? {
        relatedSongs: [],
        upNextSongs: [],
        similarArtists: [],
        similarArtistTracks: [],
        sameArtistTracks: [],
        relatedAlbums: [],
        metaBySourceId: {},
      }
    );
  });

  const getMoodCategory = vi.fn(
    async (params: string, region: ExploreRegion = "VN"): Promise<ExploreMoodResponse> =>
      config.moods?.[params] ?? { region, params, title: params, shelves: [] }
  );

  const getExploreOverview = vi.fn(
    async (region: ExploreRegion = "VN"): Promise<ExploreOverviewResponse> =>
      config.overviewByRegion?.[region] ?? { region, moods: [], shelves: [] }
  );

  const getAlbumsForArtists = vi.fn(
    async (
      _seedSourceIds: readonly string[],
      artistNames: readonly string[],
      artistIds?: readonly string[]
    ): Promise<SearchCollectionCandidate[]> => {
      const fromIds = (artistIds ?? []).flatMap((id) => config.albumsByArtistId?.[id] ?? []);
      if (fromIds.length > 0) {
        return fromIds;
      }
      return artistNames.map((name, idx) => ({
        kind: "album" as const,
        id: `MPREb_fallback_${idx}`,
        title: `Album of ${name}`,
        subtitle: name,
        thumbnailUrl: null,
        year: "2026",
      }));
    }
  );

  const provider: MusicProvider = {
    search: async () => [],
    resolveUrl: async () => makeCandidate("stub", "Stub", "Stub"),
    resolvePlaylist: async () => ({
      playlistId: "PL",
      title: "PL",
      description: null,
      entries: [],
      truncated: false,
    }),
    getRelated: async () => [],
    getArtistProfile,
    getDiscoveryPool,
    getMoodCategory,
    getExploreOverview,
    getAlbumsForArtists,
    getDirectStreamUrl: async () => ({
      url: "https://cdn.example.test/a.m4a",
      contentType: "audio/mp4",
    }),
    openStreamProxy: async () => ({
      stream: Readable.from([]),
      contentType: "audio/mp4",
      contentLength: 0,
    }),
    downloadLightweightAudio: async () => ({ mimeType: "audio/mp4", fileSizeBytes: 0 }),
  };

  return { provider, getArtistProfile, getAlbumsForArtists };
}

describe.skipIf(!db)("onboarding & cold-start end-to-end journeys", () => {
  const createdEmails: string[] = [];
  const createdSourceIds: string[] = [];
  const createdTrackIds: string[] = [];

  beforeEach(() => {
    clearCommunityTrendingCache();
    clearHomeFeedRotationCache();
  });

  afterEach(async () => {
    clearCommunityTrendingCache();
    clearHomeFeedRotationCache();
    if (!db) {
      return;
    }
    if (createdSourceIds.length > 0) {
      const found = await db
        .select({ id: tracks.id })
        .from(tracks)
        .where(inArray(tracks.sourceId, createdSourceIds));
      for (const row of found) {
        createdTrackIds.push(row.id);
      }
      createdSourceIds.length = 0;
    }
    if (createdTrackIds.length > 0) {
      const uniqueIds = Array.from(new Set(createdTrackIds));
      await db.delete(trackFeedback).where(inArray(trackFeedback.trackId, uniqueIds));
      await db.delete(playHistory).where(inArray(playHistory.trackId, uniqueIds));
      await db.delete(likes).where(inArray(likes.trackId, uniqueIds));
      await db.delete(tracks).where(inArray(tracks.id, uniqueIds));
      createdTrackIds.length = 0;
    }
    if (createdEmails.length > 0) {
      await db.delete(users).where(inArray(users.email, createdEmails));
      createdEmails.length = 0;
    }
  });

  async function registerUser(app: ReturnType<typeof createApp>, tag: string) {
    const email = `e2e-onb-${tag}-${randomUUID().slice(0, 8)}@example.test`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/register").send({
      email,
      password: "Password123!",
      displayName: `E2E ${tag}`,
    });
    expect(res.status).toBe(201);
    return { agent, userId: res.body.user.id as string };
  }

  async function seedCommunityTrack(
    sourceId: string,
    title: string,
    artist: string,
    boosterIds: string[]
  ) {
    createdSourceIds.push(sourceId);
    const [row] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId,
        title,
        artist,
        durationSec: 210,
        cacheStatus: "none",
      })
      .returning();
    createdTrackIds.push(row!.id);
    const now = new Date();
    await db!.insert(likes).values(
      boosterIds.map((userId) => ({ userId, trackId: row!.id, createdAt: now }))
    );
    return row!;
  }

  it("journey 1: completes onboarding and loads primary shelf, genre shelves, community shelf, and artist albums", async () => {
    const tag = randomUUID().slice(0, 8);
    const a1 = `e2e-j1-a1-${tag}`;
    const a2 = `e2e-j1-a2-${tag}`;
    const g1 = `e2e-j1-g1-${tag}`;
    const g2 = `e2e-j1-g2-${tag}`;
    const commSid = `e2e-j1-comm-${tag}`;
    createdSourceIds.push(a1, a2, g1, g2);

    const mock = createFakeE2EMusic({
      profiles: {
        UC_j1_a: {
          topTracks: [
            makeCandidate(a1, `Giai Điệu Một ${tag}`, "Nghệ Sĩ Một"),
            makeCandidate(a2, `Giai Điệu Hai ${tag}`, "Nghệ Sĩ Một"),
          ],
          albums: [],
        },
      },
      moods: {
        "p-vpop": {
          region: "VN",
          params: "p-vpop",
          title: "V-Pop",
          shelves: [
            {
              id: "s-vpop",
              title: "Tuyển chọn V-Pop",
              items: [{ kind: "track", track: makeCandidate(g1, `Pop Song ${tag}`, "Ca Sĩ Pop") }],
            },
          ],
        },
        "p-indie": {
          region: "VN",
          params: "p-indie",
          title: "Indie",
          shelves: [
            {
              id: "s-indie",
              title: "Tuyển chọn Indie",
              items: [{ kind: "track", track: makeCandidate(g2, `Indie Song ${tag}`, "Ban Indie") }],
            },
          ],
        },
      },
      albumsByArtistId: {
        UC_j1_a: [
          {
            kind: "album",
            id: `MPREb_j1_${tag}`,
            title: `Album Đầu Tay ${tag}`,
            subtitle: "Nghệ Sĩ Một",
            thumbnailUrl: "https://img.test/album.jpg",
            year: "2026",
          },
        ],
      },
    });

    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const b1 = await registerUser(app, `j1-b1-${tag}`);
    const b2 = await registerUser(app, `j1-b2-${tag}`);
    const b3 = await registerUser(app, `j1-b3-${tag}`);
    const user = await registerUser(app, `j1-u-${tag}`);

    await seedCommunityTrack(
      commSid,
      `Cộng Đồng Hot ${tag}`,
      "Nghệ Sĩ Cộng Đồng",
      [b1.userId, b2.userId, b3.userId]
    );

    const completeRes = await user.agent.post("/api/onboarding/complete").send({
      exploreRegion: "VN",
      tasteArtists: [{ id: "UC_j1_a", name: "Nghệ Sĩ Một", thumbnailUrl: null }],
      tasteGenres: [
        { id: "g-vpop", title: "V-Pop", params: "p-vpop" },
        { id: "g-indie", title: "Indie", params: "p-indie" },
      ],
    });
    expect(completeRes.status).toBe(200);
    const prefs = userPreferencesResponseSchema.parse(completeRes.body);
    expect(prefs.preferences.onboardingStatus).toBe("completed");

    const homeRes = await user.agent.get("/api/recommendations/home?limit=20");
    expect(homeRes.status).toBe(200);
    const feed = homeFeedResponseSchema.parse(homeRes.body);
    expect(feed.stage).toBe("cold");
    expect(feed.onboardingStatus).toBe("completed");
    expect(feed.primaryShelf.title).toBe("Dành cho gu nhạc của bạn");
    expect(feed.primaryShelf.tracks.map((t) => t.sourceId)).toEqual(
      expect.arrayContaining([a1, a2, g1, g2])
    );
    expect(feed.genreShelves).toHaveLength(2);
    expect(feed.communityShelf).not.toBeNull();
    expect(feed.communityShelf!.tracks.map((t) => t.sourceId)).toContain(commSid);

    const albumsRes = await user.agent.get("/api/explore/home-albums");
    expect(albumsRes.status).toBe(200);
    const albums = homeAlbumsResponseSchema.parse(albumsRes.body);
    expect(albums.albums.map((album) => album.id)).toContain(`MPREb_j1_${tag}`);
    expect(mock.getAlbumsForArtists).toHaveBeenCalledWith([], ["Nghệ Sĩ Một"], ["UC_j1_a"]);
  });

  it("journey 2: skips onboarding and returns blended regional/community primary shelf, regionalShelf, moods, and communityShelf", async () => {
    const tag = randomUUID().slice(0, 8);
    const regTracks = Array.from({ length: 12 }, (_, idx) => {
      const sid = `e2e-j2-reg-${idx}-${tag}`;
      createdSourceIds.push(sid);
      return makeCandidate(sid, `Regional Hit ${idx} ${tag}`, `Reg Artist ${idx}`);
    });
    const moods: MoodGenreItem[] = [
      { id: "m-chill", title: "Thư giãn", params: "p-chill", section: "mood" },
      { id: "g-vpop", title: "V-Pop", params: "p-vpop", section: "genre" },
    ];

    const mock = createFakeE2EMusic({
      overviewByRegion: {
        VN: {
          region: "VN",
          moods,
          shelves: [
            {
              id: "chart-vn",
              title: "Top VN",
              items: regTracks.map((track) => ({ kind: "track", track })),
            },
          ],
        },
      },
    });

    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const b1 = await registerUser(app, `j2-b1-${tag}`);
    const b2 = await registerUser(app, `j2-b2-${tag}`);
    const b3 = await registerUser(app, `j2-b3-${tag}`);
    const user = await registerUser(app, `j2-u-${tag}`);

    const commIds: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const sid = `e2e-j2-comm-${i}-${tag}`;
      commIds.push(sid);
      await seedCommunityTrack(sid, `Community Track ${i} ${tag}`, `Comm Artist ${i}`, [
        b1.userId,
        b2.userId,
        b3.userId,
      ]);
    }

    const skipRes = await user.agent.post("/api/onboarding/skip");
    expect(skipRes.status).toBe(200);
    expect(userPreferencesResponseSchema.parse(skipRes.body).preferences.onboardingStatus).toBe(
      "skipped"
    );

    const homeRes = await user.agent.get("/api/recommendations/home?limit=12");
    expect(homeRes.status).toBe(200);
    const feed = homeFeedResponseSchema.parse(homeRes.body);
    expect(feed.stage).toBe("cold");
    expect(feed.activityScore).toBe(0);
    expect(feed.onboardingStatus).toBe("skipped");
    expect(feed.regionalShelf).not.toBeNull();
    expect(feed.regionalShelf!.title).toBe("Nổi bật tại Việt Nam");
    expect(feed.moods).toEqual(moods);
    expect(feed.communityShelf).not.toBeNull();
    expect(feed.communityShelf!.tracks.map((t) => t.sourceId)).toEqual(
      expect.arrayContaining(commIds)
    );

    const reasons = feed.primaryShelf.reasonByTrackId ?? {};
    expect(
      feed.primaryShelf.tracks.some((t) => reasons[t.id]?.kind === "regional_chart")
    ).toBe(true);
    expect(
      feed.primaryShelf.tracks.some((t) => reasons[t.id]?.kind === "community_trending")
    ).toBe(true);
  });

  it("journey 3: applies not_interested immediately, transitions to warming via POST /api/history, mixes onboarding artists in autoplay, and keeps radio=1 locked", async () => {
    const tag = randomUUID().slice(0, 8);
    const taste1 = `e2e-j3-t1-${tag}`;
    const taste2 = `e2e-j3-t2-${tag}`;
    const taste3 = `e2e-j3-t3-${tag}`;
    const taste4 = `e2e-j3-t4-${tag}`;
    const taste5 = `e2e-j3-t5-${tag}`;
    const taste6 = `e2e-j3-t6-${tag}`;
    const taste7 = `e2e-j3-t7-${tag}`;
    const relSongs = Array.from({ length: 8 }, (_, idx) => {
      const sid = `e2e-j3-rel-${idx}-${tag}`;
      createdSourceIds.push(sid);
      return makeCandidate(sid, `Related ${idx} ${tag}`, `Rel Artist ${idx}`);
    });
    const secondSeedRel = `e2e-j3-s2-rel-${tag}`;
    createdSourceIds.push(taste1, taste2, taste3, taste4, taste5, taste6, taste7, secondSeedRel);

    const mock = createFakeE2EMusic({
      profiles: {
        UC_j3_a: {
          topTracks: [
            makeCandidate(taste1, `Alpha One ${tag}`, "Alpha Artist"),
            makeCandidate(taste2, `Alpha Two ${tag}`, "Alpha Artist"),
            makeCandidate(taste3, `Alpha Three ${tag}`, "Alpha Extra"),
            makeCandidate(taste4, `Alpha Four ${tag}`, "Alpha Extra Two"),
            makeCandidate(taste5, `Alpha Five ${tag}`, "Alpha Extra Three"),
          ],
          albums: [],
        },
        UC_j3_b: {
          topTracks: [
            makeCandidate(taste6, `Beta One ${tag}`, "Beta Artist"),
            makeCandidate(taste7, `Beta Two ${tag}`, "Beta Artist"),
          ],
          albums: [],
        },
      },
      pools: {
        [taste2]: {
          relatedSongs: relSongs,
          upNextSongs: [],
          similarArtists: [],
          similarArtistTracks: [],
          sameArtistTracks: [],
          relatedAlbums: [],
          metaBySourceId: {},
        },
        [taste6]: {
          relatedSongs: [makeCandidate(secondSeedRel, `Second Seed Rel ${tag}`, "Second Artist")],
          upNextSongs: [],
          similarArtists: [],
          similarArtistTracks: [],
          sameArtistTracks: [],
          relatedAlbums: [],
          metaBySourceId: {},
        },
      },
    });

    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const { agent } = await registerUser(app, `j3-${tag}`);

    await agent.post("/api/onboarding/complete").send({
      exploreRegion: "VN",
      tasteArtists: [
        { id: "UC_j3_a", name: "Alpha Artist", thumbnailUrl: null },
        { id: "UC_j3_b", name: "Beta Artist", thumbnailUrl: null },
      ],
      tasteGenres: [],
    });

    // Step 1: cold-start home includes taste1 and taste2
    const coldRes = await agent.get("/api/recommendations/home?limit=10");
    expect(coldRes.status).toBe(200);
    const coldFeed = homeFeedResponseSchema.parse(coldRes.body);
    expect(coldFeed.stage).toBe("cold");
    const firstTrack = coldFeed.primaryShelf.tracks.find((t) => t.sourceId === taste1);
    const listenSeed = coldFeed.primaryShelf.tracks.find((t) => t.sourceId === taste2);
    const secondSeed = coldFeed.primaryShelf.tracks.find((t) => t.sourceId === taste6);
    expect(firstTrack).toBeDefined();
    expect(listenSeed).toBeDefined();
    expect(secondSeed).toBeDefined();

    // Step 2: not_interested hides taste1 immediately
    const fbRes = await agent
      .post("/api/library/feedback")
      .send({ trackId: firstTrack!.id, event: "not_interested" });
    expect(fbRes.status).toBe(200);

    const afterHideRes = await agent.get("/api/recommendations/home?limit=10");
    expect(afterHideRes.status).toBe(200);
    const afterHideFeed = homeFeedResponseSchema.parse(afterHideRes.body);
    expect(afterHideFeed.stage).toBe("cold");
    expect(afterHideFeed.primaryShelf.tracks.map((t) => t.sourceId)).not.toContain(taste1);

    // Step 3: record 1 positive listen via HTTP POST /api/history -> transitions to warming blended feed
    const histRes = await agent.post("/api/history").send({ trackId: listenSeed!.id });
    expect(histRes.status).toBe(201);
    expect(recordHistoryResponseSchema.parse(histRes.body).recorded).toBe(true);

    const warmRes = await agent.get("/api/recommendations/home?limit=10");
    expect(warmRes.status).toBe(200);
    const warmFeed = homeFeedResponseSchema.parse(warmRes.body);
    expect(warmFeed.stage).toBe("warming");
    expect(warmFeed.activityScore).toBe(1);
    const warmReasons = Object.values(warmFeed.primaryShelf.reasonByTrackId ?? {}).map(
      (reason) => reason.kind
    );
    expect(warmReasons).toContain("taste_artist");
    expect(
      warmReasons.some((kind) => kind === "similar_track" || kind === "similar_artist")
    ).toBe(true);
    expect(warmFeed.primaryShelf.tracks.map((t) => t.sourceId)).not.toContain(taste1);

    // Step 4: Autoplay mixes onboarding artists during warming; radio=1 stays locked to first seed
    mock.getArtistProfile.mockClear();
    const autoplayRes = await agent.get(
      `/api/recommendations?seeds=${listenSeed!.id}&mode=discover&limit=10`
    );
    expect(autoplayRes.status).toBe(200);
    const autoplayBody = relatedTracksResponseSchema.parse(autoplayRes.body);
    expect(mock.getArtistProfile).toHaveBeenCalled();
    expect(
      autoplayBody.tracks.some(
        (t) => autoplayBody.reasonByTrackId?.[t.id]?.kind === "taste_artist"
      )
    ).toBe(true);

    mock.getArtistProfile.mockClear();
    const radioRes = await agent.get(
      `/api/recommendations?seeds=${listenSeed!.id},${secondSeed!.id}&mode=discover&limit=10&radio=1`
    );
    expect(radioRes.status).toBe(200);
    const radioBody = relatedTracksResponseSchema.parse(radioRes.body);
    expect(mock.getArtistProfile).not.toHaveBeenCalled();
    expect(radioBody.tracks.map((t) => t.sourceId)).not.toContain(secondSeedRel);
    expect(radioBody.tracks.map((t) => t.sourceId)).not.toContain(taste6);
    expect(radioBody.tracks.map((t) => t.sourceId)).not.toContain(taste7);
    for (const track of radioBody.tracks) {
      expect(radioBody.reasonByTrackId?.[track.id]?.kind).toBe("radio");
    }
  });

  it("journey 4: editing taste via POST /api/onboarding/complete immediately updates Home recommendations", async () => {
    const tag = randomUUID().slice(0, 8);
    const vnTrack = `e2e-j4-vn-${tag}`;
    const krTrack = `e2e-j4-kr-${tag}`;
    const krGenreTrack = `e2e-j4-krg-${tag}`;
    createdSourceIds.push(vnTrack, krTrack, krGenreTrack);

    const mock = createFakeE2EMusic({
      profiles: {
        UC_j4_vn: {
          topTracks: [makeCandidate(vnTrack, `Bài Việt Ban Đầu ${tag}`, "VN Artist")],
          albums: [],
        },
        UC_j4_kr: {
          topTracks: [makeCandidate(krTrack, `서울의 밤 ${tag}`, "KR Artist")],
          albums: [],
        },
      },
      moods: {
        "p-kpop": {
          region: "KR",
          params: "p-kpop",
          title: "K-Pop",
          shelves: [
            {
              id: "s-kpop",
              title: "K-Pop Mới",
              items: [
                {
                  kind: "track",
                  track: makeCandidate(krGenreTrack, `Seoul Rhythm ${tag}`, "KR Band"),
                },
              ],
            },
          ],
        },
      },
    });

    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const { agent } = await registerUser(app, `j4-${tag}`);

    await agent.post("/api/onboarding/complete").send({
      exploreRegion: "VN",
      tasteArtists: [{ id: "UC_j4_vn", name: "VN Artist", thumbnailUrl: null }],
      tasteGenres: [],
    });

    const initialRes = await agent.get("/api/recommendations/home?limit=10");
    expect(initialRes.status).toBe(200);
    const initialFeed = homeFeedResponseSchema.parse(initialRes.body);
    expect(initialFeed.primaryShelf.tracks.map((t) => t.sourceId)).toContain(vnTrack);
    expect(initialFeed.primaryShelf.tracks.map((t) => t.sourceId)).not.toContain(krTrack);

    // Account edit updates taste profile and region
    const editRes = await agent.post("/api/onboarding/complete").send({
      exploreRegion: "KR",
      tasteArtists: [{ id: "UC_j4_kr", name: "KR Artist", thumbnailUrl: null }],
      tasteGenres: [{ id: "g-kpop", title: "K-Pop", params: "p-kpop" }],
    });
    expect(editRes.status).toBe(200);
    const updatedPrefs = userPreferencesResponseSchema.parse(editRes.body);
    expect(updatedPrefs.preferences.exploreRegion).toBe("KR");
    expect(updatedPrefs.preferences.tasteArtists.map((a) => a.id)).toEqual(["UC_j4_kr"]);

    const updatedRes = await agent.get("/api/recommendations/home?limit=10");
    expect(updatedRes.status).toBe(200);
    const updatedFeed = homeFeedResponseSchema.parse(updatedRes.body);
    expect(updatedFeed.primaryShelf.tracks.map((t) => t.sourceId)).toEqual(
      expect.arrayContaining([krTrack, krGenreTrack])
    );
    expect(updatedFeed.primaryShelf.tracks.map((t) => t.sourceId)).not.toContain(vnTrack);
    expect(updatedFeed.genreShelves).toHaveLength(1);
  });
});

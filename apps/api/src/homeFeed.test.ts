import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  type ExploreMoodResponse,
  type ExploreRegion,
  type SearchCandidate,
  homeFeedResponseSchema,
} from "@musound/shared";
import { inArray } from "drizzle-orm";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { likes, playHistory, tracks, users } from "./db/schema.js";
import { clearCommunityTrendingCache } from "./services/communityTrending.js";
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

function createFakeHomeFeedMusic(config: {
  profiles?: Record<string, ArtistProfile>;
  pools?: Record<string, DiscoveryPool>;
  moods?: Record<string, ExploreMoodResponse>;
  catalogSongs?: Record<string, SearchCandidate[]>;
}) {
  const getArtistProfile = vi.fn(
    async (
      artistId: string,
      _options?: { artistName?: string; region?: ExploreRegion }
    ): Promise<ArtistProfile> => {
      return config.profiles?.[artistId] ?? { topTracks: [], albums: [] };
    }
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
    async (params: string, region: ExploreRegion = "VN"): Promise<ExploreMoodResponse> => {
      return (
        config.moods?.[params] ?? {
          region,
          params,
          title: params,
          shelves: [],
        }
      );
    }
  );

  const searchCatalog = vi.fn(async (query: string) => ({
    candidates: config.catalogSongs?.[query] ?? [],
    collections: [],
  }));

  const provider: MusicProvider = {
    search: async (q) => config.catalogSongs?.[q] ?? [],
    searchCatalog,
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

  return { provider, getArtistProfile, getDiscoveryPool, getMoodCategory, searchCatalog };
}

describe.skipIf(!db)("cold-start home feed for onboarded users", () => {
  const createdEmails: string[] = [];
  const createdSourceIds: string[] = [];

  beforeEach(() => {
    clearCommunityTrendingCache();
  });

  afterEach(async () => {
    clearCommunityTrendingCache();
    if (!db) {
      return;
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
    const email = `hf-${tag}-${randomUUID().slice(0, 8)}@example.test`;
    createdEmails.push(email);
    const res = await agent.post("/api/auth/register").send({
      email,
      password: "Password123!",
      displayName: `Listener ${tag}`,
    });
    expect(res.status).toBe(201);
    return { agent, userId: res.body.user.id as string };
  }

  async function seedYouTubeTrack(
    sourceId: string,
    title: string,
    artist: string,
    durationSec = 210
  ) {
    createdSourceIds.push(sourceId);
    const [row] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId,
        title,
        artist,
        durationSec,
        cacheStatus: "none",
      })
      .returning();
    return row!;
  }

  it("returns persisted cold-start tracks, up to 2 genre shelves, community shelf, and isolates off-taste community tracks", async () => {
    const tag = randomUUID().slice(0, 8);
    const artistASong1 = `hf-a1-${tag}`;
    const artistASong2 = `hf-a2-${tag}`;
    const artistASong2Dup = `hf-a2-dup-${tag}`;
    const artistASong3 = `hf-a3-${tag}`;
    const junkSong = `hf-junk-${tag}`;
    const simSong = `hf-sim-${tag}`;
    const genreSong1 = `hf-g1-${tag}`;
    const genreSong2 = `hf-g2-${tag}`;
    const commArtistMatch = `hf-comm-artist-${tag}`;
    const commSongKeyMatch = `hf-comm-skey-${tag}`;
    const commViMatch = `hf-comm-vi-${tag}`;
    const commKoOffTaste = `hf-comm-ko-${tag}`;
    const commLatinOffTaste = `hf-comm-en-${tag}`;

    createdSourceIds.push(
      artistASong1,
      artistASong2,
      artistASong2Dup,
      artistASong3,
      junkSong,
      simSong,
      genreSong1,
      genreSong2
    );

    const mock = createFakeHomeFeedMusic({
      profiles: {
        UC_artist_a: {
          topTracks: [
            makeCandidate(artistASong1, "Ánh Nắng Ngày Hôm Qua", "Sơn Tùng Test"),
            makeCandidate(artistASong2, "Cơn Mưa Rơi", "Sơn Tùng Test"),
            makeCandidate(artistASong2Dup, "Cơn Mưa Rơi (Official Music Video)", "Sơn Tùng Test"),
            makeCandidate(artistASong3, "Bài Thứ Ba Bị Giới Hạn", "Sơn Tùng Test"),
            makeCandidate(junkSong, "Sơn Tùng Test Nonstop 1 Hour Mix", "Sơn Tùng Test", 3600),
          ],
          albums: [],
        },
        UC_artist_b: {
          topTracks: [],
          albums: [],
        },
      },
      pools: {
        [artistASong1]: {
          relatedSongs: [],
          upNextSongs: [],
          similarArtists: [],
          similarArtistTracks: [
            {
              candidate: makeCandidate(simSong, "Mùa Đông Đợi Chờ", "Nghệ Sĩ Tương Tự"),
              viaArtistName: "Nghệ Sĩ Tương Tự",
            },
          ],
          sameArtistTracks: [],
          relatedAlbums: [],
          metaBySourceId: {},
        },
      },
      moods: {
        "g-params-1": {
          region: "VN",
          params: "g-params-1",
          title: "V-Pop",
          shelves: [
            {
              id: "g1-shelf",
              title: "Tuyển chọn V-Pop",
              items: [
                {
                  kind: "track",
                  track: makeCandidate(genreSong1, "Đêm Trăng Nhẹ Nhàng", "Ca Sĩ V-Pop"),
                },
              ],
            },
          ],
        },
        "g-params-2": {
          region: "VN",
          params: "g-params-2",
          title: "Indie Việt",
          shelves: [
            {
              kind: "collection",
              collection: {
                kind: "playlist",
                id: `PL-indie-${tag}`,
                title: "Indie Chill",
                subtitle: "YouTube Music",
                thumbnailUrl: null,
              },
            },
            {
              kind: "track",
              track: makeCandidate(genreSong2, "Gió Chiều Qua Phố", "Ban Nhạc Indie"),
            },
          ].map((item) => ({
            id: `g2-${item.kind}`,
            title: "Indie",
            items: [item],
          })) as ExploreMoodResponse["shelves"],
        },
        "g-params-3": {
          region: "VN",
          params: "g-params-3",
          title: "Thể loại thứ ba",
          shelves: [
            {
              id: "g3-shelf",
              title: "Không vượt quá 2 kệ",
              items: [],
            },
          ],
        },
      },
    });

    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const communityListener = await registerUser(app, `listener-${tag}`);
    const onboarded = await registerUser(app, `onboard-${tag}`);

    // Seed community tracks played/liked by ANOTHER listener
    const tArtistMatch = await seedYouTubeTrack(
      commArtistMatch,
      "Lạc Trôi Cộng Đồng",
      "Nghệ Sĩ B Test"
    );
    const tSongKeyMatch = await seedYouTubeTrack(
      commSongKeyMatch,
      "Gió Chiều Qua Phố (Official Audio)",
      "Ban Nhạc Indie"
    );
    const tViMatch = await seedYouTubeTrack(
      commViMatch,
      "Nỗi Buồn Rất Việt",
      "Hoàng Thùy Khác"
    );
    const tKoOff = await seedYouTubeTrack(commKoOffTaste, "밤하늘의 별", "KPOP Idol");
    const tEnOff = await seedYouTubeTrack(commLatinOffTaste, "Midnight Highway", "Foreign DJ");

    const now = new Date();
    await db!.insert(likes).values([
      { userId: communityListener.userId, trackId: tArtistMatch.id, createdAt: now },
      { userId: communityListener.userId, trackId: tSongKeyMatch.id, createdAt: now },
      { userId: communityListener.userId, trackId: tViMatch.id, createdAt: now },
      { userId: communityListener.userId, trackId: tKoOff.id, createdAt: now },
      { userId: communityListener.userId, trackId: tEnOff.id, createdAt: now },
    ]);

    const onboardRes = await onboarded.agent.post("/api/onboarding/complete").send({
      exploreRegion: "VN",
      tasteArtists: [
        { id: "UC_artist_a", name: "Sơn Tùng Test", thumbnailUrl: null },
        { id: "UC_artist_b", name: "Nghệ Sĩ B Test", thumbnailUrl: null },
      ],
      tasteGenres: [
        { id: "g1", title: "V-Pop", params: "g-params-1" },
        { id: "g2", title: "Indie Việt", params: "g-params-2" },
        { id: "g3", title: "Rock", params: "g-params-3" },
      ],
    });
    expect(onboardRes.status).toBe(200);

    const homeRes = await onboarded.agent.get("/api/recommendations/home?limit=20");
    expect(homeRes.status).toBe(200);
    const feed = homeFeedResponseSchema.parse(homeRes.body);

    expect(feed.stage).toBe("cold");
    expect(feed.activityScore).toBe(0);
    expect(feed.onboardingStatus).toBe("completed");
    expect(feed.primaryShelf.title).toBe("Dành cho gu nhạc của bạn");
    expect(feed.genreShelves.length).toBeLessThanOrEqual(2);
    expect(feed.genreShelves.length).toBe(2);

    const primaryIds = feed.primaryShelf.tracks.map((t) => t.id);
    const primarySourceIds = feed.primaryShelf.tracks.map((t) => t.sourceId);

    // Persisted UUIDs exist in DB
    const dbTracks = await db!.select().from(tracks).where(inArray(tracks.id, primaryIds));
    expect(dbTracks).toHaveLength(primaryIds.length);

    // Junk excluded
    expect(primarySourceIds).not.toContain(junkSong);

    // songKey dedupe keeps only one version of "Cơn Mưa Rơi"
    const rainSongs = feed.primaryShelf.tracks.filter((t) =>
      t.title.toLowerCase().includes("cơn mưa rơi")
    );
    expect(rainSongs).toHaveLength(1);

    // Hard cap: max 2 tracks per artist ("Sơn Tùng Test")
    const artistATracks = feed.primaryShelf.tracks.filter((t) => t.artist === "Sơn Tùng Test");
    expect(artistATracks.length).toBeLessThanOrEqual(2);

    // Community artist match allowed/boosted in primaryShelf; songKey match boosts existing genre track without duplicating
    expect(primarySourceIds).toContain(commArtistMatch);
    expect(primarySourceIds).toContain(genreSong2);
    expect(primarySourceIds).not.toContain(commSongKeyMatch);
    expect(primarySourceIds).not.toContain(commViMatch);

    // Off-taste community tracks MUST NOT be mixed into primaryShelf, though visible in communityShelf
    expect(primarySourceIds).not.toContain(commKoOffTaste);
    expect(primarySourceIds).not.toContain(commLatinOffTaste);
    const communitySourceIds = feed.communityShelf?.tracks.map((t) => t.sourceId) ?? [];
    expect(communitySourceIds).toContain(commViMatch);
    expect(communitySourceIds).toContain(commKoOffTaste);
    expect(communitySourceIds).toContain(commLatinOffTaste);

    // Reasons populated for key sources
    const reasons = feed.primaryShelf.reasonByTrackId ?? {};
    const reasonKinds = new Set(Object.values(reasons).map((r) => r.kind));
    expect(reasonKinds.has("taste_genre")).toBe(true);
    expect(reasonKinds.has("community_trending")).toBe(true);
    const genre2Track = feed.primaryShelf.tracks.find((t) => t.sourceId === genreSong2);
    expect(genre2Track).toBeDefined();
    expect(reasons[genre2Track!.id]?.kind).toBe("community_trending");
    const simTrack = feed.primaryShelf.tracks.find((t) => t.sourceId === simSong);
    expect(simTrack).toBeDefined();
    expect(reasons[simTrack!.id]).toBeDefined();
  });

  it("immediately hides not_interested track (and songKey duplicate) and lowers onboarding artist ranking score", async () => {
    const tag = randomUUID().slice(0, 8);
    const a1 = `hf-fb-a1-${tag}`;
    const a1Dup = `hf-fb-a1-dup-${tag}`;
    const a2 = `hf-fb-a2-${tag}`;
    const b1 = `hf-fb-b1-${tag}`;
    const b2 = `hf-fb-b2-${tag}`;
    const g1 = `hf-fb-g1-${tag}`;
    createdSourceIds.push(a1, a1Dup, a2, b1, b2, g1);

    const profiles: Record<string, ArtistProfile> = {
      UC_fb_a: {
        topTracks: [
          makeCandidate(a1, "Đường Về Nhà", "Artist Alpha"),
          makeCandidate(a2, "Chuyến Tàu Đêm", "Artist Alpha"),
        ],
        albums: [],
      },
      UC_fb_b: {
        topTracks: [
          makeCandidate(b1, "Nắng Sớm Mai", "Artist Beta"),
          makeCandidate(b2, "Bầu Trời Xanh", "Artist Beta"),
        ],
        albums: [],
      },
    };
    const mock = createFakeHomeFeedMusic({
      profiles,
      moods: {
        "g-fb": {
          region: "VN",
          params: "g-fb",
          title: "Pop",
          shelves: [
            {
              id: "g-fb-s",
              title: "Pop",
              items: [{ kind: "track", track: makeCandidate(g1, "Giai Điệu Mới", "Artist Gamma") }],
            },
          ],
        },
      },
    });

    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const { agent } = await registerUser(app, `fb-${tag}`);

    await agent.post("/api/onboarding/complete").send({
      exploreRegion: "VN",
      tasteArtists: [
        { id: "UC_fb_a", name: "Artist Alpha", thumbnailUrl: null },
        { id: "UC_fb_b", name: "Artist Beta", thumbnailUrl: null },
      ],
      tasteGenres: [{ id: "gfb", title: "Pop", params: "g-fb" }],
    });

    const beforeRes = await agent.get("/api/recommendations/home?limit=20");
    expect(beforeRes.status).toBe(200);
    const before = homeFeedResponseSchema.parse(beforeRes.body);
    const alphaTrack1 = before.primaryShelf.tracks.find((t) => t.sourceId === a1);
    expect(alphaTrack1).toBeDefined();

    // Mark Alpha track 1 as not_interested and introduce a songKey duplicate re-upload
    const fbRes = await agent
      .post("/api/library/feedback")
      .send({ trackId: alphaTrack1!.id, event: "not_interested" });
    expect(fbRes.status).toBe(200);

    profiles.UC_fb_a = {
      topTracks: [
        makeCandidate(a1, "Đường Về Nhà", "Artist Alpha"),
        makeCandidate(a1Dup, "Đường Về Nhà (Official Audio)", "Artist Alpha"),
        makeCandidate(a2, "Chuyến Tàu Đêm", "Artist Alpha"),
      ],
      albums: [],
    };

    const afterRes = await agent.get("/api/recommendations/home?limit=20");
    expect(afterRes.status).toBe(200);
    const after = homeFeedResponseSchema.parse(afterRes.body);
    const afterSourceIds = after.primaryShelf.tracks.map((t) => t.sourceId);

    // Suppressed track and its songKey duplicate are excluded immediately
    expect(afterSourceIds).not.toContain(a1);
    expect(afterSourceIds).not.toContain(a1Dup);

    // Remaining track from penalized onboarding artist ranks BELOW unpenalized artist Beta and genre track
    const alphaRemainingIdx = afterSourceIds.indexOf(a2);
    const betaIdx = afterSourceIds.indexOf(b1);
    const genreIdx = afterSourceIds.indexOf(g1);
    expect(alphaRemainingIdx).toBeGreaterThan(-1);
    expect(betaIdx).toBeGreaterThan(-1);
    expect(genreIdx).toBeGreaterThan(-1);
    expect(alphaRemainingIdx).toBeGreaterThan(betaIdx);
    expect(alphaRemainingIdx).toBeGreaterThan(genreIdx);
  });

  it("rotates selected tasteArtists (up to 4) when refresh=1 is passed", async () => {
    const tag = randomUUID().slice(0, 8);
    const profiles: Record<string, ArtistProfile> = {};
    const tasteArtists = [];
    for (let i = 1; i <= 6; i += 1) {
      const id = `UC_rot_${i}`;
      const name = `Artist Rot ${i}`;
      const sid = `hf-rot-${i}-${tag}`;
      createdSourceIds.push(sid);
      tasteArtists.push({ id, name, thumbnailUrl: null });
      profiles[id] = { topTracks: [makeCandidate(sid, `Track ${i}`, name)], albums: [] };
    }

    const mock = createFakeHomeFeedMusic({ profiles });
    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const { agent } = await registerUser(app, `rot-${tag}`);

    await agent.post("/api/onboarding/complete").send({
      exploreRegion: "VN",
      tasteArtists,
      tasteGenres: [],
    });

    const firstRes = await agent.get("/api/recommendations/home?limit=20");
    expect(firstRes.status).toBe(200);
    const first = homeFeedResponseSchema.parse(firstRes.body);
    const firstIds = first.primaryShelf.tracks.map((t) => t.sourceId);
    expect(firstIds).toHaveLength(4);
    expect(firstIds).toContain(`hf-rot-1-${tag}`);
    expect(firstIds).not.toContain(`hf-rot-5-${tag}`);

    const refreshedRes = await agent.get("/api/recommendations/home?limit=20&refresh=1");
    expect(refreshedRes.status).toBe(200);
    const refreshed = homeFeedResponseSchema.parse(refreshedRes.body);
    const refreshedIds = refreshed.primaryShelf.tracks.map((t) => t.sourceId);
    expect(refreshedIds).toContain(`hf-rot-5-${tag}`);
    expect(refreshedIds).toContain(`hf-rot-6-${tag}`);
  });

  it("reports accurate activityScore and stage when user has history/likes without regressing v5", async () => {
    const tag = randomUUID().slice(0, 8);
    const played = await seedYouTubeTrack(`hf-act-p-${tag}`, "Played Track", "Some Artist");
    const liked = await seedYouTubeTrack(`hf-act-l-${tag}`, "Liked Track", "Some Artist");

    const mock = createFakeHomeFeedMusic({});
    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const { agent, userId } = await registerUser(app, `act-${tag}`);

    await db!.insert(playHistory).values({ userId, trackId: played.id });
    await db!.insert(likes).values({ userId, trackId: liked.id });

    // activityScore = 1 distinct positive play + 2 * 1 like = 3 -> warming
    const res = await agent.get("/api/recommendations/home");
    expect(res.status).toBe(200);
    const feed = homeFeedResponseSchema.parse(res.body);
    expect(feed.activityScore).toBe(3);
    expect(feed.stage).toBe("warming");
    expect(feed.primaryShelf.seedTrackId).toBe(played.id);
    expect(feed.primaryShelf.tracks.length).toBeGreaterThan(0);
  });
});

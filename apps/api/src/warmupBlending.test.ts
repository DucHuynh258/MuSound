import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  type ExploreMoodResponse,
  type ExploreRegion,
  type SearchCandidate,
  homeFeedResponseSchema,
  relatedTracksResponseSchema,
} from "@musound/shared";
import { inArray } from "drizzle-orm";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { likes, playHistory, trackFeedback, tracks, userPreferences, users } from "./db/schema.js";
import { clearCommunityTrendingCache } from "./services/communityTrending.js";
import {
  applyTrackFeedback,
  classifyRecommendationStage,
  getUserTasteSignals,
} from "./services/feedback.js";
import {
  clearHomeFeedRotationCache,
  getHomeRecommendationsFeed,
} from "./services/homeFeed.js";
import type { MusicProvider } from "./services/music.js";
import {
  computeTasteWeight,
  getRecommendations,
  rankRecommendationCandidates,
} from "./services/recommendations.js";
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

function createFakeWarmupMusic(config: {
  profiles?: Record<string, ArtistProfile>;
  pools?: Record<string, DiscoveryPool>;
  moods?: Record<string, ExploreMoodResponse>;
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
    async (params: string, region: ExploreRegion = "VN"): Promise<ExploreMoodResponse> => {
      return config.moods?.[params] ?? { region, params, title: params, shelves: [] };
    }
  );

  const musicProvider: MusicProvider = {
    search: vi.fn(async () => []),
    resolveUrl: vi.fn(async () => makeCandidate("stub", "Stub", "Stub")),
    resolvePlaylist: vi.fn(async () => ({
      playlistId: "PL",
      title: "PL",
      description: null,
      entries: [],
      truncated: false,
    })),
    getRelated: vi.fn(async () => []),
    getDiscoveryPool,
    getArtistProfile,
    getMoodCategory,
    getDirectStreamUrl: vi.fn(async () => ({
      url: "https://cdn.example.test/a.m4a",
      contentType: "audio/mp4",
    })),
    openStreamProxy: vi.fn(async () => ({
      stream: Readable.from([]),
      contentType: "audio/mp4",
      contentLength: 0,
    })),
    downloadLightweightAudio: vi.fn(async () => ({
      mimeType: "audio/mp4",
      fileSizeBytes: 0,
    })),
  };

  return { musicProvider, getArtistProfile, getDiscoveryPool, getMoodCategory };
}

describe("warm-up pure helpers", () => {
  it("computes computeTasteWeight smoothly across activityScore 0..12", () => {
    expect(computeTasteWeight(-1)).toBe(1.0);
    expect(computeTasteWeight(0)).toBe(1.0);
    expect(computeTasteWeight(1)).toBeCloseTo(0.75, 6);
    expect(computeTasteWeight(2)).toBeCloseTo(0.68125, 6);
    expect(computeTasteWeight(3)).toBeCloseTo(0.6125, 6);
    expect(computeTasteWeight(4)).toBeCloseTo(0.54375, 6);
    expect(computeTasteWeight(5)).toBeCloseTo(0.475, 6);
    expect(computeTasteWeight(6)).toBeCloseTo(0.40625, 6);
    expect(computeTasteWeight(7)).toBeCloseTo(0.3375, 6);
    expect(computeTasteWeight(8)).toBeCloseTo(0.26875, 6);
    expect(computeTasteWeight(9)).toBeCloseTo(0.2, 6);
    expect(computeTasteWeight(10)).toBe(0);
    expect(computeTasteWeight(11)).toBe(0);
    expect(computeTasteWeight(12)).toBe(0);
  });

  it("classifies cold, warming, and warm recommendation stages", () => {
    expect(classifyRecommendationStage(0)).toBe("cold");
    expect(classifyRecommendationStage(1)).toBe("warming");
    expect(classifyRecommendationStage(9)).toBe("warming");
    expect(classifyRecommendationStage(10)).toBe("warm");
    expect(classifyRecommendationStage(25)).toBe("warm");
  });

  it("applies a gentle +0.25 boost for tasteArtistKeys in both novel and familiar scoring", () => {
    const emptySignals = {
      artistFeedbackScore: new Map<string, number>(),
      likedArtistCounts: new Map<string, number>(),
      recentArtistCounts: new Map<string, number>(),
      recentSessionArtistKeys: new Set<string>(),
    };

    const items = [
      [
        {
          candidate: makeCandidate("neutral", "Neutral Song", "Other Artist"),
          reasonSeedId: "seed-1",
          channel: "related_song" as const,
        },
        {
          candidate: makeCandidate("taste", "Taste Song", "Sơn Tùng M-TP"),
          reasonSeedId: "seed-1",
          channel: "related_song" as const,
        },
      ],
    ];

    const novelBase = rankRecommendationCandidates(items, emptySignals, 2, { novelScoring: true });
    const novelBoosted = rankRecommendationCandidates(items, emptySignals, 2, {
      novelScoring: true,
      tasteArtistKeys: ["Sơn Tùng M-TP"],
    });
    const novelBaseScore = novelBase.find((r) => r.candidate.sourceId === "taste")!.score;
    const novelBoostedScore = novelBoosted.find((r) => r.candidate.sourceId === "taste")!.score;
    expect(novelBoostedScore - novelBaseScore).toBeCloseTo(0.25, 6);

    const famBase = rankRecommendationCandidates(items, emptySignals, 2, { novelScoring: false });
    const famBoosted = rankRecommendationCandidates(items, emptySignals, 2, {
      novelScoring: false,
      tasteArtistKeys: new Set(["son tung m-tp"]),
    });
    const famBaseScore = famBase.find((r) => r.candidate.sourceId === "taste")!.score;
    const famBoostedScore = famBoosted.find((r) => r.candidate.sourceId === "taste")!.score;
    expect(famBoostedScore - famBaseScore).toBeCloseTo(0.25, 6);
  });
});

describe.skipIf(!db)("warm-up blending DB and HTTP seams", () => {
  const createdEmails: string[] = [];
  const createdSourceIds: string[] = [];
  const createdTrackIds: string[] = [];

  beforeEach(() => {
    clearCommunityTrendingCache();
    clearHomeFeedRotationCache();
  });

  afterEach(async () => {
    if (!db) return;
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

  function trackSource(sourceId: string): string {
    createdSourceIds.push(sourceId);
    return sourceId;
  }

  async function seedDbTrack(sourceId: string, title: string, artist: string) {
    trackSource(sourceId);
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
    createdTrackIds.push(row.id);
    return row;
  }

  async function registerUser(app: ReturnType<typeof createApp>, tag: string) {
    const email = `warmup-${tag}-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/register").send({
      email,
      password: "password123",
      displayName: `Warmup ${tag}`,
    });
    expect(res.status).toBe(201);
    return { agent, userId: res.body.user.id as string };
  }

  it("computes positivePlayedTrackIds, likedTrackCount, activityScore, and stage excluding score < -0.5 and suppressed tracks", async () => {
    const app = createApp({ storageProvider: new StubStorage(), musicProvider: createFakeWarmupMusic({}).musicProvider });
    const tag = randomUUID().slice(0, 8);
    const { userId } = await registerUser(app, tag);

    const coldSignals = await getUserTasteSignals(userId);
    expect(coldSignals.positivePlayedTrackIds.size).toBe(0);
    expect(coldSignals.likedTrackCount).toBe(0);
    expect(coldSignals.activityScore).toBe(0);
    expect(coldSignals.stage).toBe("cold");

    const tPos = await seedDbTrack(`wm-pos-${tag}`, `Positive ${tag}`, "Artist A");
    const tIgnored = await seedDbTrack(`wm-ign-${tag}`, `Ignored ${tag}`, "Artist B");
    const tSkipped = await seedDbTrack(`wm-skp-${tag}`, `Skipped ${tag}`, "Artist C");
    const tSuppressed = await seedDbTrack(`wm-sup-${tag}`, `Suppressed ${tag}`, "Artist D");
    const tLike1 = await seedDbTrack(`wm-l1-${tag}`, `Liked One ${tag}`, "Artist E");

    await db!.insert(playHistory).values([
      { userId, trackId: tPos.id },
      { userId, trackId: tPos.id }, // duplicate play should count once
      { userId, trackId: tIgnored.id },
      { userId, trackId: tSkipped.id },
      { userId, trackId: tSuppressed.id },
    ]);
    await applyTrackFeedback(userId, tIgnored.id, "suggestion_ignored"); // score = -0.5 (kept!)
    await applyTrackFeedback(userId, tSkipped.id, "suggestion_skipped"); // score = -1.0 (excluded!)
    await applyTrackFeedback(userId, tSuppressed.id, "not_interested"); // suppressed (excluded!)

    const warming1 = await getUserTasteSignals(userId);
    expect(warming1.positivePlayedTrackIds.has(tPos.id)).toBe(true);
    expect(warming1.positivePlayedTrackIds.has(tIgnored.id)).toBe(true);
    expect(warming1.positivePlayedTrackIds.has(tSkipped.id)).toBe(false);
    expect(warming1.positivePlayedTrackIds.has(tSuppressed.id)).toBe(false);
    expect(warming1.positivePlayedTrackIds.size).toBe(2);
    expect(warming1.likedTrackCount).toBe(0);
    expect(warming1.activityScore).toBe(2);
    expect(warming1.stage).toBe("warming");

    // 2 likes (+4) + 2 plays = 6 -> still warming (even when one liked track is also played)
    await db!.insert(playHistory).values({ userId, trackId: tLike1.id });
    await db!.insert(likes).values([
      { userId, trackId: tLike1.id },
      { userId, trackId: tPos.id },
    ]);
    const warming2 = await getUserTasteSignals(userId);
    expect(warming2.positivePlayedTrackIds.size).toBe(3);
    expect(warming2.likedTrackCount).toBe(2);
    expect(warming2.activityScore).toBe(7);
    expect(warming2.stage).toBe("warming");

    // 3 more positive plays -> 6 + 2*2 = 10 -> warm
    const extra1 = await seedDbTrack(`wm-e1-${tag}`, `Extra 1 ${tag}`, "Artist F");
    const extra2 = await seedDbTrack(`wm-e2-${tag}`, `Extra 2 ${tag}`, "Artist G");
    const extra3 = await seedDbTrack(`wm-e3-${tag}`, `Extra 3 ${tag}`, "Artist H");
    await db!.insert(playHistory).values([
      { userId, trackId: extra1.id },
      { userId, trackId: extra2.id },
      { userId, trackId: extra3.id },
    ]);
    const warmSignals = await getUserTasteSignals(userId);
    expect(warmSignals.positivePlayedTrackIds.size).toBe(6);
    expect(warmSignals.likedTrackCount).toBe(2);
    expect(warmSignals.activityScore).toBe(10);
    expect(warmSignals.stage).toBe("warm");
  });

  it("blends warming Home feed proportionally with songKey dedupe, max 2/artist cap, and keeps genreShelves", async () => {
    const tag = randomUUID().slice(0, 8);
    const tasteTrackCandidates = Array.from({ length: 10 }, (_, idx) =>
      makeCandidate(
        trackSource(`wm-t-${idx}-${tag}`),
        idx === 1
          ? `Shared Hit ${tag} (Lyric Video)` // collides with behavioral Shared Hit by songKey!
          : `Taste Song ${idx} ${tag}`,
        idx < 3 ? `Repeat Taste Artist ${tag}` : `Taste Artist ${idx} ${tag}`
      )
    );
    const behCandidates = [
      makeCandidate(trackSource(`wm-b-dup-${tag}`), `Shared Hit ${tag} (Official MV)`, `Repeat Taste Artist ${tag}`),
      ...Array.from({ length: 9 }, (_, idx) =>
        makeCandidate(
          trackSource(`wm-b-${idx}-${tag}`),
          `Behavioral Song ${idx} ${tag}`,
          `Beh Artist ${idx} ${tag}`
        )
      ),
    ];

    const fake = createFakeWarmupMusic({
      profiles: {
        UC_TASTE_1: { topTracks: tasteTrackCandidates, albums: [] },
      },
      pools: {
        [`wm-seed-${tag}`]: {
          relatedSongs: behCandidates,
          upNextSongs: [],
          similarArtists: [],
          similarArtistTracks: [],
          sameArtistTracks: [],
          relatedAlbums: [],
          metaBySourceId: {},
        },
      },
      moods: {
        "p-vpop": {
          region: "VN",
          params: "p-vpop",
          title: "V-Pop",
          shelves: [
            {
              id: "g1",
              title: "V-Pop Hot",
              items: [
                {
                  kind: "track",
                  track: makeCandidate(trackSource(`wm-g1-${tag}`), `Genre Song ${tag}`, "Genre Artist"),
                },
              ],
            },
          ],
        },
      },
    });

    const app = createApp({ storageProvider: new StubStorage(), musicProvider: fake.musicProvider });
    const { agent, userId } = await registerUser(app, `home-${tag}`);
    const seed = await seedDbTrack(`wm-seed-${tag}`, `Seed Song ${tag}`, "Seed Artist");

    await db!.insert(userPreferences).values({
      userId,
      discoveryMode: "discover",
      exploreRegion: "VN",
      onboardingStatus: "completed",
      onboardingCompletedAt: new Date(),
      tasteArtists: [{ id: "UC_TASTE_1", name: `Repeat Taste Artist ${tag}` }],
      tasteGenres: [{ id: "vpop", title: "V-Pop", params: "p-vpop" }],
    });
    // activityScore = 1 -> tasteWeight = 0.75 (for limit=10 -> ~7-8 taste, ~2-3 behavioral)
    await db!.insert(playHistory).values({ userId, trackId: seed.id });

    const res = await agent.get("/api/recommendations/home?limit=10");
    expect(res.status).toBe(200);
    const body = homeFeedResponseSchema.parse(res.body);
    expect(body.stage).toBe("warming");
    expect(body.activityScore).toBe(1);
    expect(body.primaryShelf.tracks).toHaveLength(10);
    expect(body.genreShelves).toHaveLength(1);

    const tasteCount = body.primaryShelf.tracks.filter(
      (t) => body.primaryShelf.reasonByTrackId?.[t.id]?.kind === "taste_artist"
    ).length;
    const behCount = body.primaryShelf.tracks.filter(
      (t) =>
        body.primaryShelf.reasonByTrackId?.[t.id]?.kind === "similar_track" ||
        body.primaryShelf.reasonByTrackId?.[t.id]?.kind === "similar_artist"
    ).length;
    expect(tasteCount).toBeGreaterThanOrEqual(6);
    expect(tasteCount).toBeLessThanOrEqual(8);
    expect(behCount).toBeGreaterThanOrEqual(2);

    // songKey dedupe: "Shared Hit" appears at most once
    const sharedHits = body.primaryShelf.tracks.filter((t) =>
      t.title.includes(`Shared Hit ${tag}`)
    );
    expect(sharedHits.length).toBeLessThanOrEqual(1);

    // max 2 tracks per artist
    const artistCounts = new Map<string, number>();
    for (const track of body.primaryShelf.tracks) {
      artistCounts.set(track.artist, (artistCounts.get(track.artist) ?? 0) + 1);
    }
    for (const count of artistCounts.values()) {
      expect(count).toBeLessThanOrEqual(2);
    }
  });

  it("uses behavioral recs with +0.25 tasteArtists boost in warm stage, and falls back when history is all suppressed", async () => {
    const tag = randomUUID().slice(0, 8);
    const fake = createFakeWarmupMusic({
      profiles: {
        UC_FAV: {
          topTracks: [
            makeCandidate(trackSource(`wm-fb-t1-${tag}`), `Fallback Taste 1 ${tag}`, `Fav Artist ${tag}`),
            makeCandidate(trackSource(`wm-fb-t2-${tag}`), `Fallback Taste 2 ${tag}`, `Fav Other ${tag}`),
          ],
          albums: [],
        },
      },
      pools: {
        [`wm-wseed-${tag}`]: {
          relatedSongs: [
            makeCandidate(trackSource(`wm-wn-${tag}`), `Neutral Warm ${tag}`, `Neutral Artist ${tag}`),
            makeCandidate(trackSource(`wm-wt-${tag}`), `Taste Warm ${tag}`, `Fav Artist ${tag}`),
          ],
          upNextSongs: [],
          similarArtists: [],
          similarArtistTracks: [],
          sameArtistTracks: [],
          relatedAlbums: [],
          metaBySourceId: {},
        },
      },
    });

    const app = createApp({ storageProvider: new StubStorage(), musicProvider: fake.musicProvider });
    const { userId } = await registerUser(app, `warm-${tag}`);

    await db!.insert(userPreferences).values({
      userId,
      discoveryMode: "discover",
      exploreRegion: "VN",
      onboardingStatus: "completed",
      onboardingCompletedAt: new Date(),
      tasteArtists: [{ id: "UC_FAV", name: `Fav Artist ${tag}` }],
      tasteGenres: [{ id: "pop", title: "Pop", params: "p-pop" }],
    });

    // Build warm activityScore = 10: 10 distinct plays (latest is wm-wseed)
    const warmTracks: Array<Awaited<ReturnType<typeof seedDbTrack>>> = [];
    for (let i = 0; i < 9; i += 1) {
      warmTracks.push(await seedDbTrack(`wm-wh-${i}-${tag}`, `History ${i} ${tag}`, `Hist Artist ${i}`));
    }
    const latestSeed = await seedDbTrack(`wm-wseed-${tag}`, `Warm Seed ${tag}`, "Warm Seed Artist");
    warmTracks.push(latestSeed);

    const baseTime = Date.now() - 60_000;
    await db!.insert(playHistory).values(
      warmTracks.map((t, idx) => ({
        userId,
        trackId: t.id,
        playedAt: new Date(baseTime + idx * 1000),
      }))
    );

    const warmFeed = await getHomeRecommendationsFeed({
      musicProvider: fake.musicProvider,
      userId,
      limit: 2,
    });
    expect(warmFeed.stage).toBe("warm");
    expect(warmFeed.activityScore).toBe(10);
    expect(warmFeed.genreShelves).toEqual([]);
    // Taste Warm (rank 1 = 0.8695 + 0.25 = 1.1195) edges out Neutral Warm (rank 0 = 1.0)
    expect(warmFeed.primaryShelf.tracks[0]?.title).toBe(`Taste Warm ${tag}`);
    expect(fake.getArtistProfile).not.toHaveBeenCalled();

    // Suppress ALL history tracks and verify fallback to taste profile when recent history is suppressed
    const tag2 = randomUUID().slice(0, 8);
    const { userId: fallbackUserId } = await registerUser(app, `warm-fb-${tag2}`);
    await db!.insert(userPreferences).values({
      userId: fallbackUserId,
      discoveryMode: "discover",
      exploreRegion: "VN",
      onboardingStatus: "completed",
      onboardingCompletedAt: new Date(),
      tasteArtists: [{ id: "UC_FAV", name: `Fav Artist ${tag}` }],
      tasteGenres: [],
    });
    // 5 likes (+10 = warm) with NO play history — WAIT: test suppressed play history with 0 likes
    const supTrack = await seedDbTrack(`wm-wsup-${tag2}`, `Suppressed Seed ${tag2}`, "Sup Artist");
    await db!.insert(playHistory).values({ userId: fallbackUserId, trackId: supTrack.id });
    await applyTrackFeedback(fallbackUserId, supTrack.id, "not_interested");
    // Give warm stage via 0 plays + suppressed history? Wait: suppressed track doesn't count in activityScore,
    // so test warm fallback via 5 likes suppressed? Liked tracks are never suppressed.
    // Instead test getHomeRecommendationsFeed when behavioral seed history is all suppressed and user has taste profile.
    const fbFeed = await getHomeRecommendationsFeed({
      musicProvider: fake.musicProvider,
      userId: fallbackUserId,
      limit: 4,
    });
    expect(fbFeed.primaryShelf.tracks.map((t) => t.title)).toContain(`Fallback Taste 1 ${tag}`);
  });

  it("mixes ~30% onboarding artist candidates during warming autoplay, and keeps radio=1 strictly locked to single seed", async () => {
    const tag = randomUUID().slice(0, 8);
    const fake = createFakeWarmupMusic({
      profiles: {
        UC_ONB_1: {
          topTracks: [
            makeCandidate(trackSource(`wm-onb1a-${tag}`), `Onboard 1A ${tag}`, `Onb Artist 1 ${tag}`),
            makeCandidate(trackSource(`wm-onb1b-${tag}`), `Onboard 1B ${tag}`, `Onb Artist 1 ${tag}`),
          ],
          albums: [],
        },
        UC_ONB_2: {
          topTracks: [
            makeCandidate(trackSource(`wm-onb2a-${tag}`), `Onboard 2A ${tag}`, `Onb Artist 2 ${tag}`),
            makeCandidate(trackSource(`wm-onb2b-${tag}`), `Onboard 2B ${tag}`, `Onb Artist 2 ${tag}`),
          ],
          albums: [],
        },
      },
      pools: {
        [`wm-aseed-${tag}`]: {
          relatedSongs: Array.from({ length: 7 }, (_, i) =>
            makeCandidate(
              trackSource(`wm-ar-${i}-${tag}`),
              `Autoplay SeedRel ${i} ${tag}`,
              `SeedRel Artist ${i} ${tag}`
            )
          ),
          upNextSongs: [],
          similarArtists: [],
          similarArtistTracks: [],
          sameArtistTracks: [],
          relatedAlbums: [],
          metaBySourceId: {},
        },
        [`wm-bseed-${tag}`]: {
          relatedSongs: [
            makeCandidate(trackSource(`wm-br-0-${tag}`), `Second Seed Only ${tag}`, `Second Artist ${tag}`),
          ],
          upNextSongs: [],
          similarArtists: [],
          similarArtistTracks: [],
          sameArtistTracks: [],
          relatedAlbums: [],
          metaBySourceId: {},
        },
      },
    });

    const app = createApp({ storageProvider: new StubStorage(), musicProvider: fake.musicProvider });
    const { agent, userId } = await registerUser(app, `auto-${tag}`);
    const seedA = await seedDbTrack(`wm-aseed-${tag}`, `Autoplay Seed A ${tag}`, "Seed A Artist");
    const seedB = await seedDbTrack(`wm-bseed-${tag}`, `Autoplay Seed B ${tag}`, "Seed B Artist");

    await db!.insert(userPreferences).values({
      userId,
      discoveryMode: "discover",
      exploreRegion: "VN",
      onboardingStatus: "completed",
      onboardingCompletedAt: new Date(),
      tasteArtists: [
        { id: "UC_ONB_1", name: `Onb Artist 1 ${tag}` },
        { id: "UC_ONB_2", name: `Onb Artist 2 ${tag}` },
        { id: "UC_ONB_3", name: `Onb Artist 3 ${tag}` }, // should only fetch up to 2 onboarding artists
      ],
      tasteGenres: [],
    });
    await db!.insert(playHistory).values({ userId, trackId: seedA.id }); // activityScore = 1 -> warming

    // Autoplay (!radio) during warming mixes ~30% onboarding artists from at most 2 artists
    const autoRes = await agent.get(`/api/recommendations?seeds=${seedA.id}&mode=discover&limit=10`);
    expect(autoRes.status).toBe(200);
    const autoBody = relatedTracksResponseSchema.parse(autoRes.body);
    expect(fake.getArtistProfile).toHaveBeenCalledTimes(2);
    expect(fake.getArtistProfile).toHaveBeenCalledWith("UC_ONB_1", {
      artistName: `Onb Artist 1 ${tag}`,
      region: "VN",
    });
    expect(fake.getArtistProfile).toHaveBeenCalledWith("UC_ONB_2", {
      artistName: `Onb Artist 2 ${tag}`,
      region: "VN",
    });
    const onboardInAuto = autoBody.tracks.filter(
      (t) =>
        t.title.startsWith("Onboard 1") || t.title.startsWith("Onboard 2")
    );
    expect(onboardInAuto.length).toBeGreaterThanOrEqual(2);
    expect(onboardInAuto.length).toBeLessThanOrEqual(4);
    expect(autoBody.reasonByTrackId?.[onboardInAuto[0]!.id]?.kind).toBe("taste_artist");

    // radio=1 stays strictly locked to seedA without calling getArtistProfile or injecting onboarding artists
    fake.getArtistProfile.mockClear();
    const radioRes = await getRecommendations({
      database: db!,
      musicProvider: fake.musicProvider,
      userId,
      seedTracks: [seedA, seedB],
      excludeIds: [],
      limit: 10,
      mode: "discover",
      radio: true,
    });
    expect(fake.getArtistProfile).not.toHaveBeenCalled();
    expect(radioRes.tracks.some((t) => t.title.startsWith("Onboard "))).toBe(false);
    expect(radioRes.tracks.some((t) => t.title.includes("Second Seed Only"))).toBe(false);
    for (const track of radioRes.tracks) {
      expect(radioRes.reasonByTrackId[track.id]?.kind).toBe("radio");
    }
  });
});

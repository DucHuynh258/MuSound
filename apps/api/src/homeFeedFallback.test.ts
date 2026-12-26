import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  type ExploreOverviewResponse,
  type ExploreRegion,
  type MoodGenreItem,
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

function makeOverview(
  region: ExploreRegion,
  regionalTracks: SearchCandidate[],
  moods: MoodGenreItem[] = [
    { id: "m-pop", title: "V-Pop", params: "params-vpop", section: "genre" },
    { id: "m-chill", title: "Thư giãn", params: "params-chill", section: "mood" },
  ]
): ExploreOverviewResponse {
  return {
    region,
    moods,
    shelves: [
      {
        id: `chart-${region.toLowerCase()}`,
        title: `Bảng xếp hạng ${region}`,
        subtitle: "Top bài hát",
        items: regionalTracks.map((track) => ({ kind: "track", track })),
      },
    ],
  };
}

function createFakeFallbackMusic(config: {
  overviewByRegion?: Partial<Record<ExploreRegion, ExploreOverviewResponse>>;
  overviewError?: Error;
}) {
  const getExploreOverview = vi.fn(
    async (region: ExploreRegion = "VN"): Promise<ExploreOverviewResponse> => {
      if (config.overviewError) {
        throw config.overviewError;
      }
      return config.overviewByRegion?.[region] ?? { region, moods: [], shelves: [] };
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
    getExploreOverview,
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

  return { provider, getExploreOverview };
}

describe.skipIf(!db)("cold-start fallback home feed for skipped/pending users", () => {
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
    const email = `hffb-${tag}-${randomUUID().slice(0, 8)}@example.test`;
    createdEmails.push(email);
    const res = await agent.post("/api/auth/register").send({
      email,
      password: "Password123!",
      displayName: `Fallback ${tag}`,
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

  it("blends ~75% regional chart tracks with up to 25% community trending tracks for skipped users with quality guards, regionalShelf, and moods", async () => {
    const tag = randomUUID().slice(0, 8);
    const regionalTracks: SearchCandidate[] = [];
    for (let i = 1; i <= 16; i += 1) {
      const sid = `fb-reg-${i}-${tag}`;
      createdSourceIds.push(sid);
      regionalTracks.push(makeCandidate(sid, `Regional Song ${i}`, `Reg Artist ${i}`));
    }
    // Add a junk track, a songKey duplicate, and a 3rd track by Reg Artist 1
    const junkSid = `fb-reg-junk-${tag}`;
    const dupSid = `fb-reg-dup-${tag}`;
    const cap2Sid = `fb-reg-cap2-${tag}`;
    const cap3Sid = `fb-reg-cap3-${tag}`;
    createdSourceIds.push(junkSid, dupSid, cap2Sid, cap3Sid);
    regionalTracks.unshift(
      makeCandidate(junkSid, "Top Hits Nonstop 2 Hours Mix", "DJ Junk", 7200),
      makeCandidate(dupSid, "Regional Song 1 (Official Music Video)", "Reg Artist 1"),
      makeCandidate(cap2Sid, "Extra Song A", "Reg Artist 1"),
      makeCandidate(cap3Sid, "Extra Song B", "Reg Artist 1")
    );

    const moods: MoodGenreItem[] = [
      { id: "m-vpop", title: "V-Pop", params: "p-vpop", section: "genre" },
      { id: "m-relax", title: "Thư giãn", params: "p-relax", section: "mood" },
    ];
    const mock = createFakeFallbackMusic({
      overviewByRegion: {
        VN: makeOverview("VN", regionalTracks, moods),
      },
    });
    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const listener = await registerUser(app, `lis-${tag}`);
    const skipped = await registerUser(app, `skip-${tag}`);

    // Seed 7 community tracks liked by another user (distinctly scoped by tag)
    const commRows = [];
    for (let i = 1; i <= 7; i += 1) {
      const row = await seedYouTubeTrack(
        `fb-comm-${i}-${tag}`,
        `Community Hit ${i} ${tag}`,
        `Comm Artist ${i} ${tag}`
      );
      commRows.push(row);
    }
    // Boost our seeded community tracks above any stale rows in shared DB via extra likes/plays
    const booster = await registerUser(app, `boost-${tag}`);
    const booster2 = await registerUser(app, `boost2-${tag}`);
    const now = new Date();
    for (const row of commRows) {
      await db!.insert(likes).values([
        { userId: listener.userId, trackId: row.id, createdAt: now },
        { userId: booster.userId, trackId: row.id, createdAt: now },
        { userId: booster2.userId, trackId: row.id, createdAt: now },
      ]);
      await db!.insert(playHistory).values({ userId: listener.userId, trackId: row.id, playedAt: now });
    }

    const skipRes = await skipped.agent.post("/api/onboarding/skip");
    expect(skipRes.status).toBe(200);

    const homeRes = await skipped.agent.get("/api/recommendations/home?limit=20");
    expect(homeRes.status).toBe(200);
    const feed = homeFeedResponseSchema.parse(homeRes.body);

    expect(feed.stage).toBe("cold");
    expect(feed.activityScore).toBe(0);
    expect(feed.onboardingStatus).toBe("skipped");
    expect(feed.primaryShelf.tracks).toHaveLength(20);
    expect(feed.regionalShelf).not.toBeNull();
    expect(feed.regionalShelf!.title).toBe("Nổi bật tại Việt Nam");
    expect(feed.moods).toEqual(moods);

    // Persisted valid UUIDs in DB
    const primaryIds = feed.primaryShelf.tracks.map((t) => t.id);
    const dbRows = await db!.select().from(tracks).where(inArray(tracks.id, primaryIds));
    expect(dbRows).toHaveLength(20);

    // Blend ratio: 15 regional (75%) + 5 community (25%)
    const reasons = feed.primaryShelf.reasonByTrackId ?? {};
    const regionalCount = feed.primaryShelf.tracks.filter(
      (t) => reasons[t.id]?.kind === "regional_chart"
    ).length;
    const communityCount = feed.primaryShelf.tracks.filter(
      (t) => reasons[t.id]?.kind === "community_trending"
    ).length;
    expect(regionalCount).toBe(15);
    expect(communityCount).toBe(5);

    // Junk excluded, songKey dedupe applied, max 2 tracks per artist
    const primarySourceIds = feed.primaryShelf.tracks.map((t) => t.sourceId);
    expect(primarySourceIds).not.toContain(junkSid);
    const regSong1Matches = feed.primaryShelf.tracks.filter((t) =>
      /^regional song 1(?:\s*\(|$)/i.test(t.title)
    );
    expect(regSong1Matches).toHaveLength(1);
    const artist1Tracks = feed.primaryShelf.tracks.filter((t) => t.artist === "Reg Artist 1");
    expect(artist1Tracks.length).toBeLessThanOrEqual(2);
  });

  it("excludes suppressed tracks (and songKey duplicates) and already-heard community tracks", async () => {
    const tag = randomUUID().slice(0, 8);
    const regSupSid = `fb-sup-reg-${tag}`;
    const regSupDupSid = `fb-sup-reg-dup-${tag}`;
    const regKeepSid = `fb-sup-reg-keep-${tag}`;
    const heardCommSid = `fb-sup-comm-heard-${tag}`;
    const freshCommSid = `fb-sup-comm-fresh-${tag}`;
    createdSourceIds.push(regSupSid, regSupDupSid, regKeepSid);

    const mock = createFakeFallbackMusic({
      overviewByRegion: {
        VN: makeOverview("VN", [
          makeCandidate(regSupSid, `Blocked Song ${tag}`, "Artist Block"),
          makeCandidate(regSupDupSid, `Blocked Song ${tag} (Official Audio)`, "Artist Block"),
          makeCandidate(regKeepSid, `Allowed Regional ${tag}`, "Artist Keep"),
        ]),
      },
    });
    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const otherA = await registerUser(app, `otha-${tag}`);
    const otherB = await registerUser(app, `othb-${tag}`);
    const user = await registerUser(app, `sup-${tag}`);

    const tBlocked = await seedYouTubeTrack(regSupSid, `Blocked Song ${tag}`, "Artist Block");
    const tHeardComm = await seedYouTubeTrack(
      heardCommSid,
      `Heard Community ${tag}`,
      `Comm Heard ${tag}`
    );
    const tFreshComm = await seedYouTubeTrack(
      freshCommSid,
      `Fresh Community ${tag}`,
      `Comm Fresh ${tag}`
    );

    const now = new Date();
    // Boost both community tracks strongly above any unrelated DB rows
    await db!.insert(likes).values([
      { userId: otherA.userId, trackId: tHeardComm.id, createdAt: now },
      { userId: otherB.userId, trackId: tHeardComm.id, createdAt: now },
      { userId: otherA.userId, trackId: tFreshComm.id, createdAt: now },
      { userId: otherB.userId, trackId: tFreshComm.id, createdAt: now },
    ]);

    // User marks regSupSid as not_interested and also has heardCommSid in playHistory with negative feedback (activityScore stays 0)
    await db!.insert(playHistory).values({
      userId: user.userId,
      trackId: tHeardComm.id,
      playedAt: now,
    });
    const fb1 = await user.agent
      .post("/api/library/feedback")
      .send({ trackId: tHeardComm.id, event: "suggestion_skipped" });
    expect(fb1.status).toBe(200);
    const fb2 = await user.agent
      .post("/api/library/feedback")
      .send({ trackId: tBlocked.id, event: "not_interested" });
    expect(fb2.status).toBe(200);

    await user.agent.post("/api/onboarding/skip");

    const homeRes = await user.agent.get("/api/recommendations/home?limit=20");
    expect(homeRes.status).toBe(200);
    const feed = homeFeedResponseSchema.parse(homeRes.body);

    expect(feed.stage).toBe("cold");
    expect(feed.activityScore).toBe(0);
    const primarySourceIds = feed.primaryShelf.tracks.map((t) => t.sourceId);
    const communitySourceIds = feed.communityShelf?.tracks.map((t) => t.sourceId) ?? [];

    expect(primarySourceIds).not.toContain(regSupSid);
    expect(primarySourceIds).not.toContain(regSupDupSid);
    expect(primarySourceIds).not.toContain(heardCommSid);
    expect(primarySourceIds).toContain(regKeepSid);
    expect(primarySourceIds).toContain(freshCommSid);
    expect(communitySourceIds).not.toContain(regSupSid);
  });

  it("populates localized regionalShelf and moods for pending no-taste users and gracefully degrades when upstream fails", async () => {
    const tag = randomUUID().slice(0, 8);
    const krSid = `fb-kr-${tag}`;
    createdSourceIds.push(krSid);
    const krMoods: MoodGenreItem[] = [
      { id: "k-pop", title: "K-Pop", params: "p-kpop", section: "genre" },
    ];
    const okMock = createFakeFallbackMusic({
      overviewByRegion: {
        KR: makeOverview("KR", [makeCandidate(krSid, `Seoul Song ${tag}`, "KR Artist")], krMoods),
      },
    });
    const okApp = createApp({ storageProvider: new StubStorage(), musicProvider: okMock.provider });
    const pendingUser = await registerUser(okApp, `pend-${tag}`);
    await pendingUser.agent.patch("/api/preferences").send({ exploreRegion: "KR" });

    const okRes = await pendingUser.agent.get("/api/recommendations/home?limit=8");
    expect(okRes.status).toBe(200);
    const okFeed = homeFeedResponseSchema.parse(okRes.body);
    expect(okFeed.onboardingStatus).toBe("pending");
    expect(okFeed.stage).toBe("cold");
    expect(okFeed.regionalShelf?.title).toBe("Nổi bật tại Hàn Quốc");
    expect(okFeed.moods).toEqual(krMoods);
    expect(okFeed.primaryShelf.tracks.map((t) => t.sourceId)).toContain(krSid);

    // Upstream failure degrades cleanly without 500
    const failMock = createFakeFallbackMusic({
      overviewError: new Error("YT Music unavailable"),
    });
    const failApp = createApp({
      storageProvider: new StubStorage(),
      musicProvider: failMock.provider,
    });
    const failUser = await registerUser(failApp, `fail-${tag}`);
    await failUser.agent.post("/api/onboarding/skip");

    const failRes = await failUser.agent.get("/api/recommendations/home?limit=8");
    expect(failRes.status).toBe(200);
    const failFeed = homeFeedResponseSchema.parse(failRes.body);
    expect(failFeed.regionalShelf).toBeNull();
    expect(failFeed.moods).toEqual([]);
    const reasons = failFeed.primaryShelf.reasonByTrackId ?? {};
    for (const track of failFeed.primaryShelf.tracks) {
      expect(reasons[track.id]?.kind).toBe("community_trending");
    }
  });

  it("also attaches regionalShelf and moods when an onboarded cold-start user has thin primary results", async () => {
    const tag = randomUUID().slice(0, 8);
    const thinArtistSid = `fb-thin-a-${tag}`;
    const regSid = `fb-thin-reg-${tag}`;
    createdSourceIds.push(thinArtistSid, regSid);
    const moods: MoodGenreItem[] = [
      { id: "m-indie", title: "Indie", params: "p-indie", section: "genre" },
    ];
    const mock = createFakeFallbackMusic({
      overviewByRegion: {
        VN: makeOverview("VN", [makeCandidate(regSid, `Chart Fill ${tag}`, "Chart Artist")], moods),
      },
    });
    mock.provider.getArtistProfile = vi.fn(async () => ({
      topTracks: [makeCandidate(thinArtistSid, `Only Song ${tag}`, "Thin Artist")],
      albums: [],
    }));

    const app = createApp({ storageProvider: new StubStorage(), musicProvider: mock.provider });
    const onboarded = await registerUser(app, `thin-${tag}`);
    await onboarded.agent.post("/api/onboarding/complete").send({
      exploreRegion: "VN",
      tasteArtists: [{ id: "UC_thin", name: "Thin Artist", thumbnailUrl: null }],
      tasteGenres: [],
    });

    const res = await onboarded.agent.get("/api/recommendations/home?limit=20");
    expect(res.status).toBe(200);
    const feed = homeFeedResponseSchema.parse(res.body);
    expect(feed.stage).toBe("cold");
    expect(feed.primaryShelf.tracks.map((t) => t.sourceId)).toContain(thinArtistSid);
    expect(feed.regionalShelf?.title).toBe("Nổi bật tại Việt Nam");
    expect(feed.moods).toEqual(moods);
  });
});

import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { type SearchCandidate, relatedTracksResponseSchema } from "@musound/shared";
import { inArray } from "drizzle-orm";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { trackFeedback, tracks, users, likes, playHistory } from "./db/schema.js";
import { applyTrackFeedback } from "./services/feedback.js";
import type { MusicProvider } from "./services/music.js";
import type { DiscoveryPool } from "./services/ytMusicMetadata.js";
import {
  computeQualityAndFreshnessBonus,
  detectTrackLanguage,
  interleaveBySeed,
  isJunkCandidate,
  rankRecommendationCandidates,
  songKey,
} from "./services/recommendations.js";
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

class FakeSeedMusicProvider implements MusicProvider {
  relatedBySourceId = new Map<string, SearchCandidate[]>();
  poolBySourceId = new Map<string, DiscoveryPool>();

  async search() {
    return [];
  }
  async resolveUrl() {
    return {
      sourceId: "stub",
      title: "Stub",
      artist: "Artist",
      durationSec: 200,
      thumbnailUrl: null,
      webpageUrl: "https://www.youtube.com/watch?v=stub",
    };
  }
  async resolvePlaylist() {
    return { playlistId: "PL", title: "PL", description: null, entries: [], truncated: false };
  }
  async getRelated(sourceId: string, limit?: number): Promise<SearchCandidate[]> {
    const items = this.relatedBySourceId.get(sourceId) ?? [];
    return typeof limit === "number" ? items.slice(0, limit) : items;
  }
  async getDiscoveryPool(sourceId: string): Promise<DiscoveryPool> {
    const custom = this.poolBySourceId.get(sourceId);
    if (custom) {
      return custom;
    }
    return {
      relatedSongs: this.relatedBySourceId.get(sourceId) ?? [],
      upNextSongs: [],
      similarArtists: [],
      similarArtistTracks: [],
      relatedAlbums: [],
    };
  }
  async getDirectStreamUrl() {
    return { url: "https://cdn.example.test/a.m4a", contentType: "audio/mp4" };
  }
  async openStreamProxy() {
    return { stream: Readable.from([]), contentType: "audio/mp4", contentLength: 0 };
  }
  async downloadLightweightAudio() {
    return { mimeType: "audio/mp4", fileSizeBytes: 0 };
  }
}

describe("recommendations pure helpers", () => {
  it("filters junk candidates by duration and title while keeping remix", () => {
    expect(isJunkCandidate({ title: "Chill Beats", durationSec: 721 })).toBe(true);
    expect(isJunkCandidate({ title: "Lofi 1 hour study", durationSec: 200 })).toBe(true);
    expect(isJunkCandidate({ title: "Nhạc buồn 1 giờ", durationSec: 200 })).toBe(true);
    expect(isJunkCandidate({ title: "Summer Mix 2026", durationSec: 200 })).toBe(true);
    expect(isJunkCandidate({ title: "Full Album", durationSec: 200 })).toBe(true);
    expect(isJunkCandidate({ title: "Top 10 Ballads", durationSec: 200 })).toBe(true);
    expect(isJunkCandidate({ title: "Liên khúc bolero", durationSec: 200 })).toBe(true);
    expect(isJunkCandidate({ title: "Tuyển tập nhạc trẻ", durationSec: 200 })).toBe(true);
    expect(isJunkCandidate({ title: "Nơi Này Có Anh (Remix)", durationSec: 220 })).toBe(false);
    expect(isJunkCandidate({ title: "Chúng Ta Của Tương Lai", durationSec: 245 })).toBe(false);
  });

  it("normalizes variant titles to identical songKey", () => {
    const base = songKey("Chạy Ngay Đi (Official Music Video)", "Sơn Tùng M-TP");
    expect(songKey("Chạy Ngay Đi (Lyric Video)", "Sơn Tùng M-TP")).toBe(base);
    expect(songKey("Sơn Tùng M-TP - Chạy Ngay Đi | Official Audio", "Sơn Tùng M-TP")).toBe(base);
    expect(songKey("Chay Ngay Di [Live]", "Son Tung M-TP")).toBe(base);
    expect(songKey("Chạy Ngay Đi ft. Snoop Dogg", "Sơn Tùng M-TP")).toBe(base);
    expect(songKey("Lạc Trôi", "Sơn Tùng M-TP")).not.toBe(base);
  });

  it("interleaves candidate lists round-robin", () => {
    expect(
      interleaveBySeed([
        ["a1", "a2", "a3"],
        ["b1", "b2"],
        ["c1"],
      ])
    ).toEqual(["a1", "b1", "c1", "a2", "b2", "a3"]);
  });

  it("re-ranks candidates by multi-seed consensus, taste affinity, feedback, and artist diversity", () => {
    const mk = (sourceId: string, artist: string): SearchCandidate => ({
      sourceId,
      title: `Track ${sourceId}`,
      artist,
      durationSec: 200,
      thumbnailUrl: null,
      webpageUrl: `https://www.youtube.com/watch?v=${sourceId}`,
    });

    const ranked = rankRecommendationCandidates(
      [
        [
          { candidate: mk("same-1", "Repeat Artist"), reasonSeedId: "s1" },
          { candidate: mk("same-2", "Repeat Artist"), reasonSeedId: "s1" },
          { candidate: mk("same-3", "Repeat Artist"), reasonSeedId: "s1" },
          { candidate: mk("bad-1", "Skipped Artist"), reasonSeedId: "s1" },
          { candidate: mk("shared", "Neutral Artist"), reasonSeedId: "s1" },
        ],
        [
          { candidate: mk("liked-1", "Liked Artist"), reasonSeedId: "s2" },
          { candidate: mk("shared", "Neutral Artist"), reasonSeedId: "s2" },
        ],
      ],
      {
        likedArtistCounts: new Map([["liked artist", 3]]),
        recentArtistCounts: new Map([["liked artist", 2]]),
        artistFeedbackScore: new Map([["skipped artist", -3]]),
      },
      2
    );

    const ids = ranked.map((r) => r.candidate.sourceId);
    // "shared" appears in both seeds -> consensus boosts it to #1.
    expect(ids[0]).toBe("shared");
    // "liked-1" gets liked+recent bonus and ranks ahead of "bad-1" and overflow.
    expect(ids.indexOf("liked-1")).toBeLessThan(ids.indexOf("bad-1"));
    // "same-3" exceeds per-artist cap of 2 so it is pushed to overflow after non-repeat artists.
    expect(ids[ids.length - 1]).toBe("same-3");
    // "bad-1" is penalized below the first two "Repeat Artist" tracks.
    expect(ids.indexOf("same-1")).toBeLessThan(ids.indexOf("bad-1"));
    expect(ids.indexOf("same-2")).toBeLessThan(ids.indexOf("bad-1"));
  });
});

describe("GET /api/recommendations HTTP seam", () => {
  const createdEmails: string[] = [];
  const createdSourceIds: string[] = [];
  const createdTrackIds: string[] = [];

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
      await db.delete(trackFeedback).where(inArray(trackFeedback.trackId, createdTrackIds));
      await db.delete(tracks).where(inArray(tracks.id, createdTrackIds));
      createdTrackIds.length = 0;
    }
    if (createdEmails.length > 0) {
      await db.delete(users).where(inArray(users.email, createdEmails));
      createdEmails.length = 0;
    }
  });

  function makeCandidate(sourceId: string, title: string, artist: string, durationSec = 210): SearchCandidate {
    createdSourceIds.push(sourceId);
    return {
      sourceId,
      title,
      artist,
      durationSec,
      thumbnailUrl: `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`,
      webpageUrl: `https://www.youtube.com/watch?v=${sourceId}`,
    };
  }

  it("interleaves multi-seed results, filters junk/variants/suppressed tracks, and returns reasonSeedByTrackId", async () => {
    const musicProvider = new FakeSeedMusicProvider();
    const app = createApp({ storageProvider: new StubStorage(), musicProvider });
    const email = `rec-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const reg = await agent
      .post("/api/auth/register")
      .send({ email, password: "password123", displayName: "Rec User" });
    expect(reg.status).toBe(201);
    const userId = reg.body.user.id as string;

    const tag = randomUUID().slice(0, 8);
    const [seedA] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `seedA-${tag}`,
        title: `Seed Song A ${tag}`,
        artist: "Artist A",
        durationSec: 200,
        cacheStatus: "none",
      })
      .returning();
    const [seedB] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `seedB-${tag}`,
        title: `Seed Song B ${tag}`,
        artist: "Artist B",
        durationSec: 210,
        cacheStatus: "none",
      })
      .returning();
    const [suppressedTrack] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `sup-${tag}`,
        title: `Suppressed Song ${tag}`,
        artist: "Artist S",
        durationSec: 190,
        cacheStatus: "none",
      })
      .returning();
    createdTrackIds.push(seedA.id, seedB.id, suppressedTrack.id);

    await applyTrackFeedback(userId, suppressedTrack.id, "not_interested");

    musicProvider.relatedBySourceId.set(seedA.sourceId!, [
      makeCandidate(`sup-${tag}`, `Suppressed Song ${tag}`, "Artist S"),
      makeCandidate(`junk-${tag}`, `Mega Mix 1 hour ${tag}`, "DJ", 4000),
      makeCandidate(`a1-${tag}`, `Alpha Track ${tag} (Official Video)`, "Artist Alpha"),
      makeCandidate(`a1dup-${tag}`, `Alpha Track ${tag} (Lyric Video)`, "Artist Alpha"),
      makeCandidate(`a2-${tag}`, `Gamma Track ${tag}`, "Artist Gamma"),
    ]);
    musicProvider.relatedBySourceId.set(seedB.sourceId!, [
      makeCandidate(`b1-${tag}`, `Beta Track ${tag} Remix`, "Artist Beta"),
      makeCandidate(`b2-${tag}`, `Delta Track ${tag}`, "Artist Delta"),
    ]);

    const res = await agent.get(`/api/recommendations?seeds=${seedA.id},${seedB.id}&limit=4`);
    expect(res.status).toBe(200);
    const body = relatedTracksResponseSchema.parse(res.body);
    expect(body.seedTrackId).toBe(seedA.id);
    const titles = body.tracks.map((t) => t.title);
    expect(titles).toEqual([
      `Alpha Track ${tag} (Official Video)`,
      `Gamma Track ${tag}`,
      `Beta Track ${tag} Remix`,
      `Delta Track ${tag}`,
    ]);
    expect(body.reasonSeedByTrackId?.[body.tracks[0]!.id]).toBe(seedA.id);
    expect(body.reasonSeedByTrackId?.[body.tracks[2]!.id]).toBe(seedB.id);
  });

  it("supports v5 discovery modes, 14-day cooldown, songKey dedupe, similar artists, and radio=1", async () => {
    const musicProvider = new FakeSeedMusicProvider();
    const app = createApp({ storageProvider: new StubStorage(), musicProvider });
    const agent = request.agent(app);
    const tag = randomUUID().slice(0, 8);
    const email = `rec-v5-${tag}@example.com`;
    createdEmails.push(email);
    const registerRes = await agent.post("/api/auth/register").send({
      email,
      password: "password123",
      displayName: "Discovery Listener",
    });
    expect(registerRes.status).toBe(201);
    const userId = registerRes.body.user.id as string;

    const [seedA] = await db!
      .insert(tracks)
      .values({ sourceType: "youtube", sourceId: `v5-sa-${tag}`, title: `Seed A ${tag}`, artist: "Seed Artist A", durationSec: 200, cacheStatus: "none" })
      .returning();
    const [seedB] = await db!
      .insert(tracks)
      .values({ sourceType: "youtube", sourceId: `v5-sb-${tag}`, title: `Seed B ${tag}`, artist: "Seed Artist B", durationSec: 210, cacheStatus: "none" })
      .returning();
    const [recentTrack] = await db!
      .insert(tracks)
      .values({ sourceType: "youtube", sourceId: `v5-rec-${tag}`, title: `Cooldown Song ${tag} (Official MV)`, artist: "Old Artist", durationSec: 200, cacheStatus: "none" })
      .returning();
    const [oldHeard1] = await db!
      .insert(tracks)
      .values({ sourceType: "youtube", sourceId: `v5-h1-${tag}`, title: `Old Fav One ${tag}`, artist: "Fav Artist 1", durationSec: 200, cacheStatus: "none" })
      .returning();
    const [oldHeard2] = await db!
      .insert(tracks)
      .values({ sourceType: "youtube", sourceId: `v5-h2-${tag}`, title: `Old Fav Two ${tag}`, artist: "Fav Artist 2", durationSec: 200, cacheStatus: "none" })
      .returning();
    const [oldHeard3] = await db!
      .insert(tracks)
      .values({ sourceType: "youtube", sourceId: `v5-h3-${tag}`, title: `Old Fav Three ${tag}`, artist: "Fav Artist 3", durationSec: 200, cacheStatus: "none" })
      .returning();
    createdTrackIds.push(seedA.id, seedB.id, recentTrack.id, oldHeard1.id, oldHeard2.id, oldHeard3.id);

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    await db!.insert(playHistory).values([
      { userId, trackId: recentTrack.id, playedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) },
      { userId, trackId: oldHeard1.id, playedAt: thirtyDaysAgo },
      { userId, trackId: oldHeard2.id, playedAt: thirtyDaysAgo },
      { userId, trackId: oldHeard3.id, playedAt: thirtyDaysAgo },
    ]);
    await db!.insert(likes).values({ userId, trackId: oldHeard1.id });

    musicProvider.poolBySourceId.set(seedA.sourceId!, {
      relatedSongs: [
        makeCandidate(`v5-rec-dup-${tag}`, `Cooldown Song ${tag} (Lyric Video)`, "Old Artist"),
        makeCandidate(`v5-new1-${tag}`, `Fresh One ${tag}`, "New Artist 1"),
        makeCandidate(`v5-new2-${tag}`, `Fresh Two ${tag}`, "New Artist 2"),
        makeCandidate(`v5-new3-${tag}`, `Fresh Three ${tag}`, "New Artist 3"),
        makeCandidate(`v5-new4-${tag}`, `Fresh Four ${tag}`, "New Artist 4"),
        makeCandidate(`v5-new1b-${tag}`, `Fresh One Extra ${tag}`, "New Artist 1"),
        makeCandidate(`v5-h1-${tag}`, `Old Fav One ${tag}`, "Fav Artist 1"),
        makeCandidate(`v5-h2-${tag}`, `Old Fav Two ${tag}`, "Fav Artist 2"),
        makeCandidate(`v5-h3-${tag}`, `Old Fav Three ${tag}`, "Fav Artist 3"),
      ],
      upNextSongs: [
        makeCandidate(`v5-up1-${tag}`, `UpNext Track ${tag}`, "Up Artist"),
      ],
      similarArtists: [{ id: "UCsim1", name: "Sim Artist" }],
      similarArtistTracks: [
        { candidate: makeCandidate(`v5-sim1-${tag}`, `Sim Track ${tag}`, "Sim Artist"), viaArtistName: "Sim Artist" },
      ],
      relatedAlbums: [],
    });
    musicProvider.poolBySourceId.set(seedB.sourceId!, {
      relatedSongs: [
        makeCandidate(`v5-b1-${tag}`, `From B ${tag}`, "B Only Artist"),
      ],
      upNextSongs: [],
      similarArtists: [],
      similarArtistTracks: [],
      relatedAlbums: [],
    });

    // discover mode: 100% novel, excludes cooldown duplicate by songKey, max 1 per new artist, includes similar_artist reason
    const discoverRes = await agent.get(`/api/recommendations?seeds=${seedA.id}&mode=discover&limit=6`);
    expect(discoverRes.status).toBe(200);
    const discoverBody = relatedTracksResponseSchema.parse(discoverRes.body);
    expect(discoverBody.mode).toBe("discover");
    const discoverTitles = discoverBody.tracks.map((t) => t.title);
    expect(discoverTitles).not.toContain(`Cooldown Song ${tag} (Lyric Video)`);
    expect(discoverTitles).not.toContain(`Old Fav One ${tag}`);
    expect(discoverTitles).not.toContain(`Fresh One Extra ${tag}`);
    const simTrack = discoverBody.tracks.find((t) => t.title === `Sim Track ${tag}`);
    expect(simTrack).toBeDefined();
    expect(discoverBody.reasonByTrackId?.[simTrack!.id]?.kind).toBe("similar_artist");
    expect(discoverBody.reasonByTrackId?.[simTrack!.id]?.label).toContain("Sim Artist");

    // balanced mode: ~75% novel / 25% familiar (for limit=4 -> 3 novel, 1 familiar)
    const balancedRes = await agent.get(`/api/recommendations?seeds=${seedA.id}&mode=balanced&limit=4`);
    expect(balancedRes.status).toBe(200);
    const balancedBody = relatedTracksResponseSchema.parse(balancedRes.body);
    expect(balancedBody.mode).toBe("balanced");
    const balancedKinds = balancedBody.tracks.map((t) => balancedBody.reasonByTrackId?.[t.id]?.kind);
    expect(balancedKinds.filter((k) => k === "familiar")).toHaveLength(1);
    expect(balancedKinds[0]).not.toBe("familiar");

    // familiar mode: ~30% novel / 70% familiar (for limit=4 -> 1 novel, 3 familiar)
    const familiarRes = await agent.get(`/api/recommendations?seeds=${seedA.id}&mode=familiar&limit=4`);
    expect(familiarRes.status).toBe(200);
    const familiarBody = relatedTracksResponseSchema.parse(familiarRes.body);
    expect(familiarBody.mode).toBe("familiar");
    const familiarKinds = familiarBody.tracks.map((t) => familiarBody.reasonByTrackId?.[t.id]?.kind);
    expect(familiarKinds.filter((k) => k === "familiar").length).toBeGreaterThanOrEqual(2);

    // radio=1: single seed only (ignores seedB), forces discover, labels "Radio theo ..."
    const radioRes = await agent.get(`/api/recommendations?seeds=${seedA.id},${seedB.id}&radio=1&limit=4`);
    expect(radioRes.status).toBe(200);
    const radioBody = relatedTracksResponseSchema.parse(radioRes.body);
    expect(radioBody.mode).toBe("discover");
    expect(radioBody.tracks.map((t) => t.title)).not.toContain(`From B ${tag}`);
    for (const t of radioBody.tracks) {
      expect(radioBody.reasonByTrackId?.[t.id]?.kind).toBe("radio");
      expect(radioBody.reasonByTrackId?.[t.id]?.label).toBe(`Radio theo ${seedA.title}`);
    }
  });
});

describe("recommendations quality, freshness, language affinity, overlap, and recency helpers", () => {
  const emptySignals = {
    artistFeedbackScore: new Map<string, number>(),
    likedArtistCounts: new Map<string, number>(),
    recentArtistCounts: new Map<string, number>(),
    recentSessionArtistKeys: new Set<string>(),
  };

  function makeCand(sourceId: string, title: string, artist: string): SearchCandidate {
    return {
      sourceId,
      title,
      artist,
      durationSec: 210,
      thumbnailUrl: null,
      webpageUrl: `https://www.youtube.com/watch?v=${sourceId}`,
    };
  }

  it("computes bounded playCount & releaseYear quality/freshness bonus", () => {
    expect(computeQualityAndFreshnessBonus({ playCount: 10_000 }, 2026)).toBeCloseTo(-0.25);
    const highViewBonus = computeQualityAndFreshnessBonus({ playCount: 500_000_000 }, 2026);
    expect(highViewBonus).toBeLessThanOrEqual(0.35);
    expect(highViewBonus).toBeGreaterThan(0.3);
    expect(computeQualityAndFreshnessBonus({ releaseYear: 2025 }, 2026)).toBeCloseTo(0.2);
    expect(computeQualityAndFreshnessBonus({ releaseYear: 2022 }, 2026)).toBeCloseTo(0.1);
    expect(computeQualityAndFreshnessBonus({ releaseYear: 2015 }, 2026)).toBe(0);
    expect(computeQualityAndFreshnessBonus(undefined, 2026)).toBe(0);
  });

  it("detects track scripts and boosts matching Vietnamese tracks while penalizing foreign scripts", () => {
    expect(detectTrackLanguage("Nơi Này Có Anh", "Sơn Tùng M-TP")).toBe("vi");
    expect(detectTrackLanguage("봄날", "BTS")).toBe("ko");
    expect(detectTrackLanguage("夜に駆ける", "YOASOBI")).toBe("ja");
    expect(detectTrackLanguage("晴天", "周杰倫")).toBe("zh");
    expect(detectTrackLanguage("Blinding Lights", "The Weeknd")).toBe("latin");

    const ranked = rankRecommendationCandidates(
      [
        [
          { candidate: makeCand("ko1", "봄날", "BTS"), reasonSeedId: "s1", channel: "related_song" },
          { candidate: makeCand("en1", "Blinding Lights", "The Weeknd"), reasonSeedId: "s1", channel: "related_song" },
          { candidate: makeCand("vi1", "Chúng Ta Của Tương Lai", "Sơn Tùng M-TP"), reasonSeedId: "s1", channel: "related_song" },
        ],
      ],
      emptySignals,
      2,
      { novelScoring: true, seedLanguages: ["vi"], currentYear: 2026 }
    );
    expect(ranked.map((r) => r.candidate.sourceId)).toEqual(["vi1", "en1", "ko1"]);
  });

  it("boosts Up Next ∩ Related overlap and weights seed[0] higher than older seeds", () => {
    const overlapRanked = rankRecommendationCandidates(
      [
        [
          { candidate: makeCand("rel-only", "Track A", "Artist A"), reasonSeedId: "s1", channel: "related_song" },
          { candidate: makeCand("both", "Track B", "Artist B"), reasonSeedId: "s1", channel: "related_song", inRelatedAndUpNext: true },
        ],
      ],
      emptySignals,
      2,
      { novelScoring: true }
    );
    expect(overlapRanked[0]?.candidate.sourceId).toBe("both");

    const recencyRanked = rankRecommendationCandidates(
      [
        [{ candidate: makeCand("from-seed-0", "Seed0 Track", "Artist 0"), reasonSeedId: "s0", channel: "related_song" }],
        [{ candidate: makeCand("from-seed-1", "Seed1 Track", "Artist 1"), reasonSeedId: "s1", channel: "related_song" }],
      ],
      emptySignals,
      2,
      { novelScoring: true }
    );
    expect(recencyRanked[0]?.candidate.sourceId).toBe("from-seed-0");
    expect(recencyRanked[0]!.score).toBeGreaterThan(recencyRanked[1]!.score);
  });
});

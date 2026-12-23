import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { type SearchCandidate, relatedTracksResponseSchema } from "@musound/shared";
import { inArray } from "drizzle-orm";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { trackFeedback, tracks, users } from "./db/schema.js";
import { applyTrackFeedback } from "./services/feedback.js";
import type { MusicProvider } from "./services/music.js";
import {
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
      `Beta Track ${tag} Remix`,
      `Gamma Track ${tag}`,
      `Delta Track ${tag}`,
    ]);
    expect(body.reasonSeedByTrackId?.[body.tracks[0]!.id]).toBe(seedA.id);
    expect(body.reasonSeedByTrackId?.[body.tracks[1]!.id]).toBe(seedB.id);
  });
});

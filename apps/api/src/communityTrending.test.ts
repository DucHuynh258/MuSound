import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { homeFeedResponseSchema } from "@musound/shared";
import { inArray } from "drizzle-orm";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { likes, playHistory, trackFeedback, tracks, users } from "./db/schema.js";
import {
  clearCommunityTrendingCache,
  getCommunityTrending,
} from "./services/communityTrending.js";
import { applyTrackFeedback } from "./services/feedback.js";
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

class StubMusic implements MusicProvider {
  async search() {
    return [];
  }
  async resolveUrl() {
    return {
      sourceId: "stub",
      title: "Stub",
      artist: "Artist",
      durationSec: 180,
      thumbnailUrl: null,
      webpageUrl: "https://www.youtube.com/watch?v=stub",
    };
  }
  async resolvePlaylist() {
    return { playlistId: "PL", title: "PL", description: null, entries: [], truncated: false };
  }
  async getRelated() {
    return [];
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

describe.skipIf(!db)("communityTrending", () => {
  const createdUserIds: string[] = [];
  const createdTrackIds: string[] = [];

  async function createUser(label: string) {
    const id = randomUUID();
    const [row] = await db!
      .insert(users)
      .values({
        id,
        email: `ct-${label}-${id}@example.test`,
        passwordHash: "hash",
        displayName: `CT User ${label}`,
      })
      .returning();
    createdUserIds.push(row!.id);
    return row!;
  }

  async function createYouTubeTrack(title: string, overrides: Partial<typeof tracks.$inferInsert> = {}) {
    const id = randomUUID();
    const [row] = await db!
      .insert(tracks)
      .values({
        id,
        sourceType: "youtube",
        sourceId: `ct-yt-${id}`,
        title,
        artist: "Nghệ sĩ Test",
        durationSec: 210,
        thumbnailUrl: null,
        cacheStatus: "none",
        ...overrides,
      })
      .returning();
    createdTrackIds.push(row!.id);
    return row!;
  }

  async function createUploadTrack(ownerId: string, title: string) {
    const id = randomUUID();
    const [row] = await db!
      .insert(tracks)
      .values({
        id,
        sourceType: "upload",
        sourceId: null,
        title,
        artist: "Private Artist",
        durationSec: 180,
        thumbnailUrl: null,
        cacheStatus: "cached",
        storageKey: `uploads/${id}.mp3`,
        uploadedBy: ownerId,
      })
      .returning();
    createdTrackIds.push(row!.id);
    return row!;
  }

  beforeEach(() => {
    clearCommunityTrendingCache();
  });

  afterEach(async () => {
    clearCommunityTrendingCache();
    if (createdTrackIds.length > 0) {
      await db!.delete(trackFeedback).where(inArray(trackFeedback.trackId, createdTrackIds));
      await db!.delete(playHistory).where(inArray(playHistory.trackId, createdTrackIds));
      await db!.delete(likes).where(inArray(likes.trackId, createdTrackIds));
      await db!.delete(tracks).where(inArray(tracks.id, createdTrackIds));
      createdTrackIds.length = 0;
    }
    if (createdUserIds.length > 0) {
      await db!.delete(users).where(inArray(users.id, createdUserIds));
      createdUserIds.length = 0;
    }
  });

  it("returns a single youtube track with 1 user and 1 play, excludes uploads, and omits listener identities", async () => {
    const listener = await createUser("listener");
    const viewer = await createUser("viewer");
    const ytTrack = await createYouTubeTrack("Bài YouTube Công Khai");
    const uploadTrack = await createUploadTrack(listener.id, "File Cá Nhân Bí Mật");

    const now = new Date("2031-06-01T00:00:00.000Z");
    const playedAt = new Date("2031-05-31T12:00:00.000Z");

    await db!.insert(playHistory).values([
      { userId: listener.id, trackId: ytTrack.id, playedAt },
      { userId: listener.id, trackId: uploadTrack.id, playedAt },
    ]);
    await db!.insert(likes).values({
      userId: listener.id,
      trackId: uploadTrack.id,
      createdAt: playedAt,
    });

    const result = await getCommunityTrending({ userId: viewer.id, now });

    expect(result.window).toBe("30d");
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]!.track.id).toBe(ytTrack.id);
    expect(result.entries[0]!.track.sourceType).toBe("youtube");
    expect(result.entries[0]!.score).toBe(2.5);
    expect(JSON.stringify(result)).not.toContain(listener.id);
    expect(JSON.stringify(result)).not.toContain(listener.email);
    expect(JSON.stringify(result)).not.toContain(uploadTrack.id);
  });

  it("scores tracks by 2 * distinctPlayUsers + 0.5 * playCount + 6 * distinctLikeUsers", async () => {
    const u1 = await createUser("score-1");
    const u2 = await createUser("score-2");
    const viewer = await createUser("score-viewer");

    const trackLiked = await createYouTubeTrack("Được thích");
    const trackMultiUser = await createYouTubeTrack("Nhiều người nghe");
    const trackSingleReplay = await createYouTubeTrack("Một người nghe lại");

    const now = new Date("2031-07-01T00:00:00.000Z");
    const at = new Date("2031-06-25T10:00:00.000Z");

    await db!.insert(likes).values({ userId: u1.id, trackId: trackLiked.id, createdAt: at });
    await db!.insert(playHistory).values([
      { userId: u1.id, trackId: trackMultiUser.id, playedAt: at },
      { userId: u2.id, trackId: trackMultiUser.id, playedAt: at },
      { userId: u1.id, trackId: trackSingleReplay.id, playedAt: at },
      { userId: u1.id, trackId: trackSingleReplay.id, playedAt: at },
      { userId: u1.id, trackId: trackSingleReplay.id, playedAt: at },
    ]);

    const result = await getCommunityTrending({ userId: viewer.id, now });
    expect(result.window).toBe("30d");
    expect(result.entries.map((e) => [e.track.id, e.score])).toEqual([
      [trackLiked.id, 6],
      [trackMultiUser.id, 5],
      [trackSingleReplay.id, 3.5],
    ]);
  });

  it("uses the 30-day window when non-empty and falls back to all-time when empty", async () => {
    const listener = await createUser("window-listener");
    const recentTrack = await createYouTubeTrack("Bài trong 30 ngày");
    const oldTrack = await createYouTubeTrack("Bài cũ hơn 30 ngày");

    await db!.insert(playHistory).values([
      { userId: listener.id, trackId: recentTrack.id, playedAt: new Date("2031-05-20T00:00:00.000Z") },
      { userId: listener.id, trackId: oldTrack.id, playedAt: new Date("2031-04-01T00:00:00.000Z") },
    ]);

    const within30d = await getCommunityTrending({
      userId: listener.id,
      now: new Date("2031-06-01T00:00:00.000Z"),
    });
    expect(within30d.window).toBe("30d");
    expect(within30d.entries.map((e) => e.track.id)).toEqual([recentTrack.id]);

    const emptyWindowFallback = await getCommunityTrending({
      userId: listener.id,
      limit: 100,
      now: new Date("2031-08-01T00:00:00.000Z"),
    });
    expect(emptyWindowFallback.window).toBe("all_time");
    const fallbackIds = emptyWindowFallback.entries.map((e) => e.track.id);
    expect(fallbackIds).toContain(recentTrack.id);
    expect(fallbackIds).toContain(oldTrack.id);
  });

  it("falls back to all-time when the 30-day window contains only junk tracks", async () => {
    const listener = await createUser("junk-window-listener");
    const recentJunk = await createYouTubeTrack("Nonstop 1 Hour Mix", { durationSec: 3600 });
    const olderValid = await createYouTubeTrack("Bài Hợp Lệ Cũ Hơn 30 Ngày");

    await db!.insert(playHistory).values([
      {
        userId: listener.id,
        trackId: recentJunk.id,
        playedAt: new Date("2031-05-25T00:00:00.000Z"),
      },
      {
        userId: listener.id,
        trackId: olderValid.id,
        playedAt: new Date("2031-04-01T00:00:00.000Z"),
      },
    ]);

    const result = await getCommunityTrending({
      userId: listener.id,
      limit: 100,
      now: new Date("2031-06-01T00:00:00.000Z"),
    });

    expect(result.window).toBe("all_time");
    const ids = result.entries.map((e) => e.track.id);
    expect(ids).toContain(olderValid.id);
    expect(ids).not.toContain(recentJunk.id);
  });

  it("filters suppressed tracks per user and excludes junk candidates", async () => {
    const listener = await createUser("filter-listener");
    const userA = await createUser("filter-a");
    const userB = await createUser("filter-b");

    const goodTrack = await createYouTubeTrack("Bài hay bình thường");
    const suppressedTrack = await createYouTubeTrack("Bài bị user A chặn");
    const junkTrack = await createYouTubeTrack("Nonstop 1 Hour Remix", { durationSec: 3600 });

    const now = new Date("2031-09-01T00:00:00.000Z");
    const at = new Date("2031-08-25T10:00:00.000Z");

    await db!.insert(playHistory).values([
      { userId: listener.id, trackId: goodTrack.id, playedAt: at },
      { userId: listener.id, trackId: suppressedTrack.id, playedAt: at },
      { userId: listener.id, trackId: junkTrack.id, playedAt: at },
    ]);

    await applyTrackFeedback(userA.id, suppressedTrack.id, "not_interested");

    const resA = await getCommunityTrending({ userId: userA.id, now });
    expect(resA.entries.map((e) => e.track.id)).toEqual([goodTrack.id]);

    const resB = await getCommunityTrending({ userId: userB.id, now });
    const idsB = resB.entries.map((e) => e.track.id);
    expect(idsB).toContain(goodTrack.id);
    expect(idsB).toContain(suppressedTrack.id);
    expect(idsB).not.toContain(junkTrack.id);
  });

  it("serves GET /api/recommendations/home with auth, valid shape, privacy, and per-user suppression", async () => {
    const app = createApp({ storageProvider: new StubStorage(), musicProvider: new StubMusic() });

    const unauth = await request(app).get("/api/recommendations/home");
    expect(unauth.status).toBe(401);

    const registerUser = async (tag: string) => {
      const email = `ct-http-${tag}-${randomUUID()}@example.test`;
      const agent = request.agent(app);
      const reg = await agent
        .post("/api/auth/register")
        .send({ email, password: "Password123!", displayName: `User ${tag}` });
      expect(reg.status).toBe(201);
      createdUserIds.push(reg.body.user.id);
      return { agent, user: reg.body.user as { id: string; email: string } };
    };

    const userA = await registerUser("a");
    const userB = await registerUser("b");
    const listener = await createUser("http-listener");
    const ytTrack = await createYouTubeTrack("Bài Cộng Đồng HTTP");
    const uploadTrack = await createUploadTrack(userA.user.id, "File Upload HTTP");

    const now = new Date();
    // userA does not like ytTrack so not_interested can suppress it (liked tracks are never suppressed).
    await db!.insert(likes).values([
      { userId: userB.user.id, trackId: ytTrack.id, createdAt: now },
      { userId: listener.id, trackId: ytTrack.id, createdAt: now },
      { userId: userA.user.id, trackId: uploadTrack.id, createdAt: now },
    ]);

    const resA = await userA.agent.get("/api/recommendations/home?limit=25");
    expect(resA.status).toBe(200);
    const parsedA = homeFeedResponseSchema.parse(resA.body);
    expect(parsedA.onboardingStatus).toBe("pending");
    expect(parsedA.stage).toBe("warming");
    expect(parsedA.activityScore).toBe(2);
    expect(parsedA.genreShelves).toEqual([]);
    expect(parsedA.regionalShelf).toBeNull();
    expect(parsedA.moods).toEqual([]);
    expect(parsedA.communityShelf).not.toBeNull();
    expect(parsedA.communityShelf!.title).toBe("Đang thịnh hành trên MuSound");
    expect(parsedA.communityShelf!.tracks.map((t) => t.id)).toContain(ytTrack.id);
    const communityJsonA = JSON.stringify(parsedA.communityShelf);
    expect(communityJsonA).not.toContain(uploadTrack.id);
    expect(communityJsonA).not.toContain(userB.user.id);
    expect(communityJsonA).not.toContain(userB.user.email);
    expect(JSON.stringify(resA.body)).not.toContain(userB.user.id);
    expect(JSON.stringify(resA.body)).not.toContain(userB.user.email);
    expect(JSON.stringify(resA.body)).not.toContain("uploadedBy");

    // Suppress via HTTP for userA only; cache remains valid and filters per user.
    const fb = await userA.agent
      .post("/api/library/feedback")
      .send({ trackId: ytTrack.id, event: "not_interested" });
    expect(fb.status).toBe(200);

    const resAAfter = await userA.agent.get("/api/recommendations/home?limit=25");
    expect(resAAfter.status).toBe(200);
    const parsedAAfter = homeFeedResponseSchema.parse(resAAfter.body);
    const idsAAfter = parsedAAfter.communityShelf?.tracks.map((t) => t.id) ?? [];
    expect(idsAAfter).not.toContain(ytTrack.id);

    const resB = await userB.agent.get("/api/recommendations/home?limit=25");
    expect(resB.status).toBe(200);
    const parsedB = homeFeedResponseSchema.parse(resB.body);
    expect(parsedB.communityShelf?.tracks.map((t) => t.id)).toContain(ytTrack.id);
    expect(JSON.stringify(resB.body)).not.toContain(uploadTrack.id);
  });

  it("caches raw community ranking until clearCommunityTrendingCache is called", async () => {
    const listener = await createUser("cache-listener");
    const track1 = await createYouTubeTrack("Cache Track 1");
    const track2 = await createYouTubeTrack("Cache Track 2");
    const now = new Date();

    await db!.insert(likes).values({ userId: listener.id, trackId: track1.id, createdAt: now });
    const first = await getCommunityTrending({ userId: listener.id, limit: 100 });
    expect(first.entries.map((e) => e.track.id)).toContain(track1.id);

    await db!.insert(likes).values({ userId: listener.id, trackId: track2.id, createdAt: now });
    const cached = await getCommunityTrending({ userId: listener.id, limit: 100 });
    expect(cached.entries.map((e) => e.track.id)).not.toContain(track2.id);

    clearCommunityTrendingCache();
    const fresh = await getCommunityTrending({ userId: listener.id, limit: 100 });
    expect(fresh.entries.map((e) => e.track.id)).toContain(track2.id);
  });
});

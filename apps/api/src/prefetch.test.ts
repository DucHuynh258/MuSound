import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { prefetchTrackResponseSchema } from "@musound/shared";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { playHistory, tracks, users } from "./db/schema.js";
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

describe("POST /api/tracks/:id/prefetch", () => {
  const createdEmails: string[] = [];
  const createdTrackIds: string[] = [];

  afterEach(async () => {
    if (!db) return;
    if (createdTrackIds.length > 0) {
      await db.delete(playHistory).where(inArray(playHistory.trackId, createdTrackIds));
      await db.delete(tracks).where(inArray(tracks.id, createdTrackIds));
      createdTrackIds.length = 0;
    }
    if (createdEmails.length > 0) {
      await db.delete(users).where(inArray(users.email, createdEmails));
      createdEmails.length = 0;
    }
  });

  it("warms direct stream URL for uncached YouTube track without recording play_history, skips cached/upload tracks", async () => {
    const getDirectStreamUrl = vi.fn(async (sourceId: string) => ({
      url: `https://cdn.example.test/${sourceId}.m4a`,
      contentType: "audio/mp4",
    }));
    const musicProvider: MusicProvider = {
      search: async () => [],
      resolveUrl: async () => ({
        sourceId: "s",
        title: "S",
        artist: "A",
        durationSec: 180,
        thumbnailUrl: null,
        webpageUrl: "https://www.youtube.com/watch?v=s",
      }),
      resolvePlaylist: async () => ({
        playlistId: "PL",
        title: "PL",
        description: null,
        entries: [],
        truncated: false,
      }),
      getRelated: async () => [],
      getDirectStreamUrl,
      openStreamProxy: async () => ({
        stream: Readable.from([]),
        contentType: "audio/mp4",
        contentLength: 0,
      }),
      downloadLightweightAudio: async () => ({ mimeType: "audio/mp4", fileSizeBytes: 0 }),
    };

    const app = createApp({ storageProvider: new StubStorage(), musicProvider });
    const email = `prefetch-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const reg = await agent
      .post("/api/auth/register")
      .send({ email, password: "password123", displayName: "Prefetch User" });
    expect(reg.status).toBe(201);
    const userId = reg.body.user.id as string;

    const [uncachedYt] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `pf-${randomUUID().slice(0, 10)}`,
        title: "Uncached YT",
        artist: "Artist",
        durationSec: 200,
        cacheStatus: "none",
      })
      .returning();
    const [cachedYt] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `pfc-${randomUUID().slice(0, 9)}`,
        title: "Cached YT",
        artist: "Artist",
        durationSec: 200,
        cacheStatus: "cached",
        storageKey: "tracks/cached.m4a",
      })
      .returning();
    const [uploadTrack] = await db!
      .insert(tracks)
      .values({
        sourceType: "upload",
        title: "Upload Track",
        artist: "Artist",
        durationSec: 200,
        cacheStatus: "none",
        uploadedBy: userId,
      })
      .returning();
    createdTrackIds.push(uncachedYt.id, cachedYt.id, uploadTrack.id);

    const res1 = await agent.post(`/api/tracks/${uncachedYt.id}/prefetch`);
    expect(res1.status).toBe(200);
    expect(prefetchTrackResponseSchema.parse(res1.body)).toEqual({ warmed: true });
    expect(getDirectStreamUrl).toHaveBeenCalledTimes(1);
    expect(getDirectStreamUrl).toHaveBeenCalledWith(uncachedYt.sourceId);

    // Must NOT record play_history
    const historyRows = await db!
      .select()
      .from(playHistory)
      .where(eq(playHistory.trackId, uncachedYt.id));
    expect(historyRows).toHaveLength(0);

    // Cached and upload tracks return warmed: false without calling provider
    const res2 = await agent.post(`/api/tracks/${cachedYt.id}/prefetch`);
    expect(res2.status).toBe(200);
    expect(prefetchTrackResponseSchema.parse(res2.body)).toEqual({ warmed: false });

    const res3 = await agent.post(`/api/tracks/${uploadTrack.id}/prefetch`);
    expect(res3.status).toBe(200);
    expect(prefetchTrackResponseSchema.parse(res3.body)).toEqual({ warmed: false });
    expect(getDirectStreamUrl).toHaveBeenCalledTimes(1);
  });
});

import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { recordTrackFeedbackResponseSchema } from "@musound/shared";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { likes, trackFeedback, tracks, users } from "./db/schema.js";
import { getSuppressedTrackIds } from "./services/feedback.js";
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

describe("POST /api/library/feedback and track suppression", () => {
  const createdEmails: string[] = [];
  const createdTrackIds: string[] = [];

  async function setupUserAndTrack(label: string) {
    const app = createApp({
      storageProvider: new StubStorage(),
      musicProvider: new StubMusic(),
    });
    const email = `feedback-${label}-${randomUUID()}@example.com`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const reg = await agent
      .post("/api/auth/register")
      .send({ email, password: "password123", displayName: "Feedback User" });
    expect(reg.status).toBe(201);
    const userId = reg.body.user.id as string;

    const [track] = await db!
      .insert(tracks)
      .values({
        sourceType: "youtube",
        sourceId: `fb-${randomUUID().slice(0, 11)}`,
        title: `Track ${label}`,
        artist: "Artist FB",
        durationSec: 200,
        cacheStatus: "none",
      })
      .returning();
    createdTrackIds.push(track.id);

    return { app, agent, userId, track };
  }

  afterEach(async () => {
    if (!db) return;
    if (createdTrackIds.length > 0) {
      await db.delete(trackFeedback).where(inArray(trackFeedback.trackId, createdTrackIds));
      await db.delete(likes).where(inArray(likes.trackId, createdTrackIds));
      await db.delete(tracks).where(inArray(tracks.id, createdTrackIds));
      createdTrackIds.length = 0;
    }
    if (createdEmails.length > 0) {
      await db.delete(users).where(inArray(users.email, createdEmails));
      createdEmails.length = 0;
    }
  });

  it("accumulates score and suppresses at <= -3, then undo_removed lifts suppression", async () => {
    const { agent, userId, track } = await setupUserAndTrack("accum");

    const r1 = await agent
      .post("/api/library/feedback")
      .send({ trackId: track.id, event: "suggestion_removed" });
    expect(r1.status).toBe(200);
    expect(recordTrackFeedbackResponseSchema.parse(r1.body)).toEqual({
      trackId: track.id,
      score: -2,
      suppressed: false,
    });

    const r2 = await agent
      .post("/api/library/feedback")
      .send({ trackId: track.id, event: "suggestion_skipped" });
    expect(r2.status).toBe(200);
    expect(r2.body.score).toBe(-3);
    expect(r2.body.suppressed).toBe(true);

    const suppressed = await getSuppressedTrackIds(userId);
    expect(suppressed.has(track.id)).toBe(true);

    const r3 = await agent
      .post("/api/library/feedback")
      .send({ trackId: track.id, event: "undo_removed" });
    expect(r3.status).toBe(200);
    expect(r3.body.score).toBe(-1);
    expect(r3.body.suppressed).toBe(false);

    const afterUndo = await getSuppressedTrackIds(userId);
    expect(afterUndo.has(track.id)).toBe(false);
  });

  it("supports not_interested and undo_not_interested preserving prior score", async () => {
    const { agent, userId, track } = await setupUserAndTrack("ni");

    await agent
      .post("/api/library/feedback")
      .send({ trackId: track.id, event: "suggestion_completed" });

    const block = await agent
      .post("/api/library/feedback")
      .send({ trackId: track.id, event: "not_interested" });
    expect(block.status).toBe(200);
    expect(block.body.suppressed).toBe(true);
    expect(block.body.score).toBe(-6);
    expect((await getSuppressedTrackIds(userId)).has(track.id)).toBe(true);

    const undo = await agent
      .post("/api/library/feedback")
      .send({ trackId: track.id, event: "undo_not_interested" });
    expect(undo.status).toBe(200);
    expect(undo.body.suppressed).toBe(false);
    expect(undo.body.score).toBe(1);
    expect((await getSuppressedTrackIds(userId)).has(track.id)).toBe(false);
  });

  it("never suppresses liked tracks and liking clears existing feedback", async () => {
    const { agent, userId, track } = await setupUserAndTrack("like");

    // Suppress first
    await agent
      .post("/api/library/feedback")
      .send({ trackId: track.id, event: "not_interested" });
    expect((await getSuppressedTrackIds(userId)).has(track.id)).toBe(true);

    // Liking clears feedback row and lifts suppression
    const likeRes = await agent.post(`/api/tracks/${track.id}/like`);
    expect(likeRes.status).toBe(200);
    expect((await getSuppressedTrackIds(userId)).has(track.id)).toBe(false);

    const rows = await db!
      .select()
      .from(trackFeedback)
      .where(eq(trackFeedback.trackId, track.id));
    expect(rows).toHaveLength(0);

    // Trying to suppress while liked must NOT suppress
    const niRes = await agent
      .post("/api/library/feedback")
      .send({ trackId: track.id, event: "not_interested" });
    expect(niRes.status).toBe(200);
    expect(niRes.body.suppressed).toBe(false);
    expect((await getSuppressedTrackIds(userId)).has(track.id)).toBe(false);
  });
});

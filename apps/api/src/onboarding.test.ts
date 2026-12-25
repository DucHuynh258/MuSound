import { Readable } from "node:stream";
import {
  onboardingArtistSearchResponseSchema,
  onboardingSuggestionsResponseSchema,
  userPreferencesResponseSchema,
} from "@musound/shared";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { users } from "./db/schema.js";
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

function createMockMusic(overrides: Partial<MusicProvider> = {}): MusicProvider {
  return {
    search: vi.fn(async () => []),
    resolveUrl: vi.fn(async () => ({
      sourceId: "stub",
      title: "Stub",
      artist: "Artist",
      durationSec: 180,
      thumbnailUrl: null,
      webpageUrl: "https://www.youtube.com/watch?v=stub",
    })),
    resolvePlaylist: vi.fn(async () => ({
      playlistId: "PL",
      title: "PL",
      description: null,
      entries: [],
      truncated: false,
    })),
    getRelated: vi.fn(async () => []),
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
    getExploreOverview: vi.fn(async (region = "VN") => ({
      region,
      moods: [
        { id: "m1", title: "V-Pop", params: "p-vpop", section: "genre" as const },
        { id: "m2", title: "Chill", params: "p-chill", section: "mood" as const },
      ],
      shelves: [],
    })),
    searchArtists: vi.fn(async () => [
      { id: "UCmono", name: "Mono", subtitle: "Artist", thumbnailUrl: "https://img/mono.jpg" },
    ]),
    getSuggestedArtists: vi.fn(async () => [
      { id: "UCst", name: "Sơn Tùng M-TP", subtitle: "V-Pop", thumbnailUrl: "https://img/st.jpg" },
    ]),
    ...overrides,
  };
}

describe.skipIf(!db)("onboarding routes", () => {
  const createdUserIds: string[] = [];

  afterEach(async () => {
    if (!db) {
      return;
    }
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    createdUserIds.length = 0;
  });

  async function registerAndAgent(musicOverrides: Partial<MusicProvider> = {}) {
    const musicProvider = createMockMusic(musicOverrides);
    const app = createApp({ storageProvider: new StubStorage(), musicProvider });
    const agent = request.agent(app);
    const email = `onb-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
    const res = await agent
      .post("/api/auth/register")
      .send({ email, password: "password123", displayName: "Onboarding User" });
    expect(res.status).toBe(201);
    createdUserIds.push(res.body.user.id);
    return { agent, app, musicProvider };
  }

  it("rejects unauthenticated requests on all onboarding endpoints", async () => {
    const app = createApp({
      storageProvider: new StubStorage(),
      musicProvider: createMockMusic(),
    });
    expect((await request(app).get("/api/onboarding/suggestions")).status).toBe(401);
    expect((await request(app).get("/api/onboarding/artists/search?q=den")).status).toBe(401);
    expect(
      (
        await request(app)
          .post("/api/onboarding/complete")
          .send({ tasteGenres: [{ id: "g1", title: "Pop", params: "p1" }] })
      ).status
    ).toBe(401);
    expect((await request(app).post("/api/onboarding/skip")).status).toBe(401);
  });

  it("returns localized genres and suggested artists (capping genre params at 2)", async () => {
    const { agent, musicProvider } = await registerAndAgent();
    const res = await agent.get("/api/onboarding/suggestions?region=KR&genres=g1,g2,g3");
    expect(res.status).toBe(200);
    const parsed = onboardingSuggestionsResponseSchema.parse(res.body);
    expect(parsed.region).toBe("KR");
    expect(parsed.genres).toHaveLength(2);
    expect(parsed.artists).toEqual([
      { id: "UCst", name: "Sơn Tùng M-TP", subtitle: "V-Pop", thumbnailUrl: "https://img/st.jpg" },
    ]);
    expect(musicProvider.getSuggestedArtists).toHaveBeenCalledWith("KR", ["g1", "g2"]);
  });

  it("falls back to static regional artists when getSuggestedArtists fails or returns empty", async () => {
    const { agent } = await registerAndAgent({
      getSuggestedArtists: vi.fn().mockRejectedValue(new Error("upstream down")),
      getExploreOverview: vi.fn().mockRejectedValue(new Error("overview down")),
    });
    const res = await agent.get("/api/onboarding/suggestions?region=JP");
    expect(res.status).toBe(200);
    const parsed = onboardingSuggestionsResponseSchema.parse(res.body);
    expect(parsed.region).toBe("JP");
    expect(parsed.genres).toEqual([]);
    expect(parsed.artists.length).toBeGreaterThanOrEqual(5);
    expect(parsed.artists.every((a) => a.id.startsWith("fallback:jp:"))).toBe(true);
  });

  it("searches artists and returns empty list for blank query without calling provider", async () => {
    const { agent, musicProvider } = await registerAndAgent();
    const emptyRes = await agent.get("/api/onboarding/artists/search?q=   ");
    expect(emptyRes.status).toBe(200);
    expect(onboardingArtistSearchResponseSchema.parse(emptyRes.body)).toEqual({
      query: "",
      artists: [],
    });
    expect(musicProvider.searchArtists).not.toHaveBeenCalled();

    const res = await agent.get("/api/onboarding/artists/search?q=Mono&region=VN");
    expect(res.status).toBe(200);
    expect(onboardingArtistSearchResponseSchema.parse(res.body)).toEqual({
      query: "Mono",
      artists: [
        { id: "UCmono", name: "Mono", subtitle: "Artist", thumbnailUrl: "https://img/mono.jpg" },
      ],
    });
    expect(musicProvider.searchArtists).toHaveBeenCalledWith("Mono", "VN");
  });

  it("completes onboarding with >= 1 artist or >= 1 genre, normalizes/caps lists, and rejects empty selections", async () => {
    const { agent } = await registerAndAgent();

    const emptyRes = await agent
      .post("/api/onboarding/complete")
      .send({ exploreRegion: "US", tasteArtists: [], tasteGenres: [] });
    expect(emptyRes.status).toBe(400);

    const manyArtists = Array.from({ length: 12 }, (_, idx) => ({
      id: `UC${idx + 1}`,
      name: `Artist ${idx + 1}`,
      thumbnailUrl: null,
    }));
    const manyGenres = Array.from({ length: 7 }, (_, idx) => ({
      id: `g${idx + 1}`,
      title: `Genre ${idx + 1}`,
      params: `p${idx + 1}`,
    }));

    const completeRes = await agent.post("/api/onboarding/complete").send({
      exploreRegion: "US",
      tasteArtists: manyArtists,
      tasteGenres: manyGenres,
    });
    expect(completeRes.status).toBe(200);
    const parsed = userPreferencesResponseSchema.parse(completeRes.body);
    expect(parsed.preferences.exploreRegion).toBe("US");
    expect(parsed.preferences.onboardingStatus).toBe("completed");
    expect(parsed.preferences.onboardingCompletedAt).toBeTruthy();
    expect(parsed.preferences.tasteArtists).toHaveLength(10);
    expect(parsed.preferences.tasteGenres).toHaveLength(5);

    const prefsRes = await agent.get("/api/preferences");
    expect(prefsRes.status).toBe(200);
    expect(prefsRes.body.preferences.onboardingStatus).toBe("completed");
    expect(prefsRes.body.preferences.tasteArtists).toHaveLength(10);
  });

  it("marks onboarding as skipped without clearing saved exploreRegion", async () => {
    const { agent } = await registerAndAgent();
    await agent.patch("/api/preferences").send({ exploreRegion: "GB" });

    const skipRes = await agent.post("/api/onboarding/skip");
    expect(skipRes.status).toBe(200);
    const parsed = userPreferencesResponseSchema.parse(skipRes.body);
    expect(parsed.preferences.onboardingStatus).toBe("skipped");
    expect(parsed.preferences.exploreRegion).toBe("GB");
  });
});

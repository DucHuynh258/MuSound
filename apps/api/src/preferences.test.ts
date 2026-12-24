import { Readable } from "node:stream";
import { userPreferencesResponseSchema } from "@musound/shared";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db } from "./db/index.js";
import { users } from "./db/schema.js";
import type { MusicProvider } from "./services/music.js";
import { normalizeRecentSearches } from "./services/preferences.js";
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

describe("normalizeRecentSearches", () => {
  it("trims, removes blanks, dedupes case-insensitively, and caps at 10", () => {
    const input = [
      "  Sơn Tùng  ",
      "",
      "   ",
      "sơn tùng",
      "Bích Phương",
      "HIEUTHUHAI",
      "Low G",
      "MCK",
      "tlinh",
      "Wren Evans",
      "Đen",
      "Grey D",
      "Mono",
      "Soobin",
      "Extra Overflow",
    ];
    const result = normalizeRecentSearches(input);
    expect(result).toHaveLength(10);
    expect(result[0]).toBe("Sơn Tùng");
    expect(result[1]).toBe("Bích Phương");
    expect(result).not.toContain("Extra Overflow");
    expect(result).not.toContain("sơn tùng");
  });
});

describe.skipIf(!db)("preferences routes", () => {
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

  async function registerAndAgent() {
    const app = createApp({ storageProvider: new StubStorage(), musicProvider: new StubMusic() });
    const agent = request.agent(app);
    const email = `prefs-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
    const res = await agent
      .post("/api/auth/register")
      .send({ email, password: "password123", displayName: "Prefs User" });
    expect(res.status).toBe(201);
    createdUserIds.push(res.body.user.id);
    return { agent, app };
  }

  it("rejects unauthenticated requests", async () => {
    const app = createApp({ storageProvider: new StubStorage(), musicProvider: new StubMusic() });
    const getRes = await request(app).get("/api/preferences");
    expect(getRes.status).toBe(401);
    const patchRes = await request(app)
      .patch("/api/preferences")
      .send({ discoveryMode: "discover" });
    expect(patchRes.status).toBe(401);
  });

  it("returns default preferences before any update", async () => {
    const { agent } = await registerAndAgent();
    const res = await agent.get("/api/preferences");
    expect(res.status).toBe(200);
    const parsed = userPreferencesResponseSchema.parse(res.body);
    expect(parsed.preferences.discoveryMode).toBe("balanced");
    expect(parsed.preferences.exploreRegion).toBe("VN");
    expect(parsed.preferences.recentSearches).toEqual([]);
  });

  it("rejects invalid payloads", async () => {
    const { agent } = await registerAndAgent();
    const emptyRes = await agent.patch("/api/preferences").send({});
    expect(emptyRes.status).toBe(400);

    const badMode = await agent.patch("/api/preferences").send({ discoveryMode: "chaos" });
    expect(badMode.status).toBe(400);

    const badRegion = await agent.patch("/api/preferences").send({ exploreRegion: "ZZ" });
    expect(badRegion.status).toBe(400);
  });

  it("supports partial updates and normalizes recentSearches", async () => {
    const { agent } = await registerAndAgent();

    const modeRes = await agent
      .patch("/api/preferences")
      .send({ discoveryMode: "discover" });
    expect(modeRes.status).toBe(200);
    expect(modeRes.body.preferences.discoveryMode).toBe("discover");
    expect(modeRes.body.preferences.exploreRegion).toBe("VN");

    const regionRes = await agent
      .patch("/api/preferences")
      .send({ exploreRegion: "KR" });
    expect(regionRes.status).toBe(200);
    expect(regionRes.body.preferences.discoveryMode).toBe("discover");
    expect(regionRes.body.preferences.exploreRegion).toBe("KR");

    const searchRes = await agent.patch("/api/preferences").send({
      recentSearches: [
        "  lofi  ",
        "LOFI",
        "",
        "q1",
        "q2",
        "q3",
        "q4",
        "q5",
        "q6",
        "q7",
        "q8",
        "q9",
        "q10",
      ],
    });
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.preferences.recentSearches).toEqual([
      "lofi",
      "q1",
      "q2",
      "q3",
      "q4",
      "q5",
      "q6",
      "q7",
      "q8",
      "q9",
    ]);

    const getRes = await agent.get("/api/preferences");
    expect(getRes.status).toBe(200);
    expect(getRes.body.preferences.discoveryMode).toBe("discover");
    expect(getRes.body.preferences.exploreRegion).toBe("KR");
    expect(getRes.body.preferences.recentSearches).toHaveLength(10);
  });
});

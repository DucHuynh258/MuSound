import { healthResponseSchema } from "@musound/shared";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { pool } from "./db/index.js";

describe("GET /api/health", () => {
  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  it("returns 200, valid healthResponseSchema, and connects when DATABASE_URL is configured", async () => {
    const app = createApp();
    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
    const parsed = healthResponseSchema.parse(res.body);
    expect(parsed.status).toBe("ok");
    expect(parsed.service).toBe("musound-api");
    if (parsed.databaseConfigured) {
      expect(parsed.databaseConnected).toBe(true);
      expect(parsed.postgresVersion).toContain("PostgreSQL");
    }
  });

  it("allows default web and Tauri origins with credentials and omits disallowed origins", async () => {
    const app = createApp();
    const allowedOrigins = [
      "http://localhost:3000",
      "http://tauri.localhost",
      "https://tauri.localhost",
      "tauri://localhost",
    ];

    for (const origin of allowedOrigins) {
      const res = await request(app).get("/api/health").set("Origin", origin);
      expect(res.status).toBe(200);
      expect(res.headers["access-control-allow-origin"]).toBe(origin);
      expect(res.headers["access-control-allow-credentials"]).toBe("true");
    }

    const disallowed = await request(app)
      .get("/api/health")
      .set("Origin", "https://evil.example.com");
    expect(disallowed.status).toBe(200);
    expect(disallowed.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("supports custom comma-separated multi-origin lists via createApp allowedOrigins", async () => {
    const app = createApp({
      allowedOrigins: ["https://musound.example.com", "https://tauri.localhost"],
    });

    const allowed = await request(app)
      .options("/api/auth/login")
      .set("Origin", "https://musound.example.com")
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "Authorization,x-musound-client,Content-Type");
    expect(allowed.status).toBe(204);
    expect(allowed.headers["access-control-allow-origin"]).toBe("https://musound.example.com");
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");

    const blocked = await request(app)
      .get("/api/health")
      .set("Origin", "http://localhost:3000");
    expect(blocked.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("GET /api/ping returns lightweight 200 ok response without database dependency", async () => {
    const app = createApp();
    const res = await request(app).get("/api/ping");

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.service).toBe("musound-api");
    expect(typeof res.body.timestamp).toBe("string");
  });

  it("GET /api/health returns 503 degraded when database connection check fails", async () => {
    const app = createApp({
      checkDatabaseConnection: async () => ({ connected: false }),
    });
    const res = await request(app).get("/api/health");

    const parsed = healthResponseSchema.parse(res.body);
    if (parsed.databaseConfigured) {
      expect(res.status).toBe(503);
      expect(parsed.status).toBe("degraded");
      expect(parsed.databaseConnected).toBe(false);
    } else {
      expect(res.status).toBe(200);
      expect(parsed.status).toBe("ok");
    }
  });

  it("sets security headers, disables x-powered-by, and returns JSON 404 for unknown /api routes", async () => {
    const app = createApp();
    const res = await request(app).get("/api/does-not-exist");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: "Không tìm thấy endpoint",
      code: "NOT_FOUND",
    });
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["cross-origin-resource-policy"]).toBe("cross-origin");
  });

  it("returns JSON 400 on malformed JSON bodies and JSON 500 on unhandled route errors", async () => {
    const app = createApp({
      checkDatabaseConnection: async () => {
        throw new Error("boom");
      },
    });

    const badJson = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send("{invalid-json");
    expect(badJson.status).toBe(400);
    expect(badJson.body.code).toBe("INVALID_JSON");

    const errorRes = await request(app).get("/api/health");
    expect(errorRes.status).toBe(500);
    expect(errorRes.body).toEqual({
      error: "Đã xảy ra lỗi máy chủ nội bộ",
      code: "INTERNAL_ERROR",
    });
  });

  it("enforces rate limiting with 429 JSON when enableRateLimit is true", async () => {
    const app = createApp({
      enableRateLimit: true,
      rateLimitOverrides: { authMax: 2, apiMax: 20 },
    });

    const first = await request(app).post("/api/auth/login").send({});
    const second = await request(app).post("/api/auth/login").send({});
    const third = await request(app).post("/api/auth/login").send({});

    expect(first.status).toBe(400);
    expect(second.status).toBe(400);
    expect(third.status).toBe(429);
    expect(third.body.code).toBe("RATE_LIMITED");
  });
});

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
});

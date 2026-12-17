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
});

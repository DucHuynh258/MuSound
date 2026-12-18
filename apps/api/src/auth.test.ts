import { randomUUID } from "node:crypto";
import { apiErrorSchema, authResponseSchema, logoutResponseSchema } from "@musound/shared";
import { inArray } from "drizzle-orm";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db, pool } from "./db/index.js";
import { users } from "./db/schema.js";

describe("Auth HTTP seam (/api/auth/*)", () => {
  const createdEmails: string[] = [];

  function uniqueEmail(label = "user") {
    const email = `auth-test-${label}-${randomUUID()}@example.com`;
    createdEmails.push(email);
    return email;
  }

  afterEach(async () => {
    if (db && createdEmails.length > 0) {
      await db.delete(users).where(inArray(users.email, createdEmails));
      createdEmails.length = 0;
    }
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  it("POST /api/auth/register creates a new user, hides passwordHash, and sets HttpOnly musound_session cookie", async () => {
    const app = createApp();
    const email = uniqueEmail("register");

    const res = await request(app).post("/api/auth/register").send({
      email,
      password: "secret-password",
      displayName: "Minh Anh",
    });

    expect(res.status).toBe(201);
    const parsed = authResponseSchema.parse(res.body);
    expect(parsed.user.email).toBe(email);
    expect(parsed.user.displayName).toBe("Minh Anh");
    expect("passwordHash" in (res.body.user as Record<string, unknown>)).toBe(false);

    const setCookies = res.headers["set-cookie"];
    const cookieList = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
    const sessionCookie = cookieList.find((c) => c.startsWith("musound_session="));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie?.toLowerCase()).toContain("httponly");
  });

  it("POST /api/auth/register rejects duplicate email (case-insensitive) with 409 Vietnamese error", async () => {
    const app = createApp();
    const email = uniqueEmail("dup");

    const first = await request(app).post("/api/auth/register").send({
      email,
      password: "secret-password",
      displayName: "Người dùng 1",
    });
    expect(first.status).toBe(201);

    const second = await request(app).post("/api/auth/register").send({
      email: email.toUpperCase(),
      password: "secret-password",
      displayName: "Người dùng 2",
    });

    expect(second.status).toBe(409);
    const err = apiErrorSchema.parse(second.body);
    expect(err.error).toContain("Email");
  });

  it("POST /api/auth/register validates input and returns 400 with Vietnamese message", async () => {
    const app = createApp();
    const res = await request(app).post("/api/auth/register").send({
      email: "not-an-email",
      password: "123",
      displayName: "",
    });

    expect(res.status).toBe(400);
    const err = apiErrorSchema.parse(res.body);
    expect(err.error.length).toBeGreaterThan(0);
  });

  it("POST /api/auth/login authenticates valid credentials with cookie and rejects invalid credentials with 401", async () => {
    const app = createApp();
    const email = uniqueEmail("login");

    await request(app).post("/api/auth/register").send({
      email,
      password: "my-password-123",
      displayName: "Hoàng Nam",
    });

    const wrongPassword = await request(app).post("/api/auth/login").send({
      email,
      password: "wrong-password",
    });
    expect(wrongPassword.status).toBe(401);
    const wrongErr = apiErrorSchema.parse(wrongPassword.body);
    expect(wrongErr.error).toContain("không đúng");

    const unknownUser = await request(app).post("/api/auth/login").send({
      email: `missing-${randomUUID()}@example.com`,
      password: "my-password-123",
    });
    expect(unknownUser.status).toBe(401);

    const ok = await request(app).post("/api/auth/login").send({
      email: email.toUpperCase(),
      password: "my-password-123",
    });
    expect(ok.status).toBe(200);
    const parsed = authResponseSchema.parse(ok.body);
    expect(parsed.user.email).toBe(email);
    expect(parsed.user.displayName).toBe("Hoàng Nam");

    const setCookies = ok.headers["set-cookie"];
    const cookieList = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
    expect(cookieList.some((c) => c.startsWith("musound_session="))).toBe(true);
  });

  it("GET /api/auth/me returns 401 when unauthenticated and 200 with user when session cookie is present", async () => {
    const app = createApp();

    const unauth = await request(app).get("/api/auth/me");
    expect(unauth.status).toBe(401);

    const badCookie = await request(app)
      .get("/api/auth/me")
      .set("Cookie", ["musound_session=invalid.jwt.token"]);
    expect(badCookie.status).toBe(401);

    const agent = request.agent(app);
    const email = uniqueEmail("me");
    const reg = await agent.post("/api/auth/register").send({
      email,
      password: "secret-password",
      displayName: "Lan Hương",
    });
    expect(reg.status).toBe(201);

    const me = await agent.get("/api/auth/me");
    expect(me.status).toBe(200);
    const parsed = authResponseSchema.parse(me.body);
    expect(parsed.user.email).toBe(email);
    expect(parsed.user.displayName).toBe("Lan Hương");
  });

  it("POST /api/auth/logout clears session cookie and invalidates subsequent /api/auth/me", async () => {
    const app = createApp();
    const agent = request.agent(app);
    const email = uniqueEmail("logout");

    await agent.post("/api/auth/register").send({
      email,
      password: "secret-password",
      displayName: "Tuấn Kiệt",
    });

    const beforeLogout = await agent.get("/api/auth/me");
    expect(beforeLogout.status).toBe(200);

    const logoutRes = await agent.post("/api/auth/logout");
    expect(logoutRes.status).toBe(200);
    const parsedLogout = logoutResponseSchema.parse(logoutRes.body);
    expect(parsedLogout.ok).toBe(true);

    const afterLogout = await agent.get("/api/auth/me");
    expect(afterLogout.status).toBe(401);
  });
});

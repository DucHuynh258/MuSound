import { randomUUID } from "node:crypto";
import {
  DESKTOP_CLIENT_HEADER,
  DESKTOP_CLIENT_VALUE,
  apiErrorSchema,
  authResponseSchema,
  logoutResponseSchema,
} from "@musound/shared";
import { inArray } from "drizzle-orm";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { db, pool } from "./db/index.js";
import { users } from "./db/schema.js";
import { getSessionCookieOptions } from "./lib/auth.js";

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

  it("issues bearer token only for desktop client header and preserves cookie auth for web", async () => {
    const app = createApp();
    const webEmail = uniqueEmail("web-no-token");
    const desktopEmail = uniqueEmail("desktop-token");

    const webReg = await request(app).post("/api/auth/register").send({
      email: webEmail,
      password: "secret-password",
      displayName: "Web User",
    });
    expect(webReg.status).toBe(201);
    expect(webReg.body.token).toBeUndefined();

    const webLogin = await request(app).post("/api/auth/login").send({
      email: webEmail,
      password: "secret-password",
    });
    expect(webLogin.status).toBe(200);
    expect(webLogin.body.token).toBeUndefined();

    const desktopReg = await request(app)
      .post("/api/auth/register")
      .set(DESKTOP_CLIENT_HEADER, DESKTOP_CLIENT_VALUE)
      .send({
        email: desktopEmail,
        password: "secret-password",
        displayName: "Desktop User",
      });
    expect(desktopReg.status).toBe(201);
    const parsedReg = authResponseSchema.parse(desktopReg.body);
    expect(typeof parsedReg.token).toBe("string");
    expect(parsedReg.token!.length).toBeGreaterThan(20);
    const regCookies = desktopReg.headers["set-cookie"];
    const regCookieList = Array.isArray(regCookies) ? regCookies : regCookies ? [regCookies] : [];
    expect(regCookieList.some((c) => c.startsWith("musound_session="))).toBe(true);

    const desktopLogin = await request(app)
      .post("/api/auth/login")
      .set(DESKTOP_CLIENT_HEADER, DESKTOP_CLIENT_VALUE)
      .send({
        email: desktopEmail,
        password: "secret-password",
      });
    expect(desktopLogin.status).toBe(200);
    const parsedLogin = authResponseSchema.parse(desktopLogin.body);
    expect(typeof parsedLogin.token).toBe("string");
    expect(parsedLogin.token!.length).toBeGreaterThan(20);

    const meWithBearer = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${parsedLogin.token!}`);
    expect(meWithBearer.status).toBe(200);
    expect(authResponseSchema.parse(meWithBearer.body).user.email).toBe(desktopEmail);

    const meWithBearerAndBadCookie = await request(app)
      .get("/api/auth/me")
      .set("Cookie", ["musound_session=invalid.jwt.token"])
      .set("Authorization", `Bearer ${parsedLogin.token!}`);
    expect(meWithBearerAndBadCookie.status).toBe(200);
    expect(authResponseSchema.parse(meWithBearerAndBadCookie.body).user.email).toBe(desktopEmail);

    const validCookieHeader = regCookieList.find((c) => c.startsWith("musound_session="))!.split(";")[0]!;
    const meWithBadBearerAndGoodCookie = await request(app)
      .get("/api/auth/me")
      .set("Cookie", [validCookieHeader])
      .set("Authorization", "Bearer invalid.jwt.token");
    expect(meWithBadBearerAndGoodCookie.status).toBe(401);

    const meWithCookieOnly = await request(app)
      .get("/api/auth/me")
      .set("Cookie", [validCookieHeader]);
    expect(meWithCookieOnly.status).toBe(200);
    expect(authResponseSchema.parse(meWithCookieOnly.body).user.email).toBe(desktopEmail);
  });

  it("getSessionCookieOptions() configures SameSite and enforces Secure when SameSite=none or in production", () => {
    expect(getSessionCookieOptions({ nodeEnv: "development", sameSite: "lax" })).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
    });
    expect(getSessionCookieOptions({ nodeEnv: "production", sameSite: "lax" })).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
    });
    expect(getSessionCookieOptions({ nodeEnv: "development", sameSite: "none" })).toEqual({
      httpOnly: true,
      sameSite: "none",
      secure: true,
      path: "/",
    });
  });
});

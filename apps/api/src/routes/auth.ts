import {
  DESKTOP_CLIENT_HEADER,
  DESKTOP_CLIENT_VALUE,
  loginInputSchema,
  registerInputSchema,
} from "@musound/shared";
import { eq } from "drizzle-orm";
import { type Request, Router } from "express";
import type { ZodError } from "zod";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import {
  clearSessionCookie,
  hashPassword,
  setSessionCookie,
  signSessionToken,
  toPublicUser,
  verifyPassword,
} from "../lib/auth.js";
import { requireAuth } from "../middleware/auth.js";

function formatZodError(error: ZodError) {
  const flattened = error.flatten();
  const firstFieldMessage = Object.values(flattened.fieldErrors).flat().find(Boolean);
  return {
    error: firstFieldMessage ?? flattened.formErrors[0] ?? "Dữ liệu không hợp lệ",
    code: "VALIDATION_ERROR",
    fieldErrors: flattened.fieldErrors,
  };
}

function isPgUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "23505";
}

function isDesktopClient(req: Request): boolean {
  const header = req.headers[DESKTOP_CLIENT_HEADER];
  if (Array.isArray(header)) {
    return header.some((value) => value.trim().toLowerCase() === DESKTOP_CLIENT_VALUE);
  }
  return typeof header === "string" && header.trim().toLowerCase() === DESKTOP_CLIENT_VALUE;
}

export function createAuthRouter(): Router {
  const router = Router();

  router.post("/register", async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsed = registerInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(formatZodError(parsed.error));
      return;
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({
        error: "Email này đã được sử dụng",
        code: "EMAIL_ALREADY_EXISTS",
      });
      return;
    }

    try {
      const passwordHash = await hashPassword(parsed.data.password);
      const [created] = await db
        .insert(users)
        .values({
          email: normalizedEmail,
          passwordHash,
          displayName: parsed.data.displayName.trim(),
        })
        .returning();

      if (!created) {
        res.status(500).json({ error: "Không thể tạo tài khoản lúc này", code: "INTERNAL_ERROR" });
        return;
      }

      const token = signSessionToken({ sub: created.id, email: created.email });
      setSessionCookie(res, token);
      res
        .status(201)
        .json(isDesktopClient(req) ? { user: toPublicUser(created), token } : { user: toPublicUser(created) });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        res.status(409).json({
          error: "Email này đã được sử dụng",
          code: "EMAIL_ALREADY_EXISTS",
        });
        return;
      }
      throw error;
    }
  });

  router.post("/login", async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    const parsed = loginInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(formatZodError(parsed.error));
      return;
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!user) {
      res.status(401).json({
        error: "Email hoặc mật khẩu không đúng",
        code: "INVALID_CREDENTIALS",
      });
      return;
    }

    const validPassword = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!validPassword) {
      res.status(401).json({
        error: "Email hoặc mật khẩu không đúng",
        code: "INVALID_CREDENTIALS",
      });
      return;
    }

    const token = signSessionToken({ sub: user.id, email: user.email });
    setSessionCookie(res, token);
    res
      .status(200)
      .json(isDesktopClient(req) ? { user: toPublicUser(user), token } : { user: toPublicUser(user) });
  });

  router.get("/me", requireAuth, (req, res) => {
    res.status(200).json({ user: req.user });
  });

  router.post("/logout", (_req, res) => {
    clearSessionCookie(res);
    res.status(200).json({ ok: true });
  });

  return router;
}

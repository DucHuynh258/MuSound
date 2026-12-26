import { createHash, timingSafeEqual } from "node:crypto";
import {
  DESKTOP_CLIENT_HEADER,
  DESKTOP_CLIENT_VALUE,
  authConfigResponseSchema,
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
  signStreamToken,
  toPublicUser,
  verifyPassword,
} from "../lib/auth.js";
import { env } from "../lib/env.js";
import { requireAuth } from "../middleware/auth.js";

export interface AuthRouterOptions {
  allowRegistration?: boolean;
  registrationInviteCode?: string;
}

function inviteCodesMatch(provided: string | undefined, expected: string): boolean {
  if (!provided) {
    return false;
  }
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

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

export function createAuthRouter(options: AuthRouterOptions = {}): Router {
  const router = Router();
  const allowRegistration = options.allowRegistration ?? env.ALLOW_REGISTRATION;
  const registrationInviteCode = (
    options.registrationInviteCode !== undefined
      ? options.registrationInviteCode
      : env.REGISTRATION_INVITE_CODE
  )?.trim();

  router.get("/config", (_req, res) => {
    res.status(200).json(
      authConfigResponseSchema.parse({
        allowRegistration,
        inviteCodeRequired: Boolean(registrationInviteCode),
      })
    );
  });

  router.post("/register", async (req, res) => {
    if (!db) {
      res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
      return;
    }

    if (!allowRegistration) {
      res.status(403).json({
        error: "Đăng ký tài khoản mới hiện đang đóng",
        code: "REGISTRATION_DISABLED",
      });
      return;
    }

    const parsed = registerInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(formatZodError(parsed.error));
      return;
    }

    if (
      registrationInviteCode &&
      !inviteCodesMatch(parsed.data.inviteCode, registrationInviteCode)
    ) {
      res.status(403).json({
        error: "Mã mời không hợp lệ hoặc bị thiếu",
        code: "INVALID_INVITE_CODE",
      });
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
      res.status(201).json(
        isDesktopClient(req)
          ? {
              user: toPublicUser(created),
              token,
              streamToken: signStreamToken({ sub: created.id, email: created.email }),
            }
          : { user: toPublicUser(created) }
      );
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
    res.status(200).json(
      isDesktopClient(req)
        ? {
            user: toPublicUser(user),
            token,
            streamToken: signStreamToken({ sub: user.id, email: user.email }),
          }
        : { user: toPublicUser(user) }
    );
  });

  router.get("/me", requireAuth, (req, res) => {
    if (isDesktopClient(req) && req.user) {
      res.status(200).json({
        user: req.user,
        streamToken: signStreamToken({ sub: req.user.id, email: req.user.email }),
      });
      return;
    }
    res.status(200).json({ user: req.user });
  });

  router.post("/logout", (_req, res) => {
    clearSessionCookie(res);
    res.status(200).json({ ok: true });
  });

  return router;
}

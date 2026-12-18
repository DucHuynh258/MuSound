import type { User } from "@musound/shared";
import { eq } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import { SESSION_COOKIE_NAME, toPublicUser, verifySessionToken } from "../lib/auth.js";

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

async function resolveSessionUser(req: Request): Promise<User | undefined> {
  if (!db) {
    return undefined;
  }

  const cookies = req.cookies as Record<string, unknown> | undefined;
  const rawToken = cookies?.[SESSION_COOKIE_NAME];
  if (typeof rawToken !== "string" || rawToken.length === 0) {
    return undefined;
  }

  const payload = verifySessionToken(rawToken);
  if (!payload) {
    return undefined;
  }

  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.id, payload.sub))
    .limit(1);

  return row ? toPublicUser(row) : undefined;
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    req.user = await resolveSessionUser(req);
    next();
  } catch (error) {
    next(error);
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!db) {
    res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
    return;
  }

  try {
    const user = await resolveSessionUser(req);
    if (!user) {
      res.status(401).json({
        error: "Vui lòng đăng nhập để tiếp tục",
        code: "UNAUTHORIZED",
      });
      return;
    }
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

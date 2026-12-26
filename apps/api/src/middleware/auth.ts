import type { User } from "@musound/shared";
import { eq } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import {
  SESSION_COOKIE_NAME,
  toPublicUser,
  verifySessionToken,
  verifyStreamToken,
} from "../lib/auth.js";

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

function extractSessionToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.trim().length > 0) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    return match ? match[1] : undefined;
  }

  const cookies = req.cookies as Record<string, unknown> | undefined;
  const rawCookie = cookies?.[SESSION_COOKIE_NAME];
  return typeof rawCookie === "string" && rawCookie.length > 0 ? rawCookie : undefined;
}

async function resolveSessionUser(req: Request): Promise<User | undefined> {
  if (!db) {
    return undefined;
  }

  const rawToken = extractSessionToken(req);
  if (!rawToken) {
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

export async function requireStreamAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!db) {
    res.status(503).json({ error: "Cơ sở dữ liệu chưa được cấu hình", code: "DB_UNAVAILABLE" });
    return;
  }

  try {
    let user = await resolveSessionUser(req);
    if (!user && typeof req.query.st === "string" && req.query.st.length > 0) {
      const payload = verifyStreamToken(req.query.st);
      if (payload) {
        const [row] = await db
          .select()
          .from(users)
          .where(eq(users.id, payload.sub))
          .limit(1);
        user = row ? toPublicUser(row) : undefined;
      }
    }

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

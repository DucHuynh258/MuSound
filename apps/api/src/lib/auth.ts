import type { User } from "@musound/shared";
import bcrypt from "bcryptjs";
import type { Response } from "express";
import jwt from "jsonwebtoken";
import type { UserRow } from "../db/schema.js";
import { env } from "./env.js";

export const SESSION_COOKIE_NAME = "musound_session";
export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const STREAM_TOKEN_PURPOSE = "stream";
const BCRYPT_ROUNDS = 10;

export interface SessionTokenPayload {
  sub: string;
  email: string;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

export function signSessionToken(payload: SessionTokenPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: "7d" });
}

export function signStreamToken(payload: SessionTokenPayload): string {
  return jwt.sign(
    { sub: payload.sub, email: payload.email, purpose: STREAM_TOKEN_PURPOSE },
    env.JWT_SECRET,
    { expiresIn: "7d" }
  );
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (
      typeof decoded === "object" &&
      decoded !== null &&
      typeof decoded.sub === "string" &&
      typeof (decoded as Record<string, unknown>).email === "string" &&
      (decoded as Record<string, unknown>).purpose === undefined
    ) {
      return {
        sub: decoded.sub,
        email: (decoded as Record<string, unknown>).email as string,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function verifyStreamToken(token: string): SessionTokenPayload | null {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (
      typeof decoded === "object" &&
      decoded !== null &&
      typeof decoded.sub === "string" &&
      typeof (decoded as Record<string, unknown>).email === "string" &&
      (decoded as Record<string, unknown>).purpose === STREAM_TOKEN_PURPOSE
    ) {
      return {
        sub: decoded.sub,
        email: (decoded as Record<string, unknown>).email as string,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export interface SessionCookieOptions {
  httpOnly: true;
  sameSite: "lax" | "none" | "strict";
  secure: boolean;
  path: "/";
}

export function getSessionCookieOptions(options?: {
  nodeEnv?: string;
  sameSite?: "lax" | "none" | "strict";
}): SessionCookieOptions {
  const nodeEnv = options?.nodeEnv ?? env.NODE_ENV;
  const sameSite = options?.sameSite ?? env.COOKIE_SAME_SITE;
  return {
    httpOnly: true,
    sameSite,
    secure: nodeEnv === "production" || sameSite === "none",
    path: "/",
  };
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    ...getSessionCookieOptions(),
    maxAge: SESSION_MAX_AGE_MS,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, getSessionCookieOptions());
}

export function toPublicUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    createdAt: row.createdAt.toISOString(),
  };
}

import { z } from "zod";

export const CACHE_THRESHOLD_SECONDS = 60;
export const SHORT_TRACK_THRESHOLD_LIMIT_SECONDS = 90;

/**
 * Compute how many seconds of playback trigger background caching to StorageProvider.
 * Uses 60s for tracks >= 90s, and 50% of duration for shorter tracks.
 */
export function computeCacheThresholdSec(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return 0;
  }
  if (durationSec < SHORT_TRACK_THRESHOLD_LIMIT_SECONDS) {
    return Math.floor(durationSec * 0.5);
  }
  return CACHE_THRESHOLD_SECONDS;
}

export const trackSourceTypeSchema = z.enum(["youtube", "upload"]);
export type TrackSourceType = z.infer<typeof trackSourceTypeSchema>;

export const cacheStatusSchema = z.enum(["none", "caching", "cached", "failed"]);
export type CacheStatus = z.infer<typeof cacheStatusSchema>;

export const registerInputSchema = z.object({
  email: z.string().trim().email("Email không hợp lệ"),
  password: z.string().min(6, "Mật khẩu phải có ít nhất 6 ký tự").max(128),
  displayName: z.string().trim().min(1, "Vui lòng nhập tên hiển thị").max(80),
});
export type RegisterInput = z.infer<typeof registerInputSchema>;

export const loginInputSchema = z.object({
  email: z.string().trim().email("Email không hợp lệ"),
  password: z.string().min(1, "Vui lòng nhập mật khẩu"),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const userSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string(),
  createdAt: z.string(),
});
export type User = z.infer<typeof userSchema>;

export const authResponseSchema = z.object({
  user: userSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const logoutResponseSchema = z.object({
  ok: z.literal(true),
});
export type LogoutResponse = z.infer<typeof logoutResponseSchema>;

export const apiErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});
export type ApiErrorResponse = z.infer<typeof apiErrorSchema>;

export const trackSchema = z.object({
  id: z.string().uuid(),
  sourceType: trackSourceTypeSchema,
  sourceId: z.string().nullable(),
  title: z.string(),
  artist: z.string(),
  durationSec: z.number().int().nonnegative(),
  thumbnailUrl: z.string().nullable(),
  cacheStatus: cacheStatusSchema,
  isCached: z.boolean(),
  createdAt: z.string(),
});
export type Track = z.infer<typeof trackSchema>;

export const playlistSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  coverUrl: z.string().nullable(),
  trackCount: z.number().int().nonnegative().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Playlist = z.infer<typeof playlistSchema>;

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("musound-api"),
  storageProvider: z.enum(["local", "s3"]),
  databaseConfigured: z.boolean(),
  databaseConnected: z.boolean().optional(),
  postgresVersion: z.string().optional(),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

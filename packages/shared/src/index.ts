import { z } from "zod";

export const CACHE_THRESHOLD_SECONDS = 60;
export const SHORT_TRACK_THRESHOLD_LIMIT_SECONDS = 90;

export const ALLOWED_AUDIO_EXTENSIONS = [".mp3", ".m4a", ".flac", ".wav"] as const;
export type AllowedAudioExtension = (typeof ALLOWED_AUDIO_EXTENSIONS)[number];

export const MAX_UPLOAD_SIZE_BYTES = 50 * 1024 * 1024;

const EXTENSION_MIME_MAP: Record<AllowedAudioExtension, string> = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".wav": "audio/wav",
};

export function getAudioExtension(filename: string): AllowedAudioExtension | null {
  const trimmed = filename.trim().toLowerCase();
  for (const ext of ALLOWED_AUDIO_EXTENSIONS) {
    if (trimmed.endsWith(ext) && trimmed.length > ext.length) {
      return ext;
    }
  }
  return null;
}

export function isAllowedAudioExtension(filename: string): boolean {
  return getAudioExtension(filename) !== null;
}

export function getDefaultMimeTypeForExtension(ext: AllowedAudioExtension): string {
  return EXTENSION_MIME_MAP[ext];
}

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
  mimeType: z.string().nullable().optional(),
  fileSizeBytes: z.number().int().nonnegative().nullable().optional(),
  createdAt: z.string(),
});
export type Track = z.infer<typeof trackSchema>;

export const uploadTrackMetadataSchema = z.object({
  title: z.string().trim().max(200, "Tên bài hát tối đa 200 ký tự").optional(),
  artist: z.string().trim().max(200, "Tên nghệ sĩ tối đa 200 ký tự").optional(),
  durationSec: z.coerce.number().int().nonnegative().max(86400).optional(),
});
export type UploadTrackMetadata = z.infer<typeof uploadTrackMetadataSchema>;

export const uploadTrackResponseSchema = z.object({
  track: trackSchema,
});
export type UploadTrackResponse = z.infer<typeof uploadTrackResponseSchema>;

export const trackResponseSchema = z.object({
  track: trackSchema,
});
export type TrackResponse = z.infer<typeof trackResponseSchema>;

export const cacheTriggerResponseSchema = z.object({
  accepted: z.boolean(),
  track: trackSchema,
});
export type CacheTriggerResponse = z.infer<typeof cacheTriggerResponseSchema>;

export const trackListResponseSchema = z.object({
  tracks: z.array(trackSchema),
});
export type TrackListResponse = z.infer<typeof trackListResponseSchema>;

export const STREAM_UNAVAILABLE = "STREAM_UNAVAILABLE" as const;

export const streamUnavailableErrorSchema = z.object({
  code: z.literal(STREAM_UNAVAILABLE),
  message: z.string(),
  error: z.string().optional(),
});
export type StreamUnavailableErrorPayload = z.infer<typeof streamUnavailableErrorSchema>;

export const searchCandidateSchema = z.object({
  sourceId: z.string().min(1),
  title: z.string().min(1),
  artist: z.string().min(1),
  durationSec: z.number().int().nonnegative(),
  thumbnailUrl: z.string().nullable(),
  webpageUrl: z.string().url(),
});
export type SearchCandidate = z.infer<typeof searchCandidateSchema>;

export const searchResponseSchema = z.object({
  query: z.string(),
  cached: z.boolean().optional(),
  candidates: z.array(searchCandidateSchema),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;

const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

/**
 * Extracts a normalized YouTube video ID from common YouTube / YouTube Music URLs,
 * or returns null when the input is not a single-video YouTube URL.
 */
export function extractYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  if (host === "youtu.be" || host === "www.youtu.be") {
    const segment = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    return YOUTUBE_VIDEO_ID_PATTERN.test(segment) ? segment : null;
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (parsed.pathname === "/watch" || segments[0] === "watch") {
    const videoId = parsed.searchParams.get("v")?.trim() ?? "";
    return YOUTUBE_VIDEO_ID_PATTERN.test(videoId) ? videoId : null;
  }

  if (segments.length >= 2 && ["shorts", "embed", "live", "v"].includes(segments[0] ?? "")) {
    const videoId = segments[1] ?? "";
    return YOUTUBE_VIDEO_ID_PATTERN.test(videoId) ? videoId : null;
  }

  return null;
}

export const resolveYouTubeInputSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, "Vui lòng dán đường dẫn YouTube")
    .refine((val) => extractYouTubeVideoId(val) !== null, {
      message: "Đường dẫn YouTube không hợp lệ. Hãy dán link bài hát từ YouTube hoặc YouTube Music.",
    }),
});
export type ResolveYouTubeInput = z.infer<typeof resolveYouTubeInputSchema>;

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

export const likedTrackIdsResponseSchema = z.object({
  likedTrackIds: z.array(z.string().uuid()),
});
export type LikedTrackIdsResponse = z.infer<typeof likedTrackIdsResponseSchema>;

export const likesListResponseSchema = z.object({
  tracks: z.array(trackSchema),
  likedTrackIds: z.array(z.string().uuid()),
});
export type LikesListResponse = z.infer<typeof likesListResponseSchema>;

export const toggleLikeResponseSchema = z.object({
  liked: z.boolean(),
  trackId: z.string().uuid(),
  track: trackSchema,
  cacheTriggered: z.boolean().optional(),
});
export type ToggleLikeResponse = z.infer<typeof toggleLikeResponseSchema>;

export const playHistoryEntrySchema = z.object({
  track: trackSchema,
  playedAt: z.string(),
});
export type PlayHistoryEntry = z.infer<typeof playHistoryEntrySchema>;

export const historyListResponseSchema = z.object({
  tracks: z.array(trackSchema),
  entries: z.array(playHistoryEntrySchema),
});
export type HistoryListResponse = z.infer<typeof historyListResponseSchema>;

export const recordHistoryInputSchema = z.object({
  trackId: z.string().uuid("Mã bài hát không hợp lệ"),
});
export type RecordHistoryInput = z.infer<typeof recordHistoryInputSchema>;

export const recordHistoryResponseSchema = z.object({
  recorded: z.boolean(),
  trackId: z.string().uuid(),
  playedAt: z.string(),
});
export type RecordHistoryResponse = z.infer<typeof recordHistoryResponseSchema>;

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

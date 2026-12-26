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
  inviteCode: z.string().trim().max(128).optional(),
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

export const DESKTOP_CLIENT_HEADER = "x-musound-client";
export const DESKTOP_CLIENT_VALUE = "desktop";

export const authResponseSchema = z.object({
  user: userSchema,
  token: z.string().optional(),
  streamToken: z.string().optional(),
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const authConfigResponseSchema = z.object({
  allowRegistration: z.boolean(),
  inviteCodeRequired: z.boolean(),
});
export type AuthConfigResponse = z.infer<typeof authConfigResponseSchema>;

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

export const discoveryModeSchema = z.enum(["discover", "balanced", "familiar"]);
export type DiscoveryMode = z.infer<typeof discoveryModeSchema>;

export const exploreRegionSchema = z.enum(["VN", "US", "KR", "JP", "GB"]);
export type ExploreRegion = z.infer<typeof exploreRegionSchema>;

export const EXPLORE_REGION_LABELS: Record<ExploreRegion, string> = {
  VN: "Việt Nam",
  US: "US-UK",
  KR: "Hàn Quốc",
  JP: "Nhật Bản",
  GB: "Anh Quốc",
};

export const MAX_RECENT_SEARCHES = 10;
export const MAX_TASTE_ARTISTS = 10;
export const MAX_TASTE_GENRES = 5;
export const WARMUP_ACTIVITY_THRESHOLD = 10;
export const COMMUNITY_TRENDING_WINDOW_DAYS = 30;

export const onboardingStatusSchema = z.enum(["pending", "completed", "skipped"]);
export type OnboardingStatus = z.infer<typeof onboardingStatusSchema>;

export const tasteArtistSchema = z.object({
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(160),
  thumbnailUrl: z.string().nullable().optional(),
});
export type TasteArtist = z.infer<typeof tasteArtistSchema>;

export const tasteGenreSchema = z.object({
  id: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(120),
  params: z.string().trim().min(1).max(400),
});
export type TasteGenre = z.infer<typeof tasteGenreSchema>;

export const artistCandidateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  subtitle: z.string().nullable().optional(),
  thumbnailUrl: z.string().nullable(),
});
export type ArtistCandidate = z.infer<typeof artistCandidateSchema>;

export const userPreferencesSchema = z.object({
  discoveryMode: discoveryModeSchema,
  exploreRegion: exploreRegionSchema,
  recentSearches: z.array(z.string()),
  onboardingStatus: onboardingStatusSchema.default("pending"),
  onboardingCompletedAt: z.string().nullable().default(null),
  tasteArtists: z.array(tasteArtistSchema).default([]),
  tasteGenres: z.array(tasteGenreSchema).default([]),
  updatedAt: z.string(),
});
export type UserPreferences = z.infer<typeof userPreferencesSchema>;

export const userPreferencesResponseSchema = z.object({
  preferences: userPreferencesSchema,
});
export type UserPreferencesResponse = z.infer<typeof userPreferencesResponseSchema>;

export const updateUserPreferencesInputSchema = z
  .object({
    discoveryMode: discoveryModeSchema.optional(),
    exploreRegion: exploreRegionSchema.optional(),
    recentSearches: z.array(z.string().max(200)).max(50).optional(),
    onboardingStatus: onboardingStatusSchema.optional(),
    tasteArtists: z.array(tasteArtistSchema).max(50).optional(),
    tasteGenres: z.array(tasteGenreSchema).max(50).optional(),
  })
  .refine(
    (val) =>
      val.discoveryMode !== undefined ||
      val.exploreRegion !== undefined ||
      val.recentSearches !== undefined ||
      val.onboardingStatus !== undefined ||
      val.tasteArtists !== undefined ||
      val.tasteGenres !== undefined,
    {
      message: "Vui lòng cung cấp ít nhất một tùy chọn cần cập nhật",
    }
  );
export type UpdateUserPreferencesInput = z.infer<typeof updateUserPreferencesInputSchema>;

export const completeOnboardingInputSchema = z
  .object({
    exploreRegion: exploreRegionSchema.optional(),
    tasteArtists: z.array(tasteArtistSchema).max(50).default([]),
    tasteGenres: z.array(tasteGenreSchema).max(50).default([]),
  })
  .refine((val) => val.tasteArtists.length >= 1 || val.tasteGenres.length >= 1, {
    message: "Vui lòng chọn ít nhất 1 nghệ sĩ hoặc 1 thể loại",
  });
export type CompleteOnboardingInput = z.infer<typeof completeOnboardingInputSchema>;

export const recommendationReasonKindSchema = z.enum([
  "similar_track",
  "similar_artist",
  "radio",
  "familiar",
  "taste_artist",
  "taste_genre",
  "community_trending",
  "regional_chart",
]);
export type RecommendationReasonKind = z.infer<typeof recommendationReasonKindSchema>;

export const recommendationStageSchema = z.enum(["cold", "warming", "warm"]);
export type RecommendationStage = z.infer<typeof recommendationStageSchema>;

export const recommendationReasonSchema = z.object({
  kind: recommendationReasonKindSchema,
  label: z.string(),
  seedTrackId: z.string().uuid().optional(),
});
export type RecommendationReason = z.infer<typeof recommendationReasonSchema>;

export const relatedTracksSourceSchema = z.enum(["youtube_radio", "library_fallback", "mixed"]);
export type RelatedTracksSource = z.infer<typeof relatedTracksSourceSchema>;

export const relatedTracksResponseSchema = z.object({
  seedTrackId: z.string().uuid(),
  source: relatedTracksSourceSchema,
  tracks: z.array(trackSchema),
  mode: discoveryModeSchema.optional(),
  reasonSeedByTrackId: z.record(z.string().uuid(), z.string().uuid()).optional(),
  reasonByTrackId: z.record(z.string().uuid(), recommendationReasonSchema).optional(),
});
export type RelatedTracksResponse = z.infer<typeof relatedTracksResponseSchema>;

export const prefetchTrackResponseSchema = z.object({
  warmed: z.boolean(),
});
export type PrefetchTrackResponse = z.infer<typeof prefetchTrackResponseSchema>;

export const STREAM_UNAVAILABLE = "STREAM_UNAVAILABLE" as const;

export const streamUnavailableErrorSchema = z.object({
  code: z.literal(STREAM_UNAVAILABLE),
  message: z.string(),
  error: z.string().optional(),
});
export type StreamUnavailableErrorPayload = z.infer<typeof streamUnavailableErrorSchema>;

export const searchSourceSchema = z.enum(["ytmusic", "youtube"]);
export type SearchSource = z.infer<typeof searchSourceSchema>;

export const searchFilterTypeSchema = z.enum(["song", "video", "album", "playlist"]);
export type SearchFilterType = z.infer<typeof searchFilterTypeSchema>;

export const externalCollectionKindSchema = z.enum(["album", "playlist"]);
export type ExternalCollectionKind = z.infer<typeof externalCollectionKindSchema>;

export const searchCollectionCandidateSchema = z.object({
  kind: externalCollectionKindSchema,
  id: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string(),
  thumbnailUrl: z.string().nullable(),
  year: z.string().nullable().optional(),
  trackCount: z.number().int().nonnegative().nullable().optional(),
});
export type SearchCollectionCandidate = z.infer<typeof searchCollectionCandidateSchema>;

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
  source: searchSourceSchema.optional(),
  type: searchFilterTypeSchema.optional(),
  cached: z.boolean().optional(),
  candidates: z.array(searchCandidateSchema),
  collections: z.array(searchCollectionCandidateSchema).optional(),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;

export const searchSuggestionsResponseSchema = z.object({
  query: z.string(),
  source: searchSourceSchema,
  suggestions: z.array(z.string()),
});
export type SearchSuggestionsResponse = z.infer<typeof searchSuggestionsResponseSchema>;

export const moodGenreItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  params: z.string().min(1),
  section: z.enum(["mood", "genre"]),
  color: z.string().nullable().optional(),
});
export type MoodGenreItem = z.infer<typeof moodGenreItemSchema>;

export const onboardingSuggestionsResponseSchema = z.object({
  region: exploreRegionSchema,
  genres: z.array(moodGenreItemSchema),
  artists: z.array(artistCandidateSchema),
});
export type OnboardingSuggestionsResponse = z.infer<typeof onboardingSuggestionsResponseSchema>;

export const onboardingArtistSearchResponseSchema = z.object({
  query: z.string(),
  artists: z.array(artistCandidateSchema),
});
export type OnboardingArtistSearchResponse = z.infer<typeof onboardingArtistSearchResponseSchema>;

export const exploreShelfItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("track"),
    track: searchCandidateSchema,
  }),
  z.object({
    kind: z.literal("collection"),
    collection: searchCollectionCandidateSchema,
  }),
]);
export type ExploreShelfItem = z.infer<typeof exploreShelfItemSchema>;

export const exploreShelfSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  items: z.array(exploreShelfItemSchema),
});
export type ExploreShelf = z.infer<typeof exploreShelfSchema>;

export const exploreOverviewResponseSchema = z.object({
  region: exploreRegionSchema,
  moods: z.array(moodGenreItemSchema),
  shelves: z.array(exploreShelfSchema),
});
export type ExploreOverviewResponse = z.infer<typeof exploreOverviewResponseSchema>;

export const exploreMoodResponseSchema = z.object({
  region: exploreRegionSchema,
  params: z.string().min(1),
  title: z.string(),
  shelves: z.array(exploreShelfSchema),
});
export type ExploreMoodResponse = z.infer<typeof exploreMoodResponseSchema>;

export const homeAlbumsResponseSchema = z.object({
  albums: z.array(searchCollectionCandidateSchema),
});
export type HomeAlbumsResponse = z.infer<typeof homeAlbumsResponseSchema>;

export const homeFeedPrimaryShelfSchema = z.object({
  title: z.string(),
  subtitle: z.string().optional(),
  seedTrackId: z.string().uuid().nullable().optional(),
  tracks: z.array(trackSchema),
  reasonByTrackId: z.record(z.string().uuid(), recommendationReasonSchema).optional(),
});

export const homeFeedCommunityShelfSchema = z.object({
  title: z.string(),
  subtitle: z.string().optional(),
  tracks: z.array(trackSchema),
});

export const homeFeedResponseSchema = z.object({
  stage: recommendationStageSchema,
  activityScore: z.number().int().nonnegative(),
  onboardingStatus: onboardingStatusSchema,
  primaryShelf: homeFeedPrimaryShelfSchema,
  genreShelves: z.array(exploreShelfSchema),
  communityShelf: homeFeedCommunityShelfSchema.nullable(),
  regionalShelf: exploreShelfSchema.nullable(),
  moods: z.array(moodGenreItemSchema),
});
export type HomeFeedResponse = z.infer<typeof homeFeedResponseSchema>;

export const externalCollectionDetailSchema = z.object({
  kind: externalCollectionKindSchema,
  id: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().nullable(),
  description: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  year: z.string().nullable(),
  trackCount: z.number().int().nonnegative(),
  tracks: z.array(searchCandidateSchema),
});
export type ExternalCollectionDetail = z.infer<typeof externalCollectionDetailSchema>;

export const externalCollectionDetailResponseSchema = z.object({
  collection: externalCollectionDetailSchema,
});
export type ExternalCollectionDetailResponse = z.infer<
  typeof externalCollectionDetailResponseSchema
>;

export const importCollectionInputSchema = z.object({
  kind: externalCollectionKindSchema,
  id: z.string().trim().min(1, "Mã bộ sưu tập không hợp lệ").max(200),
  name: z.string().trim().max(120, "Tên playlist tối đa 120 ký tự").optional(),
  targetPlaylistId: z.string().uuid("Mã playlist đích không hợp lệ").optional(),
});
export type ImportCollectionInput = z.infer<typeof importCollectionInputSchema>;

export const MAX_IMPORT_PLAYLIST_TRACKS = 100;

const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const YOUTUBE_PLAYLIST_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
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

function parseYouTubeUrl(rawUrl: string): URL | null {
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

  return parsed;
}

/**
 * Extracts a normalized YouTube video ID from common YouTube / YouTube Music URLs,
 * or returns null when the input is not a single-video YouTube URL.
 */
export function extractYouTubeVideoId(rawUrl: string): string | null {
  const parsed = parseYouTubeUrl(rawUrl);
  if (!parsed) {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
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
  title: z.string().trim().min(1).max(300).optional(),
  artist: z.string().trim().min(1).max(200).optional(),
  durationSec: z.coerce.number().int().nonnegative().max(86400).optional(),
  thumbnailUrl: z.string().trim().max(1000).nullable().optional(),
});
export type ResolveYouTubeInput = z.infer<typeof resolveYouTubeInputSchema>;

/**
 * Extracts a normalized YouTube playlist ID (`list` query param) from valid
 * YouTube / YouTube Music URLs, or returns null when absent or invalid.
 */
export function extractYouTubePlaylistId(rawUrl: string): string | null {
  const parsed = parseYouTubeUrl(rawUrl);
  if (!parsed) {
    return null;
  }

  const playlistId = parsed.searchParams.get("list")?.trim() ?? "";
  return YOUTUBE_PLAYLIST_ID_PATTERN.test(playlistId) ? playlistId : null;
}

export const importYouTubePlaylistInputSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, "Vui lòng dán đường dẫn playlist YouTube")
    .refine((val) => extractYouTubePlaylistId(val) !== null, {
      message:
        "Đường dẫn playlist YouTube không hợp lệ. Hãy dán link playlist từ YouTube hoặc YouTube Music.",
    }),
  name: z
    .string()
    .trim()
    .max(120, "Tên playlist tối đa 120 ký tự")
    .optional(),
  targetPlaylistId: z.string().uuid("Mã playlist đích không hợp lệ").optional(),
});
export type ImportYouTubePlaylistInput = z.infer<typeof importYouTubePlaylistInputSchema>;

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

export const createPlaylistInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Vui lòng nhập tên playlist")
    .max(120, "Tên playlist tối đa 120 ký tự"),
  description: z
    .string()
    .trim()
    .max(500, "Mô tả tối đa 500 ký tự")
    .nullable()
    .optional(),
});
export type CreatePlaylistInput = z.infer<typeof createPlaylistInputSchema>;

export const updatePlaylistInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Tên playlist không được để trống")
      .max(120, "Tên playlist tối đa 120 ký tự")
      .optional(),
    description: z
      .string()
      .trim()
      .max(500, "Mô tả tối đa 500 ký tự")
      .nullable()
      .optional(),
  })
  .refine((val) => val.name !== undefined || val.description !== undefined, {
    message: "Vui lòng cung cấp tên hoặc mô tả cần cập nhật",
  });
export type UpdatePlaylistInput = z.infer<typeof updatePlaylistInputSchema>;

export const addPlaylistTrackInputSchema = z.object({
  trackId: z.string().uuid("Mã bài hát không hợp lệ"),
});
export type AddPlaylistTrackInput = z.infer<typeof addPlaylistTrackInputSchema>;

export const reorderPlaylistTracksInputSchema = z.object({
  trackIds: z.array(z.string().uuid("Mã bài hát không hợp lệ")),
});
export type ReorderPlaylistTracksInput = z.infer<typeof reorderPlaylistTracksInputSchema>;

export const playlistTrackSchema = trackSchema.extend({
  position: z.number().int().nonnegative(),
  addedAt: z.string(),
});
export type PlaylistTrack = z.infer<typeof playlistTrackSchema>;

export const playlistDetailSchema = playlistSchema.extend({
  trackCount: z.number().int().nonnegative(),
  tracks: z.array(playlistTrackSchema),
});
export type PlaylistDetail = z.infer<typeof playlistDetailSchema>;

export const playlistResponseSchema = z.object({
  playlist: playlistSchema,
});
export type PlaylistResponse = z.infer<typeof playlistResponseSchema>;

export const playlistsListResponseSchema = z.object({
  playlists: z.array(playlistSchema),
});
export type PlaylistsListResponse = z.infer<typeof playlistsListResponseSchema>;

export const playlistDetailResponseSchema = z.object({
  playlist: playlistDetailSchema,
});
export type PlaylistDetailResponse = z.infer<typeof playlistDetailResponseSchema>;

export const deletePlaylistResponseSchema = z.object({
  ok: z.literal(true),
  id: z.string().uuid(),
});
export type DeletePlaylistResponse = z.infer<typeof deletePlaylistResponseSchema>;

export const importYouTubePlaylistResponseSchema = z.object({
  playlist: playlistDetailSchema,
  importedCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export type ImportYouTubePlaylistResponse = z.infer<typeof importYouTubePlaylistResponseSchema>;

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
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().optional(),
  total: z.number().int().nonnegative().optional(),
});
export type HistoryListResponse = z.infer<typeof historyListResponseSchema>;

export const trackFeedbackEventSchema = z.enum([
  "suggestion_removed",
  "suggestion_skipped",
  "suggestion_ignored",
  "suggestion_completed",
  "not_interested",
  "undo_removed",
  "undo_not_interested",
]);
export type TrackFeedbackEvent = z.infer<typeof trackFeedbackEventSchema>;

export const recordTrackFeedbackInputSchema = z.object({
  trackId: z.string().uuid("Mã bài hát không hợp lệ"),
  event: trackFeedbackEventSchema,
});
export type RecordTrackFeedbackInput = z.infer<typeof recordTrackFeedbackInputSchema>;

export const recordTrackFeedbackResponseSchema = z.object({
  trackId: z.string().uuid(),
  score: z.number(),
  suppressed: z.boolean(),
});
export type RecordTrackFeedbackResponse = z.infer<typeof recordTrackFeedbackResponseSchema>;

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
  status: z.enum(["ok", "degraded"]),
  service: z.literal("musound-api"),
  storageProvider: z.enum(["local", "s3"]),
  databaseConfigured: z.boolean(),
  databaseConnected: z.boolean().optional(),
  postgresVersion: z.string().optional(),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const MAX_LYRICS_OFFSET_SEC = 600;

export const nonMusicSegmentSchema = z
  .object({
    startSec: z.number().finite().nonnegative(),
    endSec: z.number().finite().positive(),
  })
  .refine((seg) => seg.endSec > seg.startSec, {
    message: "endSec must be greater than startSec",
  });
export type NonMusicSegment = z.infer<typeof nonMusicSegmentSchema>;

export const lyricsStatusSchema = z.enum(["synced", "plain", "instrumental", "not_found"]);
export type LyricsStatus = z.infer<typeof lyricsStatusSchema>;

export const lyricsSourceSchema = z.enum(["lrclib", "ytmusic", "manual"]);
export type LyricsSource = z.infer<typeof lyricsSourceSchema>;

export const lyricLineSchema = z.object({
  timeSec: z.number().nonnegative(),
  text: z.string(),
});
export type LyricLine = z.infer<typeof lyricLineSchema>;

export const trackLyricsSchema = z.object({
  trackId: z.string().uuid(),
  status: lyricsStatusSchema,
  syncedLyrics: z.string().nullable(),
  plainLyrics: z.string().nullable(),
  lines: z.array(lyricLineSchema),
  source: lyricsSourceSchema,
  fetchedAt: z.string(),
  offsetSec: z.number().finite().min(-MAX_LYRICS_OFFSET_SEC).max(MAX_LYRICS_OFFSET_SEC).default(0),
  nonMusicSegments: z.array(nonMusicSegmentSchema).default([]),
});
export type TrackLyrics = z.infer<typeof trackLyricsSchema>;

export const updateTrackLyricsOffsetInputSchema = z.object({
  offsetSec: z.number().finite().min(-MAX_LYRICS_OFFSET_SEC).max(MAX_LYRICS_OFFSET_SEC),
});
export type UpdateTrackLyricsOffsetInput = z.infer<typeof updateTrackLyricsOffsetInputSchema>;

export const trackLyricsResponseSchema = z.object({
  lyrics: trackLyricsSchema,
});
export type TrackLyricsResponse = z.infer<typeof trackLyricsResponseSchema>;

export const lyricsSearchCandidateSchema = z.object({
  id: z.number().int().positive(),
  trackName: z.string(),
  artistName: z.string(),
  albumName: z.string().nullable(),
  durationSec: z.number().nonnegative(),
  status: lyricsStatusSchema,
  syncedLyrics: z.string().nullable(),
  plainLyrics: z.string().nullable(),
});
export type LyricsSearchCandidate = z.infer<typeof lyricsSearchCandidateSchema>;

export const lyricsSearchResponseSchema = z.object({
  candidates: z.array(lyricsSearchCandidateSchema),
});
export type LyricsSearchResponse = z.infer<typeof lyricsSearchResponseSchema>;

export const selectTrackLyricsInputSchema = z.object({
  status: z.enum(["synced", "plain", "instrumental"]),
  syncedLyrics: z.string().nullable().optional(),
  plainLyrics: z.string().nullable().optional(),
});
export type SelectTrackLyricsInput = z.infer<typeof selectTrackLyricsInputSchema>;

const LRC_TIMESTAMP_PATTERN = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;

/**
 * Parses LRC-formatted synced lyrics into timestamp-sorted lyric lines.
 * Expands multi-timestamp lines and skips metadata tags and blank lines.
 */
export function parseLrc(rawLrc: string | null | undefined): LyricLine[] {
  if (!rawLrc) {
    return [];
  }

  const lines: LyricLine[] = [];
  for (const rawLine of rawLrc.split(/\r?\n/)) {
    const matches = [...rawLine.matchAll(LRC_TIMESTAMP_PATTERN)];
    if (matches.length === 0) {
      continue;
    }

    const text = rawLine.replace(LRC_TIMESTAMP_PATTERN, "").trim();
    if (!text) {
      continue;
    }

    for (const match of matches) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fractionRaw = match[3];
      const fraction = fractionRaw ? Number(`0.${fractionRaw}`) : 0;
      if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || !Number.isFinite(fraction)) {
        continue;
      }
      const timeSec = Math.round((minutes * 60 + seconds + fraction) * 1000) / 1000;
      lines.push({ timeSec, text });
    }
  }

  lines.sort((a, b) => a.timeSec - b.timeSec);
  return lines;
}

/**
 * Finds the index of the active lyric line for the given playback position (seconds).
 * Returns -1 when there are no lines or playback is before the first timestamp.
 */
export function findActiveLyricIndex(
  lines: readonly LyricLine[],
  currentTimeSec: number
): number {
  if (lines.length === 0 || !Number.isFinite(currentTimeSec)) {
    return -1;
  }
  if (currentTimeSec < lines[0]!.timeSec) {
    return -1;
  }

  let low = 0;
  let high = lines.length - 1;
  let active = 0;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid]!.timeSec <= currentTimeSec) {
      active = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return active;
}

function roundToMillis(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Filters, sorts, and merges overlapping or touching non-music video segments.
 * Timestamps are rounded to millisecond precision.
 */
export function normalizeNonMusicSegments(
  segments: readonly NonMusicSegment[]
): NonMusicSegment[] {
  const valid: NonMusicSegment[] = [];
  for (const seg of segments) {
    if (
      !seg ||
      !Number.isFinite(seg.startSec) ||
      !Number.isFinite(seg.endSec) ||
      seg.startSec < 0 ||
      seg.endSec <= seg.startSec
    ) {
      continue;
    }
    const startSec = roundToMillis(seg.startSec);
    const endSec = roundToMillis(seg.endSec);
    if (endSec > startSec) {
      valid.push({ startSec, endSec });
    }
  }

  if (valid.length <= 1) {
    return valid;
  }

  valid.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  const merged: NonMusicSegment[] = [valid[0]!];
  for (let i = 1; i < valid.length; i += 1) {
    const current = valid[i]!;
    const prev = merged[merged.length - 1]!;
    if (current.startSec <= prev.endSec) {
      prev.endSec = Math.max(prev.endSec, current.endSec);
    } else {
      merged.push(current);
    }
  }

  return merged;
}

/**
 * Sums total duration (in seconds) of normalized non-music segments,
 * optionally clamped to [0, maxDurationSec].
 */
export function computeNonMusicDurationSec(
  segments: readonly NonMusicSegment[],
  maxDurationSec?: number
): number {
  const normalized = normalizeNonMusicSegments(segments);
  const hasCap =
    typeof maxDurationSec === "number" && Number.isFinite(maxDurationSec) && maxDurationSec > 0;

  let total = 0;
  for (const seg of normalized) {
    const start = hasCap ? Math.min(seg.startSec, maxDurationSec!) : seg.startSec;
    const end = hasCap ? Math.min(seg.endSec, maxDurationSec!) : seg.endSec;
    if (end > start) {
      total += end - start;
    }
  }

  return roundToMillis(hasCap ? Math.min(total, maxDurationSec!) : total);
}

/**
 * Maps a video playback timestamp (seconds) to its corresponding lyric timestamp
 * by subtracting elapsed non-music segments and applying manual offsetSec.
 * Positive offsetSec delays lyrics (e.g. extra intro); negative advances them.
 */
export function playbackTimeToLyricTime(
  playbackSec: number,
  segments: readonly NonMusicSegment[] = [],
  offsetSec = 0
): number {
  if (!Number.isFinite(playbackSec)) {
    return 0;
  }
  const safeOffset = Number.isFinite(offsetSec) ? offsetSec : 0;
  const normalized = normalizeNonMusicSegments(segments);

  let removedBefore = 0;
  for (const seg of normalized) {
    if (seg.endSec <= playbackSec) {
      removedBefore += seg.endSec - seg.startSec;
    } else if (seg.startSec < playbackSec) {
      removedBefore += playbackSec - seg.startSec;
    } else {
      break;
    }
  }

  return roundToMillis(playbackSec - removedBefore - safeOffset);
}

/**
 * Maps a lyric timestamp (seconds) back to the video playback timestamp
 * by applying manual offsetSec and skipping across non-music segments.
 */
export function lyricTimeToPlaybackTime(
  lyricTimeSec: number,
  segments: readonly NonMusicSegment[] = [],
  offsetSec = 0
): number {
  if (!Number.isFinite(lyricTimeSec)) {
    return 0;
  }
  const safeOffset = Number.isFinite(offsetSec) ? offsetSec : 0;
  let videoTime = Math.max(0, lyricTimeSec + safeOffset);
  const normalized = normalizeNonMusicSegments(segments);

  for (const seg of normalized) {
    if (seg.startSec <= videoTime) {
      videoTime += seg.endSec - seg.startSec;
    } else {
      break;
    }
  }

  return roundToMillis(videoTime);
}

/**
 * Computes the manual offset (seconds) needed so that the given lyric line
 * aligns with the current video playback position, clamped to [-MAX_LYRICS_OFFSET_SEC, MAX_LYRICS_OFFSET_SEC].
 */
export function computeSyncOffsetForLine(
  playbackSec: number,
  lineTimeSec: number,
  segments: readonly NonMusicSegment[] = []
): number {
  const musicTime = playbackTimeToLyricTime(playbackSec, segments, 0);
  const safeLineTime = Number.isFinite(lineTimeSec) ? lineTimeSec : 0;
  const raw = roundToMillis(musicTime - safeLineTime);
  if (raw > MAX_LYRICS_OFFSET_SEC) {
    return MAX_LYRICS_OFFSET_SEC;
  }
  if (raw < -MAX_LYRICS_OFFSET_SEC) {
    return -MAX_LYRICS_OFFSET_SEC;
  }
  return raw;
}

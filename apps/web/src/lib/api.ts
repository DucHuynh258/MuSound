import {
  type ApiErrorResponse,
  type AuthConfigResponse,
  type AuthResponse,
  type CacheTriggerResponse,
  type CompleteOnboardingInput,
  type CreatePlaylistInput,
  DESKTOP_CLIENT_HEADER,
  DESKTOP_CLIENT_VALUE,
  type DeletePlaylistResponse,
  type DiscoveryMode,
  type ExploreMoodResponse,
  type ExploreOverviewResponse,
  type ExploreRegion,
  type ExternalCollectionDetail,
  type ExternalCollectionDetailResponse,
  type ExternalCollectionKind,
  type HistoryListResponse,
  type HomeAlbumsResponse,
  type HomeFeedResponse,
  type ImportCollectionInput,
  type ImportYouTubePlaylistInput,
  type ImportYouTubePlaylistResponse,
  type LikesListResponse,
  type LoginInput,
  type LogoutResponse,
  type LyricsSearchCandidate,
  type LyricsSearchResponse,
  type OnboardingArtistSearchResponse,
  type OnboardingSuggestionsResponse,
  type Playlist,
  type PlaylistDetail,
  type PlaylistDetailResponse,
  type PlaylistResponse,
  type PlaylistsListResponse,
  type PrefetchTrackResponse,
  type RecordHistoryResponse,
  type RecordTrackFeedbackResponse,
  type RegisterInput,
  type RelatedTracksResponse,
  type SearchCollectionCandidate,
  type SearchFilterType,
  type SearchResponse,
  type SearchSource,
  type SearchSuggestionsResponse,
  type SelectTrackLyricsInput,
  type ToggleLikeResponse,
  type Track,
  type TrackFeedbackEvent,
  type TrackListResponse,
  type TrackLyrics,
  type TrackLyricsResponse,
  type TrackResponse,
  type UpdatePlaylistInput,
  type UpdateTrackLyricsOffsetInput,
  type UpdateUserPreferencesInput,
  type UploadTrackResponse,
  type User,
  type UserPreferences,
  type UserPreferencesResponse,
} from "@musound/shared";
import { desktopBridge } from "./desktopBridge";

export const DESKTOP_TOKEN_STORAGE_KEY = "musound_desktop_token";

let desktopStreamToken: string | null = null;

export function getDesktopStreamToken(): string | null {
  if (!desktopBridge.isDesktop()) {
    return null;
  }
  return desktopStreamToken && desktopStreamToken.trim().length > 0 ? desktopStreamToken : null;
}

export function setDesktopStreamToken(token: string | null): void {
  if (!desktopBridge.isDesktop()) {
    desktopStreamToken = null;
    return;
  }
  desktopStreamToken = token && token.trim().length > 0 ? token.trim() : null;
}

export function getDesktopAuthToken(): string | null {
  if (!desktopBridge.isDesktop() || typeof window === "undefined") {
    return null;
  }
  try {
    const token = window.localStorage.getItem(DESKTOP_TOKEN_STORAGE_KEY);
    return token && token.trim().length > 0 ? token : null;
  } catch {
    return null;
  }
}

export function setDesktopAuthToken(token: string | null): void {
  if (!desktopBridge.isDesktop() || typeof window === "undefined") {
    return;
  }
  try {
    if (token && token.trim().length > 0) {
      window.localStorage.setItem(DESKTOP_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(DESKTOP_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted WebViews
  }
}

export function clearDesktopAuthToken(): void {
  setDesktopAuthToken(null);
  setDesktopStreamToken(null);
}

function attachDesktopAuthHeader(headers: Headers): void {
  if (!headers.has("Authorization")) {
    const token = getDesktopAuthToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }
}

function createDesktopClientHeaders(): HeadersInit | undefined {
  if (!desktopBridge.isDesktop()) {
    return undefined;
  }
  return { [DESKTOP_CLIENT_HEADER]: DESKTOP_CLIENT_VALUE };
}

const RAW_API_URL = process.env.NEXT_PUBLIC_API_URL?.trim();

function isSameOriginApiSetting(value: string | undefined): boolean {
  if (!value) {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === "/" || normalized === "same-origin";
}

export const API_BASE_URL = isSameOriginApiSetting(RAW_API_URL)
  ? ""
  : RAW_API_URL?.replace(/\/+$/, "") || "http://localhost:4000";

export function resolveApiBaseUrl(
  configuredBaseUrl: string = API_BASE_URL,
  browserHostname: string | undefined =
    typeof window !== "undefined" && !desktopBridge.isDesktop()
      ? window.location?.hostname
      : undefined
): string {
  const trimmed = configuredBaseUrl.trim();
  if (trimmed === "" || isSameOriginApiSetting(trimmed)) {
    return "";
  }
  const base = trimmed.replace(/\/+$/, "");
  if (!browserHostname) {
    return base;
  }
  try {
    const parsed = new URL(base);
    if (
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") &&
      browserHostname !== parsed.hostname
    ) {
      parsed.hostname = browserHostname;
      return parsed.toString().replace(/\/+$/, "");
    }
  } catch {
    return base;
  }
  return base;
}

export function resolveAbsoluteApiBaseUrl(): string {
  const base = resolveApiBaseUrl();
  if (base) {
    return base;
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, "");
  }
  return "";
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly fieldErrors?: Record<string, string[]>;

  constructor(
    message: string,
    status: number,
    options?: { code?: string; fieldErrors?: Record<string, string[]> }
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = options?.code;
    this.fieldErrors = options?.fieldErrors;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  attachDesktopAuthHeader(headers);
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;
  if (!isFormData && init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(`${resolveApiBaseUrl()}${path}`, {
      ...init,
      headers,
      credentials: "include",
    });
  } catch {
    throw new ApiError("Không thể kết nối đến máy chủ. Vui lòng thử lại.", 0, {
      code: "NETWORK_ERROR",
    });
  }

  let payload: unknown = null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const errBody = (payload ?? {}) as Partial<ApiErrorResponse>;
    throw new ApiError(
      errBody.error || "Đã xảy ra lỗi không xác định",
      response.status,
      {
        code: errBody.code,
        fieldErrors: errBody.fieldErrors,
      }
    );
  }

  return payload as T;
}

export async function fetchAuthConfig(): Promise<AuthConfigResponse> {
  return apiFetch<AuthConfigResponse>("/api/auth/config", {
    method: "GET",
  });
}

export async function registerUser(input: RegisterInput): Promise<User> {
  const res = await apiFetch<AuthResponse>("/api/auth/register", {
    method: "POST",
    headers: createDesktopClientHeaders(),
    body: JSON.stringify(input),
  });
  if (desktopBridge.isDesktop()) {
    if (res.token) {
      setDesktopAuthToken(res.token);
    }
    if (res.streamToken) {
      setDesktopStreamToken(res.streamToken);
    }
  }
  return res.user;
}

export async function loginUser(input: LoginInput): Promise<User> {
  const res = await apiFetch<AuthResponse>("/api/auth/login", {
    method: "POST",
    headers: createDesktopClientHeaders(),
    body: JSON.stringify(input),
  });
  if (desktopBridge.isDesktop()) {
    if (res.token) {
      setDesktopAuthToken(res.token);
    }
    if (res.streamToken) {
      setDesktopStreamToken(res.streamToken);
    }
  }
  return res.user;
}

export async function fetchCurrentUser(): Promise<User> {
  const res = await apiFetch<AuthResponse>("/api/auth/me", {
    method: "GET",
    headers: createDesktopClientHeaders(),
  });
  if (desktopBridge.isDesktop() && res.streamToken) {
    setDesktopStreamToken(res.streamToken);
  }
  return res.user;
}

export async function logoutUser(): Promise<LogoutResponse> {
  try {
    return await apiFetch<LogoutResponse>("/api/auth/logout", {
      method: "POST",
    });
  } finally {
    clearDesktopAuthToken();
  }
}

export async function fetchTracks(options?: { sourceType?: "upload" }): Promise<Track[]> {
  const query = options?.sourceType
    ? `?sourceType=${encodeURIComponent(options.sourceType)}`
    : "";
  const res = await apiFetch<TrackListResponse>(`/api/tracks${query}`, {
    method: "GET",
  });
  return res.tracks;
}

export async function fetchTrack(trackId: string): Promise<Track> {
  const res = await apiFetch<TrackResponse>(`/api/tracks/${encodeURIComponent(trackId)}`, {
    method: "GET",
  });
  return res.track;
}

export async function fetchRelatedTracks(
  trackId: string,
  options?: { exclude?: string[]; limit?: number }
): Promise<RelatedTracksResponse> {
  const params = new URLSearchParams();
  if (options?.exclude && options.exclude.length > 0) {
    params.set("exclude", options.exclude.join(","));
  }
  if (typeof options?.limit === "number" && Number.isFinite(options.limit)) {
    params.set("limit", String(Math.max(1, Math.floor(options.limit))));
  }
  const query = params.toString();
  const suffix = query ? `?${query}` : "";
  return apiFetch<RelatedTracksResponse>(
    `/api/tracks/${encodeURIComponent(trackId)}/related${suffix}`,
    {
      method: "GET",
    }
  );
}

export async function fetchRecommendations(
  seeds: string[],
  options?: { exclude?: string[]; limit?: number; mode?: DiscoveryMode; radio?: boolean }
): Promise<RelatedTracksResponse> {
  const params = new URLSearchParams();
  if (seeds.length > 0) {
    params.set("seeds", seeds.slice(0, 3).join(","));
  }
  if (options?.exclude && options.exclude.length > 0) {
    params.set("exclude", options.exclude.join(","));
  }
  if (typeof options?.limit === "number" && Number.isFinite(options.limit)) {
    params.set("limit", String(Math.max(1, Math.floor(options.limit))));
  }
  if (options?.mode) {
    params.set("mode", options.mode);
  }
  if (options?.radio) {
    params.set("radio", "1");
  }
  const query = params.toString();
  return apiFetch<RelatedTracksResponse>(`/api/recommendations${query ? `?${query}` : ""}`, {
    method: "GET",
  });
}

export async function fetchHomeFeed(options?: {
  limit?: number;
  refresh?: boolean;
}): Promise<HomeFeedResponse> {
  const params = new URLSearchParams();
  if (typeof options?.limit === "number" && Number.isFinite(options.limit)) {
    params.set("limit", String(Math.max(1, Math.floor(options.limit))));
  }
  if (options?.refresh) {
    params.set("refresh", "1");
  }
  const query = params.toString();
  return apiFetch<HomeFeedResponse>(`/api/recommendations/home${query ? `?${query}` : ""}`, {
    method: "GET",
  });
}

export async function recordTrackFeedback(
  trackId: string,
  event: TrackFeedbackEvent
): Promise<RecordTrackFeedbackResponse> {
  return apiFetch<RecordTrackFeedbackResponse>("/api/library/feedback", {
    method: "POST",
    body: JSON.stringify({ trackId, event }),
  });
}

export async function fetchUserPreferences(): Promise<UserPreferences> {
  const res = await apiFetch<UserPreferencesResponse>("/api/preferences", {
    method: "GET",
  });
  return res.preferences;
}

export async function updateUserPreferences(
  input: UpdateUserPreferencesInput
): Promise<UserPreferences> {
  const res = await apiFetch<UserPreferencesResponse>("/api/preferences", {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  return res.preferences;
}

export async function fetchOnboardingSuggestions(options?: {
  region?: ExploreRegion;
  genres?: readonly string[];
}): Promise<OnboardingSuggestionsResponse> {
  const params = new URLSearchParams();
  if (options?.region) {
    params.set("region", options.region);
  }
  if (options?.genres && options.genres.length > 0) {
    params.set("genres", options.genres.slice(0, 2).join(","));
  }
  const suffix = params.toString();
  return apiFetch<OnboardingSuggestionsResponse>(
    `/api/onboarding/suggestions${suffix ? `?${suffix}` : ""}`,
    { method: "GET" }
  );
}

export async function searchOnboardingArtists(
  query: string,
  region?: ExploreRegion
): Promise<OnboardingArtistSearchResponse> {
  const params = new URLSearchParams({ q: query });
  if (region) {
    params.set("region", region);
  }
  return apiFetch<OnboardingArtistSearchResponse>(
    `/api/onboarding/artists/search?${params.toString()}`,
    { method: "GET" }
  );
}

export async function completeOnboardingApi(
  input: CompleteOnboardingInput
): Promise<UserPreferences> {
  const res = await apiFetch<UserPreferencesResponse>("/api/onboarding/complete", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.preferences;
}

export async function skipOnboardingApi(): Promise<UserPreferences> {
  const res = await apiFetch<UserPreferencesResponse>("/api/onboarding/skip", {
    method: "POST",
  });
  return res.preferences;
}

export async function prefetchTrackStream(trackId: string): Promise<PrefetchTrackResponse> {
  return apiFetch<PrefetchTrackResponse>(`/api/tracks/${encodeURIComponent(trackId)}/prefetch`, {
    method: "POST",
  });
}

export async function fetchTrackLyrics(
  trackId: string,
  options?: { refresh?: boolean }
): Promise<TrackLyrics> {
  const suffix = options?.refresh ? "?refresh=1" : "";
  const res = await apiFetch<TrackLyricsResponse>(
    `/api/tracks/${encodeURIComponent(trackId)}/lyrics${suffix}`,
    {
      method: "GET",
    }
  );
  return res.lyrics;
}

export async function searchTrackLyrics(
  trackId: string,
  query: string
): Promise<LyricsSearchCandidate[]> {
  const res = await apiFetch<LyricsSearchResponse>(
    `/api/tracks/${encodeURIComponent(trackId)}/lyrics/search?q=${encodeURIComponent(query.trim())}`,
    {
      method: "GET",
    }
  );
  return res.candidates;
}

export async function selectTrackLyrics(
  trackId: string,
  input: SelectTrackLyricsInput
): Promise<TrackLyrics> {
  const res = await apiFetch<TrackLyricsResponse>(
    `/api/tracks/${encodeURIComponent(trackId)}/lyrics`,
    {
      method: "PUT",
      body: JSON.stringify(input),
    }
  );
  return res.lyrics;
}

export async function updateTrackLyricsOffset(
  trackId: string,
  input: UpdateTrackLyricsOffsetInput
): Promise<TrackLyrics> {
  const res = await apiFetch<TrackLyricsResponse>(
    `/api/tracks/${encodeURIComponent(trackId)}/lyrics/offset`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    }
  );
  return res.lyrics;
}

export async function triggerTrackCache(trackId: string): Promise<CacheTriggerResponse> {
  return apiFetch<CacheTriggerResponse>(`/api/tracks/${encodeURIComponent(trackId)}/cache`, {
    method: "POST",
  });
}

export interface UploadTrackInput {
  file: File;
  title?: string;
  artist?: string;
  durationSec?: number;
}

export async function uploadTrack(input: UploadTrackInput): Promise<Track> {
  const formData = new FormData();
  formData.append("file", input.file);
  if (input.title?.trim()) {
    formData.append("title", input.title.trim());
  }
  if (input.artist?.trim()) {
    formData.append("artist", input.artist.trim());
  }
  if (typeof input.durationSec === "number" && Number.isFinite(input.durationSec)) {
    formData.append("durationSec", String(Math.max(0, Math.round(input.durationSec))));
  }

  const res = await apiFetch<UploadTrackResponse>("/api/tracks/upload", {
    method: "POST",
    body: formData,
  });
  return res.track;
}

export function getTrackStreamUrl(trackId: string): string {
  const base = `${resolveApiBaseUrl()}/api/tracks/${encodeURIComponent(trackId)}/stream`;
  const streamToken = getDesktopStreamToken();
  if (streamToken) {
    return `${base}?st=${encodeURIComponent(streamToken)}`;
  }
  return base;
}

export function getTrackPreloadStreamUrl(trackId: string): string {
  const base = getTrackStreamUrl(trackId);
  return base.includes("?") ? `${base}&preload=1` : `${base}?preload=1`;
}

export async function searchYouTube(
  query: string,
  options?: { source?: SearchSource; type?: SearchFilterType }
): Promise<SearchResponse> {
  const params = new URLSearchParams({ q: query.trim() });
  if (options?.source) {
    params.set("source", options.source);
  }
  if (options?.type) {
    params.set("type", options.type);
  }
  return apiFetch<SearchResponse>(`/api/search?${params.toString()}`, {
    method: "GET",
  });
}

export async function fetchSearchSuggestions(
  query: string,
  source: SearchSource = "ytmusic"
): Promise<string[]> {
  const params = new URLSearchParams({ q: query.trim(), source });
  const res = await apiFetch<SearchSuggestionsResponse>(
    `/api/search/suggestions?${params.toString()}`,
    { method: "GET" }
  );
  return res.suggestions;
}

export async function fetchExploreOverview(
  region?: ExploreRegion
): Promise<ExploreOverviewResponse> {
  const params = new URLSearchParams();
  if (region) {
    params.set("region", region);
  }
  const suffix = params.toString();
  return apiFetch<ExploreOverviewResponse>(`/api/explore${suffix ? `?${suffix}` : ""}`, {
    method: "GET",
  });
}

export async function fetchExploreMood(
  moodParams: string,
  region?: ExploreRegion
): Promise<ExploreMoodResponse> {
  const params = new URLSearchParams({ params: moodParams });
  if (region) {
    params.set("region", region);
  }
  return apiFetch<ExploreMoodResponse>(`/api/explore/mood?${params.toString()}`, {
    method: "GET",
  });
}

export async function fetchHomeAlbums(): Promise<SearchCollectionCandidate[]> {
  const res = await apiFetch<HomeAlbumsResponse>("/api/explore/home-albums", {
    method: "GET",
  });
  return res.albums;
}

export async function fetchExternalCollectionDetail(
  kind: ExternalCollectionKind,
  id: string
): Promise<ExternalCollectionDetail> {
  const res = await apiFetch<ExternalCollectionDetailResponse>(
    `/api/explore/collections/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`,
    { method: "GET" }
  );
  return res.collection;
}

export async function importExternalCollection(
  input: ImportCollectionInput
): Promise<ImportYouTubePlaylistResponse> {
  return apiFetch<ImportYouTubePlaylistResponse>("/api/playlists/import-collection", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export interface ResolveYouTubeMetadata {
  title?: string;
  artist?: string;
  durationSec?: number;
  thumbnailUrl?: string | null;
}

export async function resolveYouTubeUrl(
  url: string,
  metadata?: ResolveYouTubeMetadata
): Promise<Track> {
  const payload: Record<string, unknown> = { url: url.trim() };
  if (metadata?.title?.trim()) {
    payload.title = metadata.title.trim();
  }
  if (metadata?.artist?.trim()) {
    payload.artist = metadata.artist.trim();
  }
  if (typeof metadata?.durationSec === "number" && Number.isFinite(metadata.durationSec)) {
    payload.durationSec = Math.max(0, Math.round(metadata.durationSec));
  }
  if (metadata?.thumbnailUrl !== undefined) {
    payload.thumbnailUrl = metadata.thumbnailUrl;
  }
  const res = await apiFetch<TrackResponse>("/api/tracks/resolve-youtube", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return res.track;
}

export async function fetchPlaylists(): Promise<Playlist[]> {
  const res = await apiFetch<PlaylistsListResponse>("/api/playlists", {
    method: "GET",
  });
  return res.playlists;
}

export async function createPlaylist(input: CreatePlaylistInput): Promise<Playlist> {
  const res = await apiFetch<PlaylistResponse>("/api/playlists", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.playlist;
}

export async function fetchPlaylistDetail(playlistId: string): Promise<PlaylistDetail> {
  const res = await apiFetch<PlaylistDetailResponse>(
    `/api/playlists/${encodeURIComponent(playlistId)}`,
    {
      method: "GET",
    }
  );
  return res.playlist;
}

export async function updatePlaylist(
  playlistId: string,
  input: UpdatePlaylistInput
): Promise<Playlist> {
  const res = await apiFetch<PlaylistResponse>(
    `/api/playlists/${encodeURIComponent(playlistId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    }
  );
  return res.playlist;
}

export async function deletePlaylist(playlistId: string): Promise<DeletePlaylistResponse> {
  return apiFetch<DeletePlaylistResponse>(
    `/api/playlists/${encodeURIComponent(playlistId)}`,
    {
      method: "DELETE",
    }
  );
}

export async function addTrackToPlaylist(
  playlistId: string,
  trackId: string
): Promise<PlaylistDetail> {
  const res = await apiFetch<PlaylistDetailResponse>(
    `/api/playlists/${encodeURIComponent(playlistId)}/tracks`,
    {
      method: "POST",
      body: JSON.stringify({ trackId }),
    }
  );
  return res.playlist;
}

export async function removeTrackFromPlaylist(
  playlistId: string,
  trackId: string
): Promise<PlaylistDetail> {
  const res = await apiFetch<PlaylistDetailResponse>(
    `/api/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(trackId)}`,
    {
      method: "DELETE",
    }
  );
  return res.playlist;
}

export async function reorderPlaylistTracks(
  playlistId: string,
  trackIds: string[]
): Promise<PlaylistDetail> {
  const res = await apiFetch<PlaylistDetailResponse>(
    `/api/playlists/${encodeURIComponent(playlistId)}/tracks/reorder`,
    {
      method: "PATCH",
      body: JSON.stringify({ trackIds }),
    }
  );
  return res.playlist;
}

export async function importYouTubePlaylist(
  input: ImportYouTubePlaylistInput
): Promise<ImportYouTubePlaylistResponse> {
  return apiFetch<ImportYouTubePlaylistResponse>("/api/playlists/import-youtube", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function fetchLikes(): Promise<LikesListResponse> {
  return apiFetch<LikesListResponse>("/api/likes", {
    method: "GET",
  });
}

export async function likeTrack(trackId: string): Promise<ToggleLikeResponse> {
  return apiFetch<ToggleLikeResponse>(`/api/tracks/${encodeURIComponent(trackId)}/like`, {
    method: "POST",
  });
}

export async function unlikeTrack(trackId: string): Promise<ToggleLikeResponse> {
  return apiFetch<ToggleLikeResponse>(`/api/tracks/${encodeURIComponent(trackId)}/like`, {
    method: "DELETE",
  });
}

export async function fetchHistory(): Promise<HistoryListResponse> {
  return apiFetch<HistoryListResponse>("/api/history", {
    method: "GET",
  });
}

export async function fetchHistoryPage(
  page: number,
  pageSize = 20
): Promise<HistoryListResponse> {
  const params = new URLSearchParams({
    page: String(Math.max(1, Math.floor(page))),
    pageSize: String(Math.max(1, Math.floor(pageSize))),
  });
  return apiFetch<HistoryListResponse>(`/api/history?${params.toString()}`, {
    method: "GET",
  });
}

export async function recordTrackHistory(trackId: string): Promise<RecordHistoryResponse> {
  return apiFetch<RecordHistoryResponse>("/api/history", {
    method: "POST",
    body: JSON.stringify({ trackId }),
  });
}

export interface StreamProbeResult {
  available: boolean;
  status: number;
  code?: string;
  message?: string;
}

export async function probeTrackStream(trackId: string): Promise<StreamProbeResult> {
  const controller = new AbortController();
  const headers = new Headers();
  attachDesktopAuthHeader(headers);
  try {
    const response = await fetch(`${getTrackStreamUrl(trackId)}?probe=1`, {
      method: "GET",
      headers,
      credentials: "include",
      signal: controller.signal,
    });

    if (response.ok) {
      controller.abort();
      return { available: true, status: response.status };
    }

    let payload: { code?: string; message?: string; error?: string } = {};
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      try {
        payload = (await response.json()) as { code?: string; message?: string; error?: string };
      } catch {
        payload = {};
      }
    }

    return {
      available: false,
      status: response.status,
      code: payload.code,
      message: payload.message || payload.error,
    };
  } catch {
    return {
      available: false,
      status: 0,
      code: "NETWORK_ERROR",
      message: "Không thể kết nối đến máy chủ phát nhạc",
    };
  }
}

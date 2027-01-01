import {
  type ArtistCandidate,
  type ExploreMoodResponse,
  type ExploreOverviewResponse,
  type ExploreRegion,
  type ExploreShelf,
  type ExploreShelfItem,
  type ExternalCollectionDetail,
  type ExternalCollectionKind,
  MAX_IMPORT_PLAYLIST_TRACKS,
  type MoodGenreItem,
  type SearchCandidate,
  type SearchCollectionCandidate,
  type SearchFilterType,
  type SearchSource,
  extractYouTubePlaylistId,
  extractYouTubeVideoId,
} from "@musound/shared";
import { LRUCache } from "lru-cache";
import { Innertube } from "youtubei.js";
import { type ResolvedPlaylist, StreamUnavailableError } from "./music.js";

const RELATED_CACHE_MAX_ITEMS = 200;
const RELATED_CACHE_TTL_MS = 30 * 60 * 1000;
const ARTIST_PROFILE_CACHE_MAX_ITEMS = 200;
const ARTIST_PROFILE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const SUGGESTIONS_CACHE_MAX_ITEMS = 300;
const SUGGESTIONS_CACHE_TTL_MS = 15 * 60 * 1000;
const EXPLORE_SHELVES_CACHE_TTL_MS = 30 * 60 * 1000;
const EXPLORE_MOODS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MOOD_CATEGORY_CACHE_TTL_MS = 60 * 60 * 1000;
const COLLECTION_DETAIL_CACHE_TTL_MS = 30 * 60 * 1000;
const HOME_ALBUMS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const ARTIST_SEARCH_CACHE_MAX_ITEMS = 200;
const ARTIST_SEARCH_CACHE_TTL_MS = 30 * 60 * 1000;
const SUGGESTED_ARTISTS_CACHE_MAX_ITEMS = 50;
const SUGGESTED_ARTISTS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const SUGGESTED_ARTIST_ENRICH_CONCURRENCY = 4;
const MAX_SUGGESTED_ARTIST_GENRES = 2;
const MAX_SUGGESTED_ARTISTS = 16;
const MAX_ARTIST_SEARCH_RESULTS = 12;

const RELATED_FETCH_COUNT = 30;
const DEFAULT_RELATED_LIMIT = 10;
const SEARCH_TARGET_COUNT = 10;
const SEARCH_COLLECTIONS_TARGET_COUNT = 12;
const SEARCH_MIN_SONGS_BEFORE_VIDEO_BACKFILL = 5;
const MAX_PLAYLIST_CONTINUATIONS = 5;
const MAX_SIMILAR_ARTISTS = 3;
const MAX_TRACKS_PER_SIMILAR_ARTIST = 5;
const MAX_SUGGESTIONS = 8;
const CHART_TRACKS_LIMIT = 20;

const UNAVAILABLE_PLAYLIST_TITLE_PATTERN = /^\[(private|deleted|unavailable) video\]$/i;
const SKIPPED_ITEM_TYPES = new Set([
  "album",
  "playlist",
  "artist",
  "library_artist",
  "podcast_show",
  "non_music_track",
]);

export const REGION_CLIENT_CONFIG: Record<ExploreRegion, { location: string; lang: string }> = {
  VN: { location: "VN", lang: "vi" },
  US: { location: "US", lang: "en" },
  KR: { location: "KR", lang: "ko" },
  JP: { location: "JP", lang: "ja" },
  GB: { location: "GB", lang: "en" },
};

export interface SimilarArtistRef {
  id: string;
  name: string;
}

export interface SimilarArtistTrack {
  candidate: SearchCandidate;
  viaArtistName: string;
}

export interface CandidateSignalMeta {
  playCount?: number;
  releaseYear?: number;
}

export interface DiscoveryPool {
  relatedSongs: SearchCandidate[];
  upNextSongs: SearchCandidate[];
  similarArtists: SimilarArtistRef[];
  similarArtistTracks: SimilarArtistTrack[];
  sameArtistTracks?: SearchCandidate[];
  relatedAlbums: SearchCollectionCandidate[];
  metaBySourceId?: Record<string, CandidateSignalMeta>;
}

export interface SearchCatalogOptions {
  source?: SearchSource;
  type?: SearchFilterType;
}

export interface SearchCatalogResult {
  candidates: SearchCandidate[];
  collections: SearchCollectionCandidate[];
}

export function parsePlayCountText(raw: string): number | undefined {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) {
    return undefined;
  }

  // Abbreviated formats (EN & VI): e.g. "1.2B", "12M plays", "5,2 Tr lượt nghe", "450 N", "1,5 tỷ", "450 nghìn"
  const abbrMatch =
    /(\d+(?:[.,]\d+)?)\s*(tỷ|ty|triệu|trieu|nghìn|nghin|ngàn|ngan|tr|[kmbnt])\b/i.exec(cleaned);
  if (abbrMatch) {
    const numStr = abbrMatch[1]!.replace(",", ".");
    const num = Number(numStr);
    const unit = abbrMatch[2]!.toLowerCase();
    if (Number.isFinite(num) && num > 0) {
      if (unit === "b" || unit === "tỷ" || unit === "ty" || unit === "t") {
        return Math.round(num * 1_000_000_000);
      }
      if (unit === "m" || unit === "tr" || unit === "triệu" || unit === "trieu") {
        return Math.round(num * 1_000_000);
      }
      if (unit === "k" || unit === "n" || unit === "nghìn" || unit === "nghin" || unit === "ngàn" || unit === "ngan") {
        return Math.round(num * 1_000);
      }
    }
  }

  // Exact count with play/view suffix: e.g. "12,345 plays", "12.345 lượt nghe"
  const exactMatch =
    /(\d{1,3}(?:[.,\s]\d{3})+|\d+)\s*(?:plays?|views?|lượt\s*nghe|lượt\s*xem)/i.exec(cleaned);
  if (exactMatch) {
    const digits = exactMatch[1]!.replace(/[.,\s]/g, "");
    const num = Number(digits);
    if (Number.isFinite(num) && num > 0) {
      return Math.round(num);
    }
  }

  return undefined;
}

function extractSignalMeta(raw: RawMusicItem | null | undefined): CandidateSignalMeta | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const item = raw.primary && typeof raw.primary === "object" ? raw.primary : raw;
  const textCandidates: string[] = [];

  if (typeof item.views === "number" && Number.isFinite(item.views) && item.views > 0) {
    const releaseYear =
      typeof item.year === "number" && Number.isFinite(item.year)
        ? Math.round(item.year)
        : typeof item.year === "string"
          ? Number(extractYearFromText(item.year)) || undefined
          : undefined;
    return { playCount: Math.round(item.views), ...(releaseYear ? { releaseYear } : {}) };
  }

  const viewsText = toCleanText(item.views);
  if (viewsText) {
    textCandidates.push(viewsText);
  }
  const subtitleText = toCleanText(item.subtitle);
  if (subtitleText) {
    textCandidates.push(subtitleText);
  }
  if (Array.isArray(item.flex_columns)) {
    for (const col of item.flex_columns) {
      const colText = toCleanText(col?.title);
      if (colText) {
        textCandidates.push(colText);
      }
    }
  }

  let playCount: number | undefined;
  for (const text of textCandidates) {
    playCount = parsePlayCountText(text);
    if (playCount !== undefined) {
      break;
    }
  }

  let releaseYear: number | undefined;
  if (typeof item.year === "number" && Number.isFinite(item.year) && item.year >= 1900 && item.year <= 2100) {
    releaseYear = Math.round(item.year);
  } else {
    const yearStr = typeof item.year === "string" ? extractYearFromText(item.year) : null;
    if (yearStr) {
      releaseYear = Number(yearStr);
    } else {
      for (const text of textCandidates) {
        const y = extractYearFromText(text);
        if (y) {
          releaseYear = Number(y);
          break;
        }
      }
    }
  }

  if (playCount === undefined && releaseYear === undefined) {
    return undefined;
  }
  return {
    ...(playCount !== undefined ? { playCount } : {}),
    ...(releaseYear !== undefined ? { releaseYear } : {}),
  };
}

function mergeSignalMeta(
  target: Record<string, CandidateSignalMeta>,
  sourceId: string,
  meta: CandidateSignalMeta | undefined
): void {
  if (!meta) {
    return;
  }
  const existing = target[sourceId];
  if (!existing) {
    target[sourceId] = meta;
    return;
  }
  target[sourceId] = {
    playCount: existing.playCount ?? meta.playCount,
    releaseYear: existing.releaseYear ?? meta.releaseYear,
  };
}

export interface ArtistProfile {
  topTracks: SearchCandidate[];
  albums: SearchCollectionCandidate[];
}

export const FALLBACK_SUGGESTED_ARTISTS: Record<ExploreRegion, readonly ArtistCandidate[]> = {
  VN: [
    { id: "fallback:vn:son-tung-mtp", name: "Sơn Tùng M-TP", subtitle: "V-Pop", thumbnailUrl: null },
    { id: "fallback:vn:den", name: "Đen", subtitle: "Rap Việt", thumbnailUrl: null },
    { id: "fallback:vn:vu", name: "Vũ.", subtitle: "Indie Pop", thumbnailUrl: null },
    { id: "fallback:vn:hieuthuhai", name: "HIEUTHUHAI", subtitle: "Hip-Hop", thumbnailUrl: null },
    { id: "fallback:vn:hoang-thuy-linh", name: "Hoàng Thùy Linh", subtitle: "V-Pop", thumbnailUrl: null },
    { id: "fallback:vn:tlinh", name: "tlinh", subtitle: "R&B / Hip-Hop", thumbnailUrl: null },
    { id: "fallback:vn:soobin", name: "SOOBIN", subtitle: "R&B / V-Pop", thumbnailUrl: null },
    { id: "fallback:vn:bich-phuong", name: "Bích Phương", subtitle: "V-Pop", thumbnailUrl: null },
  ],
  US: [
    { id: "fallback:us:taylor-swift", name: "Taylor Swift", subtitle: "Pop", thumbnailUrl: null },
    { id: "fallback:us:the-weeknd", name: "The Weeknd", subtitle: "R&B / Pop", thumbnailUrl: null },
    { id: "fallback:us:billie-eilish", name: "Billie Eilish", subtitle: "Alt-Pop", thumbnailUrl: null },
    { id: "fallback:us:kendrick-lamar", name: "Kendrick Lamar", subtitle: "Hip-Hop", thumbnailUrl: null },
    { id: "fallback:us:sza", name: "SZA", subtitle: "R&B", thumbnailUrl: null },
    { id: "fallback:us:bruno-mars", name: "Bruno Mars", subtitle: "Pop / Funk", thumbnailUrl: null },
    { id: "fallback:us:sabrina-carpenter", name: "Sabrina Carpenter", subtitle: "Pop", thumbnailUrl: null },
    { id: "fallback:us:olivia-rodrigo", name: "Olivia Rodrigo", subtitle: "Pop Rock", thumbnailUrl: null },
  ],
  KR: [
    { id: "fallback:kr:bts", name: "BTS", subtitle: "K-Pop", thumbnailUrl: null },
    { id: "fallback:kr:blackpink", name: "BLACKPINK", subtitle: "K-Pop", thumbnailUrl: null },
    { id: "fallback:kr:newjeans", name: "NewJeans", subtitle: "K-Pop", thumbnailUrl: null },
    { id: "fallback:kr:iu", name: "IU", subtitle: "K-Pop / Ballad", thumbnailUrl: null },
    { id: "fallback:kr:aespa", name: "aespa", subtitle: "K-Pop", thumbnailUrl: null },
    { id: "fallback:kr:seventeen", name: "SEVENTEEN", subtitle: "K-Pop", thumbnailUrl: null },
    { id: "fallback:kr:stray-kids", name: "Stray Kids", subtitle: "K-Pop", thumbnailUrl: null },
    { id: "fallback:kr:taeyeon", name: "TAEYEON", subtitle: "K-Pop / R&B", thumbnailUrl: null },
  ],
  JP: [
    { id: "fallback:jp:yoasobi", name: "YOASOBI", subtitle: "J-Pop", thumbnailUrl: null },
    { id: "fallback:jp:kenshi-yonezu", name: "Kenshi Yonezu", subtitle: "J-Pop", thumbnailUrl: null },
    { id: "fallback:jp:aimer", name: "Aimer", subtitle: "J-Pop / Rock", thumbnailUrl: null },
    { id: "fallback:jp:fujii-kaze", name: "Fujii Kaze", subtitle: "J-Pop / R&B", thumbnailUrl: null },
    { id: "fallback:jp:ado", name: "Ado", subtitle: "J-Pop", thumbnailUrl: null },
    { id: "fallback:jp:vaundy", name: "Vaundy", subtitle: "J-Rock / Pop", thumbnailUrl: null },
    { id: "fallback:jp:mrs-green-apple", name: "Mrs. GREEN APPLE", subtitle: "J-Rock", thumbnailUrl: null },
    { id: "fallback:jp:official-hige-dandism", name: "Official HIGE DANdism", subtitle: "J-Pop", thumbnailUrl: null },
  ],
  GB: [
    { id: "fallback:gb:coldplay", name: "Coldplay", subtitle: "Pop Rock", thumbnailUrl: null },
    { id: "fallback:gb:ed-sheeran", name: "Ed Sheeran", subtitle: "Pop", thumbnailUrl: null },
    { id: "fallback:gb:dua-lipa", name: "Dua Lipa", subtitle: "Dance-Pop", thumbnailUrl: null },
    { id: "fallback:gb:adele", name: "Adele", subtitle: "Soul / Pop", thumbnailUrl: null },
    { id: "fallback:gb:harry-styles", name: "Harry Styles", subtitle: "Pop Rock", thumbnailUrl: null },
    { id: "fallback:gb:arctic-monkeys", name: "Arctic Monkeys", subtitle: "Indie Rock", thumbnailUrl: null },
    { id: "fallback:gb:central-cee", name: "Central Cee", subtitle: "UK Rap", thumbnailUrl: null },
    { id: "fallback:gb:sam-smith", name: "Sam Smith", subtitle: "Pop / Soul", thumbnailUrl: null },
  ],
};

export function getFallbackSuggestedArtists(region: ExploreRegion = "VN"): ArtistCandidate[] {
  return (FALLBACK_SUGGESTED_ARTISTS[region] ?? FALLBACK_SUGGESTED_ARTISTS.VN).map((item) => ({
    ...item,
  }));
}

export interface MetadataProvider {
  search(query: string): Promise<SearchCandidate[]>;
  resolvePlaylist(url: string, maxItems?: number): Promise<ResolvedPlaylist>;
  getRelated(sourceId: string, limit?: number): Promise<SearchCandidate[]>;
  getLyrics?(sourceId: string): Promise<string | null>;
  resolveUrl?(url: string): Promise<SearchCandidate | null>;
  getDiscoveryPool?(sourceId: string): Promise<DiscoveryPool>;
  searchCatalog?(query: string, options?: SearchCatalogOptions): Promise<SearchCatalogResult>;
  getSearchSuggestions?(query: string, source?: SearchSource): Promise<string[]>;
  getExploreOverview?(region?: ExploreRegion): Promise<ExploreOverviewResponse>;
  getMoodCategory?(params: string, region?: ExploreRegion): Promise<ExploreMoodResponse>;
  getCollectionDetail?(
    kind: ExternalCollectionKind,
    id: string
  ): Promise<ExternalCollectionDetail>;
  getAlbumsForArtists?(
    seedSourceIds: readonly string[],
    artistNames: readonly string[],
    artistIds?: readonly string[]
  ): Promise<SearchCollectionCandidate[]>;
  getArtistProfile?(
    artistId: string,
    options?: { artistName?: string; region?: ExploreRegion }
  ): Promise<ArtistProfile>;
  searchArtists?(query: string, region?: ExploreRegion): Promise<ArtistCandidate[]>;
  getSuggestedArtists?(
    region: ExploreRegion,
    genreParams?: readonly string[]
  ): Promise<ArtistCandidate[]>;
}

interface RawThumbnail {
  url?: string;
  width?: number;
  height?: number;
}

interface RawNamedEntity {
  name?: string;
  channel_id?: string;
}

interface RawDuration {
  seconds?: number;
  text?: string;
}

interface RawTextLike {
  toString(): string;
  text?: string;
  runs?: Array<{ text?: string }>;
}

interface RawEndpointPayload {
  browseId?: string;
  params?: string;
  videoId?: string;
  playlistId?: string;
}

interface RawEndpoint {
  payload?: RawEndpointPayload;
  metadata?: {
    page_type?: string;
  };
}

interface RawMusicItem {
  type?: string;
  id?: string;
  video_id?: string;
  browse_id?: string;
  item_type?: string;
  title?: string | RawTextLike;
  subtitle?: string | RawTextLike;
  name?: string | RawTextLike;
  button_text?: string | RawTextLike;
  artists?: RawNamedEntity[];
  authors?: RawNamedEntity[];
  author?: string | RawNamedEntity;
  duration?: RawDuration;
  length_text?: string | RawTextLike;
  views?: string | number | RawTextLike;
  year?: string | number;
  item_count?: string | number | null;
  thumbnails?: RawThumbnail[];
  thumbnail?: RawThumbnail[] | { contents?: RawThumbnail[] } | null;
  primary?: RawMusicItem | null;
  is_playable?: boolean;
  endpoint?: RawEndpoint;
  query?: string;
  suggestion?: string | RawTextLike;
  flex_columns?: Array<{ title?: string | RawTextLike }>;
}

interface RawMusicShelf {
  header?: {
    title?: string | RawTextLike;
    subtitle?: string | RawTextLike;
  } | null;
  title?: string | RawTextLike;
  contents?: RawMusicItem[];
  items?: RawMusicItem[];
}

interface RawMusicSearchResult {
  songs?: RawMusicShelf;
  videos?: RawMusicShelf;
  albums?: RawMusicShelf;
  playlists?: RawMusicShelf;
  artists?: RawMusicShelf;
  contents?: Array<RawMusicShelf | { contents?: RawMusicItem[] }>;
}

interface RawYouTubeSearchResult {
  videos?: RawMusicItem[];
  results?: RawMusicItem[];
}

interface RawMusicPlaylistHeader {
  title?: string | RawTextLike;
  subtitle?: string | RawTextLike;
  strapline_text_one?: string | RawTextLike;
  second_subtitle?: string | RawTextLike;
  description?: RawTextLike | { description?: RawTextLike } | null;
  thumbnail?: RawThumbnail[] | { contents?: RawThumbnail[] } | null;
  thumbnails?: RawThumbnail[];
  year?: string;
}

interface RawMusicPlaylist {
  header?: RawMusicPlaylistHeader;
  items?: RawMusicItem[];
  contents?: RawMusicItem[];
  has_continuation?: boolean;
  getContinuation?: () => Promise<RawMusicPlaylist>;
}

interface RawMusicAlbum {
  header?: RawMusicPlaylistHeader;
  contents?: RawMusicItem[];
  sections?: RawMusicShelf[];
  background?: RawThumbnail[] | { contents?: RawThumbnail[] } | null;
}

interface RawMusicArtist {
  header?: {
    title?: string | RawTextLike;
  };
  sections?: RawMusicShelf[];
}

interface RawMusicExplore {
  top_buttons?: RawMusicItem[];
  sections?: RawMusicShelf[];
}

interface RawYouTubePlaylist {
  info?: {
    title?: string;
    description?: string;
    total_items?: string | number;
    thumbnails?: RawThumbnail[];
    author?: RawNamedEntity;
  };
  items?: RawMusicItem[];
  has_continuation?: boolean;
  getContinuation?: () => Promise<RawYouTubePlaylist>;
}

interface RawPlaylistPanel {
  contents?: RawMusicItem[];
}

interface RawSearchSuggestionSection {
  contents?: RawMusicItem[];
}

export interface InnertubeLike {
  music: {
    search(
      query: string,
      filters?: { type?: "song" | "video" | "album" | "playlist" | "artist" }
    ): Promise<RawMusicSearchResult>;
    getUpNext(videoId: string, automix?: boolean): Promise<RawPlaylistPanel>;
    getPlaylist(playlistId: string): Promise<RawMusicPlaylist>;
    getAlbum?(albumId: string): Promise<RawMusicAlbum | null | undefined>;
    getArtist?(artistId: string): Promise<RawMusicArtist | null | undefined>;
    getExplore?(): Promise<RawMusicExplore | null | undefined>;
    getLyrics?(
      videoId: string
    ): Promise<{ description?: string | RawTextLike; footer?: string | RawTextLike } | undefined>;
    getRelated?(
      videoId: string
    ): Promise<{ contents?: Array<RawMusicShelf> } | null | undefined>;
    getInfo?(videoId: string): Promise<
      | {
          basic_info?: {
            id?: string;
            title?: string;
            author?: string;
            duration?: number;
            thumbnail?: RawThumbnail[];
          };
        }
      | null
      | undefined
    >;
    getSearchSuggestions?(input: string): Promise<RawSearchSuggestionSection[] | null | undefined>;
  };
  search?(query: string, filters?: { type?: "video" }): Promise<RawYouTubeSearchResult>;
  getSearchSuggestions?(query: string): Promise<string[] | null | undefined>;
  getPlaylist(playlistId: string): Promise<RawYouTubePlaylist>;
  actions?: {
    execute(
      endpoint: string,
      args?: Record<string, unknown>
    ): Promise<{ data?: unknown } | unknown>;
  };
}

function toCleanText(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }
  if (value && typeof value === "object") {
    const obj = value as RawTextLike;
    if (typeof obj.text === "string" && obj.text.trim()) {
      return obj.text.trim();
    }
    if (Array.isArray(obj.runs)) {
      const joined = obj.runs
        .map((r) => (typeof r?.text === "string" ? r.text : ""))
        .join("")
        .trim();
      if (joined) {
        return joined;
      }
    }
    if (typeof obj.toString === "function") {
      const str = obj.toString();
      if (str && str !== "[object Object]") {
        return str.trim();
      }
    }
  }
  return "";
}

function pickBestThumbnail(
  raw: RawMusicItem["thumbnails"] | RawMusicItem["thumbnail"],
  fallbackId?: string
): string | null {
  let list: RawThumbnail[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === "object" && Array.isArray(raw.contents)) {
    list = raw.contents;
  }

  let bestUrl = "";
  let bestScore = -1;
  for (const thumb of list) {
    const url = typeof thumb?.url === "string" ? thumb.url.trim() : "";
    if (!url) {
      continue;
    }
    const width = typeof thumb.width === "number" && Number.isFinite(thumb.width) ? thumb.width : 0;
    const height =
      typeof thumb.height === "number" && Number.isFinite(thumb.height) ? thumb.height : 0;
    const score = width > 0 && height > 0 ? width * height : 0;
    if (score >= bestScore) {
      bestScore = score;
      bestUrl = url;
    }
  }

  if (bestUrl) {
    return bestUrl;
  }
  return fallbackId ? `https://i.ytimg.com/vi/${encodeURIComponent(fallbackId)}/hqdefault.jpg` : null;
}

function extractArtist(item: RawMusicItem): string {
  if (Array.isArray(item.artists) && item.artists.length > 0) {
    const joined = item.artists
      .map((entry) => (typeof entry?.name === "string" ? entry.name.trim() : ""))
      .filter(Boolean)
      .join(", ");
    if (joined) {
      return joined;
    }
  }

  if (Array.isArray(item.authors) && item.authors.length > 0) {
    const joined = item.authors
      .map((entry) => (typeof entry?.name === "string" ? entry.name.trim() : ""))
      .filter(Boolean)
      .join(", ");
    if (joined) {
      return joined;
    }
  }

  if (typeof item.author === "string" && item.author.trim()) {
    return item.author.trim();
  }
  if (item.author && typeof item.author === "object" && typeof item.author.name === "string") {
    const name = item.author.name.trim();
    if (name && name !== "N/A") {
      return name;
    }
  }

  return "YouTube Music";
}

function parseDurationText(raw: string): number {
  const cleaned = raw.trim();
  if (!cleaned) {
    return 0;
  }
  const parts = cleaned.split(":").map((part) => Number(part.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) {
    return 0;
  }
  if (parts.length === 2) {
    return Math.round(parts[0]! * 60 + parts[1]!);
  }
  if (parts.length === 3) {
    return Math.round(parts[0]! * 3600 + parts[1]! * 60 + parts[2]!);
  }
  return 0;
}

function normalizeMusicItem(
  raw: RawMusicItem | null | undefined,
  options?: { allowUnfilteredVideo?: boolean; fallbackArtist?: string }
): SearchCandidate | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const item = raw.primary && typeof raw.primary === "object" ? raw.primary : raw;
  if (item.is_playable === false) {
    return null;
  }
  if (!options?.allowUnfilteredVideo && item.item_type && SKIPPED_ITEM_TYPES.has(item.item_type)) {
    return null;
  }

  const sourceId =
    (typeof item.id === "string" && item.id.trim()) ||
    (typeof item.video_id === "string" && item.video_id.trim()) ||
    (typeof item.endpoint?.payload?.videoId === "string" && item.endpoint.payload.videoId.trim()) ||
    "";
  if (!sourceId) {
    return null;
  }

  const title = toCleanText(item.title);
  if (!title || UNAVAILABLE_PLAYLIST_TITLE_PATTERN.test(title)) {
    return null;
  }

  let durationSec =
    typeof item.duration?.seconds === "number" &&
    Number.isFinite(item.duration.seconds) &&
    item.duration.seconds > 0
      ? Math.round(item.duration.seconds)
      : 0;
  if (durationSec <= 0) {
    const durationText =
      (typeof item.duration?.text === "string" ? item.duration.text : "") ||
      toCleanText(item.length_text);
    if (durationText) {
      durationSec = parseDurationText(durationText);
    }
  }

  const thumbnailUrl = pickBestThumbnail(item.thumbnails ?? item.thumbnail, sourceId);
  const resolvedArtist = extractArtist(item);
  const artist =
    resolvedArtist === "YouTube Music" && options?.fallbackArtist
      ? options.fallbackArtist
      : resolvedArtist;

  return {
    sourceId,
    title,
    artist,
    durationSec,
    thumbnailUrl,
    webpageUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(sourceId)}`,
  };
}

function normalizeCollectionId(rawId: string, kind: ExternalCollectionKind): string {
  const trimmed = rawId.trim();
  if (kind === "playlist" && trimmed.startsWith("VL") && trimmed.length > 2) {
    return trimmed.slice(2);
  }
  return trimmed;
}

function inferCollectionKind(item: RawMusicItem): ExternalCollectionKind | null {
  const itemType = (item.item_type ?? "").toLowerCase();
  if (itemType === "album" || itemType === "single" || itemType === "ep") {
    return "album";
  }
  if (itemType === "playlist") {
    return "playlist";
  }
  const pageType = (item.endpoint?.metadata?.page_type ?? "").toUpperCase();
  if (pageType.includes("ALBUM")) {
    return "album";
  }
  if (pageType.includes("PLAYLIST")) {
    return "playlist";
  }
  const browseId =
    (typeof item.id === "string" && item.id.trim()) ||
    (typeof item.browse_id === "string" && item.browse_id.trim()) ||
    (typeof item.endpoint?.payload?.browseId === "string" && item.endpoint.payload.browseId.trim()) ||
    "";
  if (browseId.startsWith("MPREb_")) {
    return "album";
  }
  if (browseId.startsWith("VL") || browseId.startsWith("PL") || browseId.startsWith("RDCLAK")) {
    return "playlist";
  }
  return null;
}

function parseTrackCount(raw: string | number | null | undefined): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.round(raw);
  }
  if (typeof raw === "string") {
    const digits = raw.replace(/[^\d]/g, "");
    if (digits) {
      const parsed = Number(digits);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return parsed;
      }
    }
  }
  return null;
}

function extractYearFromText(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }
  const match = /\b(19|20)\d{2}\b/.exec(raw);
  return match ? match[0] : null;
}

function normalizeCollectionItem(
  raw: RawMusicItem | null | undefined,
  forcedKind?: ExternalCollectionKind
): SearchCollectionCandidate | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const kind = forcedKind ?? inferCollectionKind(raw);
  if (!kind) {
    return null;
  }

  const rawId =
    (typeof raw.id === "string" && raw.id.trim()) ||
    (typeof raw.browse_id === "string" && raw.browse_id.trim()) ||
    (typeof raw.endpoint?.payload?.browseId === "string" && raw.endpoint.payload.browseId.trim()) ||
    (typeof raw.endpoint?.payload?.playlistId === "string" &&
      raw.endpoint.payload.playlistId.trim()) ||
    "";
  if (!rawId) {
    return null;
  }

  const id = normalizeCollectionId(rawId, kind);
  const title = toCleanText(raw.title);
  if (!title) {
    return null;
  }

  const subtitle =
    toCleanText(raw.subtitle) ||
    (Array.isArray(raw.artists) && raw.artists.length > 0
      ? raw.artists
          .map((a) => (typeof a?.name === "string" ? a.name.trim() : ""))
          .filter(Boolean)
          .join(", ")
      : extractArtist(raw));

  const year =
    (typeof raw.year === "string" && raw.year.trim()) || extractYearFromText(subtitle) || null;
  const trackCount = parseTrackCount(raw.item_count);
  const thumbnailUrl = pickBestThumbnail(raw.thumbnails ?? raw.thumbnail);

  return {
    kind,
    id,
    title,
    subtitle: subtitle === "YouTube Music" ? (kind === "album" ? "Album" : "Playlist") : subtitle,
    thumbnailUrl,
    year,
    trackCount,
  };
}

function extractSimilarArtist(raw: RawMusicItem | null | undefined): SimilarArtistRef | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const id =
    (typeof raw.id === "string" && raw.id.trim()) ||
    (typeof raw.browse_id === "string" && raw.browse_id.trim()) ||
    (typeof raw.endpoint?.payload?.browseId === "string" && raw.endpoint.payload.browseId.trim()) ||
    "";
  const isArtist =
    raw.item_type === "artist" ||
    raw.endpoint?.metadata?.page_type === "MUSIC_PAGE_TYPE_ARTIST" ||
    id.startsWith("UC");
  if (!isArtist || !id || !id.startsWith("UC")) {
    return null;
  }
  const name = toCleanText(raw.title) || toCleanText(raw.name);
  if (!name) {
    return null;
  }
  return { id, name };
}

function extractSearchItems(
  result: RawMusicSearchResult,
  preferredShelf: "songs" | "videos" | "albums" | "playlists"
): RawMusicItem[] {
  const shelf =
    preferredShelf === "songs"
      ? result.songs
      : preferredShelf === "videos"
        ? result.videos
        : preferredShelf === "albums"
          ? result.albums
          : result.playlists;
  if (shelf && Array.isArray(shelf.contents) && shelf.contents.length > 0) {
    return shelf.contents;
  }

  if (Array.isArray(result.contents)) {
    const collected: RawMusicItem[] = [];
    for (const section of result.contents) {
      if (section && Array.isArray(section.contents)) {
        collected.push(...section.contents);
      }
    }
    return collected;
  }

  return [];
}

function extractPlaylistDescription(header: RawMusicPlaylistHeader | undefined): string | null {
  const rawDesc = header?.description;
  if (!rawDesc) {
    return null;
  }
  if (typeof rawDesc === "object" && "description" in rawDesc && rawDesc.description) {
    const nested = toCleanText(rawDesc.description);
    return nested || null;
  }
  const direct = toCleanText(rawDesc);
  return direct || null;
}

function normalizeArtistKeyLoose(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeArtistKeyUnicode(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const IGNORED_ARTIST_NAMES = new Set([
  "youtube music",
  "various artists",
  "nhieu nghe si",
  "nhiều nghệ sĩ",
  "v a",
  "va",
  "unknown artist",
  "unknown",
  "album",
  "single",
  "ep",
  "playlist",
  "song",
  "video",
  "bai hat",
  "bài hát",
  "dia don",
  "đĩa đơn",
  "chart",
]);

function normalizeArtistCandidateItem(raw: RawMusicItem | null | undefined): ArtistCandidate | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const item = raw.primary && typeof raw.primary === "object" ? raw.primary : raw;
  const id =
    (typeof item.id === "string" && item.id.trim()) ||
    (typeof item.browse_id === "string" && item.browse_id.trim()) ||
    (typeof item.endpoint?.payload?.browseId === "string" &&
      item.endpoint.payload.browseId.trim()) ||
    "";
  const name =
    toCleanText(item.name) ||
    toCleanText(item.title) ||
    (Array.isArray(item.flex_columns) ? toCleanText(item.flex_columns[0]?.title) : "");
  if (!id || !name) {
    return null;
  }
  const subtitle =
    toCleanText(item.subtitle) ||
    (Array.isArray(item.flex_columns) ? toCleanText(item.flex_columns[1]?.title) : "") ||
    null;
  const thumbnailUrl = pickBestThumbnail(item.thumbnails ?? item.thumbnail);
  return {
    id,
    name,
    subtitle,
    thumbnailUrl,
  };
}

function splitArtistCandidateNames(raw: string): string[] {
  const cleaned = raw.trim();
  if (!cleaned) {
    return [];
  }
  const parts = cleaned
    .replace(/[\(\[]\s*(?:feat\.?|ft\.?|featuring)\b[^\)\]]*[\)\]]/gi, " ")
    .split(/\s*(?:,|\/|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|•|·)\s*/i);
  const out: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed || trimmed.length > 60) {
      continue;
    }
    if (/^\d{4}$/.test(trimmed) || /^\d[\d.,\s]*(?:views?|plays?|lượt|k|m|b|tr|n)?$/i.test(trimmed)) {
      continue;
    }
    const key = normalizeArtistKeyUnicode(trimmed);
    if (!key || IGNORED_ARTIST_NAMES.has(key)) {
      continue;
    }
    if (/(?:luot nghe|luot xem|nguoi dang ky|subscribers?|plays?|views?|bai hat|tracks?|songs?)$/i.test(key)) {
      continue;
    }
    out.push(trimmed);
  }
  return out;
}

function collectArtistNamesFromShelves(
  shelves: readonly ExploreShelf[],
  weight: number,
  counts: Map<string, { name: string; score: number }>
): void {
  for (const shelf of shelves) {
    for (const item of shelf.items) {
      const sourceText =
        item.kind === "track" ? item.track.artist : item.collection.subtitle;
      if (!sourceText) {
        continue;
      }
      const names = splitArtistCandidateNames(sourceText);
      for (const name of names) {
        const key = normalizeArtistKeyUnicode(name);
        if (!key) {
          continue;
        }
        const existing = counts.get(key);
        if (existing) {
          existing.score += weight;
        } else {
          counts.set(key, { name, score: weight });
        }
      }
    }
  }
}

function colorFromRaw(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const hex = (raw & 0xffffff).toString(16).padStart(6, "0");
    return `#${hex}`;
  }
  if (typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
    return raw.trim();
  }
  return null;
}

function parseShelfItems(items: readonly RawMusicItem[] | undefined): ExploreShelfItem[] {
  if (!Array.isArray(items)) {
    return [];
  }
  const result: ExploreShelfItem[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const collection = normalizeCollectionItem(raw);
    if (collection) {
      const key = `c:${collection.kind}:${collection.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push({ kind: "collection", collection });
      }
      continue;
    }
    const track = normalizeMusicItem(raw);
    if (track) {
      const key = `t:${track.sourceId}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push({ kind: "track", track });
      }
    }
  }
  return result;
}

function parseShelvesFromSections(
  sections: readonly RawMusicShelf[] | undefined,
  idPrefix: string
): ExploreShelf[] {
  if (!Array.isArray(sections)) {
    return [];
  }
  const shelves: ExploreShelf[] = [];
  for (let i = 0; i < sections.length; i += 1) {
    const section = sections[i];
    if (!section) {
      continue;
    }
    const title = toCleanText(section.header?.title) || toCleanText(section.title);
    const rawItems = Array.isArray(section.contents)
      ? section.contents
      : Array.isArray(section.items)
        ? section.items
        : [];
    const items = parseShelfItems(rawItems);
    if (!title || items.length === 0) {
      continue;
    }
    const subtitle = toCleanText(section.header?.subtitle) || undefined;
    shelves.push({
      id: `${idPrefix}-${i}-${normalizeArtistKeyLoose(title).replace(/\s+/g, "-") || "shelf"}`,
      title,
      subtitle,
      items,
    });
  }
  return shelves;
}

function extractMoodItemsFromRawBrowse(data: unknown): MoodGenreItem[] {
  const items: MoodGenreItem[] = [];
  const seen = new Set<string>();

  const pushButton = (
    titleRaw: unknown,
    paramsRaw: unknown,
    section: "mood" | "genre",
    colorRaw?: unknown
  ) => {
    const title = toCleanText(titleRaw);
    const params = typeof paramsRaw === "string" ? paramsRaw.trim() : "";
    if (!title || !params || seen.has(params)) {
      return;
    }
    seen.add(params);
    const slug = normalizeArtistKeyLoose(title).replace(/\s+/g, "-") || `item-${items.length}`;
    items.push({
      id: `${section}-${slug}-${items.length}`,
      title,
      params,
      section,
      color: colorFromRaw(colorRaw),
    });
  };

  const root = data as {
    contents?: {
      singleColumnBrowseResultsRenderer?: {
        tabs?: Array<{
          tabRenderer?: {
            content?: {
              sectionListRenderer?: {
                contents?: Array<{
                  gridRenderer?: {
                    header?: { gridHeaderRenderer?: { title?: RawTextLike } };
                    items?: Array<{
                      musicNavigationButtonRenderer?: {
                        buttonText?: RawTextLike;
                        clickCommand?: { browseEndpoint?: { params?: string } };
                        solid?: { leftStripeColor?: number };
                      };
                    }>;
                  };
                }>;
              };
            };
          };
        }>;
      };
    };
    sections?: RawMusicShelf[];
  };

  const rawGrids =
    root?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents;

  if (Array.isArray(rawGrids)) {
    for (let gIdx = 0; gIdx < rawGrids.length; gIdx += 1) {
      const grid = rawGrids[gIdx]?.gridRenderer;
      if (!grid || !Array.isArray(grid.items)) {
        continue;
      }
      const headerTitle = toCleanText(grid.header?.gridHeaderRenderer?.title).toLowerCase();
      const section: "mood" | "genre" =
        gIdx === 0 ||
        headerTitle.includes("mood") ||
        headerTitle.includes("tâm trạng") ||
        headerTitle.includes("moment") ||
        headerTitle.includes("khoảnh khắc")
          ? "mood"
          : "genre";
      for (const entry of grid.items) {
        const btn = entry?.musicNavigationButtonRenderer;
        if (!btn) {
          continue;
        }
        pushButton(
          btn.buttonText,
          btn.clickCommand?.browseEndpoint?.params,
          section,
          btn.solid?.leftStripeColor
        );
      }
    }
  }

  if (items.length === 0 && Array.isArray(root?.sections)) {
    for (let sIdx = 0; sIdx < root.sections.length; sIdx += 1) {
      const sec = root.sections[sIdx];
      const list = Array.isArray(sec?.contents)
        ? sec.contents
        : Array.isArray(sec?.items)
          ? sec.items
          : [];
      const headerTitle = toCleanText(sec?.header?.title ?? sec?.title).toLowerCase();
      const section: "mood" | "genre" =
        sIdx === 0 ||
        headerTitle.includes("mood") ||
        headerTitle.includes("tâm trạng") ||
        headerTitle.includes("moment")
          ? "mood"
          : "genre";
      for (const entry of list) {
        const btn = entry as RawMusicItem;
        pushButton(
          btn.button_text ?? btn.title,
          btn.endpoint?.payload?.params,
          section,
          (btn as { left_stripe_color?: unknown }).left_stripe_color
        );
      }
    }
  }

  return items;
}

function parseRawBrowseShelves(data: unknown, idPrefix: string): { title: string; shelves: ExploreShelf[] } {
  const root = data as {
    header?: { musicHeaderRenderer?: { title?: RawTextLike }; title?: RawTextLike };
    sections?: RawMusicShelf[];
    contents?: {
      singleColumnBrowseResultsRenderer?: {
        tabs?: Array<{
          tabRenderer?: {
            content?: {
              sectionListRenderer?: {
                contents?: Array<{
                  musicCarouselShelfRenderer?: {
                    header?: { musicCarouselShelfBasicHeaderRenderer?: { title?: RawTextLike } };
                    contents?: Array<{
                      musicTwoRowItemRenderer?: RawRawTwoRow;
                      musicResponsiveListItemRenderer?: RawRawListItem;
                    }>;
                  };
                  gridRenderer?: {
                    header?: { gridHeaderRenderer?: { title?: RawTextLike } };
                    items?: Array<{
                      musicTwoRowItemRenderer?: RawRawTwoRow;
                      musicResponsiveListItemRenderer?: RawRawListItem;
                    }>;
                  };
                }>;
              };
            };
          };
        }>;
      };
    };
  };

  const title =
    toCleanText(root?.header?.musicHeaderRenderer?.title) || toCleanText(root?.header?.title) || "";

  if (Array.isArray(root?.sections) && root.sections.length > 0) {
    return { title, shelves: parseShelvesFromSections(root.sections, idPrefix) };
  }

  const sectionList =
    root?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents;
  if (!Array.isArray(sectionList)) {
    return { title, shelves: [] };
  }

  const shelves: ExploreShelf[] = [];
  for (let i = 0; i < sectionList.length; i += 1) {
    const entry = sectionList[i];
    const carousel = entry?.musicCarouselShelfRenderer;
    const grid = entry?.gridRenderer;
    const shelfTitle =
      toCleanText(carousel?.header?.musicCarouselShelfBasicHeaderRenderer?.title) ||
      toCleanText(grid?.header?.gridHeaderRenderer?.title);
    const rawEntries = carousel?.contents ?? grid?.items ?? [];
    if (!shelfTitle || !Array.isArray(rawEntries)) {
      continue;
    }

    const items: ExploreShelfItem[] = [];
    const seen = new Set<string>();
    for (const rawEntry of rawEntries) {
      if (rawEntry?.musicTwoRowItemRenderer) {
        const mapped = parseRawTwoRowRenderer(rawEntry.musicTwoRowItemRenderer);
        if (mapped) {
          const key = mapped.kind === "track" ? `t:${mapped.track.sourceId}` : `c:${mapped.collection.kind}:${mapped.collection.id}`;
          if (!seen.has(key)) {
            seen.add(key);
            items.push(mapped);
          }
        }
      } else if (rawEntry?.musicResponsiveListItemRenderer) {
        const mapped = parseRawListItemRenderer(rawEntry.musicResponsiveListItemRenderer);
        if (mapped) {
          const key = `t:${mapped.sourceId}`;
          if (!seen.has(key)) {
            seen.add(key);
            items.push({ kind: "track", track: mapped });
          }
        }
      }
    }

    if (items.length > 0) {
      shelves.push({
        id: `${idPrefix}-${i}-${normalizeArtistKeyLoose(shelfTitle).replace(/\s+/g, "-") || "shelf"}`,
        title: shelfTitle,
        items,
      });
    }
  }

  return { title, shelves };
}

interface RawRawTwoRow {
  title?: RawTextLike;
  subtitle?: RawTextLike;
  navigationEndpoint?: {
    watchEndpoint?: { videoId?: string };
    browseEndpoint?: {
      browseId?: string;
      browseEndpointContextSupportedConfigs?: {
        browseEndpointContextMusicConfig?: { pageType?: string };
      };
    };
  };
  thumbnailRenderer?: {
    musicThumbnailRenderer?: { thumbnail?: { thumbnails?: RawThumbnail[] } };
  };
}

interface RawRawListItem {
  playlistItemData?: { videoId?: string };
  flexColumns?: Array<{
    musicResponsiveListItemFlexColumnRenderer?: { text?: RawTextLike };
  }>;
  thumbnail?: {
    musicThumbnailRenderer?: { thumbnail?: { thumbnails?: RawThumbnail[] } };
  };
}

function parseRawTwoRowRenderer(renderer: RawRawTwoRow): ExploreShelfItem | null {
  const title = toCleanText(renderer.title);
  if (!title) {
    return null;
  }
  const subtitle = toCleanText(renderer.subtitle);
  const thumbs = renderer.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails;
  const videoId = renderer.navigationEndpoint?.watchEndpoint?.videoId?.trim();
  if (videoId) {
    return {
      kind: "track",
      track: {
        sourceId: videoId,
        title,
        artist: subtitle || "YouTube Music",
        durationSec: 0,
        thumbnailUrl: pickBestThumbnail(thumbs, videoId),
        webpageUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      },
    };
  }
  const browseId = renderer.navigationEndpoint?.browseEndpoint?.browseId?.trim();
  if (!browseId) {
    return null;
  }
  const pageType =
    renderer.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs
      ?.browseEndpointContextMusicConfig?.pageType ?? "";
  let kind: ExternalCollectionKind | null = null;
  if (pageType.includes("ALBUM") || browseId.startsWith("MPREb_")) {
    kind = "album";
  } else if (
    pageType.includes("PLAYLIST") ||
    browseId.startsWith("VL") ||
    browseId.startsWith("PL") ||
    browseId.startsWith("RDCLAK")
  ) {
    kind = "playlist";
  }
  if (!kind) {
    return null;
  }
  return {
    kind: "collection",
    collection: {
      kind,
      id: normalizeCollectionId(browseId, kind),
      title,
      subtitle: subtitle || (kind === "album" ? "Album" : "Playlist"),
      thumbnailUrl: pickBestThumbnail(thumbs),
      year: extractYearFromText(subtitle),
      trackCount: null,
    },
  };
}

function parseRawListItemRenderer(renderer: RawRawListItem): SearchCandidate | null {
  const videoId = renderer.playlistItemData?.videoId?.trim();
  if (!videoId) {
    return null;
  }
  const title = toCleanText(
    renderer.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text
  );
  if (!title) {
    return null;
  }
  const artist =
    toCleanText(renderer.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text) ||
    "YouTube Music";
  const thumbs = renderer.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
  return {
    sourceId: videoId,
    title,
    artist,
    durationSec: 0,
    thumbnailUrl: pickBestThumbnail(thumbs, videoId),
    webpageUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
  };
}

export async function decodeResponseTextWithCharset(
  response: Pick<Response, "headers" | "arrayBuffer">
): Promise<string> {
  const contentType = response.headers.get("content-type") ?? "";
  const match = /charset=([^\s;]+)/i.exec(contentType);
  const rawCharset = match?.[1]?.trim().replace(/^["']|["']$/g, "") || "utf-8";
  const bytes = await response.arrayBuffer();
  try {
    return new TextDecoder(rawCharset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export async function fetchYouTubeSuggestQueries(
  query: string,
  fetchImpl: typeof fetch = fetch
): Promise<string[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }
  const url = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=vi&gl=VN&q=${encodeURIComponent(trimmed)}`;
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error(`YouTube suggest HTTP ${response.status}`);
  }
  const body = await decodeResponseTextWithCharset(response);
  const parsed: unknown = JSON.parse(body);
  if (!Array.isArray(parsed) || !Array.isArray(parsed[1])) {
    return [];
  }
  return parsed[1].filter((item): item is string => typeof item === "string");
}

function normalizeSuggestionText(raw: unknown): string {
  const clean = (value: string): string => {
    const trimmed = value.trim();
    return trimmed && !trimmed.includes("\uFFFD") ? trimmed : "";
  };
  if (typeof raw === "string") {
    return clean(raw);
  }
  if (raw && typeof raw === "object") {
    const item = raw as RawMusicItem;
    if (typeof item.query === "string") {
      const cleaned = clean(item.query);
      if (cleaned) {
        return cleaned;
      }
    }
    const suggestion = toCleanText(item.suggestion);
    if (suggestion) {
      const cleaned = clean(suggestion);
      if (cleaned) {
        return cleaned;
      }
    }
    const title = toCleanText(item.title);
    if (title) {
      return clean(title);
    }
  }
  return "";
}

function isTrendingShelfTitle(title: string): boolean {
  return /trend|thịnh hành/i.test(title);
}

function extractChartPlaylistsFromRawBrowse(data: unknown): SearchCollectionCandidate[] {
  const root = data as {
    contents?: {
      singleColumnBrowseResultsRenderer?: {
        tabs?: Array<{
          tabRenderer?: {
            content?: {
              sectionListRenderer?: {
                contents?: Array<{
                  musicCarouselShelfRenderer?: {
                    contents?: Array<{
                      musicTwoRowItemRenderer?: RawRawTwoRow & {
                        navigationEndpoint?: RawRawTwoRow["navigationEndpoint"] & {
                          watchPlaylistEndpoint?: { playlistId?: string };
                        };
                      };
                      musicResponsiveListItemRenderer?: RawRawListItem & {
                        navigationEndpoint?: {
                          browseEndpoint?: { browseId?: string };
                          watchPlaylistEndpoint?: { playlistId?: string };
                        };
                      };
                    }>;
                  };
                }>;
              };
            };
          };
        }>;
      };
    };
  };

  const sectionList =
    root?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents;
  if (!Array.isArray(sectionList)) {
    return [];
  }

  const charts: SearchCollectionCandidate[] = [];
  const seen = new Set<string>();
  for (const section of sectionList) {
    const rawItems = section?.musicCarouselShelfRenderer?.contents;
    if (!Array.isArray(rawItems)) {
      continue;
    }
    for (const entry of rawItems) {
      const twoRow = entry?.musicTwoRowItemRenderer;
      const listItem = entry?.musicResponsiveListItemRenderer;
      const browseId = (
        twoRow?.navigationEndpoint?.browseEndpoint?.browseId ??
        listItem?.navigationEndpoint?.browseEndpoint?.browseId ??
        twoRow?.navigationEndpoint?.watchPlaylistEndpoint?.playlistId ??
        listItem?.navigationEndpoint?.watchPlaylistEndpoint?.playlistId ??
        ""
      ).trim();

      if (
        !browseId ||
        !(browseId.startsWith("VLPL") || browseId.startsWith("VLOLAK") || browseId.startsWith("PL"))
      ) {
        continue;
      }

      const id = normalizeCollectionId(browseId, "playlist");
      if (!id || seen.has(id)) {
        continue;
      }

      const title =
        toCleanText(twoRow?.title) ||
        toCleanText(listItem?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
      if (!title) {
        continue;
      }

      const subtitle =
        toCleanText(twoRow?.subtitle) ||
        toCleanText(listItem?.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text) ||
        "Bảng xếp hạng YouTube Music";
      const thumbs =
        twoRow?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails ??
        listItem?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;

      seen.add(id);
      charts.push({
        kind: "playlist",
        id,
        title,
        subtitle,
        thumbnailUrl: pickBestThumbnail(thumbs),
        year: extractYearFromText(subtitle),
        trackCount: null,
      });
    }
  }

  return charts;
}

function pickPrimaryChartPlaylist(
  charts: readonly SearchCollectionCandidate[]
): SearchCollectionCandidate | null {
  if (charts.length === 0) {
    return null;
  }
  const top100 = charts.find((chart) => /\b100\b|top\s*100/i.test(chart.title));
  if (top100) {
    return top100;
  }
  return charts[charts.length - 1] ?? charts[0] ?? null;
}

const COMMON_FOREIGN_GENRE_PATTERN =
  /\b(c-?pop|mandopop|cantopop|bollywood|indian|desi|hindi|latin|arabic|african|us-?uk|uk\s*rap)\b|nhạc\s*(hoa|ấn|ả\s*rập|châu\s*phi|mỹ\s*la-?tinh)/i;
const KPOP_GENRE_PATTERN = /\bk-?pop\b|nhạc\s*hàn/i;
const JPOP_GENRE_PATTERN = /\b(j-?pop|j-?rock|anime)\b|nhạc\s*nhật/i;

function isExplicitForeignGenre(title: string, region: ExploreRegion): boolean {
  const lower = title.toLowerCase();
  if (COMMON_FOREIGN_GENRE_PATTERN.test(lower)) {
    return true;
  }
  if (region !== "KR" && KPOP_GENRE_PATTERN.test(lower)) {
    return true;
  }
  if (region !== "JP" && JPOP_GENRE_PATTERN.test(lower)) {
    return true;
  }
  return false;
}

const NOISY_TRADITIONAL_PATTERN =
  /(?:^|[^\p{L}\p{N}])(bolero|cải\s*lương|cai\s*luong|tân\s*cổ|tan\s*co|nhạc\s*vàng|nhac\s*vang|phòng\s*trà|phong\s*tra|vọng\s*cổ|vong\s*co)(?:$|[^\p{L}\p{N}])/iu;
const NOISY_COMPILATION_PATTERN =
  /(?:^|[^\p{L}\p{N}])(liên\s*khúc|lien\s*khuc|lk|tuyển\s*tập|tuyen\s*tap|playlist|nonstop|non-stop)(?:$|[^\p{L}\p{N}])/iu;
const NOISY_AI_KARAOKE_PATTERN =
  /(?:^|[^\p{L}\p{N}])(ai\s*cover|nhạc\s*ai|nhac\s*ai|karaoke|disco\s*beat|tone\s*nữ|tone\s*nu|tone\s*nam|beat\s*chuẩn|song\s*ca\s*karaoke)(?:$|[^\p{L}\p{N}])/iu;
const NOISY_AI_TAG_PATTERN = /(?:^|[^\p{L}\p{N}])AI(?:$|[^\p{L}\p{N}])/u;
const TRADITIONAL_CATEGORY_PATTERN =
  /(?:^|[^\p{L}\p{N}])(bolero|trữ\s*tình|tru\s*tinh|cải\s*lương|cai\s*luong|dân\s*ca|dan\s*ca)(?:$|[^\p{L}\p{N}])/iu;
const MAX_EXPLORE_TRACK_DURATION_SEC = 600;

export function isNoisyExploreTrack(item: {
  title: string;
  artist: string;
  durationSec?: number;
}): boolean {
  if (
    typeof item.durationSec === "number" &&
    Number.isFinite(item.durationSec) &&
    item.durationSec > MAX_EXPLORE_TRACK_DURATION_SEC
  ) {
    return true;
  }
  const combined = `${item.title} ${item.artist}`;
  return (
    NOISY_TRADITIONAL_PATTERN.test(combined) ||
    NOISY_COMPILATION_PATTERN.test(combined) ||
    NOISY_AI_KARAOKE_PATTERN.test(combined) ||
    NOISY_AI_TAG_PATTERN.test(combined)
  );
}

function isNoisyExplorePlaylist(item: { title: string; subtitle: string }): boolean {
  const combined = `${item.title} ${item.subtitle}`;
  return (
    NOISY_TRADITIONAL_PATTERN.test(combined) ||
    NOISY_AI_KARAOKE_PATTERN.test(combined) ||
    NOISY_AI_TAG_PATTERN.test(combined) ||
    /(?:^|[^\p{L}\p{N}])(liên\s*khúc|lien\s*khuc|lk|nonstop|non-stop)(?:$|[^\p{L}\p{N}])/iu.test(
      combined
    )
  );
}

function isTraditionalCategoryTitle(title: string): boolean {
  return TRADITIONAL_CATEGORY_PATTERN.test(title);
}

function buildLocalizedMoodQueryPrefix(title: string, region: ExploreRegion): string | null {
  const lower = title.toLowerCase();
  if (region === "VN") {
    if (lower.includes("việt") || lower.includes("v-pop") || lower.includes("vpop")) {
      return null;
    }
    return "V-Pop";
  }
  if (region === "KR") {
    if (lower.includes("k-pop") || lower.includes("kpop") || lower.includes("hàn")) {
      return null;
    }
    return "K-Pop";
  }
  if (region === "JP") {
    if (lower.includes("j-pop") || lower.includes("jpop") || lower.includes("nhật")) {
      return null;
    }
    return "J-Pop";
  }
  return null;
}

function shouldDropEditorialMoodShelf(
  shelfTitle: string,
  categoryTitle: string,
  region: ExploreRegion
): boolean {
  if (region !== "VN") {
    return false;
  }
  const catLower = categoryTitle.toLowerCase();
  if (catLower.includes("bollywood") || catLower.includes("ấn") || catLower.includes("indian")) {
    return false;
  }
  return /\b(bollywood|desi|hindi)\b/i.test(shelfTitle);
}

function pickFourOverviewShelves(shelves: readonly ExploreShelf[]): ExploreShelf[] {
  if (shelves.length <= 4) {
    return [...shelves];
  }
  const matched = new Set<string>();
  const ordered: ExploreShelf[] = [];

  const buckets: Array<(shelf: ExploreShelf) => boolean> = [
    (s) => /trend|thịnh hành|chart|bảng xếp hạng|top/i.test(s.title),
    (s) => /album|đĩa đơn|single|new release|phát hành mới/i.test(s.title),
    (s) => /playlist|tâm trạng|mood|tuyển chọn|featured/i.test(s.title),
    (s) => /video|mv|music video/i.test(s.title),
  ];

  for (const matcher of buckets) {
    const found = shelves.find((s) => !matched.has(s.id) && matcher(s));
    if (found) {
      matched.add(found.id);
      ordered.push(found);
    }
  }

  for (const shelf of shelves) {
    if (ordered.length >= 4) {
      break;
    }
    if (!matched.has(shelf.id)) {
      matched.add(shelf.id);
      ordered.push(shelf);
    }
  }
  return ordered;
}

export class YouTubeMusicInnerTubeClient implements MetadataProvider {
  private readonly innertubeFactory: (config?: { location: string; lang: string }) => Promise<InnertubeLike>;
  private readonly suggestFetch: typeof fetch;
  private readonly relatedCache: LRUCache<string, SearchCandidate[]>;
  private readonly artistProfileCache: LRUCache<string, ArtistProfile>;
  private readonly suggestionsCache: LRUCache<string, string[]>;
  private readonly exploreShelvesCache: LRUCache<string, ExploreShelf[]>;
  private readonly exploreMoodsCache: LRUCache<string, MoodGenreItem[]>;
  private readonly moodCategoryCache: LRUCache<string, ExploreMoodResponse>;
  private readonly collectionDetailCache: LRUCache<string, ExternalCollectionDetail>;
  private readonly homeAlbumsCache: LRUCache<string, SearchCollectionCandidate[]>;
  private readonly artistSearchCache: LRUCache<string, ArtistCandidate[]>;
  private readonly suggestedArtistsCache: LRUCache<string, ArtistCandidate[]>;
  private readonly regionalClients = new Map<ExploreRegion, Promise<InnertubeLike>>();
  private clientPromise: Promise<InnertubeLike> | null = null;

  constructor(options?: {
    innertubeFactory?: (config?: { location: string; lang: string }) => Promise<InnertubeLike>;
    suggestFetch?: typeof fetch;
    relatedCacheTtlMs?: number;
    suggestionsCacheTtlMs?: number;
    exploreShelvesCacheTtlMs?: number;
    collectionDetailCacheTtlMs?: number;
  }) {
    this.suggestFetch = options?.suggestFetch ?? fetch;
    this.innertubeFactory =
      options?.innertubeFactory ??
      (async (config) => {
        const instance = await Innertube.create({
          retrieve_player: false,
          ...(config ? { location: config.location, lang: config.lang } : {}),
        });
        return instance as unknown as InnertubeLike;
      });
    this.relatedCache = new LRUCache<string, SearchCandidate[]>({
      max: RELATED_CACHE_MAX_ITEMS,
      ttl: options?.relatedCacheTtlMs ?? RELATED_CACHE_TTL_MS,
    });
    this.artistProfileCache = new LRUCache<string, ArtistProfile>({
      max: ARTIST_PROFILE_CACHE_MAX_ITEMS,
      ttl: ARTIST_PROFILE_CACHE_TTL_MS,
    });
    this.suggestionsCache = new LRUCache<string, string[]>({
      max: SUGGESTIONS_CACHE_MAX_ITEMS,
      ttl: options?.suggestionsCacheTtlMs ?? SUGGESTIONS_CACHE_TTL_MS,
    });
    this.exploreShelvesCache = new LRUCache<string, ExploreShelf[]>({
      max: 20,
      ttl: options?.exploreShelvesCacheTtlMs ?? EXPLORE_SHELVES_CACHE_TTL_MS,
    });
    this.exploreMoodsCache = new LRUCache<string, MoodGenreItem[]>({
      max: 20,
      ttl: EXPLORE_MOODS_CACHE_TTL_MS,
    });
    this.moodCategoryCache = new LRUCache<string, ExploreMoodResponse>({
      max: 120,
      ttl: MOOD_CATEGORY_CACHE_TTL_MS,
    });
    this.collectionDetailCache = new LRUCache<string, ExternalCollectionDetail>({
      max: 150,
      ttl: options?.collectionDetailCacheTtlMs ?? COLLECTION_DETAIL_CACHE_TTL_MS,
    });
    this.homeAlbumsCache = new LRUCache<string, SearchCollectionCandidate[]>({
      max: 150,
      ttl: HOME_ALBUMS_CACHE_TTL_MS,
    });
    this.artistSearchCache = new LRUCache<string, ArtistCandidate[]>({
      max: ARTIST_SEARCH_CACHE_MAX_ITEMS,
      ttl: ARTIST_SEARCH_CACHE_TTL_MS,
    });
    this.suggestedArtistsCache = new LRUCache<string, ArtistCandidate[]>({
      max: SUGGESTED_ARTISTS_CACHE_MAX_ITEMS,
      ttl: SUGGESTED_ARTISTS_CACHE_TTL_MS,
    });
  }

  private getClient(): Promise<InnertubeLike> {
    if (!this.clientPromise) {
      this.clientPromise = this.innertubeFactory(REGION_CLIENT_CONFIG.VN).catch((error) => {
        this.clientPromise = null;
        throw error;
      });
    }
    return this.clientPromise;
  }

  private getClientForRegion(region: ExploreRegion = "VN"): Promise<InnertubeLike> {
    if (region === "VN") {
      return this.getClient();
    }
    let promise = this.regionalClients.get(region);
    if (!promise) {
      promise = this.innertubeFactory(REGION_CLIENT_CONFIG[region]).catch((error) => {
        this.regionalClients.delete(region);
        throw error;
      });
      this.regionalClients.set(region, promise);
    }
    return promise;
  }

  async search(query: string): Promise<SearchCandidate[]> {
    const result = await this.searchCatalog(query, { source: "ytmusic", type: "song" });
    return result.candidates;
  }

  async searchCatalog(
    query: string,
    options: SearchCatalogOptions = {}
  ): Promise<SearchCatalogResult> {
    const trimmed = query.trim();
    if (!trimmed) {
      return { candidates: [], collections: [] };
    }

    const source: SearchSource = options.source ?? "ytmusic";
    const type: SearchFilterType = options.type ?? (source === "youtube" ? "video" : "song");
    const yt = await this.getClient();

    if (source === "youtube") {
      if (typeof yt.search !== "function") {
        return { candidates: [], collections: [] };
      }
      const ytResult = await yt.search(trimmed, { type: "video" });
      const rawVideos = Array.isArray(ytResult?.videos)
        ? ytResult.videos
        : Array.isArray(ytResult?.results)
          ? ytResult.results
          : [];
      const seen = new Set<string>();
      const candidates: SearchCandidate[] = [];
      for (const raw of rawVideos) {
        if (candidates.length >= SEARCH_TARGET_COUNT) {
          break;
        }
        const normalized = normalizeMusicItem(raw, { allowUnfilteredVideo: true });
        if (!normalized || seen.has(normalized.sourceId)) {
          continue;
        }
        seen.add(normalized.sourceId);
        candidates.push(normalized);
      }
      return { candidates, collections: [] };
    }

    if (type === "album" || type === "playlist") {
      const response = await yt.music.search(trimmed, { type });
      const items = extractSearchItems(response, type === "album" ? "albums" : "playlists");
      const seen = new Set<string>();
      const collections: SearchCollectionCandidate[] = [];
      for (const raw of items) {
        if (collections.length >= SEARCH_COLLECTIONS_TARGET_COUNT) {
          break;
        }
        const normalized = normalizeCollectionItem(raw, type);
        if (!normalized || seen.has(normalized.id)) {
          continue;
        }
        seen.add(normalized.id);
        collections.push(normalized);
      }
      return { candidates: [], collections };
    }

    if (type === "video") {
      const response = await yt.music.search(trimmed, { type: "video" });
      const seen = new Set<string>();
      const candidates: SearchCandidate[] = [];
      for (const raw of extractSearchItems(response, "videos")) {
        if (candidates.length >= SEARCH_TARGET_COUNT) {
          break;
        }
        const normalized = normalizeMusicItem(raw);
        if (!normalized || seen.has(normalized.sourceId)) {
          continue;
        }
        seen.add(normalized.sourceId);
        candidates.push(normalized);
      }
      return { candidates, collections: [] };
    }

    const songResponse = await yt.music.search(trimmed, { type: "song" });
    const seen = new Set<string>();
    const candidates: SearchCandidate[] = [];

    const appendUnique = (items: RawMusicItem[]) => {
      for (const raw of items) {
        if (candidates.length >= SEARCH_TARGET_COUNT) {
          break;
        }
        const normalized = normalizeMusicItem(raw);
        if (!normalized || seen.has(normalized.sourceId)) {
          continue;
        }
        seen.add(normalized.sourceId);
        candidates.push(normalized);
      }
    };

    appendUnique(extractSearchItems(songResponse, "songs"));

    if (candidates.length < SEARCH_MIN_SONGS_BEFORE_VIDEO_BACKFILL) {
      try {
        const videoResponse = await yt.music.search(trimmed, { type: "video" });
        appendUnique(extractSearchItems(videoResponse, "videos"));
      } catch {
        // Keep any song results already retrieved if video backfill fails
      }
    }

    return { candidates, collections: [] };
  }

  async getSearchSuggestions(query: string, source: SearchSource = "ytmusic"): Promise<string[]> {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }
    const cacheKey = `${source}:${trimmed.toLowerCase()}`;
    const cached = this.suggestionsCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const yt = await this.getClient();
    const seen = new Set<string>();
    const suggestions: string[] = [];
    const pushUnique = (raw: unknown) => {
      if (suggestions.length >= MAX_SUGGESTIONS) {
        return;
      }
      const text = normalizeSuggestionText(raw);
      if (!text) {
        return;
      }
      const key = text.toLowerCase();
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      suggestions.push(text);
    };

    if (source === "youtube") {
      try {
        const rawList = await fetchYouTubeSuggestQueries(trimmed, this.suggestFetch);
        for (const item of rawList) {
          pushUnique(item);
        }
      } catch {
        // Fall through to innertube suggestions fallback
      }
      if (suggestions.length === 0 && typeof yt.getSearchSuggestions === "function") {
        const rawList = await yt.getSearchSuggestions(trimmed);
        if (Array.isArray(rawList)) {
          for (const item of rawList) {
            pushUnique(item);
          }
        }
      }
    } else if (typeof yt.music.getSearchSuggestions === "function") {
      const sections = await yt.music.getSearchSuggestions(trimmed);
      if (Array.isArray(sections)) {
        for (const section of sections) {
          if (!section || !Array.isArray(section.contents)) {
            continue;
          }
          for (const item of section.contents) {
            pushUnique(item);
          }
        }
      }
    } else if (typeof yt.getSearchSuggestions === "function") {
      const rawList = await yt.getSearchSuggestions(trimmed);
      if (Array.isArray(rawList)) {
        for (const item of rawList) {
          pushUnique(item);
        }
      }
    }

    this.suggestionsCache.set(cacheKey, suggestions);
    return suggestions;
  }

  async getLyrics(sourceId: string): Promise<string | null> {
    const normalizedId = sourceId.trim();
    if (!normalizedId) {
      return null;
    }

    try {
      const yt = await this.getClient();
      if (typeof yt.music.getLyrics !== "function") {
        return null;
      }
      const shelf = await yt.music.getLyrics(normalizedId);
      const text = toCleanText(shelf?.description);
      return text || null;
    } catch {
      return null;
    }
  }

  async resolveUrl(url: string): Promise<SearchCandidate | null> {
    const videoId = extractYouTubeVideoId(url);
    if (!videoId) {
      return null;
    }

    try {
      const yt = await this.getClient();
      if (typeof yt.music.getInfo !== "function") {
        return null;
      }
      const info = await yt.music.getInfo(videoId);
      const basic = info?.basic_info;
      if (!basic) {
        return null;
      }

      const title = toCleanText(basic.title);
      if (!title || UNAVAILABLE_PLAYLIST_TITLE_PATTERN.test(title)) {
        return null;
      }

      const artist = toCleanText(basic.author) || "YouTube Music";
      const durationSec =
        typeof basic.duration === "number" &&
        Number.isFinite(basic.duration) &&
        basic.duration > 0
          ? Math.round(basic.duration)
          : 0;
      const thumbnailUrl = pickBestThumbnail(basic.thumbnail, videoId);

      return {
        sourceId: videoId,
        title,
        artist,
        durationSec,
        thumbnailUrl,
        webpageUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      };
    } catch {
      return null;
    }
  }

  async getArtistProfile(
    artistId: string,
    options?: { artistName?: string; region?: ExploreRegion }
  ): Promise<ArtistProfile> {
    const normalizedId = artistId.trim();
    if (!normalizedId && !options?.artistName?.trim()) {
      return { topTracks: [], albums: [] };
    }

    if (normalizedId) {
      const cached = this.artistProfileCache.get(normalizedId);
      if (cached) {
        return cached;
      }
    }

    const region = options?.region ?? "VN";
    if (!normalizedId.startsWith("UC")) {
      const lookupName =
        options?.artistName?.trim() ||
        Object.values(FALLBACK_SUGGESTED_ARTISTS)
          .flat()
          .find((item) => item.id === normalizedId)?.name;
      if (!lookupName) {
        return { topTracks: [], albums: [] };
      }

      const targetKey = normalizeArtistKeyUnicode(lookupName);
      try {
        const matches = await this.searchArtists(lookupName, region);
        const exact = matches.find(
          (m) => m.id.startsWith("UC") && normalizeArtistKeyUnicode(m.name) === targetKey
        );
        const resolvedArtist = exact ?? matches.find((m) => m.id.startsWith("UC"));
        if (resolvedArtist) {
          const resolvedProfile = await this.getArtistProfile(resolvedArtist.id, { region });
          if (resolvedProfile.topTracks.length > 0 || resolvedProfile.albums.length > 0) {
            if (normalizedId) {
              this.artistProfileCache.set(normalizedId, resolvedProfile);
            }
            return resolvedProfile;
          }
        }
      } catch {
        // Fall through to song catalog search
      }

      try {
        const songResult = await this.searchCatalog(lookupName, { source: "ytmusic", type: "song" });
        const matchedTracks = songResult.candidates.filter((c) => {
          const artistKey = normalizeArtistKeyUnicode(c.artist);
          return !targetKey || !artistKey || artistKey.includes(targetKey) || targetKey.includes(artistKey);
        });
        const topTracks = matchedTracks.length > 0 ? matchedTracks : songResult.candidates;
        const profile: ArtistProfile = { topTracks, albums: [] };
        if (normalizedId && topTracks.length > 0) {
          this.artistProfileCache.set(normalizedId, profile);
        }
        return profile;
      } catch {
        return { topTracks: [], albums: [] };
      }
    }

    const yt = options?.region ? await this.getClientForRegion(options.region) : await this.getClient();
    if (typeof yt.music.getArtist !== "function") {
      return { topTracks: [], albums: [] };
    }

    const artistData = await yt.music.getArtist(normalizedId);
    const artistName = toCleanText(artistData?.header?.title) || options?.artistName?.trim() || undefined;
    const topTracks: SearchCandidate[] = [];
    const albums: SearchCollectionCandidate[] = [];
    const seenTracks = new Set<string>();
    const seenAlbums = new Set<string>();

    if (Array.isArray(artistData?.sections)) {
      for (const section of artistData.sections) {
        const rawItems = Array.isArray(section?.contents)
          ? section.contents
          : Array.isArray(section?.items)
            ? section.items
            : [];
        for (const raw of rawItems) {
          const collection = normalizeCollectionItem(raw);
          if (collection && collection.kind === "album") {
            if (!seenAlbums.has(collection.id)) {
              seenAlbums.add(collection.id);
              albums.push(collection);
            }
            continue;
          }
          const track = normalizeMusicItem(raw, { fallbackArtist: artistName });
          if (track && !seenTracks.has(track.sourceId)) {
            seenTracks.add(track.sourceId);
            topTracks.push(track);
          }
        }
      }
    }

    const profile: ArtistProfile = { topTracks, albums };
    if (topTracks.length > 0 || albums.length > 0) {
      this.artistProfileCache.set(normalizedId, profile);
    }
    return profile;
  }

  async getDiscoveryPool(sourceId: string): Promise<DiscoveryPool> {
    const normalizedId = sourceId.trim();
    if (!normalizedId) {
      return {
        relatedSongs: [],
        upNextSongs: [],
        similarArtists: [],
        similarArtistTracks: [],
        sameArtistTracks: [],
        relatedAlbums: [],
        metaBySourceId: {},
      };
    }

    const yt = await this.getClient();
    const hasGetRelated = typeof yt.music.getRelated === "function";
    const [upNextOutcome, relatedOutcome] = await Promise.allSettled([
      yt.music.getUpNext(normalizedId, true),
      hasGetRelated ? yt.music.getRelated!(normalizedId) : Promise.resolve(null),
    ]);

    if (
      upNextOutcome.status === "rejected" &&
      (!hasGetRelated || relatedOutcome.status === "rejected")
    ) {
      throw upNextOutcome.reason;
    }

    const metaBySourceId: Record<string, CandidateSignalMeta> = {};
    const upNextSongs: SearchCandidate[] = [];
    const seenUpNext = new Set<string>([normalizedId]);
    let seedArtistId: string | null = null;
    if (upNextOutcome.status === "fulfilled" && Array.isArray(upNextOutcome.value?.contents)) {
      for (const raw of upNextOutcome.value.contents) {
        const inner = raw?.primary && typeof raw.primary === "object" ? raw.primary : raw;
        const itemId =
          (typeof inner?.id === "string" && inner.id.trim()) ||
          (typeof inner?.video_id === "string" && inner.video_id.trim()) ||
          "";
        if (itemId === normalizedId && !seedArtistId) {
          const chId = inner?.artists?.[0]?.channel_id?.trim();
          if (chId && chId.startsWith("UC")) {
            seedArtistId = chId;
          }
        }
        const normalized = normalizeMusicItem(raw);
        if (normalized) {
          mergeSignalMeta(metaBySourceId, normalized.sourceId, extractSignalMeta(raw));
          if (!seenUpNext.has(normalized.sourceId)) {
            seenUpNext.add(normalized.sourceId);
            upNextSongs.push(normalized);
          }
        }
      }
    }

    const relatedSongs: SearchCandidate[] = [];
    const similarArtists: SimilarArtistRef[] = [];
    const relatedAlbums: SearchCollectionCandidate[] = [];
    const seenRelated = new Set<string>([normalizedId]);
    const seenArtists = new Set<string>();
    const seenAlbums = new Set<string>();

    if (
      relatedOutcome.status === "fulfilled" &&
      Array.isArray(relatedOutcome.value?.contents)
    ) {
      for (const section of relatedOutcome.value.contents) {
        const rawItems = Array.isArray(section?.contents)
          ? section.contents
          : Array.isArray(section?.items)
            ? section.items
            : [];
        for (const raw of rawItems) {
          const artistRef = extractSimilarArtist(raw);
          if (artistRef) {
            if (!seenArtists.has(artistRef.id) && similarArtists.length < MAX_SIMILAR_ARTISTS) {
              seenArtists.add(artistRef.id);
              similarArtists.push(artistRef);
            }
            continue;
          }
          const collection = normalizeCollectionItem(raw);
          if (collection && collection.kind === "album") {
            if (!seenAlbums.has(collection.id)) {
              seenAlbums.add(collection.id);
              relatedAlbums.push(collection);
            }
            continue;
          }
          const normalized = normalizeMusicItem(raw);
          if (normalized) {
            mergeSignalMeta(metaBySourceId, normalized.sourceId, extractSignalMeta(raw));
            if (!seenRelated.has(normalized.sourceId)) {
              seenRelated.add(normalized.sourceId);
              relatedSongs.push(normalized);
            }
          }
        }
      }
    }

    const similarArtistTracks: SimilarArtistTrack[] = [];
    const sameArtistTracks: SearchCandidate[] = [];
    if (typeof yt.music.getArtist === "function") {
      const fetchSeedArtist = seedArtistId
        ? this.getArtistProfile(seedArtistId)
        : Promise.resolve(null);
      const simTargets = similarArtists.slice(0, MAX_SIMILAR_ARTISTS);
      const [seedArtistOutcome, ...simOutcomes] = await Promise.allSettled([
        fetchSeedArtist,
        ...simTargets.map((artist) => this.getArtistProfile(artist.id)),
      ]);

      if (seedArtistOutcome.status === "fulfilled" && seedArtistOutcome.value) {
        const seenSame = new Set<string>([normalizedId]);
        for (const track of seedArtistOutcome.value.topTracks) {
          if (sameArtistTracks.length >= MAX_TRACKS_PER_SIMILAR_ARTIST) {
            break;
          }
          if (seenSame.has(track.sourceId)) {
            continue;
          }
          seenSame.add(track.sourceId);
          sameArtistTracks.push(track);
        }
        for (const album of seedArtistOutcome.value.albums) {
          if (!seenAlbums.has(album.id)) {
            seenAlbums.add(album.id);
            relatedAlbums.push(album);
          }
        }
      }

      const seenSimTracks = new Set<string>([normalizedId]);
      for (let i = 0; i < simOutcomes.length; i += 1) {
        const outcome = simOutcomes[i]!;
        const artistRef = simTargets[i]!;
        if (outcome.status !== "fulfilled") {
          continue;
        }
        let addedForArtist = 0;
        for (const track of outcome.value.topTracks) {
          if (addedForArtist >= MAX_TRACKS_PER_SIMILAR_ARTIST) {
            break;
          }
          if (seenSimTracks.has(track.sourceId)) {
            continue;
          }
          seenSimTracks.add(track.sourceId);
          similarArtistTracks.push({ candidate: track, viaArtistName: artistRef.name });
          addedForArtist += 1;
        }
        for (const album of outcome.value.albums) {
          if (!seenAlbums.has(album.id)) {
            seenAlbums.add(album.id);
            relatedAlbums.push(album);
          }
        }
      }
    }

    return {
      relatedSongs,
      upNextSongs,
      similarArtists,
      similarArtistTracks,
      sameArtistTracks,
      relatedAlbums,
      metaBySourceId,
    };
  }

  async getRelated(sourceId: string, limit = DEFAULT_RELATED_LIMIT): Promise<SearchCandidate[]> {
    const normalizedId = sourceId.trim();
    if (!normalizedId) {
      return [];
    }

    const safeLimit = Math.max(
      1,
      Math.min(RELATED_FETCH_COUNT, Math.floor(limit) || DEFAULT_RELATED_LIMIT)
    );
    const cached = this.relatedCache.get(normalizedId);
    if (cached) {
      return cached.slice(0, safeLimit);
    }

    const pool = await this.getDiscoveryPool(normalizedId);
    const seen = new Set<string>([normalizedId]);
    const candidates: SearchCandidate[] = [];
    const appendCandidate = (item: SearchCandidate) => {
      if (candidates.length >= RELATED_FETCH_COUNT || seen.has(item.sourceId)) {
        return;
      }
      seen.add(item.sourceId);
      candidates.push(item);
    };

    // Prioritize related songs over upNext
    let relIdx = 0;
    let upIdx = 0;
    while (
      candidates.length < RELATED_FETCH_COUNT &&
      (relIdx < pool.relatedSongs.length || upIdx < pool.upNextSongs.length)
    ) {
      for (let i = 0; i < 2 && relIdx < pool.relatedSongs.length; i += 1) {
        appendCandidate(pool.relatedSongs[relIdx]!);
        relIdx += 1;
      }
      if (upIdx < pool.upNextSongs.length) {
        appendCandidate(pool.upNextSongs[upIdx]!);
        upIdx += 1;
      }
    }

    for (const sim of pool.similarArtistTracks) {
      appendCandidate(sim.candidate);
    }

    if (candidates.length > 0) {
      this.relatedCache.set(normalizedId, candidates);
    }
    return candidates.slice(0, safeLimit);
  }

  async getExploreOverview(region: ExploreRegion = "VN"): Promise<ExploreOverviewResponse> {
    const yt = await this.getClientForRegion(region);

    let moods = this.exploreMoodsCache.get(region);
    let shelves = this.exploreShelvesCache.get(region);

    const tasks: Promise<void>[] = [];

    if (!shelves) {
      tasks.push(
        (async () => {
          const [exploreOutcome, chartsOutcome] = await Promise.allSettled([
            typeof yt.music.getExplore === "function"
              ? yt.music.getExplore()
              : Promise.resolve(null),
            yt.actions && typeof yt.actions.execute === "function"
              ? yt.actions.execute("/browse", {
                  browseId: "FEmusic_charts",
                  client: "YTMUSIC",
                })
              : Promise.resolve(null),
          ]);

          const exploreShelves =
            exploreOutcome.status === "fulfilled"
              ? parseShelvesFromSections(
                  exploreOutcome.value?.sections,
                  `explore-${region.toLowerCase()}`
                )
              : [];

          let chartPlaylists: SearchCollectionCandidate[] = [];
          let chartTracksShelf: ExploreShelf | null = null;
          if (chartsOutcome.status === "fulfilled" && chartsOutcome.value) {
            const rawCharts =
              typeof chartsOutcome.value === "object" && "data" in chartsOutcome.value
                ? chartsOutcome.value.data
                : chartsOutcome.value;
            chartPlaylists = extractChartPlaylistsFromRawBrowse(rawCharts);
            const primary = pickPrimaryChartPlaylist(chartPlaylists);
            if (primary && typeof yt.music.getPlaylist === "function") {
              try {
                const playlist = await yt.music.getPlaylist(primary.id);
                const rawItems = Array.isArray(playlist?.items)
                  ? playlist.items
                  : Array.isArray(playlist?.contents)
                    ? playlist.contents
                    : [];
                const seen = new Set<string>();
                const trackItems: ExploreShelfItem[] = [];
                for (const raw of rawItems) {
                  if (trackItems.length >= CHART_TRACKS_LIMIT) {
                    break;
                  }
                  const normalized = normalizeMusicItem(raw);
                  if (!normalized || seen.has(normalized.sourceId)) {
                    continue;
                  }
                  if (isNoisyExploreTrack(normalized)) {
                    continue;
                  }
                  seen.add(normalized.sourceId);
                  trackItems.push({ kind: "track", track: normalized });
                }
                if (trackItems.length > 0) {
                  chartTracksShelf = {
                    id: `charts-${region.toLowerCase()}`,
                    title: "Bảng xếp hạng",
                    subtitle: primary.title,
                    items: trackItems,
                  };
                }
              } catch {
                // Fall back to explore shelves below
              }
            }
          }

          const combined: ExploreShelf[] = [];
          if (chartTracksShelf) {
            combined.push(chartTracksShelf);
          }
          for (const shelf of exploreShelves) {
            if (chartTracksShelf && isTrendingShelfTitle(shelf.title)) {
              continue;
            }
            combined.push(shelf);
          }
          if (combined.length < 4 && chartPlaylists.length > 0) {
            combined.push({
              id: `chart-playlists-${region.toLowerCase()}`,
              title: "Bảng xếp hạng nổi bật",
              items: chartPlaylists.map((collection) => ({
                kind: "collection" as const,
                collection,
              })),
            });
          }

          const normalized = pickFourOverviewShelves(combined);
          shelves = normalized;
          if (normalized.length > 0) {
            this.exploreShelvesCache.set(region, normalized);
          }
        })()
      );
    }

    if (!moods) {
      tasks.push(
        (async () => {
          try {
            if (yt.actions && typeof yt.actions.execute === "function") {
              const res = await yt.actions.execute("/browse", {
                browseId: "FEmusic_moods_and_genres",
                client: "YTMUSIC",
              });
              const data = res && typeof res === "object" && "data" in res ? res.data : res;
              const extracted = extractMoodItemsFromRawBrowse(data);
              if (extracted.length > 0) {
                moods = extracted;
                this.exploreMoodsCache.set(region, extracted);
                return;
              }
            }
          } catch {
            // Fall through to empty array
          }
          moods = [];
        })()
      );
    }

    await Promise.all(tasks);

    return {
      region,
      moods: moods ?? [],
      shelves: shelves ?? [],
    };
  }

  async getMoodCategory(
    params: string,
    region: ExploreRegion = "VN"
  ): Promise<ExploreMoodResponse> {
    const trimmedParams = params.trim();
    const cacheKey = `${region}:${trimmedParams}`;
    const cached = this.moodCategoryCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const yt = await this.getClientForRegion(region);
    let title = "";
    let editorialShelves: ExploreShelf[] = [];

    if (yt.actions && typeof yt.actions.execute === "function") {
      const res = await yt.actions.execute("/browse", {
        browseId: "FEmusic_moods_and_genres_category",
        params: trimmedParams,
        client: "YTMUSIC",
      });
      const data = res && typeof res === "object" && "data" in res ? res.data : res;
      const parsed = parseRawBrowseShelves(data, `mood-${region.toLowerCase()}`);
      title = parsed.title;
      editorialShelves = parsed.shelves.filter(
        (shelf) => !shouldDropEditorialMoodShelf(shelf.title, title, region)
      );
    }

    const localizedShelves: ExploreShelf[] = [];
    if (
      (region === "VN" || region === "KR" || region === "JP") &&
      title &&
      !isExplicitForeignGenre(title, region)
    ) {
      const prefix = buildLocalizedMoodQueryPrefix(title, region);
      const searchQuery = prefix ? `${prefix} ${title}` : title;
      const [songsOutcome, playlistsOutcome] = await Promise.allSettled([
        this.searchCatalog(searchQuery, { source: "ytmusic", type: "song" }),
        this.searchCatalog(searchQuery, { source: "ytmusic", type: "playlist" }),
      ]);

      const allowTraditional = isTraditionalCategoryTitle(title);

      if (songsOutcome.status === "fulfilled") {
        const cleanSongs = allowTraditional
          ? songsOutcome.value.candidates
          : songsOutcome.value.candidates.filter((track) => !isNoisyExploreTrack(track));
        if (cleanSongs.length > 0) {
          localizedShelves.push({
            id: `mood-local-songs-${region.toLowerCase()}-${normalizeArtistKeyLoose(title).replace(/\s+/g, "-") || "cat"}`,
            title: `Bài hát nổi bật · ${title}`,
            items: cleanSongs.map((track) => ({
              kind: "track" as const,
              track,
            })),
          });
        }
      }

      if (playlistsOutcome.status === "fulfilled") {
        const cleanPlaylists = allowTraditional
          ? playlistsOutcome.value.collections
          : playlistsOutcome.value.collections.filter((col) => !isNoisyExplorePlaylist(col));
        if (cleanPlaylists.length > 0) {
          const regionLabel = region === "VN" ? "Việt Nam" : region;
          localizedShelves.push({
            id: `mood-local-playlists-${region.toLowerCase()}-${normalizeArtistKeyLoose(title).replace(/\s+/g, "-") || "cat"}`,
            title: `Playlist ${regionLabel} · ${title}`,
            items: cleanPlaylists.map((collection) => ({
              kind: "collection" as const,
              collection,
            })),
          });
        }
      }
    }

    const shelves = [...localizedShelves, ...editorialShelves];
    const payload: ExploreMoodResponse = {
      region,
      params: trimmedParams,
      title,
      shelves,
    };
    if (shelves.length > 0) {
      this.moodCategoryCache.set(cacheKey, payload);
    }
    return payload;
  }

  async getCollectionDetail(
    kind: ExternalCollectionKind,
    rawId: string
  ): Promise<ExternalCollectionDetail> {
    const id = normalizeCollectionId(rawId, kind);
    const cacheKey = `${kind}:${id}`;
    const cached = this.collectionDetailCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const yt = await this.getClient();

    if (kind === "album") {
      if (typeof yt.music.getAlbum !== "function") {
        throw new StreamUnavailableError("Không thể tải thông tin album lúc này");
      }
      const album = await yt.music.getAlbum(id);
      if (!album) {
        throw new StreamUnavailableError("Không tìm thấy album trên YouTube Music");
      }

      const title = toCleanText(album.header?.title) || "Album YouTube Music";
      const subtitle =
        toCleanText(album.header?.strapline_text_one) ||
        toCleanText(album.header?.subtitle) ||
        null;
      const description = extractPlaylistDescription(album.header);
      const thumbnailUrl = pickBestThumbnail(
        album.header?.thumbnail ?? album.header?.thumbnails ?? album.background
      );
      const year =
        (typeof album.header?.year === "string" && album.header.year.trim()) ||
        extractYearFromText(toCleanText(album.header?.subtitle)) ||
        extractYearFromText(toCleanText(album.header?.second_subtitle)) ||
        null;

      const seen = new Set<string>();
      const tracks: SearchCandidate[] = [];
      for (const raw of Array.isArray(album.contents) ? album.contents : []) {
        const normalized = normalizeMusicItem(raw, { fallbackArtist: subtitle ?? undefined });
        if (!normalized || seen.has(normalized.sourceId)) {
          continue;
        }
        seen.add(normalized.sourceId);
        tracks.push(normalized);
      }

      const detail: ExternalCollectionDetail = {
        kind: "album",
        id,
        title,
        subtitle,
        description,
        thumbnailUrl,
        year,
        trackCount: tracks.length,
        tracks,
      };
      this.collectionDetailCache.set(cacheKey, detail);
      return detail;
    }

    // kind === "playlist"
    const musicDetail = await this.loadPlaylistDetailViaMusic(yt, id);
    if (musicDetail) {
      this.collectionDetailCache.set(cacheKey, musicDetail);
      return musicDetail;
    }

    const ytDetail = await this.loadPlaylistDetailViaYouTube(yt, id);
    if (ytDetail) {
      this.collectionDetailCache.set(cacheKey, ytDetail);
      return ytDetail;
    }

    throw new StreamUnavailableError("Không tìm thấy playlist trên YouTube Music");
  }

  private async loadPlaylistDetailViaMusic(
    yt: InnertubeLike,
    playlistId: string
  ): Promise<ExternalCollectionDetail | null> {
    try {
      let current = await yt.music.getPlaylist(playlistId);
      const title = toCleanText(current.header?.title) || "Playlist YouTube Music";
      const subtitle =
        toCleanText(current.header?.strapline_text_one) ||
        toCleanText(current.header?.subtitle) ||
        null;
      const description = extractPlaylistDescription(current.header);
      const thumbnailUrl = pickBestThumbnail(
        current.header?.thumbnail ?? current.header?.thumbnails
      );
      const year =
        extractYearFromText(toCleanText(current.header?.subtitle)) ||
        extractYearFromText(toCleanText(current.header?.second_subtitle)) ||
        null;

      const seen = new Set<string>();
      const tracks: SearchCandidate[] = [];
      const collect = (page: RawMusicPlaylist) => {
        const items = Array.isArray(page.items)
          ? page.items
          : Array.isArray(page.contents)
            ? page.contents
            : [];
        for (const raw of items) {
          if (tracks.length >= MAX_IMPORT_PLAYLIST_TRACKS) {
            break;
          }
          const normalized = normalizeMusicItem(raw);
          if (!normalized || seen.has(normalized.sourceId)) {
            continue;
          }
          seen.add(normalized.sourceId);
          tracks.push(normalized);
        }
      };

      collect(current);

      let continuations = 0;
      while (
        tracks.length < MAX_IMPORT_PLAYLIST_TRACKS &&
        current.has_continuation &&
        typeof current.getContinuation === "function" &&
        continuations < MAX_PLAYLIST_CONTINUATIONS
      ) {
        current = await current.getContinuation();
        collect(current);
        continuations += 1;
      }

      if (tracks.length === 0) {
        return null;
      }

      return {
        kind: "playlist",
        id: playlistId,
        title,
        subtitle,
        description,
        thumbnailUrl: thumbnailUrl ?? tracks[0]?.thumbnailUrl ?? null,
        year,
        trackCount: tracks.length,
        tracks,
      };
    } catch {
      return null;
    }
  }

  private async loadPlaylistDetailViaYouTube(
    yt: InnertubeLike,
    playlistId: string
  ): Promise<ExternalCollectionDetail | null> {
    try {
      let current = await yt.getPlaylist(playlistId);
      const title = toCleanText(current.info?.title) || "Playlist YouTube";
      const subtitle = current.info?.author?.name?.trim() || null;
      const description = toCleanText(current.info?.description) || null;
      const thumbnailUrl = pickBestThumbnail(current.info?.thumbnails);

      const seen = new Set<string>();
      const tracks: SearchCandidate[] = [];
      const collect = (page: RawYouTubePlaylist) => {
        const items = Array.isArray(page.items) ? page.items : [];
        for (const raw of items) {
          if (tracks.length >= MAX_IMPORT_PLAYLIST_TRACKS) {
            break;
          }
          const normalized = normalizeMusicItem(raw);
          if (!normalized || seen.has(normalized.sourceId)) {
            continue;
          }
          seen.add(normalized.sourceId);
          tracks.push(normalized);
        }
      };

      collect(current);

      let continuations = 0;
      while (
        tracks.length < MAX_IMPORT_PLAYLIST_TRACKS &&
        current.has_continuation &&
        typeof current.getContinuation === "function" &&
        continuations < MAX_PLAYLIST_CONTINUATIONS
      ) {
        current = await current.getContinuation();
        collect(current);
        continuations += 1;
      }

      if (tracks.length === 0) {
        return null;
      }

      return {
        kind: "playlist",
        id: playlistId,
        title,
        subtitle,
        description,
        thumbnailUrl: thumbnailUrl ?? tracks[0]?.thumbnailUrl ?? null,
        year: null,
        trackCount: tracks.length,
        tracks,
      };
    } catch {
      return null;
    }
  }

  async getAlbumsForArtists(
    seedSourceIds: readonly string[],
    artistNames: readonly string[],
    artistIds: readonly string[] = []
  ): Promise<SearchCollectionCandidate[]> {
    const cleanSeeds = seedSourceIds.map((s) => s.trim()).filter(Boolean).slice(0, 3);
    const cleanArtists = Array.from(
      new Set(artistNames.map((a) => a.trim()).filter(Boolean))
    ).slice(0, 4);
    const cleanArtistIds = Array.from(
      new Set(
        artistIds
          .map((id) => id.trim())
          .filter((id) => id.startsWith("UC"))
      )
    ).slice(0, 4);

    if (cleanSeeds.length === 0 && cleanArtists.length === 0 && cleanArtistIds.length === 0) {
      return [];
    }

    const cacheKey = `${cleanSeeds.join(",")}|${cleanArtists.map(normalizeArtistKeyLoose).join(",")}|${cleanArtistIds.join(",")}`;
    const cached = this.homeAlbumsCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const seen = new Set<string>();
    const albums: SearchCollectionCandidate[] = [];
    const pushAlbum = (album: SearchCollectionCandidate) => {
      if (albums.length >= 16 || seen.has(album.id)) {
        return;
      }
      seen.add(album.id);
      albums.push(album);
    };

    if (cleanArtistIds.length > 0) {
      const profiles = await Promise.allSettled(
        cleanArtistIds.map((artistId) => this.getArtistProfile(artistId))
      );
      for (const outcome of profiles) {
        if (outcome.status === "fulfilled") {
          for (const album of outcome.value.albums) {
            pushAlbum(album);
          }
        }
      }
    }

    if (cleanSeeds.length > 0 && albums.length < 16) {
      const pools = await Promise.allSettled(
        cleanSeeds.map((seedId) => this.getDiscoveryPool(seedId))
      );
      for (const outcome of pools) {
        if (outcome.status === "fulfilled") {
          for (const album of outcome.value.relatedAlbums) {
            pushAlbum(album);
          }
        }
      }
    }

    if (albums.length < 8 && cleanArtists.length > 0) {
      const searchOutcomes = await Promise.allSettled(
        cleanArtists.map((name) => this.searchCatalog(name, { source: "ytmusic", type: "album" }))
      );
      for (let i = 0; i < searchOutcomes.length; i += 1) {
        const outcome = searchOutcomes[i]!;
        const targetNorm = normalizeArtistKeyLoose(cleanArtists[i]!);
        if (outcome.status !== "fulfilled") {
          continue;
        }
        for (const album of outcome.value.collections) {
          const subNorm = normalizeArtistKeyLoose(album.subtitle);
          if (!targetNorm || !subNorm || subNorm.includes(targetNorm) || targetNorm.includes(subNorm)) {
            pushAlbum(album);
          }
        }
      }
    }

    if (albums.length > 0) {
      this.homeAlbumsCache.set(cacheKey, albums);
    }
    return albums;
  }

  async searchArtists(
    query: string,
    region: ExploreRegion = "VN"
  ): Promise<ArtistCandidate[]> {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }
    const cacheKey = `${region}:${normalizeArtistKeyUnicode(trimmed) || trimmed.toLowerCase()}`;
    const cached = this.artistSearchCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const yt = await this.getClientForRegion(region);
    const result = await yt.music.search(trimmed, { type: "artist" });
    const rawItems: RawMusicItem[] = [];
    if (Array.isArray(result.artists?.contents) && result.artists.contents.length > 0) {
      rawItems.push(...result.artists.contents);
    } else if (Array.isArray(result.contents)) {
      for (const section of result.contents) {
        if (section && Array.isArray(section.contents)) {
          for (const item of section.contents) {
            const pageType = (item.endpoint?.metadata?.page_type ?? "").toUpperCase();
            const browseId =
              (typeof item.id === "string" && item.id.trim()) ||
              (typeof item.browse_id === "string" && item.browse_id.trim()) ||
              (typeof item.endpoint?.payload?.browseId === "string" &&
                item.endpoint.payload.browseId.trim()) ||
              "";
            if (
              item.item_type === "artist" ||
              pageType.includes("ARTIST") ||
              browseId.startsWith("UC")
            ) {
              rawItems.push(item);
            }
          }
        }
      }
    }

    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    const artists: ArtistCandidate[] = [];
    for (const raw of rawItems) {
      const candidate = normalizeArtistCandidateItem(raw);
      if (!candidate) {
        continue;
      }
      const idKey = candidate.id.toLowerCase();
      const nameKey = normalizeArtistKeyUnicode(candidate.name);
      if (seenIds.has(idKey) || (nameKey && seenNames.has(nameKey))) {
        continue;
      }
      seenIds.add(idKey);
      if (nameKey) {
        seenNames.add(nameKey);
      }
      artists.push(candidate);
      if (artists.length >= MAX_ARTIST_SEARCH_RESULTS) {
        break;
      }
    }

    if (artists.length > 0) {
      this.artistSearchCache.set(cacheKey, artists);
    }
    return artists;
  }

  async getSuggestedArtists(
    region: ExploreRegion = "VN",
    genreParams: readonly string[] = []
  ): Promise<ArtistCandidate[]> {
    const cleanParams = Array.from(
      new Set(genreParams.map((p) => p.trim()).filter(Boolean))
    ).slice(0, MAX_SUGGESTED_ARTIST_GENRES);
    const cacheKey = `${region}:${[...cleanParams].sort().join(",")}`;
    const cached = this.suggestedArtistsCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const counts = new Map<string, { name: string; score: number }>();

    const [overviewOutcome, ...moodOutcomes] = await Promise.allSettled([
      this.getExploreOverview(region),
      ...cleanParams.map((params) => this.getMoodCategory(params, region)),
    ]);

    if (overviewOutcome.status === "fulfilled") {
      collectArtistNamesFromShelves(overviewOutcome.value.shelves, 1, counts);
    }
    for (const outcome of moodOutcomes) {
      if (outcome.status === "fulfilled") {
        collectArtistNamesFromShelves(outcome.value.shelves, 2, counts);
      }
    }

    const candidateNames = Array.from(counts.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_SUGGESTED_ARTISTS)
      .map((entry) => entry.name);

    if (candidateNames.length === 0) {
      return getFallbackSuggestedArtists(region);
    }

    const results: Array<ArtistCandidate | null> = new Array(candidateNames.length).fill(null);
    let cursor = 0;
    const workerCount = Math.min(SUGGESTED_ARTIST_ENRICH_CONCURRENCY, candidateNames.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < candidateNames.length) {
        const idx = cursor++;
        const name = candidateNames[idx]!;
        const targetKey = normalizeArtistKeyUnicode(name);
        try {
          const matches = await this.searchArtists(name, region);
          if (matches.length === 0) {
            continue;
          }
          const exact = matches.find(
            (m) => normalizeArtistKeyUnicode(m.name) === targetKey
          );
          results[idx] = exact ?? matches[0] ?? null;
        } catch {
          // Skip failed artist enrichment entry
        }
      }
    });
    await Promise.all(workers);

    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    const enriched: ArtistCandidate[] = [];
    for (const item of results) {
      if (!item) {
        continue;
      }
      const idKey = item.id.toLowerCase();
      const nameKey = normalizeArtistKeyUnicode(item.name);
      if (seenIds.has(idKey) || (nameKey && seenNames.has(nameKey))) {
        continue;
      }
      seenIds.add(idKey);
      if (nameKey) {
        seenNames.add(nameKey);
      }
      enriched.push(item);
      if (enriched.length >= MAX_SUGGESTED_ARTISTS) {
        break;
      }
    }

    if (enriched.length === 0) {
      return getFallbackSuggestedArtists(region);
    }

    this.suggestedArtistsCache.set(cacheKey, enriched);
    return enriched;
  }

  async resolvePlaylist(
    url: string,
    maxItems = MAX_IMPORT_PLAYLIST_TRACKS
  ): Promise<ResolvedPlaylist> {
    const playlistId = extractYouTubePlaylistId(url);
    if (!playlistId) {
      throw new StreamUnavailableError(
        "Đường dẫn playlist YouTube không hợp lệ. Hãy dán link playlist từ YouTube hoặc YouTube Music."
      );
    }

    const safeLimit = Math.max(1, Math.min(Math.floor(maxItems), MAX_IMPORT_PLAYLIST_TRACKS));
    const yt = await this.getClient();

    const fromMusic = await this.resolveViaMusicPlaylist(yt, playlistId, safeLimit);
    if (fromMusic && fromMusic.entries.length > 0) {
      return fromMusic;
    }

    const fromYouTube = await this.resolveViaStandardPlaylist(yt, playlistId, safeLimit);
    if (fromYouTube && fromYouTube.entries.length > 0) {
      return fromYouTube;
    }

    throw new StreamUnavailableError("Không tìm thấy danh sách bài hát trong playlist YouTube này");
  }

  private async resolveViaMusicPlaylist(
    yt: InnertubeLike,
    playlistId: string,
    safeLimit: number
  ): Promise<ResolvedPlaylist | null> {
    try {
      let current = await yt.music.getPlaylist(playlistId);
      const title = toCleanText(current.header?.title) || "Playlist YouTube Music";
      const description = extractPlaylistDescription(current.header);
      const seen = new Set<string>();
      const validEntries: SearchCandidate[] = [];

      const collect = (page: RawMusicPlaylist) => {
        const items = Array.isArray(page.items)
          ? page.items
          : Array.isArray(page.contents)
            ? page.contents
            : [];
        for (const raw of items) {
          const normalized = normalizeMusicItem(raw);
          if (!normalized || seen.has(normalized.sourceId)) {
            continue;
          }
          seen.add(normalized.sourceId);
          validEntries.push(normalized);
        }
      };

      collect(current);

      let continuations = 0;
      while (
        validEntries.length <= safeLimit &&
        current.has_continuation &&
        typeof current.getContinuation === "function" &&
        continuations < MAX_PLAYLIST_CONTINUATIONS
      ) {
        current = await current.getContinuation();
        collect(current);
        continuations += 1;
      }

      const truncated = validEntries.length > safeLimit || Boolean(current.has_continuation);
      return {
        playlistId,
        title,
        description,
        entries: validEntries.slice(0, safeLimit),
        truncated,
      };
    } catch {
      return null;
    }
  }

  private async resolveViaStandardPlaylist(
    yt: InnertubeLike,
    playlistId: string,
    safeLimit: number
  ): Promise<ResolvedPlaylist | null> {
    try {
      let current = await yt.getPlaylist(playlistId);
      const title = toCleanText(current.info?.title) || "Playlist YouTube";
      const description = toCleanText(current.info?.description) || null;
      const seen = new Set<string>();
      const validEntries: SearchCandidate[] = [];

      const collect = (page: RawYouTubePlaylist) => {
        const items = Array.isArray(page.items) ? page.items : [];
        for (const raw of items) {
          const normalized = normalizeMusicItem(raw);
          if (!normalized || seen.has(normalized.sourceId)) {
            continue;
          }
          seen.add(normalized.sourceId);
          validEntries.push(normalized);
        }
      };

      collect(current);

      let continuations = 0;
      while (
        validEntries.length <= safeLimit &&
        current.has_continuation &&
        typeof current.getContinuation === "function" &&
        continuations < MAX_PLAYLIST_CONTINUATIONS
      ) {
        current = await current.getContinuation();
        collect(current);
        continuations += 1;
      }

      const totalParsed = Number(
        typeof current.info?.total_items === "string"
          ? current.info.total_items.replace(/[^\d]/g, "")
          : current.info?.total_items
      );
      const truncated =
        validEntries.length > safeLimit ||
        Boolean(current.has_continuation) ||
        (Number.isFinite(totalParsed) && totalParsed > safeLimit && validEntries.length >= safeLimit);

      return {
        playlistId,
        title,
        description,
        entries: validEntries.slice(0, safeLimit),
        truncated,
      };
    } catch {
      return null;
    }
  }
}

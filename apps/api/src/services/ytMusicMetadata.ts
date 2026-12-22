import { MAX_IMPORT_PLAYLIST_TRACKS, type SearchCandidate, extractYouTubePlaylistId } from "@musound/shared";
import { LRUCache } from "lru-cache";
import { Innertube } from "youtubei.js";
import { type ResolvedPlaylist, StreamUnavailableError } from "./music.js";

const RELATED_CACHE_MAX_ITEMS = 200;
const RELATED_CACHE_TTL_MS = 30 * 60 * 1000;
const RELATED_FETCH_COUNT = 25;
const DEFAULT_RELATED_LIMIT = 10;
const SEARCH_TARGET_COUNT = 10;
const SEARCH_MIN_SONGS_BEFORE_VIDEO_BACKFILL = 5;
const MAX_PLAYLIST_CONTINUATIONS = 5;

const UNAVAILABLE_PLAYLIST_TITLE_PATTERN = /^\[(private|deleted|unavailable) video\]$/i;
const SKIPPED_ITEM_TYPES = new Set([
  "album",
  "playlist",
  "artist",
  "library_artist",
  "podcast_show",
]);

export interface MetadataProvider {
  search(query: string): Promise<SearchCandidate[]>;
  resolvePlaylist(url: string, maxItems?: number): Promise<ResolvedPlaylist>;
  getRelated(sourceId: string, limit?: number): Promise<SearchCandidate[]>;
}

interface RawThumbnail {
  url?: string;
  width?: number;
  height?: number;
}

interface RawNamedEntity {
  name?: string;
}

interface RawDuration {
  seconds?: number;
}

interface RawTextLike {
  toString(): string;
}

interface RawMusicItem {
  id?: string;
  video_id?: string;
  item_type?: string;
  title?: string | RawTextLike;
  artists?: RawNamedEntity[];
  authors?: RawNamedEntity[];
  author?: string | RawNamedEntity;
  duration?: RawDuration;
  thumbnails?: RawThumbnail[];
  thumbnail?: RawThumbnail[] | { contents?: RawThumbnail[] } | null;
  primary?: RawMusicItem | null;
  is_playable?: boolean;
}

interface RawMusicShelf {
  contents?: RawMusicItem[];
}

interface RawMusicSearchResult {
  songs?: RawMusicShelf;
  videos?: RawMusicShelf;
  contents?: Array<RawMusicShelf | { contents?: RawMusicItem[] }>;
}

interface RawMusicPlaylistHeader {
  title?: string | RawTextLike;
  description?: RawTextLike | { description?: RawTextLike } | null;
}

interface RawMusicPlaylist {
  header?: RawMusicPlaylistHeader;
  items?: RawMusicItem[];
  contents?: RawMusicItem[];
  has_continuation?: boolean;
  getContinuation?: () => Promise<RawMusicPlaylist>;
}

interface RawYouTubePlaylist {
  info?: {
    title?: string;
    description?: string;
    total_items?: string | number;
  };
  items?: RawMusicItem[];
  has_continuation?: boolean;
  getContinuation?: () => Promise<RawYouTubePlaylist>;
}

interface RawPlaylistPanel {
  contents?: RawMusicItem[];
}

export interface InnertubeLike {
  music: {
    search(query: string, filters?: { type?: "song" | "video" }): Promise<RawMusicSearchResult>;
    getUpNext(videoId: string, automix?: boolean): Promise<RawPlaylistPanel>;
    getPlaylist(playlistId: string): Promise<RawMusicPlaylist>;
  };
  getPlaylist(playlistId: string): Promise<RawYouTubePlaylist>;
}

function toCleanText(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }
  if (value && typeof value === "object" && typeof (value as RawTextLike).toString === "function") {
    const str = (value as RawTextLike).toString();
    if (str && str !== "[object Object]") {
      return str.trim();
    }
  }
  return "";
}

function pickBestThumbnail(
  raw: RawMusicItem["thumbnails"] | RawMusicItem["thumbnail"],
  sourceId: string
): string {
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

  return bestUrl || `https://i.ytimg.com/vi/${encodeURIComponent(sourceId)}/hqdefault.jpg`;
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

function normalizeMusicItem(raw: RawMusicItem | null | undefined): SearchCandidate | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const item = raw.primary && typeof raw.primary === "object" ? raw.primary : raw;
  if (item.is_playable === false) {
    return null;
  }
  if (item.item_type && SKIPPED_ITEM_TYPES.has(item.item_type)) {
    return null;
  }

  const sourceId =
    (typeof item.id === "string" && item.id.trim()) ||
    (typeof item.video_id === "string" && item.video_id.trim()) ||
    "";
  if (!sourceId) {
    return null;
  }

  const title = toCleanText(item.title);
  if (!title || UNAVAILABLE_PLAYLIST_TITLE_PATTERN.test(title)) {
    return null;
  }

  const durationSec =
    typeof item.duration?.seconds === "number" &&
    Number.isFinite(item.duration.seconds) &&
    item.duration.seconds > 0
      ? Math.round(item.duration.seconds)
      : 0;

  const thumbnailUrl = pickBestThumbnail(item.thumbnails ?? item.thumbnail, sourceId);

  return {
    sourceId,
    title,
    artist: extractArtist(item),
    durationSec,
    thumbnailUrl,
    webpageUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(sourceId)}`,
  };
}

function extractSearchItems(
  result: RawMusicSearchResult,
  preferredShelf: "songs" | "videos"
): RawMusicItem[] {
  const shelf = preferredShelf === "songs" ? result.songs : result.videos;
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

export class YouTubeMusicInnerTubeClient implements MetadataProvider {
  private readonly innertubeFactory: () => Promise<InnertubeLike>;
  private readonly relatedCache: LRUCache<string, SearchCandidate[]>;
  private clientPromise: Promise<InnertubeLike> | null = null;

  constructor(options?: {
    innertubeFactory?: () => Promise<InnertubeLike>;
    relatedCacheTtlMs?: number;
  }) {
    this.innertubeFactory =
      options?.innertubeFactory ??
      (async () => {
        const instance = await Innertube.create({ retrieve_player: false });
        return instance as unknown as InnertubeLike;
      });
    this.relatedCache = new LRUCache<string, SearchCandidate[]>({
      max: RELATED_CACHE_MAX_ITEMS,
      ttl: options?.relatedCacheTtlMs ?? RELATED_CACHE_TTL_MS,
    });
  }

  private getClient(): Promise<InnertubeLike> {
    if (!this.clientPromise) {
      this.clientPromise = this.innertubeFactory().catch((error) => {
        this.clientPromise = null;
        throw error;
      });
    }
    return this.clientPromise;
  }

  async search(query: string): Promise<SearchCandidate[]> {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }

    const yt = await this.getClient();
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

    return candidates;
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

    const yt = await this.getClient();
    const panel = await yt.music.getUpNext(normalizedId);
    const rawItems = Array.isArray(panel?.contents) ? panel.contents : [];
    const seen = new Set<string>([normalizedId]);
    const candidates: SearchCandidate[] = [];

    for (const raw of rawItems) {
      if (candidates.length >= RELATED_FETCH_COUNT) {
        break;
      }
      const normalized = normalizeMusicItem(raw);
      if (!normalized || seen.has(normalized.sourceId)) {
        continue;
      }
      seen.add(normalized.sourceId);
      candidates.push(normalized);
    }

    if (candidates.length > 0) {
      this.relatedCache.set(normalizedId, candidates);
    }
    return candidates.slice(0, safeLimit);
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

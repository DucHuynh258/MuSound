import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { type TrackRow, likes, playHistory, playlistTracks, tracks } from "../db/schema.js";
import type { MusicProvider } from "./music.js";
import type { StorageProvider } from "./storage.js";

const execFileAsync = promisify(execFile);
const DEFAULT_MAX_CONCURRENCY = 2;
const EVICTION_TARGET_RATIO = 0.85;
const EVICTION_BATCH_LIMIT = 100;
const MAX_REMOTE_PENDING_QUEUE = 200;
export const MAX_CACHEABLE_YOUTUBE_DURATION_SEC = 15 * 60;

export function isYouTubeTrackTooLongToCache(track: {
  sourceType: string;
  durationSec: number | null | undefined;
}): boolean {
  return (
    track.sourceType === "youtube" &&
    typeof track.durationSec === "number" &&
    Number.isFinite(track.durationSec) &&
    track.durationSec > MAX_CACHEABLE_YOUTUBE_DURATION_SEC
  );
}

function mimeTypeToExtension(mimeType: string): string {
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  switch (normalized) {
    case "audio/mp4":
    case "audio/m4a":
    case "audio/aac":
      return ".m4a";
    case "audio/webm":
      return ".webm";
    case "audio/ogg":
      return ".ogg";
    case "audio/opus":
      return ".opus";
    case "audio/mpeg":
      return ".mp3";
    case "audio/flac":
      return ".flac";
    case "audio/wav":
      return ".wav";
    default:
      return ".m4a";
  }
}

/**
 * Resets any track rows stuck in `cache_status = 'caching'` back to `'none'`
 * so interrupted background downloads can be retried cleanly after server restart.
 */
export async function resetStaleCachingTracks(): Promise<number> {
  if (!db) {
    return 0;
  }

  const updated = await db
    .update(tracks)
    .set({ cacheStatus: "none" })
    .where(eq(tracks.cacheStatus, "caching"))
    .returning({ id: tracks.id });

  return updated.length;
}

export interface CacheManagerDeps {
  storageProvider: StorageProvider;
  musicProvider: MusicProvider;
  maxConcurrency?: number;
  maxCacheBytes?: number;
  youtubeServerStreamEnabled?: boolean;
  rapidApiEnabled?: boolean;
  ffmpegPath?: string;
}

export class CacheManager {
  private readonly storageProvider: StorageProvider;
  private readonly musicProvider: MusicProvider;
  private readonly maxConcurrency: number;
  private readonly maxCacheBytes: number;
  private readonly youtubeServerStreamEnabled: boolean;
  private readonly rapidApiEnabled: boolean;
  private readonly ffmpegPath: string;
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly remotePendingQueue = new Set<string>();
  private activeCount = 0;
  private readonly waitQueue: Array<() => void> = [];
  private evictionInFlight: Promise<number> | null = null;
  private readonly invalidationListeners = new Set<(trackId: string) => void>();

  constructor(deps: CacheManagerDeps) {
    this.storageProvider = deps.storageProvider;
    this.musicProvider = deps.musicProvider;
    this.maxConcurrency = Math.max(1, Math.floor(deps.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY));
    this.maxCacheBytes = Math.max(0, Math.floor(deps.maxCacheBytes ?? 0));
    this.youtubeServerStreamEnabled = deps.youtubeServerStreamEnabled ?? true;
    this.rapidApiEnabled = deps.rapidApiEnabled ?? false;
    this.ffmpegPath = deps.ffmpegPath?.trim() || "ffmpeg";
  }

  onTrackInvalidated(listener: (trackId: string) => void): () => void {
    this.invalidationListeners.add(listener);
    return () => {
      this.invalidationListeners.delete(listener);
    };
  }

  private notifyTrackInvalidated(trackId: string): void {
    for (const listener of this.invalidationListeners) {
      listener(trackId);
    }
  }

  private acquireSlot(): Promise<void> {
    if (this.activeCount < this.maxConcurrency) {
      this.activeCount += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.waitQueue.push(() => {
        this.activeCount += 1;
        resolve();
      });
    });
  }

  private releaseSlot(): void {
    this.activeCount = Math.max(0, this.activeCount - 1);
    const next = this.waitQueue.shift();
    if (next) {
      next();
    }
  }

  isCaching(trackId: string): boolean {
    return this.inFlight.has(trackId);
  }

  getInFlight(trackId: string): Promise<void> | undefined {
    return this.inFlight.get(trackId);
  }

  async waitForIdle(trackId?: string): Promise<void> {
    if (trackId !== undefined) {
      await this.inFlight.get(trackId);
      return;
    }
    await Promise.allSettled([...this.inFlight.values()]);
  }

  getPendingRemoteTrackIds(): string[] {
    return Array.from(this.remotePendingQueue);
  }

  clearPendingRemoteTrack(trackId: string): void {
    this.remotePendingQueue.delete(trackId);
  }

  private enqueueRemotePending(trackId: string): void {
    this.remotePendingQueue.delete(trackId);
    if (this.remotePendingQueue.size >= MAX_REMOTE_PENDING_QUEUE) {
      const oldest = this.remotePendingQueue.values().next().value;
      if (oldest !== undefined) {
        this.remotePendingQueue.delete(oldest);
      }
    }
    this.remotePendingQueue.add(trackId);
  }

  /**
   * Triggers a deduplicated background download + upload for an uncached YouTube track.
   * Safe to call concurrently for the same trackId; always clears the RAM lock in `finally`.
   */
  triggerBackgroundCache(trackId: string): Promise<void> {
    if (!this.youtubeServerStreamEnabled && !this.rapidApiEnabled) {
      this.enqueueRemotePending(trackId);
      return Promise.resolve();
    }
    const existing = this.inFlight.get(trackId);
    if (existing) {
      return existing;
    }

    const task = this.runCacheJob(trackId).finally(() => {
      if (this.inFlight.get(trackId) === task) {
        this.inFlight.delete(trackId);
      }
    });

    this.inFlight.set(trackId, task);
    return task;
  }

  private async runCacheJob(trackId: string): Promise<void> {
    await this.acquireSlot();
    try {
      await this.executeCacheJob(trackId);
    } finally {
      this.releaseSlot();
    }
  }

  private async executeCacheJob(trackId: string): Promise<void> {
    if (!db) {
      return;
    }

    const [track] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.id, trackId))
      .limit(1);

    if (!track || track.sourceType !== "youtube" || !track.sourceId) {
      return;
    }

    if (isYouTubeTrackTooLongToCache(track)) {
      this.clearPendingRemoteTrack(trackId);
      return;
    }

    if (track.cacheStatus === "cached" && track.storageKey) {
      return;
    }

    await db
      .update(tracks)
      .set({ cacheStatus: "caching" })
      .where(eq(tracks.id, trackId));

    const tempDir = path.join(os.tmpdir(), "musound-cache", `${trackId}-${randomUUID()}`);
    const tempTarget = path.join(tempDir, "audio");
    let readStream: fs.ReadStream | null = null;
    let cachedSuccessfully = false;

    try {
      const downloaded = await this.musicProvider.downloadLightweightAudio(
        track.sourceId,
        tempTarget
      );

      const actualFilePath = downloaded.filePath ?? tempTarget;
      const stat = await fsp.stat(actualFilePath);
      if (!stat.isFile() || stat.size <= 0) {
        throw new Error("Tệp âm thanh tải về bị rỗng");
      }

      const ext = mimeTypeToExtension(downloaded.mimeType);
      const storageKey = `tracks/youtube/${track.sourceId}${ext}`;
      const fileSizeBytes = stat.size;
      readStream = fs.createReadStream(actualFilePath);

      await this.storageProvider.putObject({
        key: storageKey,
        body: readStream,
        contentType: downloaded.mimeType,
        contentLength: fileSizeBytes,
      });

      await db
        .update(tracks)
        .set({
          storageKey,
          mimeType: downloaded.mimeType,
          fileSizeBytes,
          cacheStatus: "cached",
        })
        .where(eq(tracks.id, trackId));

      this.notifyTrackInvalidated(trackId);
      cachedSuccessfully = true;
    } catch (error) {
      console.error(
        `Background cache failed for track ${trackId}:`,
        error instanceof Error ? error.message : error
      );
      this.enqueueRemotePending(trackId);
      await db
        .update(tracks)
        .set({ cacheStatus: "failed" })
        .where(eq(tracks.id, trackId))
        .catch(() => {});
      this.notifyTrackInvalidated(trackId);
    } finally {
      if (readStream && !readStream.destroyed) {
        readStream.destroy();
      }
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }

    if (cachedSuccessfully && this.maxCacheBytes > 0) {
      void this.evictStaleCacheIfNeeded().catch(() => {});
    }
  }

  async cacheFromUploadedBuffer(
    trackId: string,
    audioBuffer: Buffer,
    mimeType = "audio/mp4"
  ): Promise<TrackRow | null> {
    if (!db) {
      return null;
    }

    const [track] = await db
      .select()
      .from(tracks)
      .where(eq(tracks.id, trackId))
      .limit(1);

    if (!track || track.sourceType !== "youtube" || !track.sourceId) {
      return null;
    }

    if (isYouTubeTrackTooLongToCache(track)) {
      this.clearPendingRemoteTrack(trackId);
      return null;
    }

    if (track.cacheStatus === "cached" && track.storageKey) {
      this.clearPendingRemoteTrack(trackId);
      return track;
    }

    let finalBuffer = audioBuffer;
    if (process.env.NODE_ENV !== "test") {
      const tempDir = path.join(os.tmpdir(), "musound-relay", `${trackId}-${randomUUID()}`);
      const inPath = path.join(tempDir, "in.m4a");
      const outPath = path.join(tempDir, "out.m4a");
      try {
        await fsp.mkdir(tempDir, { recursive: true });
        await fsp.writeFile(inPath, audioBuffer);
        await execFileAsync(
          this.ffmpegPath,
          ["-y", "-i", inPath, "-vn", "-c:a", "copy", "-movflags", "+faststart", outPath],
          { timeout: 30_000 }
        );
        const remuxed = await fsp.readFile(outPath);
        if (remuxed.length >= 1024) {
          finalBuffer = remuxed;
        }
      } catch {
        // Fail-open to the validated raw MP4 buffer if ffmpeg is unavailable or fails.
      } finally {
        await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }
    }

    const storageKey = `tracks/youtube/${track.sourceId}.m4a`;
    await this.storageProvider.putObject({
      key: storageKey,
      body: Readable.from([finalBuffer]),
      contentType: mimeType,
      contentLength: finalBuffer.length,
    });

    const [updated] = await db
      .update(tracks)
      .set({
        storageKey,
        mimeType,
        fileSizeBytes: finalBuffer.length,
        cacheStatus: "cached",
      })
      .where(eq(tracks.id, trackId))
      .returning();

    this.clearPendingRemoteTrack(trackId);
    this.notifyTrackInvalidated(trackId);
    if (this.maxCacheBytes > 0) {
      void this.evictStaleCacheIfNeeded().catch(() => {});
    }

    return updated ?? null;
  }

  /**
   * Evicts oldest unpinned cached YouTube tracks (not in `likes` or `playlist_tracks`)
   * when total cached YouTube bytes exceed `maxCacheBytes`, bringing usage down to 85%.
   */
  evictStaleCacheIfNeeded(): Promise<number> {
    if (!db || this.maxCacheBytes <= 0) {
      return Promise.resolve(0);
    }
    if (this.evictionInFlight) {
      return this.evictionInFlight;
    }

    const task = this.runEviction().finally(() => {
      if (this.evictionInFlight === task) {
        this.evictionInFlight = null;
      }
    });
    this.evictionInFlight = task;
    return task;
  }

  private async runEviction(): Promise<number> {
    if (!db || this.maxCacheBytes <= 0) {
      return 0;
    }

    const [sumRow] = await db
      .select({
        totalBytes: sql<string>`COALESCE(SUM(${tracks.fileSizeBytes}), 0)`,
      })
      .from(tracks)
      .where(
        and(
          eq(tracks.sourceType, "youtube"),
          eq(tracks.cacheStatus, "cached"),
          isNotNull(tracks.storageKey)
        )
      );

    let totalBytes = Number(sumRow?.totalBytes ?? 0);
    if (!Number.isFinite(totalBytes) || totalBytes <= this.maxCacheBytes) {
      return 0;
    }

    const targetBytes = Math.floor(this.maxCacheBytes * EVICTION_TARGET_RATIO);
    const candidates = await db
      .select({
        id: tracks.id,
        storageKey: tracks.storageKey,
        fileSizeBytes: tracks.fileSizeBytes,
      })
      .from(tracks)
      .leftJoin(playHistory, eq(playHistory.trackId, tracks.id))
      .where(
        and(
          eq(tracks.sourceType, "youtube"),
          eq(tracks.cacheStatus, "cached"),
          isNotNull(tracks.storageKey),
          sql`NOT EXISTS (SELECT 1 FROM ${likes} WHERE ${likes.trackId} = ${tracks.id})`,
          sql`NOT EXISTS (SELECT 1 FROM ${playlistTracks} WHERE ${playlistTracks.trackId} = ${tracks.id})`
        )
      )
      .groupBy(tracks.id)
      .orderBy(
        sql`COALESCE(MAX(${playHistory.playedAt}), ${tracks.createdAt}) ASC`,
        asc(tracks.createdAt)
      )
      .limit(EVICTION_BATCH_LIMIT);

    let evictedCount = 0;
    for (const candidate of candidates) {
      if (totalBytes <= targetBytes) {
        break;
      }
      if (!candidate.storageKey || this.inFlight.has(candidate.id)) {
        continue;
      }

      try {
        await this.storageProvider.deleteObject(candidate.storageKey);
      } catch (error) {
        console.error(
          `Failed to evict cached storage object for track ${candidate.id}:`,
          error instanceof Error ? error.message : error
        );
        continue;
      }

      await db
        .update(tracks)
        .set({
          storageKey: null,
          fileSizeBytes: null,
          cacheStatus: "none",
        })
        .where(and(eq(tracks.id, candidate.id), eq(tracks.storageKey, candidate.storageKey)));

      this.notifyTrackInvalidated(candidate.id);

      const freed =
        typeof candidate.fileSizeBytes === "number" && Number.isFinite(candidate.fileSizeBytes)
          ? Math.max(0, candidate.fileSizeBytes)
          : 0;
      totalBytes -= freed;
      evictedCount += 1;
    }

    return evictedCount;
  }
}

export function createCacheManager(deps: CacheManagerDeps): CacheManager {
  return new CacheManager(deps);
}

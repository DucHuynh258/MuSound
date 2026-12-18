import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { tracks } from "../db/schema.js";
import type { MusicProvider } from "./music.js";
import type { StorageProvider } from "./storage.js";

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
}

export class CacheManager {
  private readonly storageProvider: StorageProvider;
  private readonly musicProvider: MusicProvider;
  private readonly inFlight = new Map<string, Promise<void>>();

  constructor(deps: CacheManagerDeps) {
    this.storageProvider = deps.storageProvider;
    this.musicProvider = deps.musicProvider;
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

  /**
   * Triggers a deduplicated background download + upload for an uncached YouTube track.
   * Safe to call concurrently for the same trackId; always clears the RAM lock in `finally`.
   */
  triggerBackgroundCache(trackId: string): Promise<void> {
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

    if (track.cacheStatus === "cached" && track.storageKey) {
      return;
    }

    await db
      .update(tracks)
      .set({ cacheStatus: "caching" })
      .where(eq(tracks.id, trackId));

    const tempDir = path.join(os.tmpdir(), "musound-cache", `${trackId}-${randomUUID()}`);
    const tempTarget = path.join(tempDir, "audio");

    try {
      const downloaded = await this.musicProvider.downloadLightweightAudio(
        track.sourceId,
        tempTarget
      );

      const actualFilePath = downloaded.filePath ?? tempTarget;
      const fileBuffer = await fsp.readFile(actualFilePath);
      if (fileBuffer.length <= 0) {
        throw new Error("Tệp âm thanh tải về bị rỗng");
      }

      const ext = mimeTypeToExtension(downloaded.mimeType);
      const storageKey = `tracks/youtube/${track.sourceId}${ext}`;
      const fileSizeBytes = fileBuffer.length;

      await this.storageProvider.putObject({
        key: storageKey,
        body: fileBuffer,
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
    } catch (error) {
      console.error(
        `Background cache failed for track ${trackId}:`,
        error instanceof Error ? error.message : error
      );
      await db
        .update(tracks)
        .set({ cacheStatus: "failed" })
        .where(eq(tracks.id, trackId))
        .catch(() => {});
    } finally {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export function createCacheManager(deps: CacheManagerDeps): CacheManager {
  return new CacheManager(deps);
}

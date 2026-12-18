import type { Track } from "@musound/shared";
import type { TrackRow } from "../db/schema.js";

export function toPublicTrack(row: TrackRow): Track {
  return {
    id: row.id,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    title: row.title,
    artist: row.artist,
    durationSec: row.durationSec,
    thumbnailUrl: row.thumbnailUrl,
    cacheStatus: row.cacheStatus,
    isCached: row.cacheStatus === "cached" && Boolean(row.storageKey),
    mimeType: row.mimeType,
    fileSizeBytes: row.fileSizeBytes,
    createdAt: row.createdAt.toISOString(),
  };
}

export function deriveTitleFromFilename(filename: string): string {
  const baseName = filename.split(/[/\\]/).pop() ?? filename;
  const stripped = baseName.replace(/\.[^.]+$/, "").trim();
  return stripped || "Bài hát không tên";
}

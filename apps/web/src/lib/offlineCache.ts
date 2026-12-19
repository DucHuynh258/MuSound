import type { Track } from "@musound/shared";

export interface OfflineTrackRecord {
  trackId: string;
  sourceType: "youtube" | "upload";
  sourceId: string | null;
  title: string;
  artist: string;
  durationSec: number;
  thumbnailUrl: string | null;
  mimeType: string | null;
  filePath: string;
  fileSizeBytes: number;
  savedAt: string;
}

export interface OfflineCacheIndex {
  tracks: OfflineTrackRecord[];
  totalSizeBytes: number;
}

export interface OfflineClearResult {
  freedBytes: number;
  index: OfflineCacheIndex;
}

export interface OfflineDownloadProgress {
  trackId: string;
  downloadedBytes: number;
  totalBytes: number | null;
  progress: number;
}

export interface OfflineDownloadRequest {
  trackId: string;
  sourceType: "youtube" | "upload";
  sourceId: string | null;
  title: string;
  artist: string;
  durationSec: number;
  thumbnailUrl: string | null;
  mimeType: string | null;
  url: string;
  authToken: string | null;
}

export function toOfflineTrack(record: OfflineTrackRecord): Track {
  return {
    id: record.trackId,
    sourceType: record.sourceType,
    sourceId: record.sourceId,
    title: record.title,
    artist: record.artist,
    durationSec: record.durationSec,
    thumbnailUrl: record.thumbnailUrl,
    cacheStatus: "cached",
    isCached: true,
    mimeType: record.mimeType,
    fileSizeBytes: record.fileSizeBytes,
    createdAt: record.savedAt,
  };
}

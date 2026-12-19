import type { Track } from "@musound/shared";
import { getTrackStreamUrl } from "./api";
import { desktopBridge } from "./desktopBridge";

export type LocalTrack = Omit<Track, "sourceType"> & {
  sourceType: "local";
  localPath: string;
  folderPath: string;
  coverPath: string | null;
};

export type PlayableTrack = Track | LocalTrack;

export interface LocalTrackRecord {
  id: string;
  sourceType: "local";
  localPath: string;
  folderPath: string;
  title: string;
  artist: string;
  durationSec: number;
  coverPath: string | null;
  mimeType: string;
  fileSizeBytes: number;
  createdAt: string;
}

export interface LocalLibraryIndex {
  folders: string[];
  tracks: LocalTrackRecord[];
  lastScannedAt: string | null;
}

export function isLocalTrack(
  track: Pick<PlayableTrack, "sourceType"> | null | undefined
): track is LocalTrack {
  return track?.sourceType === "local";
}

export function toLocalTrack(
  record: LocalTrackRecord,
  convertFileSrc: (filePath: string) => string = (filePath) =>
    desktopBridge.convertFileSrc(filePath)
): LocalTrack {
  return {
    id: record.id,
    sourceType: "local",
    sourceId: null,
    localPath: record.localPath,
    folderPath: record.folderPath,
    coverPath: record.coverPath,
    title: record.title,
    artist: record.artist,
    durationSec: record.durationSec,
    thumbnailUrl: record.coverPath ? convertFileSrc(record.coverPath) : null,
    cacheStatus: "none",
    isCached: false,
    mimeType: record.mimeType,
    fileSizeBytes: record.fileSizeBytes,
    createdAt: record.createdAt,
  };
}

export type AudioSourceKind = "local" | "offline" | "stream";

export function resolveTrackAudioSource(
  track: PlayableTrack,
  deps: {
    convertFileSrc?: (filePath: string) => string;
    getStreamUrl?: (trackId: string) => string;
    getOfflinePath?: (trackId: string) => string | null;
  } = {}
): { src: string; source: AudioSourceKind } {
  const convert = deps.convertFileSrc ?? ((filePath) => desktopBridge.convertFileSrc(filePath));
  if (isLocalTrack(track)) {
    return { src: convert(track.localPath), source: "local" };
  }
  const offlinePath = deps.getOfflinePath?.(track.id);
  if (offlinePath && offlinePath.trim().length > 0) {
    return { src: convert(offlinePath), source: "offline" };
  }
  const getStreamUrl = deps.getStreamUrl ?? getTrackStreamUrl;
  return { src: getStreamUrl(track.id), source: "stream" };
}

export function resolveTrackAudioSrc(
  track: PlayableTrack,
  deps: {
    convertFileSrc?: (filePath: string) => string;
    getStreamUrl?: (trackId: string) => string;
    getOfflinePath?: (trackId: string) => string | null;
  } = {}
): string {
  return resolveTrackAudioSource(track, deps).src;
}

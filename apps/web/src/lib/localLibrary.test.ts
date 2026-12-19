import type { Track } from "@musound/shared";
import { describe, expect, it, vi } from "vitest";
import {
  isLocalTrack,
  type LocalTrackRecord,
  resolveTrackAudioSource,
  resolveTrackAudioSrc,
  toLocalTrack,
} from "./localLibrary";

const serverTrack: Track = {
  id: "11111111-1111-4111-8111-111111111111",
  sourceType: "youtube",
  sourceId: "dQw4w9WgXcQ",
  title: "Server Track",
  artist: "Server Artist",
  durationSec: 210,
  thumbnailUrl: "https://example.com/thumb.jpg",
  cacheStatus: "none",
  isCached: false,
  mimeType: null,
  fileSizeBytes: null,
  createdAt: "2026-12-19T00:00:00.000Z",
};

const sampleRecord: LocalTrackRecord = {
  id: "local-0123456789abcdef",
  sourceType: "local",
  localPath: "C:\\Music\\Albums\\NangTho.flac",
  folderPath: "C:\\Music\\Albums",
  title: "Nàng Thơ",
  artist: "Hoàng Dũng",
  durationSec: 254,
  coverPath: "C:\\Users\\User\\AppData\\Roaming\\com.musound.desktop\\local-library\\covers\\local-0123456789abcdef.jpg",
  mimeType: "audio/flac",
  fileSizeBytes: 28_000_000,
  createdAt: "2026-12-19T01:00:00.000Z",
};

describe("localLibrary helpers", () => {
  it("maps LocalTrackRecord to LocalTrack with asset protocol cover URL", () => {
    const convertFileSrc = vi.fn((path: string) => `asset://localhost/${encodeURIComponent(path)}`);
    const localTrack = toLocalTrack(sampleRecord, convertFileSrc);

    expect(isLocalTrack(localTrack)).toBe(true);
    expect(isLocalTrack(serverTrack)).toBe(false);
    expect(isLocalTrack(null)).toBe(false);
    expect(localTrack.sourceType).toBe("local");
    expect(localTrack.localPath).toBe(sampleRecord.localPath);
    expect(localTrack.folderPath).toBe(sampleRecord.folderPath);
    expect(localTrack.isCached).toBe(false);
    expect(localTrack.cacheStatus).toBe("none");
    expect(localTrack.thumbnailUrl).toBe(
      `asset://localhost/${encodeURIComponent(sampleRecord.coverPath!)}`
    );
    expect(convertFileSrc).toHaveBeenCalledWith(sampleRecord.coverPath);
  });

  it("resolves local tracks via asset protocol without calling remote stream URL builder", () => {
    const convertFileSrc = vi.fn((path: string) => `asset://localhost/${encodeURIComponent(path)}`);
    const getStreamUrl = vi.fn((id: string) => `http://localhost:4000/api/tracks/${id}/stream`);
    const localTrack = toLocalTrack({ ...sampleRecord, coverPath: null }, convertFileSrc);

    const localSrc = resolveTrackAudioSrc(localTrack, { convertFileSrc, getStreamUrl });
    expect(localSrc).toBe(`asset://localhost/${encodeURIComponent(sampleRecord.localPath)}`);
    expect(convertFileSrc).toHaveBeenCalledWith(sampleRecord.localPath);
    expect(getStreamUrl).not.toHaveBeenCalled();

    const remoteSrc = resolveTrackAudioSrc(serverTrack, { convertFileSrc, getStreamUrl });
    expect(remoteSrc).toBe(`http://localhost:4000/api/tracks/${serverTrack.id}/stream`);
    expect(getStreamUrl).toHaveBeenCalledWith(serverTrack.id);
  });

  it("prioritizes LocalLibrary -> OfflineCache -> online API stream", () => {
    const convertFileSrc = vi.fn((path: string) => `asset://localhost/${encodeURIComponent(path)}`);
    const getStreamUrl = vi.fn((id: string) => `http://localhost:4000/api/tracks/${id}/stream`);
    const offlinePath =
      "C:\\Users\\User\\AppData\\Roaming\\com.musound.desktop\\offline-cache\\11111111-1111-4111-8111-111111111111.m4a";
    const getOfflinePath = vi.fn((id: string) => (id === serverTrack.id ? offlinePath : null));
    const localTrack = toLocalTrack({ ...sampleRecord, id: serverTrack.id, coverPath: null }, convertFileSrc);

    // 1. LocalLibrary wins even when an offline path exists for the same ID
    expect(
      resolveTrackAudioSrc(localTrack, { convertFileSrc, getStreamUrl, getOfflinePath })
    ).toBe(`asset://localhost/${encodeURIComponent(sampleRecord.localPath)}`);
    expect(getOfflinePath).not.toHaveBeenCalled();
    expect(getStreamUrl).not.toHaveBeenCalled();

    // 2. OfflineCache wins over online API stream when available
    expect(
      resolveTrackAudioSrc(serverTrack, { convertFileSrc, getStreamUrl, getOfflinePath })
    ).toBe(`asset://localhost/${encodeURIComponent(offlinePath)}`);
    expect(getOfflinePath).toHaveBeenCalledWith(serverTrack.id);
    expect(getStreamUrl).not.toHaveBeenCalled();

    // 3. Falls back to online API stream when neither local nor offline copy exists
    const uncachedTrack: Track = {
      ...serverTrack,
      id: "22222222-2222-4222-8222-222222222222",
    };
    expect(
      resolveTrackAudioSrc(uncachedTrack, { convertFileSrc, getStreamUrl, getOfflinePath })
    ).toBe(`http://localhost:4000/api/tracks/${uncachedTrack.id}/stream`);
    expect(getStreamUrl).toHaveBeenCalledWith(uncachedTrack.id);

    // resolveTrackAudioSource reports the winning source kind
    expect(
      resolveTrackAudioSource(localTrack, { convertFileSrc, getStreamUrl, getOfflinePath }).source
    ).toBe("local");
    expect(
      resolveTrackAudioSource(serverTrack, { convertFileSrc, getStreamUrl, getOfflinePath }).source
    ).toBe("offline");
    expect(
      resolveTrackAudioSource(uncachedTrack, { convertFileSrc, getStreamUrl, getOfflinePath }).source
    ).toBe("stream");
  });
});

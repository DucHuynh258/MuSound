import type { Track } from "@musound/shared";
import { describe, expect, it, vi } from "vitest";
import {
  isLocalTrack,
  type LocalTrackRecord,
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
});

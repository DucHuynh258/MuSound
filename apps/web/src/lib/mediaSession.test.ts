import type { Track } from "@musound/shared";
import { describe, expect, it, vi } from "vitest";
import {
  bindMediaSessionHandlers,
  syncMediaSessionMetadata,
  syncMediaSessionPlayback,
  type MediaSessionLike,
} from "./mediaSession";

const sampleTrack: Track = {
  id: "44444444-4444-4444-8444-444444444444",
  sourceType: "youtube",
  sourceId: "dQw4w9WgXcQ",
  title: "Lạc Trôi",
  artist: "Sơn Tùng M-TP",
  durationSec: 233,
  thumbnailUrl: "https://example.com/lac-troi.jpg",
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mp4",
  fileSizeBytes: 3_200_000,
  createdAt: "2026-12-18T00:00:00.000Z",
};

describe("mediaSession", () => {
  it("syncs metadata, artwork, playbackState, and positionState safely", () => {
    const setPositionState = vi.fn();
    const session: MediaSessionLike = {
      metadata: null,
      playbackState: "none",
      setActionHandler: vi.fn(),
      setPositionState,
    };

    const metadataFactory = vi.fn((init) => ({ ...init }));

    syncMediaSessionMetadata(sampleTrack, session, metadataFactory);
    expect(metadataFactory).toHaveBeenCalledWith({
      title: "Lạc Trôi",
      artist: "Sơn Tùng M-TP",
      album: "MuSound",
      artwork: [{ src: "https://example.com/lac-troi.jpg", sizes: "512x512", type: "image/jpeg" }],
    });
    expect(session.metadata).toMatchObject({ title: "Lạc Trôi", artist: "Sơn Tùng M-TP" });

    syncMediaSessionPlayback(
      { track: sampleTrack, isPlaying: true, currentTime: 45, duration: 233 },
      session
    );
    expect(session.playbackState).toBe("playing");
    expect(setPositionState).toHaveBeenCalledWith({
      duration: 233,
      playbackRate: 1,
      position: 45,
    });

    syncMediaSessionMetadata(null, session, metadataFactory);
    expect(session.metadata).toBeNull();

    syncMediaSessionPlayback(
      { track: null, isPlaying: false, currentTime: 0, duration: 0 },
      session
    );
    expect(session.playbackState).toBe("none");
  });

  it("binds and unbinds action handlers and tolerates unsupported actions", () => {
    const handlers = new Map<string, ((details?: { seekTime?: number }) => void) | null>();
    const session: MediaSessionLike = {
      metadata: null,
      playbackState: "none",
      setActionHandler: vi.fn((action, handler) => {
        if (action === "seekto") {
          throw new Error("Unsupported action");
        }
        handlers.set(action, handler);
      }),
    };

    const actions = {
      play: vi.fn(),
      pause: vi.fn(),
      previoustrack: vi.fn(),
      nexttrack: vi.fn(),
      seekTo: vi.fn(),
    };

    const cleanup = bindMediaSessionHandlers(actions, session);
    expect(handlers.has("play")).toBe(true);
    expect(handlers.has("pause")).toBe(true);
    expect(handlers.has("previoustrack")).toBe(true);
    expect(handlers.has("nexttrack")).toBe(true);

    handlers.get("play")?.();
    handlers.get("pause")?.();
    handlers.get("previoustrack")?.();
    handlers.get("nexttrack")?.();

    expect(actions.play).toHaveBeenCalledTimes(1);
    expect(actions.pause).toHaveBeenCalledTimes(1);
    expect(actions.previoustrack).toHaveBeenCalledTimes(1);
    expect(actions.nexttrack).toHaveBeenCalledTimes(1);

    cleanup();
    expect(handlers.get("play")).toBeNull();
    expect(handlers.get("pause")).toBeNull();
    expect(handlers.get("previoustrack")).toBeNull();
    expect(handlers.get("nexttrack")).toBeNull();
  });

  it("uses crisp 800x800 square artwork URLs for YouTube and Google thumbnails", () => {
    const session: MediaSessionLike = {
      metadata: null,
      playbackState: "none",
    };
    const metadataFactory = vi.fn((init) => ({ ...init }));

    const ytTrack: Track = {
      ...sampleTrack,
      thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    };
    syncMediaSessionMetadata(ytTrack, session, metadataFactory, "https://api.musound.test");
    expect(metadataFactory).toHaveBeenLastCalledWith({
      title: "Lạc Trôi",
      artist: "Sơn Tùng M-TP",
      album: "MuSound",
      artwork: [
        {
          src: `https://api.musound.test/api/artwork?url=${encodeURIComponent(
            "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"
          )}&size=800`,
          sizes: "800x800",
          type: "image/jpeg",
        },
      ],
    });

    const ytMusicTrack: Track = {
      ...sampleTrack,
      thumbnailUrl: "https://lh3.googleusercontent.com/cover=w544-h306-l90-rj",
    };
    syncMediaSessionMetadata(ytMusicTrack, session, metadataFactory, "https://api.musound.test");
    expect(metadataFactory).toHaveBeenLastCalledWith({
      title: "Lạc Trôi",
      artist: "Sơn Tùng M-TP",
      album: "MuSound",
      artwork: [
        {
          src: "https://lh3.googleusercontent.com/cover=w800-h800-c-l90-rj",
          sizes: "800x800",
          type: "image/jpeg",
        },
      ],
    });
  });
});

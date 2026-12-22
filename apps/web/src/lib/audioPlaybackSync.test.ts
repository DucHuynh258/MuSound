import { describe, expect, it, vi } from "vitest";
import { type AudioElementLike, createAudioPlaybackController } from "./audioPlaybackSync";
import type { PlayableTrack } from "./localLibrary";

interface Deferred {
  resolve: () => void;
  reject: (reason?: unknown) => void;
}

function makeTrack(id: string, title = `Track ${id}`): PlayableTrack {
  return {
    id,
    sourceType: "youtube",
    sourceId: `yt-${id}`,
    title,
    artist: "Artist",
    durationSec: 180,
    thumbnailUrl: null,
    cacheStatus: "cached",
    isCached: true,
    mimeType: "audio/mp4",
    fileSizeBytes: 1024,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function createAbortError(): Error {
  const err = new Error("The play() request was interrupted by a call to pause() or load().");
  err.name = "AbortError";
  return err;
}

function createFakeAudio() {
  const eventQueue: Array<"play" | "pause"> = [];
  const pendingPlays: Deferred[] = [];
  let loadCalls = 0;
  let playCalls = 0;
  let pauseCalls = 0;

  function rejectPendingPlays(reason: unknown) {
    while (pendingPlays.length > 0) {
      pendingPlays.shift()!.reject(reason);
    }
  }

  const audio: AudioElementLike = {
    src: "",
    paused: true,
    currentTime: 0,
    load: () => {
      loadCalls += 1;
      if (pendingPlays.length > 0) {
        rejectPendingPlays(createAbortError());
      }
      audio.paused = true;
    },
    play: () => {
      playCalls += 1;
      audio.paused = false;
      eventQueue.push("play");
      return new Promise<void>((resolve, reject) => {
        pendingPlays.push({ resolve, reject });
      });
    },
    pause: () => {
      pauseCalls += 1;
      if (pendingPlays.length > 0) {
        rejectPendingPlays(createAbortError());
      }
      audio.paused = true;
      eventQueue.push("pause");
    },
    removeAttribute: (name: string) => {
      if (name === "src") {
        audio.src = "";
      }
    },
  };

  return {
    audio,
    eventQueue,
    pendingPlays,
    getCounts: () => ({ loadCalls, playCalls, pauseCalls }),
    resolveNextPlay: () => {
      pendingPlays.shift()?.resolve();
    },
    rejectNextPlay: (error: unknown) => {
      pendingPlays.shift()?.reject(error);
    },
    shiftEvent: () => eventQueue.shift(),
  };
}

async function flushMicrotasks(turns = 5) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

describe("audioPlaybackSync", () => {
  it("prevents play/pause oscillation during rapid 6-track switching and holds pause", async () => {
    const fake = createFakeAudio();
    const controller = createAudioPlaybackController();

    let storeTrack: PlayableTrack | null = null;
    let storeIsPlaying = false;
    const transitions: boolean[] = [];

    const setIsPlaying = (next: boolean) => {
      if (storeIsPlaying !== next) {
        storeIsPlaying = next;
        transitions.push(next);
        sync();
      }
    };

    const sync = () => {
      controller.syncPlayback(fake.audio, {
        track: storeTrack,
        isPlaying: storeIsPlaying,
        playbackMode: "audio",
        resolveSource: (t) => ({ src: `https://example.com/${t.id}.m4a`, source: "stream" }),
        onPlayRejected: () => setIsPlaying(false),
      });
    };

    // Rapidly click through 6 tracks in the queue
    for (let i = 1; i <= 6; i += 1) {
      storeTrack = makeTrack(String(i));
      storeIsPlaying = true;
      sync();
    }

    // Flush aborted promises from tracks 1..5
    await flushMicrotasks();
    expect(storeIsPlaying).toBe(true);
    expect(fake.audio.paused).toBe(false);
    expect(transitions).toEqual([]);

    // Drain all queued play/pause events while track 6 is playing
    while (fake.eventQueue.length > 0) {
      const ev = fake.shiftEvent();
      if (ev === "play") {
        const res = controller.handlePlayEvent(fake.audio, {
          playbackMode: "audio",
          currentTrackId: storeTrack?.id ?? null,
          isPlaying: storeIsPlaying,
        });
        if (res.shouldSyncPlaying) {
          setIsPlaying(true);
        }
      } else if (ev === "pause") {
        const shouldPause = controller.handlePauseEvent(fake.audio, {
          playbackMode: "audio",
          currentTrackId: storeTrack?.id ?? null,
          isPlaying: storeIsPlaying,
        });
        if (shouldPause) {
          setIsPlaying(false);
        }
      }
    }
    await flushMicrotasks();
    expect(storeIsPlaying).toBe(true);
    expect(fake.audio.paused).toBe(false);

    // User clicks Pause
    storeIsPlaying = false;
    sync();
    await flushMicrotasks();

    expect(storeIsPlaying).toBe(false);
    expect(fake.audio.paused).toBe(true);

    // Drain remaining events across multiple turns; must stay paused with zero oscillation
    let loops = 0;
    while (fake.eventQueue.length > 0 && loops < 20) {
      loops += 1;
      const ev = fake.shiftEvent();
      if (ev === "play") {
        const res = controller.handlePlayEvent(fake.audio, {
          playbackMode: "audio",
          currentTrackId: storeTrack?.id ?? null,
          isPlaying: storeIsPlaying,
        });
        if (res.shouldSyncPlaying) {
          setIsPlaying(true);
        }
      } else if (ev === "pause") {
        const shouldPause = controller.handlePauseEvent(fake.audio, {
          playbackMode: "audio",
          currentTrackId: storeTrack?.id ?? null,
          isPlaying: storeIsPlaying,
        });
        if (shouldPause) {
          setIsPlaying(false);
        }
      }
      await flushMicrotasks();
    }

    expect(storeIsPlaying).toBe(false);
    expect(fake.audio.paused).toBe(true);
    expect(transitions).toEqual([]);
  });

  it("ignores a queued play event when user clicked Pause before useEffect flushed", () => {
    const fake = createFakeAudio();
    const controller = createAudioPlaybackController();
    const track = makeTrack("1");

    controller.syncPlayback(fake.audio, {
      track,
      isPlaying: true,
      playbackMode: "audio",
      resolveSource: (t) => ({ src: `https://example.com/${t.id}.m4a`, source: "stream" }),
      onPlayRejected: vi.fn(),
    });

    // Store already updated to isPlaying = false, before useEffect runs syncPlayback
    const res = controller.handlePlayEvent(fake.audio, {
      playbackMode: "audio",
      currentTrackId: track.id,
      isPlaying: false,
    });

    expect(res).toEqual({ shouldSyncPlaying: false, shouldRecordPlay: false });
  });

  it("ignores a stale queued pause event when audio is already playing", () => {
    const fake = createFakeAudio();
    const controller = createAudioPlaybackController();
    const track = makeTrack("1");

    controller.syncPlayback(fake.audio, {
      track,
      isPlaying: true,
      playbackMode: "audio",
      resolveSource: (t) => ({ src: `https://example.com/${t.id}.m4a`, source: "stream" }),
      onPlayRejected: vi.fn(),
    });

    // audio.paused is false (stale pause event from prior track load/pause)
    const shouldPause = controller.handlePauseEvent(fake.audio, {
      playbackMode: "audio",
      currentTrackId: track.id,
      isPlaying: true,
    });

    expect(shouldPause).toBe(false);
  });

  it("calls onPlayRejected for non-AbortError rejection on the active track", async () => {
    const fake = createFakeAudio();
    const controller = createAudioPlaybackController();
    const track = makeTrack("1");
    const onPlayRejected = vi.fn();

    controller.syncPlayback(fake.audio, {
      track,
      isPlaying: true,
      playbackMode: "audio",
      resolveSource: (t) => ({ src: `https://example.com/${t.id}.m4a`, source: "stream" }),
      onPlayRejected,
    });

    const notAllowed = new Error("Not allowed");
    notAllowed.name = "NotAllowedError";
    fake.rejectNextPlay(notAllowed);
    await flushMicrotasks();

    expect(onPlayRejected).toHaveBeenCalledTimes(1);
    expect(onPlayRejected).toHaveBeenCalledWith(notAllowed);
  });

  it("syncs external pause and external resume when store matches desiredPlaying", () => {
    const fake = createFakeAudio();
    const controller = createAudioPlaybackController();
    const track = makeTrack("1");

    controller.syncPlayback(fake.audio, {
      track,
      isPlaying: true,
      playbackMode: "audio",
      resolveSource: (t) => ({ src: `https://example.com/${t.id}.m4a`, source: "stream" }),
      onPlayRejected: vi.fn(),
    });

    // External pause (e.g. OS audio focus loss)
    fake.audio.paused = true;
    const shouldPause = controller.handlePauseEvent(fake.audio, {
      playbackMode: "audio",
      currentTrackId: track.id,
      isPlaying: true,
    });
    expect(shouldPause).toBe(true);

    // Store updates to false and effect syncs
    controller.syncPlayback(fake.audio, {
      track,
      isPlaying: false,
      playbackMode: "audio",
      resolveSource: (t) => ({ src: `https://example.com/${t.id}.m4a`, source: "stream" }),
      onPlayRejected: vi.fn(),
    });

    // External play (e.g. OS resume)
    fake.audio.paused = false;
    const res = controller.handlePlayEvent(fake.audio, {
      playbackMode: "audio",
      currentTrackId: track.id,
      isPlaying: false,
    });
    expect(res).toEqual({ shouldSyncPlaying: true, shouldRecordPlay: true });
  });

  it("does not reload or replay when currentTrack object reference refreshes while playing", () => {
    const fake = createFakeAudio();
    const controller = createAudioPlaybackController();
    const onPlayRejected = vi.fn();

    controller.syncPlayback(fake.audio, {
      track: makeTrack("1", "Title v1"),
      isPlaying: true,
      playbackMode: "audio",
      resolveSource: (t) => ({ src: `https://example.com/${t.id}.m4a`, source: "stream" }),
      onPlayRejected,
    });

    const initialCounts = fake.getCounts();
    expect(initialCounts).toEqual({ loadCalls: 1, playCalls: 1, pauseCalls: 0 });

    controller.syncPlayback(fake.audio, {
      track: makeTrack("1", "Title v2"),
      isPlaying: true,
      playbackMode: "audio",
      resolveSource: (t) => ({ src: `https://example.com/${t.id}.m4a`, source: "stream" }),
      onPlayRejected,
    });

    expect(fake.getCounts()).toEqual({ loadCalls: 1, playCalls: 1, pauseCalls: 0 });
  });
});

import { STREAM_UNAVAILABLE, type Track } from "@musound/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { resolveAudioErrorFallback } from "../lib/playbackFallback";
import { usePlayerStore } from "./playerStore";

const youtubeTrack: Track = {
  id: "33333333-3333-4333-8333-333333333333",
  sourceType: "youtube",
  sourceId: "dQw4w9WgXcQ",
  title: "Nơi Này Có Anh",
  artist: "Sơn Tùng M-TP",
  durationSec: 278,
  thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  cacheStatus: "none",
  isCached: false,
  mimeType: null,
  fileSizeBytes: null,
  createdAt: "2026-12-18T00:00:00.000Z",
};

const uploadedTrack: Track = {
  id: "44444444-4444-4444-8444-444444444444",
  sourceType: "upload",
  sourceId: null,
  title: "Bài hát cá nhân",
  artist: "Hoàng Dũng",
  durationSec: 210,
  thumbnailUrl: null,
  cacheStatus: "cached",
  isCached: true,
  mimeType: "audio/mpeg",
  fileSizeBytes: 3_100_000,
  createdAt: "2026-12-18T00:05:00.000Z",
};

describe("YouTube IFrame fallback seam", () => {
  beforeEach(() => {
    usePlayerStore.getState().reset();
  });

  it("activates youtube_iframe fallback mode for YouTube tracks and resets back to audio on playTrack", () => {
    usePlayerStore.getState().playTrack(youtubeTrack);
    expect(usePlayerStore.getState().playbackMode).toBe("audio");
    expect(usePlayerStore.getState().fallbackReason).toBeNull();

    usePlayerStore.getState().activateIframeFallback("Đang phát qua trình phát dự phòng YouTube");
    expect(usePlayerStore.getState().playbackMode).toBe("youtube_iframe");
    expect(usePlayerStore.getState().fallbackReason).toBe(
      "Đang phát qua trình phát dự phòng YouTube"
    );
    expect(usePlayerStore.getState().playbackError).toBeNull();
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    // Playing another track resets playbackMode back to audio
    usePlayerStore.getState().playTrack(uploadedTrack);
    expect(usePlayerStore.getState().playbackMode).toBe("audio");
    expect(usePlayerStore.getState().fallbackReason).toBeNull();
  });

  it("switches playerStore to youtube_iframe when stream probe returns STREAM_UNAVAILABLE", async () => {
    usePlayerStore.getState().playTrack(youtubeTrack);

    await resolveAudioErrorFallback(youtubeTrack, {
      probeStream: async () => ({
        available: false,
        status: 503,
        code: STREAM_UNAVAILABLE,
        message: "Luồng trực tiếp tạm thời gián đoạn, chuyển sang YouTube IFrame",
      }),
      activateIframeFallback: usePlayerStore.getState().activateIframeFallback,
      setPlaybackError: usePlayerStore.getState().setPlaybackError,
    });

    const state = usePlayerStore.getState();
    expect(state.playbackMode).toBe("youtube_iframe");
    expect(state.fallbackReason).toBe(
      "Luồng trực tiếp tạm thời gián đoạn, chuyển sang YouTube IFrame"
    );
    expect(state.playbackError).toBeNull();
    expect(state.isPlaying).toBe(true);
  });

  it("sets playbackError instead of IFrame fallback for uploaded tracks or non-STREAM_UNAVAILABLE errors", async () => {
    usePlayerStore.getState().playTrack(uploadedTrack);

    await resolveAudioErrorFallback(uploadedTrack, {
      probeStream: async () => ({
        available: false,
        status: 404,
        code: "TRACK_NOT_CACHED",
        message: "Không tìm thấy tệp âm thanh",
      }),
      activateIframeFallback: usePlayerStore.getState().activateIframeFallback,
      setPlaybackError: usePlayerStore.getState().setPlaybackError,
    });

    const state = usePlayerStore.getState();
    expect(state.playbackMode).toBe("audio");
    expect(state.playbackError).toBe("Không thể phát tệp âm thanh này. Vui lòng thử lại.");
    expect(state.isPlaying).toBe(false);
  });

  it("falls back to youtube_iframe for YouTube tracks when stream probe fails with 5xx, NETWORK_ERROR, or throws", async () => {
    usePlayerStore.getState().playTrack(youtubeTrack);

    await resolveAudioErrorFallback(youtubeTrack, {
      probeStream: async () => ({
        available: false,
        status: 500,
        code: "INTERNAL_ERROR",
        message: "Lỗi máy chủ phát trực tiếp",
      }),
      activateIframeFallback: usePlayerStore.getState().activateIframeFallback,
      setPlaybackError: usePlayerStore.getState().setPlaybackError,
    });
    expect(usePlayerStore.getState().playbackMode).toBe("youtube_iframe");
    expect(usePlayerStore.getState().playbackError).toBeNull();

    usePlayerStore.getState().playTrack(youtubeTrack);
    await resolveAudioErrorFallback(youtubeTrack, {
      probeStream: async () => ({
        available: false,
        status: 0,
        code: "NETWORK_ERROR",
        message: "Không thể kết nối đến máy chủ phát nhạc",
      }),
      activateIframeFallback: usePlayerStore.getState().activateIframeFallback,
      setPlaybackError: usePlayerStore.getState().setPlaybackError,
    });
    expect(usePlayerStore.getState().playbackMode).toBe("youtube_iframe");

    usePlayerStore.getState().playTrack(youtubeTrack);
    await resolveAudioErrorFallback(youtubeTrack, {
      probeStream: async () => {
        throw new Error("Unexpected probe exception");
      },
      activateIframeFallback: usePlayerStore.getState().activateIframeFallback,
      setPlaybackError: usePlayerStore.getState().setPlaybackError,
    });
    expect(usePlayerStore.getState().playbackMode).toBe("youtube_iframe");
    expect(usePlayerStore.getState().playbackError).toBeNull();
  });

  it("retries online stream once without probing or iframe fallback when an offline-cached file fails while online", async () => {
    usePlayerStore.getState().playTrack(youtubeTrack);

    let probeCalls = 0;
    let fallbackToOnlineCalls = 0;
    let iframeCalls = 0;
    let errorMessage: string | null = null;

    await resolveAudioErrorFallback(youtubeTrack, {
      probeStream: async () => {
        probeCalls += 1;
        return {
          available: false,
          status: 503,
          code: STREAM_UNAVAILABLE,
          message: "Should not probe",
        };
      },
      activateIframeFallback: () => {
        iframeCalls += 1;
      },
      setPlaybackError: (msg) => {
        errorMessage = msg;
      },
      isOfflineMode: false,
      isOfflineSrc: true,
      fallbackToOnlineStream: () => {
        fallbackToOnlineCalls += 1;
      },
    });

    expect(fallbackToOnlineCalls).toBe(1);
    expect(probeCalls).toBe(0);
    expect(iframeCalls).toBe(0);
    expect(errorMessage).toBeNull();

    // When actually offline, surfaces offline error without calling online fallback
    await resolveAudioErrorFallback(youtubeTrack, {
      probeStream: async () => {
        probeCalls += 1;
        return { available: false, status: 0, code: "NETWORK_ERROR", message: "offline" };
      },
      activateIframeFallback: () => {
        iframeCalls += 1;
      },
      setPlaybackError: (msg) => {
        errorMessage = msg;
      },
      isOfflineMode: true,
      isOfflineSrc: true,
      fallbackToOnlineStream: () => {
        fallbackToOnlineCalls += 1;
      },
    });

    expect(fallbackToOnlineCalls).toBe(1);
    expect(probeCalls).toBe(0);
    expect(errorMessage).toContain("offline");
  });
});

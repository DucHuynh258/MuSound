import { STREAM_UNAVAILABLE } from "@musound/shared";
import type { StreamProbeResult } from "./api";
import { type PlayableTrack, isLocalTrack } from "./localLibrary";

export interface AudioFallbackDeps {
  probeStream: (trackId: string) => Promise<StreamProbeResult>;
  activateIframeFallback: (reason?: string) => void;
  setPlaybackError: (message: string | null) => void;
  isOfflineMode?: boolean;
  isOfflineSrc?: boolean;
  fallbackToOnlineStream?: () => void;
}

const DEFAULT_FALLBACK_REASON =
  "Luồng trực tiếp tạm thời gián đoạn, đang phát qua trình phát dự phòng YouTube.";
const DEFAULT_AUDIO_ERROR = "Không thể phát tệp âm thanh này. Vui lòng thử lại.";
const LOCAL_AUDIO_ERROR =
  "Không thể phát tệp nhạc trên máy. Vui lòng kiểm tra tệp còn tồn tại.";
const OFFLINE_AUDIO_ERROR =
  "Không thể phát tệp âm thanh offline. Vui lòng kiểm tra kết nối hoặc tải lại bài hát.";

/**
 * Inspects an HTML5 <audio> error for the active track and switches YouTube tracks
 * to the YouTube IFrame fallback when stream probing reports STREAM_UNAVAILABLE (503),
 * a 5xx server failure, or a network error.
 */
export async function resolveAudioErrorFallback(
  track: PlayableTrack,
  deps: AudioFallbackDeps
): Promise<void> {
  if (isLocalTrack(track)) {
    deps.setPlaybackError(LOCAL_AUDIO_ERROR);
    return;
  }

  if (deps.isOfflineMode) {
    deps.setPlaybackError(OFFLINE_AUDIO_ERROR);
    return;
  }

  if (deps.isOfflineSrc) {
    if (deps.fallbackToOnlineStream) {
      deps.fallbackToOnlineStream();
      return;
    }
    deps.setPlaybackError(OFFLINE_AUDIO_ERROR);
    return;
  }

  if (track.sourceType === "youtube" && track.sourceId) {
    try {
      const probe = await deps.probeStream(track.id);
      if (
        probe.code === STREAM_UNAVAILABLE ||
        probe.status === 0 ||
        probe.status >= 500 ||
        probe.code === "NETWORK_ERROR"
      ) {
        deps.activateIframeFallback(probe.message || DEFAULT_FALLBACK_REASON);
        return;
      }
    } catch {
      deps.activateIframeFallback(DEFAULT_FALLBACK_REASON);
      return;
    }
  }

  deps.setPlaybackError(DEFAULT_AUDIO_ERROR);
}

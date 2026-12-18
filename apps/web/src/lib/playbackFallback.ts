import { STREAM_UNAVAILABLE, type Track } from "@musound/shared";
import type { StreamProbeResult } from "./api";

export interface AudioFallbackDeps {
  probeStream: (trackId: string) => Promise<StreamProbeResult>;
  activateIframeFallback: (reason?: string) => void;
  setPlaybackError: (message: string | null) => void;
}

const DEFAULT_FALLBACK_REASON =
  "Luồng trực tiếp tạm thời gián đoạn, đang phát qua trình phát dự phòng YouTube.";
const DEFAULT_AUDIO_ERROR = "Không thể phát tệp âm thanh này. Vui lòng thử lại.";

/**
 * Inspects an HTML5 <audio> error for the active track and switches YouTube tracks
 * to the YouTube IFrame fallback when stream probing reports STREAM_UNAVAILABLE (503),
 * a 5xx server failure, or a network error.
 */
export async function resolveAudioErrorFallback(
  track: Track,
  deps: AudioFallbackDeps
): Promise<void> {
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

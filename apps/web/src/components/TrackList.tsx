"use client";

import type { Track } from "@musound/shared";
import {
  AlertCircle,
  Check,
  Disc3,
  ListEnd,
  ListPlus,
  Pause,
  Play,
  RefreshCw,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatDuration, formatFileSize } from "../lib/format";
import { usePlayerStore } from "../store/playerStore";
import { useTracksStore } from "../store/tracksStore";
import { LikeButton } from "./LikeButton";
import { OfflineDownloadButton } from "./OfflineDownloadButton";
import { PlaylistPickerButton } from "./PlaylistPickerButton";

export function TrackList() {
  const { tracks, loading, error, loadTracks } = useTracksStore();
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playNow = usePlayerStore((state) => state.playNow);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const playNext = usePlayerStore((state) => state.playNext);
  const enqueue = usePlayerStore((state) => state.enqueue);

  const [queuedFeedback, setQueuedFeedback] = useState<{
    trackId: string;
    kind: "next" | "end";
  } | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  function flashQueuedFeedback(trackId: string, kind: "next" | "end") {
    setQueuedFeedback({ trackId, kind });
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = setTimeout(() => {
      setQueuedFeedback(null);
    }, 1500);
  }

  function handleTrackAction(track: Track) {
    if (currentTrack?.id === track.id) {
      togglePlayPause();
    } else {
      playNow(track, tracks);
    }
  }

  return (
    <section
      aria-label="Kho nhạc đã tải lên và đã lưu đệm"
      className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)]"
    >
      <div className="flex items-center justify-between border-b border-[var(--separator)] px-5 py-4">
        <div>
          <h2 className="text-[17px] font-semibold text-[var(--label)]">
            Kho nhạc đã tải lên &amp; đã lưu đệm
          </h2>
          <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
            {tracks.length > 0
              ? `${tracks.length} bài hát sẵn sàng phát trực tiếp`
              : "Nhạc bạn đã tải lên và bài hát YouTube đã lưu đệm sẽ hiển thị tại đây"}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadTracks()}
          disabled={loading}
          aria-label="Làm mới danh sách bài hát"
          className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:opacity-50 min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
        </button>
      </div>

      {error ? (
        <div className="p-5">
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-[14px]"
            style={{
              backgroundColor: "var(--danger-bg)",
              borderColor: "var(--danger-border)",
              color: "var(--danger-text)",
            }}
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadTracks()}
              className="min-h-[44px] shrink-0 rounded-lg px-3 text-[13px] font-semibold underline underline-offset-4 min-[900px]:min-h-[36px]"
            >
              Thử lại
            </button>
          </div>
        </div>
      ) : loading && tracks.length === 0 ? (
        <div className="flex items-center gap-3 px-5 py-8 text-[14px] text-[var(--label-2)]">
          <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Đang tải danh sách bài hát...</span>
        </div>
      ) : tracks.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-[15px] font-medium text-[var(--label)]">Chưa có bài hát nào trong kho lưu trữ</p>
          <p className="mt-1 text-[14px] text-[var(--label-2)]">
            Tải lên tệp .mp3, .m4a, .flac hoặc .wav ở phía trên, hoặc phát bài hát trên YouTube để
            tự động lưu đệm.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--separator)]">
          {tracks.map((track) => {
            const isCurrent = currentTrack?.id === track.id;
            const isRowPlaying = isCurrent && isPlaying;
            const sizeLabel = formatFileSize(track.fileSizeBytes);
            const durationLabel = track.durationSec > 0 ? formatDuration(track.durationSec) : null;
            const nextAdded =
              queuedFeedback?.trackId === track.id && queuedFeedback.kind === "next";
            const endAdded =
              queuedFeedback?.trackId === track.id && queuedFeedback.kind === "end";

            return (
              <li
                key={track.id}
                className="flex items-center justify-between gap-2 px-4 py-3 transition-colors hover:bg-[var(--fill-subtle)] sm:px-5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleTrackAction(track)}
                    aria-label={isRowPlaying ? `Tạm dừng ${track.title}` : `Phát ${track.title}`}
                    className="flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full border border-[var(--separator)] bg-[var(--bg-grouped)] text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)] min-[900px]:h-9 min-[900px]:w-9 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                  >
                    {isRowPlaying ? (
                      <Pause className="h-4 w-4 fill-current text-[var(--accent-text)]" aria-hidden="true" />
                    ) : (
                      <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p
                        className="truncate text-[15px] font-semibold"
                        style={{ color: isCurrent ? "var(--accent-text)" : "var(--label)" }}
                      >
                        {track.title}
                      </p>
                      {isCurrent ? (
                        <span className="shrink-0 rounded-md bg-[var(--fill-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                          {isRowPlaying ? "Đang phát" : "Tạm dừng"}
                        </span>
                      ) : null}
                    </div>
                    <p className="truncate text-[13px] text-[var(--label-2)]">
                      {track.artist}
                      {sizeLabel ? ` · ${sizeLabel}` : ""}
                      {track.sourceType === "upload" ? " · Tải lên" : " · YouTube"}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <LikeButton track={track} variant="row" />
                  <PlaylistPickerButton trackTitle={track.title} trackId={track.id} />
                  <OfflineDownloadButton track={track} />

                  <button
                    type="button"
                    onClick={() => {
                      playNext(track);
                      flashQueuedFeedback(track.id, "next");
                    }}
                    title="Phát tiếp theo"
                    aria-label={`Phát tiếp theo ${track.title}`}
                    className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                    style={{ color: nextAdded ? "var(--accent-text)" : undefined }}
                  >
                    {nextAdded ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ListPlus className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      enqueue(track);
                      flashQueuedFeedback(track.id, "end");
                    }}
                    title="Thêm vào hàng đợi"
                    aria-label={`Thêm ${track.title} vào hàng đợi`}
                    className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]"
                    style={{ color: endAdded ? "var(--accent-text)" : undefined }}
                  >
                    {endAdded ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ListEnd className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>

                  {durationLabel ? (
                    <span className="ml-1 hidden w-11 text-right text-[13px] tabular-nums text-[var(--label-2)] sm:inline-block">
                      {durationLabel}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

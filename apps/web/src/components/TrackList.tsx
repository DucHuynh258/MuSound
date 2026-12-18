"use client";

import type { Track } from "@musound/shared";
import { AlertCircle, Disc3, Pause, Play, RefreshCw } from "lucide-react";
import { formatDuration, formatFileSize } from "../lib/format";
import { usePlayerStore } from "../store/playerStore";
import { useTracksStore } from "../store/tracksStore";

export function TrackList() {
  const { tracks, loading, error, loadTracks } = useTracksStore();
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playTrack = usePlayerStore((state) => state.playTrack);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);

  function handleTrackAction(track: Track) {
    if (currentTrack?.id === track.id) {
      togglePlayPause();
    } else {
      playTrack(track);
    }
  }

  return (
    <section
      aria-label="Bài hát của bạn"
      className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)]"
    >
      <div className="flex items-center justify-between border-b border-[var(--separator)] px-5 py-4">
        <div>
          <h2 className="text-[17px] font-semibold text-[var(--label)]">Bài hát cá nhân</h2>
          <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
            {tracks.length > 0
              ? `${tracks.length} bài hát sẵn sàng phát trực tiếp`
              : "Các tệp âm thanh bạn đã tải lên sẽ hiển thị tại đây"}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadTracks()}
          disabled={loading}
          aria-label="Làm mới danh sách bài hát"
          className="flex h-11 w-11 items-center justify-center rounded-xl text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:opacity-50 min-[900px]:h-8 min-[900px]:w-8"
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
              className="min-h-[36px] shrink-0 rounded-lg px-3 text-[13px] font-semibold underline underline-offset-4"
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
          <p className="text-[15px] font-medium text-[var(--label)]">Chưa có bài hát cá nhân nào</p>
          <p className="mt-1 text-[14px] text-[var(--label-2)]">
            Chọn một tệp .mp3, .m4a, .flac hoặc .wav ở phía trên để tải lên và phát ngay.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--separator)]">
          {tracks.map((track) => {
            const isCurrent = currentTrack?.id === track.id;
            const isRowPlaying = isCurrent && isPlaying;
            const sizeLabel = formatFileSize(track.fileSizeBytes);
            const durationLabel = track.durationSec > 0 ? formatDuration(track.durationSec) : null;

            return (
              <li
                key={track.id}
                className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--fill-subtle)] sm:px-5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleTrackAction(track)}
                    aria-label={isRowPlaying ? `Tạm dừng ${track.title}` : `Phát ${track.title}`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--separator)] bg-[var(--bg-grouped)] text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)] min-[900px]:h-9 min-[900px]:w-9"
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

                {durationLabel ? (
                  <span className="shrink-0 text-[13px] tabular-nums text-[var(--label-2)]">
                    {durationLabel}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

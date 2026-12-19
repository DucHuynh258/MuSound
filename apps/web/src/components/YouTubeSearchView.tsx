"use client";

import {
  type SearchCandidate,
  extractYouTubePlaylistId,
  extractYouTubeVideoId,
} from "@musound/shared";
import { AlertCircle, Disc3, Link2, ListPlus, Pause, Play, Search, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { formatDuration } from "../lib/format";
import { usePlayerStore } from "../store/playerStore";
import { useSearchStore } from "../store/searchStore";
import { ImportYouTubePlaylistDialog } from "./ImportYouTubePlaylistDialog";
import { PlaylistPickerButton } from "./PlaylistPickerButton";

function CandidateThumbnail({ url, title }: { url: string | null; title: string }) {
  const [failed, setFailed] = useState(false);

  if (!url || failed) {
    return (
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)]">
        <Disc3 className="h-5 w-5 text-[var(--label-2)]" aria-hidden="true" />
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={`Ảnh bìa ${title}`}
      onError={() => setFailed(true)}
      className="h-12 w-12 shrink-0 rounded-xl border border-[var(--separator)] object-cover"
    />
  );
}

interface YouTubeSearchViewProps {
  onOpenPlaylist?: (playlistId: string) => void;
}

export function YouTubeSearchView({ onOpenPlaylist }: YouTubeSearchViewProps = {}) {
  const {
    query,
    candidates,
    cached,
    hasSearched,
    searching,
    resolvingUrl,
    resolvingSourceId,
    error,
    setQuery,
    search,
    resolveUrl,
    clearError,
  } = useSearchStore();

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playTrack = usePlayerStore((state) => state.playTrack);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);

  const [showImportDialog, setShowImportDialog] = useState(false);

  const detectedVideoId = extractYouTubeVideoId(query);
  const detectedPlaylistId = extractYouTubePlaylistId(query);
  const isPlaylistOnlyUrl = Boolean(detectedPlaylistId && !detectedVideoId);
  const isSubmitting = searching || resolvingUrl;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearError();

    const trimmed = query.trim();
    if (!trimmed) {
      await search(query);
      return;
    }

    if (extractYouTubeVideoId(trimmed)) {
      try {
        const track = await resolveUrl(trimmed, null);
        playTrack(track);
      } catch {
        // Error state is managed by searchStore
      }
      return;
    }

    if (extractYouTubePlaylistId(trimmed)) {
      setShowImportDialog(true);
      return;
    }

    await search(trimmed);
  }

  async function handlePlayCandidate(candidate: SearchCandidate) {
    if (
      currentTrack?.sourceType === "youtube" &&
      currentTrack.sourceId === candidate.sourceId
    ) {
      togglePlayPause();
      return;
    }

    try {
      const track = await resolveUrl(candidate.webpageUrl, candidate.sourceId);
      playTrack(track);
    } catch {
      // Error state is managed by searchStore
    }
  }

  return (
    <section aria-label="Tìm kiếm và mở link YouTube" className="space-y-6">
      <header>
        <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)]">Tìm kiếm</h1>
        <p className="mt-1 text-[14px] text-[var(--label-2)]">
          Tìm bài hát trên YouTube hoặc dán đường dẫn YouTube trực tiếp để phát ngay.
        </p>
      </header>

      <div className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-4 sm:p-5">
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--label-2)]"
              aria-hidden="true"
            />
            <input
              id="musound-search-input"
              data-search-input="true"
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (error) {
                  clearError();
                }
              }}
              placeholder="Nhập tên bài hát, nghệ sĩ hoặc dán link YouTube..."
              aria-label="Tìm bài hát hoặc dán đường dẫn YouTube"
              disabled={isSubmitting}
              className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] pl-10 pr-12 text-[16px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[40px] min-[900px]:text-[15px]"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  clearError();
                }}
                aria-label="Xóa từ khóa tìm kiếm"
                className="absolute right-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] min-[900px]:right-1 min-[900px]:h-9 min-[900px]:w-9"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-semibold text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60 min-[900px]:min-h-[40px]"
            style={{ backgroundColor: "var(--accent-fill)" }}
          >
            {isSubmitting ? (
              <>
                <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>{detectedVideoId ? "Đang mở link..." : "Đang tìm..."}</span>
              </>
            ) : detectedVideoId ? (
              <>
                <Link2 className="h-4 w-4" aria-hidden="true" />
                <span>Phát từ link</span>
              </>
            ) : isPlaylistOnlyUrl ? (
              <>
                <ListPlus className="h-4 w-4" aria-hidden="true" />
                <span>Nhập playlist</span>
              </>
            ) : (
              <>
                <Search className="h-4 w-4" aria-hidden="true" />
                <span>Tìm bài hát</span>
              </>
            )}
          </button>
        </form>

        {detectedVideoId ? (
          <p className="mt-2.5 flex items-center gap-1.5 text-[13px] text-[var(--label-2)]">
            <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
            <span>Đã nhận diện đường dẫn YouTube — bấm &ldquo;Phát từ link&rdquo; để nghe ngay.</span>
          </p>
        ) : null}

        {detectedPlaylistId ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-[13px] text-[var(--label)]">
              <ListPlus
                className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
                aria-hidden="true"
              />
              <span>
                Phát hiện đường dẫn playlist YouTube — bạn có thể nhập cả danh sách vào thư viện.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowImportDialog(true)}
              className="flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--fill-subtle)] px-3 text-[13px] font-semibold text-[var(--accent-text)] transition-opacity hover:opacity-85 min-[900px]:min-h-[32px]"
            >
              <span>Nhập playlist</span>
            </button>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="mt-3 flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-[14px]"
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
              onClick={() => void search(query)}
              className="min-h-[44px] shrink-0 rounded-lg px-3 text-[13px] font-semibold underline underline-offset-4 min-[900px]:min-h-[36px]"
            >
              Thử lại
            </button>
          </div>
        ) : null}
      </div>

      <section
        aria-label="Kết quả tìm kiếm"
        className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--separator)] px-5 py-4">
          <div>
            <h2 className="text-[17px] font-semibold text-[var(--label)]">Kết quả YouTube</h2>
            <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
              {searching
                ? "Đang tìm kiếm trên YouTube..."
                : hasSearched
                  ? `${candidates.length} bài hát${cached ? " · Lấy từ bộ nhớ đệm" : ""}`
                  : "Kết quả tìm kiếm sẽ hiển thị tại đây"}
            </p>
          </div>
        </div>

        {searching && candidates.length === 0 ? (
          <div className="flex items-center gap-3 px-5 py-8 text-[14px] text-[var(--label-2)]">
            <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Đang tìm bài hát phù hợp...</span>
          </div>
        ) : !hasSearched ? (
          <div className="px-5 py-8 text-center">
            <p className="text-[15px] font-medium text-[var(--label)]">
              Khám phá và nghe nhạc không quảng cáo
            </p>
            <p className="mt-1 text-[14px] text-[var(--label-2)]">
              Nhập tên bài hát, nghệ sĩ hoặc dán link YouTube / YouTube Music ở thanh tìm kiếm phía trên.
            </p>
          </div>
        ) : candidates.length === 0 ? (
          <div className="px-5 py-8 text-center">
            <p className="text-[15px] font-medium text-[var(--label)]">
              Không tìm thấy bài hát phù hợp
            </p>
            <p className="mt-1 text-[14px] text-[var(--label-2)]">
              Hãy thử từ khóa khác hoặc dán trực tiếp đường dẫn YouTube của bài hát.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--separator)]">
            {candidates.map((candidate) => {
              const isCurrent =
                currentTrack?.sourceType === "youtube" &&
                currentTrack.sourceId === candidate.sourceId;
              const isRowPlaying = isCurrent && isPlaying;
              const isResolving = resolvingSourceId === candidate.sourceId;
              const durationLabel =
                candidate.durationSec > 0 ? formatDuration(candidate.durationSec) : null;

              return (
                <li
                  key={candidate.sourceId}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--fill-subtle)] sm:px-5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <CandidateThumbnail url={candidate.thumbnailUrl} title={candidate.title} />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p
                          className="truncate text-[15px] font-semibold"
                          style={{ color: isCurrent ? "var(--accent-text)" : "var(--label)" }}
                        >
                          {candidate.title}
                        </p>
                        {isCurrent ? (
                          <span className="shrink-0 rounded-md bg-[var(--fill-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                            {isRowPlaying ? "Đang phát" : "Tạm dừng"}
                          </span>
                        ) : null}
                      </div>
                      <p className="truncate text-[13px] text-[var(--label-2)]">
                        {candidate.artist}
                        {durationLabel ? ` · ${durationLabel}` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <PlaylistPickerButton
                      trackTitle={candidate.title}
                      resolveTrack={() => resolveUrl(candidate.webpageUrl, candidate.sourceId)}
                      disabled={Boolean(resolvingSourceId)}
                    />

                    <button
                      type="button"
                      onClick={() => void handlePlayCandidate(candidate)}
                      disabled={Boolean(resolvingSourceId)}
                      aria-label={
                        isRowPlaying ? `Tạm dừng ${candidate.title}` : `Phát ${candidate.title}`
                      }
                      className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3 text-[13px] font-semibold text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)] disabled:opacity-60 min-[900px]:min-h-[34px] min-[900px]:min-w-[34px]"
                    >
                      {isResolving ? (
                        <>
                          <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          <span className="hidden sm:inline">Đang mở...</span>
                        </>
                      ) : isRowPlaying ? (
                        <>
                          <Pause
                            className="h-4 w-4 fill-current text-[var(--accent-text)]"
                            aria-hidden="true"
                          />
                          <span className="hidden sm:inline">Tạm dừng</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                          <span className="hidden sm:inline">Phát</span>
                        </>
                      )}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ImportYouTubePlaylistDialog
        open={showImportDialog}
        onClose={() => setShowImportDialog(false)}
        initialUrl={query.trim()}
        onOpenPlaylist={onOpenPlaylist}
      />
    </section>
  );
}

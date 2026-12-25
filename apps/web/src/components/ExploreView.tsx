"use client";

import type {
  ExploreRegion,
  ExternalCollectionKind,
  MoodGenreItem,
  SearchCandidate,
} from "@musound/shared";
import { AlertCircle, Disc3, LayoutGrid, RefreshCw, Search, WifiOff, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDialogA11y } from "../hooks/useDialogA11y";
import { primeAudioPlayback } from "../lib/audioGestureUnlock";
import { useExploreStore } from "../store/exploreStore";
import { usePlayerStore } from "../store/playerStore";
import { usePreferencesStore } from "../store/preferencesStore";
import { useSearchStore } from "../store/searchStore";
import { useToastStore } from "../store/toastStore";
import { HorizontalShelf, ShelfCard, ShelfSkeletonRow } from "./HorizontalShelf";
import { MobileAccountButton } from "./MobileAccountButton";
import { Portal } from "./Portal";

const REGION_OPTIONS: readonly { code: ExploreRegion; label: string }[] = [
  { code: "VN", label: "Việt Nam (VN)" },
  { code: "US", label: "US-UK (US)" },
  { code: "KR", label: "Hàn Quốc (KR)" },
  { code: "JP", label: "Nhật Bản (JP)" },
  { code: "GB", label: "Anh Quốc (GB)" },
];

const MAX_QUICK_CHIPS = 8;

interface ExploreViewProps {
  initial: string;
  isOfflineMode?: boolean;
  onOpenAccount: () => void;
  onOpenCollection: (collection: { kind: ExternalCollectionKind; id: string; title?: string }) => void;
}

export function ExploreView({
  initial,
  isOfflineMode = false,
  onOpenAccount,
  onOpenCollection,
}: ExploreViewProps) {
  const exploreRegion = usePreferencesStore((state) => state.exploreRegion);
  const setExploreRegion = usePreferencesStore((state) => state.setExploreRegion);

  const overviewByRegion = useExploreStore((state) => state.overviewByRegion);
  const loadingOverview = useExploreStore((state) => state.loadingOverview);
  const overviewError = useExploreStore((state) => state.overviewError);
  const moodByKey = useExploreStore((state) => state.moodByKey);
  const selectedMoodParams = useExploreStore((state) => state.selectedMoodParams);
  const loadingMood = useExploreStore((state) => state.loadingMood);
  const moodError = useExploreStore((state) => state.moodError);
  const loadOverview = useExploreStore((state) => state.loadOverview);
  const loadMood = useExploreStore((state) => state.loadMood);
  const setSelectedMoodParams = useExploreStore((state) => state.setSelectedMoodParams);

  const resolveCandidate = useSearchStore((state) => state.resolveCandidate);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playNow = usePlayerStore((state) => state.playNow);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const startRadio = usePlayerStore((state) => state.startRadio);
  const showToast = useToastStore((state) => state.showToast);

  const [allMoodsOpen, setAllMoodsOpen] = useState(false);
  const [moodSearchQuery, setMoodSearchQuery] = useState("");
  const [pendingTrackId, setPendingTrackId] = useState<string | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y({
    open: allMoodsOpen,
    onClose: () => setAllMoodsOpen(false),
    containerRef: modalRef,
  });

  useEffect(() => {
    if (isOfflineMode) {
      return;
    }
    void loadOverview(exploreRegion);
  }, [exploreRegion, isOfflineMode, loadOverview]);

  useEffect(() => {
    if (isOfflineMode || !selectedMoodParams) {
      return;
    }
    void loadMood(selectedMoodParams, exploreRegion);
  }, [exploreRegion, isOfflineMode, selectedMoodParams, loadMood]);

  const overview = overviewByRegion[exploreRegion];
  const allMoods = overview?.moods ?? [];
  const quickMoods = useMemo(() => allMoods.slice(0, MAX_QUICK_CHIPS), [allMoods]);

  const activeMoodData = selectedMoodParams
    ? moodByKey[`${exploreRegion}:${selectedMoodParams}`]
    : undefined;
  const activeMoodItem = selectedMoodParams
    ? allMoods.find((item) => item.params === selectedMoodParams)
    : undefined;

  const filteredMoods = useMemo(() => {
    const q = moodSearchQuery.trim().toLowerCase();
    if (!q) {
      return allMoods;
    }
    return allMoods.filter((item) => item.title.toLowerCase().includes(q));
  }, [allMoods, moodSearchQuery]);

  const moodItems = useMemo(
    () => filteredMoods.filter((item) => item.section === "mood"),
    [filteredMoods]
  );
  const genreItems = useMemo(
    () => filteredMoods.filter((item) => item.section === "genre"),
    [filteredMoods]
  );

  function handleSelectMood(item: MoodGenreItem | null) {
    if (!item || selectedMoodParams === item.params) {
      setSelectedMoodParams(null);
      return;
    }
    setSelectedMoodParams(item.params);
    setAllMoodsOpen(false);
    setMoodSearchQuery("");
  }

  async function handlePlayTrack(candidate: SearchCandidate) {
    if (currentTrack?.sourceType === "youtube" && currentTrack.sourceId === candidate.sourceId) {
      togglePlayPause();
      return;
    }
    primeAudioPlayback({ forceWhenPaused: true });
    setPendingTrackId(candidate.sourceId);
    try {
      const track = await resolveCandidate(candidate);
      playNow(track);
    } catch {
      showToast("Không thể phát bài hát này lúc này", { tone: "error" });
    } finally {
      setPendingTrackId((prev) => (prev === candidate.sourceId ? null : prev));
    }
  }

  async function handleStartRadio(candidate: SearchCandidate) {
    primeAudioPlayback({ forceWhenPaused: true });
    setPendingTrackId(candidate.sourceId);
    try {
      const track = await resolveCandidate(candidate);
      startRadio(track);
      showToast(`Đã tạo Radio theo ${track.title}`, { tone: "success" });
    } catch {
      showToast("Không thể tạo Radio từ bài hát này", { tone: "error" });
    } finally {
      setPendingTrackId((prev) => (prev === candidate.sourceId ? null : prev));
    }
  }

  if (isOfflineMode) {
    return (
      <section aria-label="Khám phá" className="space-y-6">
        <header className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)]">Khám phá</h1>
            <p className="mt-1 text-[14px] text-[var(--label-2)]">
              Cần kết nối mạng để duyệt bảng xếp hạng và tâm trạng từ YouTube Music.
            </p>
          </div>
          <MobileAccountButton initial={initial} onClick={onOpenAccount} />
        </header>
        <div className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-8 text-center">
          <WifiOff className="mx-auto h-8 w-8 text-[var(--label-2)]" aria-hidden="true" />
          <p className="mt-3 text-[15px] font-semibold text-[var(--label)]">
            Đang ở chế độ Offline
          </p>
          <p className="mt-1 text-[13px] text-[var(--label-2)]">
            Hãy chuyển sang Thư viện để nghe các bài hát đã tải về hoặc nhạc trên máy.
          </p>
        </div>
      </section>
    );
  }

  const shelves = selectedMoodParams ? activeMoodData?.shelves ?? [] : overview?.shelves ?? [];
  const isLoadingShelves = selectedMoodParams
    ? loadingMood && !activeMoodData
    : loadingOverview && !overview;
  const activeError = selectedMoodParams ? moodError : overviewError;

  return (
    <div className="min-w-0 space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)] min-[900px]:text-[32px]">
              Khám phá
            </h1>
            <p className="mt-1 text-[14px] text-[var(--label-2)]">
              Bảng xếp hạng, tâm trạng, thể loại và album nổi bật từ YouTube Music.
            </p>
          </div>
          <MobileAccountButton initial={initial} onClick={onOpenAccount} />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <label htmlFor="explore-region-select" className="sr-only">
            Chọn khu vực khám phá
          </label>
          <select
            id="explore-region-select"
            value={exploreRegion}
            onChange={(event) => {
              const nextRegion = event.target.value as ExploreRegion;
              setExploreRegion(nextRegion);
            }}
            className="min-h-[44px] cursor-pointer rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] px-3 text-[13px] font-semibold text-[var(--label)] min-[900px]:min-h-[36px]"
          >
            {REGION_OPTIONS.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={loadingOverview || loadingMood}
            onClick={() => {
              if (selectedMoodParams) {
                void loadMood(selectedMoodParams, exploreRegion, { force: true });
              } else {
                void loadOverview(exploreRegion, { force: true });
              }
            }}
            aria-label="Làm mới nội dung Khám phá"
            className="apple-press flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:opacity-50 min-[900px]:h-9 min-[900px]:w-9 min-[900px]:min-h-[36px] min-[900px]:min-w-[36px]"
          >
            <RefreshCw
              className={`h-4 w-4 ${loadingOverview || loadingMood ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </header>

      {/* Mood & Genre chip bar */}
      <div
        role="group"
        aria-label="Tâm trạng và thể loại"
        className="flex min-w-0 items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <button
          type="button"
          onClick={() => handleSelectMood(null)}
          aria-pressed={!selectedMoodParams}
          className="apple-press min-h-[44px] shrink-0 cursor-pointer rounded-full border px-4 text-[13px] font-semibold transition-colors min-[900px]:min-h-[34px]"
          style={{
            backgroundColor: !selectedMoodParams ? "var(--accent-fill)" : "var(--bg-cell)",
            borderColor: !selectedMoodParams ? "transparent" : "var(--separator)",
            color: !selectedMoodParams ? "#ffffff" : "var(--label)",
          }}
        >
          Tất cả
        </button>

        {quickMoods.map((mood) => {
          const isActive = selectedMoodParams === mood.params;
          return (
            <button
              key={mood.id}
              type="button"
              onClick={() => handleSelectMood(mood)}
              aria-pressed={isActive}
              className="apple-press min-h-[44px] shrink-0 cursor-pointer rounded-full border px-4 text-[13px] font-semibold transition-colors min-[900px]:min-h-[34px]"
              style={{
                backgroundColor: isActive ? "var(--accent-fill)" : "var(--bg-cell)",
                borderColor: isActive ? "transparent" : "var(--separator)",
                color: isActive ? "#ffffff" : "var(--label)",
              }}
            >
              {mood.title}
            </button>
          );
        })}

        {allMoods.length > MAX_QUICK_CHIPS ? (
          <button
            type="button"
            onClick={() => setAllMoodsOpen(true)}
            className="apple-press inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--separator)] bg-[var(--fill-subtle)] px-4 text-[13px] font-semibold text-[var(--accent-text)] hover:opacity-85 min-[900px]:min-h-[34px]"
          >
            <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tất cả {allMoods.length} thể loại</span>
          </button>
        ) : null}
      </div>

      {selectedMoodParams && activeMoodItem ? (
        <div className="flex items-center gap-2">
          <p className="text-[14px] text-[var(--label-2)]">
            Đang lọc theo:{" "}
            <span className="font-semibold text-[var(--label)]">
              {activeMoodData?.title || activeMoodItem.title}
            </span>
          </p>
          <button
            type="button"
            onClick={() => setSelectedMoodParams(null)}
            className="apple-press inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg px-2 text-[12px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Bỏ lọc</span>
          </button>
        </div>
      ) : null}

      {activeError && shelves.length === 0 ? (
        <div
          role="alert"
          className="flex flex-col items-start justify-between gap-3 rounded-2xl border px-5 py-4 sm:flex-row sm:items-center"
          style={{
            backgroundColor: "var(--danger-bg)",
            borderColor: "var(--danger-border)",
            color: "var(--danger-text)",
          }}
        >
          <div className="flex items-center gap-2 text-[14px]">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{activeError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (selectedMoodParams) {
                void loadMood(selectedMoodParams, exploreRegion, { force: true });
              } else {
                void loadOverview(exploreRegion, { force: true });
              }
            }}
            className="apple-press min-h-[44px] shrink-0 rounded-xl bg-[var(--bg-cell)] px-4 text-[13px] font-semibold text-[var(--label)] min-[900px]:min-h-[34px]"
          >
            Thử lại
          </button>
        </div>
      ) : isLoadingShelves ? (
        <div className="space-y-8" aria-busy="true">
          <div className="space-y-3">
            <div className="h-6 w-48 rounded-lg bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
            <ShelfSkeletonRow count={6} />
          </div>
          <div className="space-y-3">
            <div className="h-6 w-40 rounded-lg bg-[var(--fill-subtle)] animate-pulse motion-reduce:animate-none" />
            <ShelfSkeletonRow count={6} />
          </div>
        </div>
      ) : shelves.length === 0 ? (
        <div className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] px-6 py-10 text-center">
          <Disc3 className="mx-auto h-7 w-7 text-[var(--label-2)]" aria-hidden="true" />
          <p className="mt-3 text-[15px] font-semibold text-[var(--label)]">
            Chưa có nội dung để hiển thị
          </p>
          <p className="mt-1 text-[13px] text-[var(--label-2)]">
            Hãy thử chọn khu vực khác hoặc bấm Làm mới.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {shelves.map((shelf) => (
            <HorizontalShelf
              key={shelf.id}
              id={shelf.id}
              title={shelf.title}
              subtitle={shelf.subtitle}
            >
              {shelf.items.map((item) => {
                if (item.kind === "collection") {
                  const col = item.collection;
                  return (
                    <ShelfCard
                      key={`col-${col.kind}-${col.id}`}
                      artwork={
                        col.thumbnailUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={col.thumbnailUrl}
                            alt={`Ảnh bìa ${col.title}`}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[var(--label-2)]">
                            <Disc3 className="h-10 w-10" aria-hidden="true" />
                          </div>
                        )
                      }
                      title={col.title}
                      subtitle={col.subtitle}
                      cardAriaLabel={`Mở ${col.kind === "album" ? "album" : "playlist"} ${col.title}`}
                      onCardClick={() =>
                        onOpenCollection({ kind: col.kind, id: col.id, title: col.title })
                      }
                    />
                  );
                }

                const track = item.track;
                const isCurrent =
                  currentTrack?.sourceType === "youtube" &&
                  currentTrack.sourceId === track.sourceId;
                const isItemPlaying = isCurrent && isPlaying;
                const isLoadingPlay = pendingTrackId === track.sourceId;
                return (
                  <ShelfCard
                    key={`tr-${track.sourceId}`}
                    artwork={
                      track.thumbnailUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={track.thumbnailUrl}
                          alt={`Ảnh bìa ${track.title}`}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[var(--label-2)]">
                          <Disc3 className="h-10 w-10" aria-hidden="true" />
                        </div>
                      )
                    }
                    title={track.title}
                    subtitle={track.artist}
                    isCurrent={isCurrent}
                    isPlaying={isItemPlaying}
                    isLoadingPlay={isLoadingPlay}
                    cardAriaLabel={
                      isItemPlaying ? `Tạm dừng ${track.title}` : `Phát ${track.title}`
                    }
                    onCardClick={() => void handlePlayTrack(track)}
                    onStartRadio={() => void handleStartRadio(track)}
                  />
                );
              })}
            </HorizontalShelf>
          ))}
        </div>
      )}

      {/* Searchable 37 Moods & Genres Modal */}
      {allMoodsOpen ? (
        <Portal>
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <div
              ref={modalRef}
              role="dialog"
              aria-modal="true"
              aria-label={`Tất cả ${allMoods.length} tâm trạng và thể loại`}
              className="apple-glass flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-[var(--separator)] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[var(--separator)] px-5 py-4">
                <h2 className="text-[18px] font-bold text-[var(--label)]">
                  Tất cả {allMoods.length} tâm trạng &amp; thể loại
                </h2>
                <button
                  type="button"
                  onClick={() => setAllMoodsOpen(false)}
                  aria-label="Đóng danh sách thể loại"
                  className="apple-press flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="border-b border-[var(--separator)] px-5 py-3">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--label-2)]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={moodSearchQuery}
                    onChange={(event) => setMoodSearchQuery(event.target.value)}
                    placeholder="Tìm nhanh tâm trạng hoặc thể loại..."
                    className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] pl-9 pr-3 text-[14px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[38px]"
                  />
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
                {moodItems.length > 0 ? (
                  <section aria-label="Tâm trạng và khoảnh khắc" className="space-y-2.5">
                    <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[var(--label-2)]">
                      Tâm trạng &amp; khoảnh khắc
                    </h3>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {moodItems.map((item) => {
                        const isActive = selectedMoodParams === item.params;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleSelectMood(item)}
                            className="apple-press flex min-h-[44px] cursor-pointer items-center truncate rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] px-3 text-left text-[13px] font-semibold text-[var(--label)] hover:bg-[var(--fill-subtle)]"
                            style={{
                              borderLeftWidth: item.color ? 4 : undefined,
                              borderLeftColor: item.color ?? undefined,
                              backgroundColor: isActive ? "var(--fill-subtle)" : undefined,
                              color: isActive ? "var(--accent-text)" : undefined,
                            }}
                          >
                            <span className="truncate">{item.title}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                {genreItems.length > 0 ? (
                  <section aria-label="Thể loại" className="space-y-2.5">
                    <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[var(--label-2)]">
                      Thể loại
                    </h3>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {genreItems.map((item) => {
                        const isActive = selectedMoodParams === item.params;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleSelectMood(item)}
                            className="apple-press flex min-h-[44px] cursor-pointer items-center truncate rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] px-3 text-left text-[13px] font-semibold text-[var(--label)] hover:bg-[var(--fill-subtle)]"
                            style={{
                              borderLeftWidth: item.color ? 4 : undefined,
                              borderLeftColor: item.color ?? undefined,
                              backgroundColor: isActive ? "var(--fill-subtle)" : undefined,
                              color: isActive ? "var(--accent-text)" : undefined,
                            }}
                          >
                            <span className="truncate">{item.title}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                {moodItems.length === 0 && genreItems.length === 0 ? (
                  <p className="py-6 text-center text-[14px] text-[var(--label-2)]">
                    Không tìm thấy danh mục phù hợp.
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        </Portal>
      ) : null}
    </div>
  );
}

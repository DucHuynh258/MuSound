"use client";

import {
  type ArtistCandidate,
  type ExploreRegion,
  MAX_TASTE_ARTISTS,
  MAX_TASTE_GENRES,
  type MoodGenreItem,
  type TasteArtist,
  type TasteGenre,
} from "@musound/shared";
import {
  ArrowLeft,
  Check,
  Disc3,
  Globe,
  Loader2,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { useDialogA11y } from "../hooks/useDialogA11y";
import { fetchOnboardingSuggestions, searchOnboardingArtists } from "../lib/api";
import { ONBOARDING_REGION_OPTIONS } from "../lib/onboarding";
import { useExploreStore } from "../store/exploreStore";
import { usePreferencesStore } from "../store/preferencesStore";
import { useToastStore } from "../store/toastStore";
import { Portal } from "./Portal";

export interface OnboardingWizardProps {
  open: boolean;
  mode: "initial" | "edit";
  onClose: () => void;
}

function ArtistAvatar({
  name,
  thumbnailUrl,
  size = "md",
}: {
  name: string;
  thumbnailUrl?: string | null;
  size?: "sm" | "md";
}) {
  const [failed, setFailed] = useState(false);
  const initial = name.trim().charAt(0).toUpperCase() || "A";
  const dims = size === "sm" ? "h-6 w-6 text-[11px]" : "h-12 w-12 text-[17px]";

  useEffect(() => {
    setFailed(false);
  }, [thumbnailUrl]);

  if (thumbnailUrl && !failed) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={thumbnailUrl}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
        className={`${dims} shrink-0 rounded-full bg-[var(--fill-subtle)] object-cover`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${dims} flex shrink-0 items-center justify-center rounded-full bg-[var(--fill-subtle)] font-semibold text-[var(--label-2)]`}
    >
      {initial}
    </span>
  );
}

export function OnboardingWizard({ open, mode, onClose }: OnboardingWizardProps) {
  const exploreRegion = usePreferencesStore((state) => state.exploreRegion);
  const savedArtists = usePreferencesStore((state) => state.tasteArtists);
  const savedGenres = usePreferencesStore((state) => state.tasteGenres);
  const saveOnboardingTaste = usePreferencesStore((state) => state.saveOnboardingTaste);
  const skipOnboardingFlow = usePreferencesStore((state) => state.skipOnboardingFlow);
  const loadHomeAlbums = useExploreStore((state) => state.loadHomeAlbums);
  const showToast = useToastStore((state) => state.showToast);

  const presence = useAnimatedPresence(open, { durationMs: 280 });
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);

  const [step, setStep] = useState<1 | 2>(1);
  const [region, setRegion] = useState<ExploreRegion>(exploreRegion);
  const [selectedGenres, setSelectedGenres] = useState<TasteGenre[]>([]);
  const [selectedArtists, setSelectedArtists] = useState<TasteArtist[]>([]);

  const [genres, setGenres] = useState<MoodGenreItem[]>([]);
  const [loadingGenres, setLoadingGenres] = useState(false);
  const [genresError, setGenresError] = useState<string | null>(null);

  const [suggestedArtists, setSuggestedArtists] = useState<ArtistCandidate[]>([]);
  const [loadingArtists, setLoadingArtists] = useState(false);
  const [artistsError, setArtistsError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ArtistCandidate[]>([]);
  const [searchingArtists, setSearchingArtists] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [skipping, setSkipping] = useState(false);

  const genresReqSeqRef = useRef(0);
  const artistsReqSeqRef = useRef(0);
  const searchReqSeqRef = useRef(0);

  useDialogA11y({
    open,
    onClose,
    containerRef,
    canEscape: mode === "edit" && !submitting && !skipping,
  });

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setStep(1);
      setRegion(exploreRegion);
      setSelectedGenres(mode === "edit" ? [...savedGenres] : []);
      setSelectedArtists(mode === "edit" ? [...savedArtists] : []);
      setSearchQuery("");
      setSearchResults([]);
      setGenresError(null);
      setArtistsError(null);
    }
    wasOpenRef.current = open;
  }, [open, mode, exploreRegion, savedGenres, savedArtists]);

  const loadGenresForRegion = useCallback(async (targetRegion: ExploreRegion) => {
    const seq = ++genresReqSeqRef.current;
    setLoadingGenres(true);
    setGenresError(null);
    try {
      const data = await fetchOnboardingSuggestions({ region: targetRegion });
      if (seq !== genresReqSeqRef.current) {
        return;
      }
      setGenres(data.genres);
      if (data.artists.length > 0) {
        setSuggestedArtists(data.artists);
      }
    } catch (error) {
      if (seq !== genresReqSeqRef.current) {
        return;
      }
      setGenresError(
        error instanceof Error ? error.message : "Không thể tải danh sách thể loại lúc này."
      );
    } finally {
      if (seq === genresReqSeqRef.current) {
        setLoadingGenres(false);
      }
    }
  }, []);

  const loadArtistsForSelection = useCallback(
    async (targetRegion: ExploreRegion, targetGenres: readonly TasteGenre[]) => {
      const seq = ++artistsReqSeqRef.current;
      setLoadingArtists(true);
      setArtistsError(null);
      try {
        const data = await fetchOnboardingSuggestions({
          region: targetRegion,
          genres: targetGenres.slice(0, 2).map((g) => g.params),
        });
        if (seq !== artistsReqSeqRef.current) {
          return;
        }
        setSuggestedArtists(data.artists);
        if (data.genres.length > 0) {
          setGenres((prev) => (prev.length > 0 ? prev : data.genres));
        }
      } catch (error) {
        if (seq !== artistsReqSeqRef.current) {
          return;
        }
        setArtistsError(
          error instanceof Error ? error.message : "Không thể tải gợi ý nghệ sĩ lúc này."
        );
      } finally {
        if (seq === artistsReqSeqRef.current) {
          setLoadingArtists(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!open || step !== 1) {
      return;
    }
    void loadGenresForRegion(region);
  }, [open, step, region, loadGenresForRegion]);

  useEffect(() => {
    if (!open || step !== 2) {
      return;
    }
    void loadArtistsForSelection(region, selectedGenres);
  }, [open, step, region, selectedGenres, loadArtistsForSelection]);

  useEffect(() => {
    if (!open || step !== 2) {
      return;
    }
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      searchReqSeqRef.current += 1;
      setSearchResults([]);
      setSearchingArtists(false);
      return;
    }

    const seq = ++searchReqSeqRef.current;
    setSearchingArtists(true);
    const timer = window.setTimeout(() => {
      void searchOnboardingArtists(trimmed, region)
        .then((res) => {
          if (seq !== searchReqSeqRef.current) {
            return;
          }
          setSearchResults(res.artists);
        })
        .catch(() => {
          if (seq !== searchReqSeqRef.current) {
            return;
          }
          setSearchResults([]);
        })
        .finally(() => {
          if (seq === searchReqSeqRef.current) {
            setSearchingArtists(false);
          }
        });
    }, 300);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, step, searchQuery, region]);

  function handleSelectRegion(code: ExploreRegion) {
    if (code === region) {
      return;
    }
    setRegion(code);
  }

  function handleToggleGenre(item: MoodGenreItem) {
    const exists = selectedGenres.some((g) => g.params === item.params || g.id === item.id);
    if (!exists && selectedGenres.length >= MAX_TASTE_GENRES) {
      showToast(`Bạn có thể chọn tối đa ${MAX_TASTE_GENRES} thể loại.`, { tone: "default" });
      return;
    }
    setSelectedGenres((prev) => {
      const alreadySelected = prev.some((g) => g.params === item.params || g.id === item.id);
      if (alreadySelected) {
        return prev.filter((g) => g.params !== item.params && g.id !== item.id);
      }
      if (prev.length >= MAX_TASTE_GENRES) {
        return prev;
      }
      return [...prev, { id: item.id, title: item.title, params: item.params }];
    });
  }

  function handleToggleArtist(candidate: ArtistCandidate) {
    const key = candidate.id.toLowerCase();
    const exists = selectedArtists.some((a) => a.id.toLowerCase() === key);
    if (!exists && selectedArtists.length >= MAX_TASTE_ARTISTS) {
      showToast(`Bạn có thể chọn tối đa ${MAX_TASTE_ARTISTS} nghệ sĩ.`, { tone: "default" });
      return;
    }
    setSelectedArtists((prev) => {
      const alreadySelected = prev.some((a) => a.id.toLowerCase() === key);
      if (alreadySelected) {
        return prev.filter((a) => a.id.toLowerCase() !== key);
      }
      if (prev.length >= MAX_TASTE_ARTISTS) {
        return prev;
      }
      return [
        ...prev,
        {
          id: candidate.id,
          name: candidate.name,
          thumbnailUrl: candidate.thumbnailUrl ?? null,
        },
      ];
    });
  }

  function handleRemoveArtist(artistId: string) {
    setSelectedArtists((prev) => prev.filter((a) => a.id !== artistId));
  }

  async function handleSkip() {
    if (skipping || submitting) {
      return;
    }
    setSkipping(true);
    try {
      await skipOnboardingFlow();
      onClose();
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Không thể bỏ qua lúc này. Vui lòng thử lại.",
        { tone: "error" }
      );
    } finally {
      setSkipping(false);
    }
  }

  async function handleSave() {
    if (submitting || skipping) {
      return;
    }
    if (selectedArtists.length === 0 && selectedGenres.length === 0) {
      showToast("Vui lòng chọn ít nhất 1 nghệ sĩ hoặc 1 thể loại.", { tone: "error" });
      return;
    }
    setSubmitting(true);
    try {
      await saveOnboardingTaste({
        exploreRegion: region,
        tasteArtists: selectedArtists,
        tasteGenres: selectedGenres,
      });
      void loadHomeAlbums({ force: true });
      showToast("Đã lưu gu âm nhạc của bạn", { tone: "success" });
      onClose();
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Không thể lưu gu âm nhạc. Vui lòng thử lại.",
        { tone: "error" }
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (!presence.shouldRender) {
    return null;
  }

  const modalState = presence.isVisible ? "open" : "closed";
  const canSubmit = selectedArtists.length >= 1 || selectedGenres.length >= 1;
  const trimmedSearch = searchQuery.trim();
  const visibleArtists = trimmedSearch ? searchResults : suggestedArtists;
  const recommendedCountMet = selectedArtists.length >= 3;

  return (
    <Portal>
      <div
        data-state={modalState}
        className="apple-modal-backdrop fixed inset-0 z-50 flex items-stretch justify-center bg-black/45 min-[900px]:items-center min-[900px]:p-6"
      >
        <div
          ref={containerRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="onboarding-wizard-title"
          data-state={modalState}
          tabIndex={-1}
          className="apple-glass-floating apple-modal-rise flex h-dvh w-full flex-col overflow-hidden min-[900px]:h-auto min-[900px]:max-h-[88dvh] min-[900px]:max-w-3xl min-[900px]:rounded-3xl"
        >
          {/* Sticky header */}
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--separator)] px-5 py-4 min-[900px]:px-6">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{`Bước ${step}/2`}</span>
              </div>
              <h2
                id="onboarding-wizard-title"
                className="mt-0.5 truncate text-[21px] font-bold tracking-tight text-[var(--label)] min-[900px]:text-[24px]"
              >
                {step === 1 ? "Bạn thích nghe nhạc gì?" : "Chọn nghệ sĩ bạn yêu thích"}
              </h2>
            </div>

            {mode === "edit" ? (
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="apple-press inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full bg-[var(--fill-subtle)] px-3.5 text-[14px] font-semibold text-[var(--label)] hover:opacity-85 disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                <span>Đóng</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSkip()}
                disabled={skipping || submitting}
                className="apple-press inline-flex min-h-[44px] shrink-0 items-center rounded-full px-3.5 text-[14px] font-semibold text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)] disabled:opacity-50"
              >
                {skipping ? "Đang bỏ qua..." : "Bỏ qua"}
              </button>
            )}
          </header>

          {/* Scrollable step content */}
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 min-[900px]:px-6">
            {step === 1 ? (
              <div key="step-1" className="apple-panel-swap space-y-6">
                <section aria-label="Khu vực nghe chính">
                  <div className="mb-3 flex items-center gap-2">
                    <Globe className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                    <h3 className="text-[15px] font-semibold text-[var(--label)]">
                      Khu vực nghe chính
                    </h3>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {ONBOARDING_REGION_OPTIONS.map((option) => {
                      const active = region === option.code;
                      return (
                        <button
                          key={option.code}
                          type="button"
                          onClick={() => handleSelectRegion(option.code)}
                          aria-pressed={active}
                          className={`apple-press min-h-[44px] rounded-full border px-4 text-[14px] font-semibold ${
                            active
                              ? "border-transparent text-white"
                              : "border-[var(--separator)] bg-[var(--bg-cell)] text-[var(--label)] hover:bg-[var(--fill-subtle)]"
                          }`}
                          style={active ? { backgroundColor: "var(--accent-fill)" } : undefined}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section aria-label="Thể loại và tâm trạng">
                  <div className="mb-3 flex items-baseline justify-between gap-2">
                    <h3 className="text-[15px] font-semibold text-[var(--label)]">
                      Thể loại &amp; tâm trạng
                    </h3>
                    <span className="text-[13px] font-medium text-[var(--label-2)]">
                      {`Đã chọn ${selectedGenres.length}/${MAX_TASTE_GENRES}`}
                    </span>
                  </div>

                  {loadingGenres && genres.length === 0 ? (
                    <div className="flex flex-wrap gap-2" aria-busy="true">
                      {Array.from({ length: 12 }).map((_, idx) => (
                        <div
                          key={idx}
                          className="h-[44px] w-28 animate-pulse rounded-full bg-[var(--fill-subtle)]"
                        />
                      ))}
                    </div>
                  ) : genresError && genres.length === 0 ? (
                    <div className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-4 text-center">
                      <p className="text-[14px] text-[var(--label-2)]">{genresError}</p>
                      <button
                        type="button"
                        onClick={() => void loadGenresForRegion(region)}
                        className="apple-press mt-3 inline-flex min-h-[44px] items-center rounded-xl bg-[var(--fill-subtle)] px-4 text-[14px] font-semibold text-[var(--accent-text)]"
                      >
                        Thử lại
                      </button>
                    </div>
                  ) : genres.length === 0 ? (
                    <p className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-4 text-[14px] text-[var(--label-2)]">
                      Chưa tải được danh mục thể loại cho khu vực này. Bạn vẫn có thể tiếp tục sang
                      bước chọn nghệ sĩ.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {genres.map((item) => {
                        const selected = selectedGenres.some(
                          (g) => g.params === item.params || g.id === item.id
                        );
                        return (
                          <button
                            key={`${item.id}-${item.params}`}
                            type="button"
                            onClick={() => handleToggleGenre(item)}
                            aria-pressed={selected}
                            className={`apple-press inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-4 text-[14px] font-medium ${
                              selected
                                ? "border-transparent text-white"
                                : "border-[var(--separator)] bg-[var(--bg-cell)] text-[var(--label)] hover:bg-[var(--fill-subtle)]"
                            }`}
                            style={selected ? { backgroundColor: "var(--accent-fill)" } : undefined}
                          >
                            {selected ? (
                              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            ) : null}
                            <span>{item.title}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            ) : (
              <div key="step-2" className="apple-panel-swap space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p
                    className={`text-[13px] font-medium ${
                      recommendedCountMet ? "text-[var(--accent-text)]" : "text-[var(--label-2)]"
                    }`}
                  >
                    {recommendedCountMet
                      ? `Tuyệt vời! Bạn đã chọn ${selectedArtists.length}/${MAX_TASTE_ARTISTS} nghệ sĩ.`
                      : `Khuyến khích chọn ít nhất 3 nghệ sĩ (${selectedArtists.length}/${MAX_TASTE_ARTISTS}).`}
                  </p>
                  <span className="text-[12px] text-[var(--label-2)]">
                    Có thể hoàn tất ngay khi có ≥ 1 nghệ sĩ hoặc ≥ 1 thể loại
                  </span>
                </div>

                {/* Selected artist chips */}
                {selectedArtists.length > 0 ? (
                  <div className="flex flex-wrap gap-2" aria-label="Nghệ sĩ đã chọn">
                    {selectedArtists.map((artist) => (
                      <button
                        key={artist.id}
                        type="button"
                        onClick={() => handleRemoveArtist(artist.id)}
                        className="apple-press inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--separator)] bg-[var(--bg-cell)] pl-2 pr-3 text-[13px] font-semibold text-[var(--label)] hover:bg-[var(--fill-subtle)]"
                        aria-label={`Bỏ chọn ${artist.name}`}
                      >
                        <ArtistAvatar
                          name={artist.name}
                          thumbnailUrl={artist.thumbnailUrl}
                          size="sm"
                        />
                        <span className="max-w-[160px] truncate">{artist.name}</span>
                        <X className="h-3.5 w-3.5 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                ) : null}

                {/* Debounced artist search */}
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--label-2)]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm nghệ sĩ yêu thích trên YouTube Music..."
                    aria-label="Tìm nghệ sĩ"
                    className="min-h-[44px] w-full rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] pl-10 pr-10 text-[15px] text-[var(--label)] placeholder:text-[var(--label-2)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  {searchingArtists ? (
                    <Loader2
                      className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[var(--label-2)]"
                      aria-hidden="true"
                    />
                  ) : searchQuery ? (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="Xóa từ khóa tìm kiếm"
                      className="apple-press absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-[var(--label-2)] hover:bg-[var(--fill-subtle)]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>

                {/* Artist results / suggestions grid */}
                <div>
                  <h3 className="mb-3 text-[14px] font-semibold text-[var(--label-2)]">
                    {trimmedSearch ? `Kết quả cho "${trimmedSearch}"` : "Gợi ý theo khu vực & thể loại"}
                  </h3>

                  {trimmedSearch && searchingArtists && visibleArtists.length === 0 ? (
                    <div className="flex items-center justify-center py-8 text-[14px] text-[var(--label-2)]">
                      <Disc3 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Đang tìm nghệ sĩ...</span>
                    </div>
                  ) : !trimmedSearch && loadingArtists && visibleArtists.length === 0 ? (
                    <div
                      className="grid grid-cols-2 gap-2.5 min-[640px]:grid-cols-3 min-[900px]:grid-cols-4"
                      aria-busy="true"
                    >
                      {Array.from({ length: 8 }).map((_, idx) => (
                        <div
                          key={idx}
                          className="h-28 animate-pulse rounded-2xl bg-[var(--fill-subtle)]"
                        />
                      ))}
                    </div>
                  ) : !trimmedSearch && artistsError && visibleArtists.length === 0 ? (
                    <div className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-4 text-center">
                      <p className="text-[14px] text-[var(--label-2)]">{artistsError}</p>
                      <button
                        type="button"
                        onClick={() => void loadArtistsForSelection(region, selectedGenres)}
                        className="apple-press mt-3 inline-flex min-h-[44px] items-center rounded-xl bg-[var(--fill-subtle)] px-4 text-[14px] font-semibold text-[var(--accent-text)]"
                      >
                        Thử lại
                      </button>
                    </div>
                  ) : visibleArtists.length === 0 ? (
                    <p className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-4 text-center text-[14px] text-[var(--label-2)]">
                      {trimmedSearch
                        ? "Không tìm thấy nghệ sĩ phù hợp. Thử từ khóa khác nhé."
                        : "Chưa có gợi ý nghệ sĩ. Bạn có thể tìm trực tiếp ở ô phía trên."}
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5 min-[640px]:grid-cols-3 min-[900px]:grid-cols-4">
                      {visibleArtists.map((artist) => {
                        const isSelected = selectedArtists.some(
                          (item) => item.id.toLowerCase() === artist.id.toLowerCase()
                        );
                        return (
                          <button
                            key={artist.id}
                            type="button"
                            onClick={() => handleToggleArtist(artist)}
                            aria-pressed={isSelected}
                            className={`apple-press relative flex min-h-[112px] flex-col items-center justify-center gap-2 rounded-2xl border p-3 text-center ${
                              isSelected
                                ? "border-[var(--accent)] bg-[var(--fill-subtle)]"
                                : "border-[var(--separator)] bg-[var(--bg-cell)] hover:bg-[var(--fill-subtle)]"
                            }`}
                          >
                            {isSelected ? (
                              <span
                                className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full text-white"
                                style={{ backgroundColor: "var(--accent-fill)" }}
                                aria-hidden="true"
                              >
                                <Check className="h-3 w-3" />
                              </span>
                            ) : null}
                            <ArtistAvatar name={artist.name} thumbnailUrl={artist.thumbnailUrl} />
                            <div className="w-full min-w-0">
                              <p className="truncate text-[13px] font-semibold text-[var(--label)]">
                                {artist.name}
                              </p>
                              {artist.subtitle ? (
                                <p className="truncate text-[11px] text-[var(--label-2)]">
                                  {artist.subtitle}
                                </p>
                              ) : null}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Sticky footer */}
          <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--separator)] px-5 py-4 min-[900px]:px-6">
            {step === 1 ? (
              <>
                <span className="text-[13px] text-[var(--label-2)]">
                  {selectedGenres.length > 0
                    ? `Đã chọn ${selectedGenres.length} thể loại`
                    : "Có thể chọn thể loại hoặc sang chọn nghệ sĩ"}
                </span>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="apple-press inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl px-5 text-[15px] font-semibold text-white hover:opacity-95"
                  style={{ backgroundColor: "var(--accent-fill)" }}
                >
                  Tiếp tục
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  disabled={submitting || skipping}
                  className="apple-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--fill-subtle)] px-4 text-[14px] font-semibold text-[var(--label)] hover:opacity-85 disabled:opacity-50"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Quay lại</span>
                </button>

                <div className="flex items-center gap-2">
                  {mode === "initial" ? (
                    <button
                      type="button"
                      onClick={() => void handleSkip()}
                      disabled={skipping || submitting}
                      className="apple-press inline-flex min-h-[44px] items-center rounded-xl px-3.5 text-[14px] font-semibold text-[var(--label-2)] hover:bg-[var(--fill-subtle)] disabled:opacity-50"
                    >
                      Bỏ qua
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={!canSubmit || submitting || skipping}
                    className="apple-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-semibold text-white hover:opacity-95 disabled:opacity-50"
                    style={{ backgroundColor: "var(--accent-fill)" }}
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Đang lưu...</span>
                      </>
                    ) : (
                      <span>{mode === "edit" ? "Lưu thay đổi" : "Hoàn tất"}</span>
                    )}
                  </button>
                </div>
              </>
            )}
          </footer>
        </div>
      </div>
    </Portal>
  );
}

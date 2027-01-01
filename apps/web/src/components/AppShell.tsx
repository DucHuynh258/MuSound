"use client";

import type { ExternalCollectionKind } from "@musound/shared";
import {
  ArrowLeft,
  Compass,
  Disc3,
  Download,
  HardDrive,
  Heart,
  Home,
  ListMusic,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  WifiOff,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { useAppVisibility } from "../hooks/useAppVisibility";
import { useIsDesktopViewport } from "../hooks/useDialogA11y";
import { usePlayerShortcuts } from "../hooks/usePlayerShortcuts";
import { useTrackAmbientTint } from "../hooks/useTrackAmbientTint";
import { desktopBridge } from "../lib/desktopBridge";
import { clearHomeRecommendationsCache } from "../lib/homeRecommendations";
import { formatExploreRegionLabel, shouldShowOnboardingWizard } from "../lib/onboarding";
import { useAuthStore } from "../store/authStore";
import { useDesktopUpdateStore } from "../store/desktopUpdateStore";
import { useExploreStore } from "../store/exploreStore";
import { useLibraryStore } from "../store/libraryStore";
import { useLocalLibraryStore } from "../store/localLibraryStore";
import { useLyricsStore } from "../store/lyricsStore";
import { useOfflineStore } from "../store/offlineStore";
import { usePlayerStore } from "../store/playerStore";
import { usePlaylistsStore } from "../store/playlistsStore";
import { usePreferencesStore } from "../store/preferencesStore";
import { useSearchStore } from "../store/searchStore";
import { useSleepTimerStore } from "../store/sleepTimerStore";
import { useTracksStore } from "../store/tracksStore";
import { AudioController } from "./AudioController";
import { CreatePlaylistForm } from "./CreatePlaylistForm";
import { DesktopUpdateBanner } from "./DesktopUpdateBanner";
import { ExploreView } from "./ExploreView";
import { ExternalCollectionDetailView } from "./ExternalCollectionDetailView";
import { HomeView } from "./HomeView";
import { type LibrarySectionFilter, LibraryView } from "./LibraryView";
import { LyricsDrawer } from "./LyricsDrawer";
import { MobileBottomDock, type MobileDockTab } from "./MobileBottomDock";
import { MobilePlayerSheet } from "./MobilePlayerSheet";
import { NowPlayingBar } from "./NowPlayingBar";
import { NowPlayingOverlay } from "./NowPlayingOverlay";
import { OnboardingWizard } from "./OnboardingWizard";
import { PlaylistArtwork } from "./PlaylistArtwork";
import { PlaylistDetailView } from "./PlaylistDetailView";
import { QueueDrawer } from "./QueueDrawer";
import { SleepTimerPanel } from "./SleepTimerPanel";
import { ToastViewport } from "./ToastViewport";
import { YouTubeSearchView } from "./YouTubeSearchView";

type ActiveTab = "home" | "explore" | "search" | "library" | "account";

interface SelectedCollection {
  kind: ExternalCollectionKind;
  id: string;
  title?: string;
}

const primaryNav = [
  { id: "home" as const, label: "Trang chủ", icon: Home },
  { id: "explore" as const, label: "Khám phá", icon: Compass },
  { id: "search" as const, label: "Tìm kiếm", icon: Search },
];

const libraryNav: {
  id: "library";
  section: LibrarySectionFilter;
  label: string;
  icon: typeof Heart;
}[] = [
    { id: "library", section: "likes", label: "Yêu thích", icon: Heart },
    { id: "library", section: "history", label: "Nghe gần đây", icon: Disc3 },
    { id: "library", section: "playlists", label: "Playlist của tôi", icon: ListMusic },
  ];

function subscribeDesktopListener(setup: () => Promise<() => void>): () => void {
  let disposed = false;
  let unlisten: (() => void) | null = null;
  void setup().then((fn) => {
    if (disposed) {
      fn();
    } else {
      unlisten = fn;
    }
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

export function AppShell() {
  const router = useRouter();
  const { user, status, hydrated, isOfflineMode, hydrate, retryOnline, logout } = useAuthStore();
  const { loadTracks, reset: resetTracks } = useTracksStore();
  const playlists = usePlaylistsStore((state) => state.playlists);
  const playlistsLoaded = usePlaylistsStore((state) => state.loaded);
  const selectedPlaylistId = usePlaylistsStore((state) => state.selectedPlaylistId);
  const setSelectedPlaylistId = usePlaylistsStore((state) => state.setSelectedPlaylistId);
  const loadPlaylists = usePlaylistsStore((state) => state.loadPlaylists);
  const resetPlaylists = usePlaylistsStore((state) => state.reset);
  const {
    likedTracks,
    historyTracks,
    likesLoaded,
    historyLoaded,
    loadLikes,
    loadHistory,
    reset: resetLibrary,
  } = useLibraryStore();
  const loadLocalLibrary = useLocalLibraryStore((state) => state.loadLibrary);
  const loadOfflineCache = useOfflineStore((state) => state.loadOfflineCache);
  const subscribeDownloadProgress = useOfflineStore((state) => state.subscribeDownloadProgress);
  const desktopVersion = useDesktopUpdateStore((state) => state.currentVersion);
  const desktopUpdateStatus = useDesktopUpdateStore((state) => state.status);
  const desktopAvailableUpdate = useDesktopUpdateStore((state) => state.availableUpdate);
  const desktopUpdateProgress = useDesktopUpdateStore((state) => state.progress);
  const desktopUpdateError = useDesktopUpdateStore((state) => state.error);
  const loadDesktopAppInfo = useDesktopUpdateStore((state) => state.loadAppInfo);
  const checkForDesktopUpdate = useDesktopUpdateStore((state) => state.checkForUpdate);
  const installDesktopUpdate = useDesktopUpdateStore((state) => state.installUpdate);
  const subscribeUpdateProgress = useDesktopUpdateStore((state) => state.subscribeProgress);
  const resetLyrics = useLyricsStore((state) => state.reset);
  const resetPlayer = usePlayerStore((state) => state.reset);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const loadPreferences = usePreferencesStore((state) => state.loadPreferences);
  const resetPreferences = usePreferencesStore((state) => state.reset);
  const prefsHydrated = usePreferencesStore((state) => state.hydrated);
  const exploreRegion = usePreferencesStore((state) => state.exploreRegion);
  const onboardingStatus = usePreferencesStore((state) => state.onboardingStatus);
  const tasteArtists = usePreferencesStore((state) => state.tasteArtists);
  const tasteGenres = usePreferencesStore((state) => state.tasteGenres);
  const resetExplore = useExploreStore((state) => state.reset);
  const resetSearch = useSearchStore((state) => state.reset);
  const [isDesktop, setIsDesktop] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("home");
  const [previousTabBeforeAccount, setPreviousTabBeforeAccount] =
    useState<Exclude<ActiveTab, "account">>("home");
  const [selectedCollection, setSelectedCollection] = useState<SelectedCollection | null>(null);
  const [librarySection, setLibrarySection] = useState<LibrarySectionFilter>("all");
  const [showSidebarCreatePlaylist, setShowSidebarCreatePlaylist] = useState(false);
  const [manualWizardMode, setManualWizardMode] = useState<"initial" | "edit" | null>(null);
  const [skippedBannerDismissed, setSkippedBannerDismissed] = useState(false);
  const sidebarCreatePresence = useAnimatedPresence(showSidebarCreatePlaylist, { durationMs: 260 });
  const [loggingOut, setLoggingOut] = useState(false);
  const offlineInitializedRef = useRef(false);
  const ambientTint = useTrackAmbientTint(currentTrack, "tint");
  const isDesktopViewport = useIsDesktopViewport();
  useAppVisibility();

  usePlayerShortcuts({
    onRequestSearchTab: () => {
      if (!isOfflineMode) {
        setActiveTab("search");
      }
    },
  });

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    const desktop = desktopBridge.isDesktop();
    setIsDesktop(desktop);
    if (!desktop) {
      return;
    }
    void loadLocalLibrary();
    void loadOfflineCache();
    void loadDesktopAppInfo();

    const unsubDownload = subscribeDesktopListener(subscribeDownloadProgress);
    const unsubUpdate = subscribeDesktopListener(subscribeUpdateProgress);
    const updateCheckTimer = setTimeout(() => {
      void checkForDesktopUpdate({ silent: true });
    }, 2500);

    return () => {
      clearTimeout(updateCheckTimer);
      unsubDownload();
      unsubUpdate();
    };
  }, [
    loadLocalLibrary,
    loadOfflineCache,
    loadDesktopAppInfo,
    subscribeDownloadProgress,
    subscribeUpdateProgress,
    checkForDesktopUpdate,
  ]);

  useEffect(() => {
    if (isOfflineMode && !user && !offlineInitializedRef.current) {
      offlineInitializedRef.current = true;
      setSelectedPlaylistId(null);
      setActiveTab("library");
      setLibrarySection("offline");
    } else if (!isOfflineMode) {
      offlineInitializedRef.current = false;
    }
  }, [isOfflineMode, user, setSelectedPlaylistId]);

  useEffect(() => {
    if (!desktopBridge.isDesktop()) {
      return;
    }
    return subscribeDesktopListener(() =>
      desktopBridge.onTrayAction((action) => {
        const player = usePlayerStore.getState();
        if (action === "toggle-play") {
          player.togglePlayPause();
        } else if (action === "next") {
          player.nextTrack();
        } else if (action === "prev") {
          player.prevTrack();
        }
      })
    );
  }, []);

  useEffect(() => {
    void desktopBridge.syncTrayState({
      title: currentTrack?.title ?? null,
      artist: currentTrack?.artist ?? null,
      isPlaying,
    });
  }, [currentTrack?.id, currentTrack?.title, currentTrack?.artist, isPlaying]);

  useEffect(() => {
    if (hydrated && status === "unauthenticated" && !isOfflineMode) {
      router.replace("/login");
    }
  }, [hydrated, status, isOfflineMode, router]);

  useEffect(() => {
    if (hydrated && status === "authenticated" && user) {
      void loadPreferences();
      void loadTracks();
      void loadPlaylists();
      void loadLikes();
      void loadHistory();
    }
  }, [hydrated, status, user, loadPreferences, loadTracks, loadPlaylists, loadLikes, loadHistory]);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      resetPlayer();
      useSleepTimerStore.getState().reset();
      resetLyrics();
      resetSearch();
      resetTracks();
      resetPlaylists();
      resetLibrary();
      resetExplore();
      resetPreferences();
      clearHomeRecommendationsCache();
      setSelectedCollection(null);
      setManualWizardMode(null);
      setSkippedBannerDismissed(false);
      await logout();
      router.replace("/login");
    } finally {
      setLoggingOut(false);
    }
  }

  function handleOpenAccount() {
    if (activeTab !== "account") {
      setPreviousTabBeforeAccount(activeTab);
    }
    setSelectedCollection(null);
    setActiveTab("account");
  }

  function handleNavigateTab(nextTab: Exclude<ActiveTab, "account">) {
    setSelectedCollection(null);
    if (nextTab === "library") {
      setSelectedPlaylistId(null);
    }
    setActiveTab(nextTab);
  }

  if (!hydrated || status === "idle" || status === "loading") {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[var(--bg-grouped)] px-4">
        <div className="flex flex-col items-center gap-3 text-center">
          <div
            className="flex h-11 w-11 items-center justify-center rounded-2xl text-white"
            style={{ backgroundColor: "var(--accent)" }}
          >
            <Disc3 className="h-5 w-5 animate-spin" aria-hidden="true" />
          </div>
          <p className="text-[15px] text-[var(--label-2)]">Đang đăng nhập...</p>
        </div>
      </main>
    );
  }

  if (!user && !isOfflineMode) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[var(--bg-grouped)] px-4">
        <div className="w-full max-w-sm rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-6 text-center">
          <h1 className="text-[20px] font-bold text-[var(--label)]">Phiên đã kết thúc</h1>
          <p className="mt-2 text-[14px] text-[var(--label-2)]">
            Vui lòng đăng nhập để truy cập thư viện nhạc cá nhân của bạn.
          </p>
          <Link
            href="/login"
            className="apple-press mt-5 flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 text-[15px] font-semibold text-white hover:opacity-95"
            style={{ backgroundColor: "var(--accent-fill)" }}
          >
            Đi tới đăng nhập
          </Link>
        </div>
      </main>
    );
  }

  const displayName = user?.displayName ?? "Chế độ Offline";
  const initial = user ? user.displayName.trim().charAt(0).toUpperCase() || "U" : "O";
  const offlineActive = isOfflineMode && !user;
  const shouldAutoShowOnboarding = shouldShowOnboardingWizard({
    hydrated,
    authStatus: status,
    hasUser: Boolean(user),
    offlineActive,
    prefsHydrated,
    likesLoaded,
    historyLoaded,
    playlistsLoaded,
    onboardingStatus,
    historyCount: historyTracks.length,
    likesCount: likedTracks.length,
    playlistsCount: playlists.length,
  });
  const onboardingOpen = manualWizardMode !== null || shouldAutoShowOnboarding;
  const onboardingMode: "initial" | "edit" = manualWizardMode ?? "initial";
  const isDesktopUpdateBusy =
    desktopUpdateStatus === "checking" ||
    desktopUpdateStatus === "downloading" ||
    desktopUpdateStatus === "installing";
  const desktopUpdateStatusText =
    desktopUpdateStatus === "checking"
      ? "Đang kiểm tra bản cập nhật..."
      : desktopUpdateStatus === "up-to-date"
        ? "Bạn đang dùng phiên bản mới nhất."
        : desktopUpdateStatus === "unconfigured"
          ? "Chưa cấu hình khóa ký cập nhật."
          : desktopUpdateStatus === "installing"
            ? "Đang cài đặt và khởi động lại..."
            : desktopUpdateStatus === "downloading"
              ? desktopUpdateProgress !== null
                ? `Đang tải bản cập nhật (${desktopUpdateProgress}%)...`
                : "Đang tải bản cập nhật..."
              : desktopUpdateStatus === "error"
                ? desktopUpdateError ?? "Không thể kiểm tra bản cập nhật."
                : desktopAvailableUpdate
                  ? `Có bản cập nhật mới v${desktopAvailableUpdate.version}.`
                  : "Tự động kiểm tra bản mới từ GitHub Releases.";

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip min-[900px]:flex-row">
      {/* Sidebar Desktop (>= 900px) — Opaque surface (never overlaps scrolling content) */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-[var(--separator)] bg-[var(--bg-cell)] p-4 min-[900px]:flex">
        <div className="-mx-1 min-h-0 flex-1 space-y-6 overflow-y-auto px-1 pb-3">
          <div className="flex items-center gap-2.5 px-2 pt-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/icons/icon.svg"
              alt=""
              aria-hidden="true"
              className="h-8 w-8 shrink-0"
            />
            <span className="text-[17px] font-semibold tracking-tight text-[var(--label)]">
              MuSound
            </span>
          </div>

          <nav aria-label="Điều hướng chính" className="space-y-1">
            {primaryNav.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id && !selectedCollection;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigateTab(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className="apple-press flex min-h-[36px] w-full items-center gap-3 rounded-lg px-2.5 text-left text-[14px] hover:bg-[var(--fill-subtle)]"
                  style={{
                    backgroundColor: isActive ? "var(--fill-subtle)" : "transparent",
                    color: isActive ? "var(--accent-text)" : "var(--label)",
                    fontWeight: isActive ? 600 : 500,
                  }}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="space-y-1">
            <p className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--label-2)]">
              Thư viện
            </p>
            {libraryNav.map((item) => {
              const Icon = item.icon;
              const isActive =
                activeTab === "library" && !selectedPlaylistId && librarySection === item.section;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    setSelectedCollection(null);
                    setSelectedPlaylistId(null);
                    setActiveTab("library");
                    setLibrarySection(item.section);
                  }}
                  aria-current={isActive ? "page" : undefined}
                  className="apple-press flex min-h-[36px] w-full items-center gap-3 rounded-lg px-2.5 text-left text-[14px] hover:bg-[var(--fill-subtle)]"
                  style={{
                    backgroundColor: isActive ? "var(--fill-subtle)" : "transparent",
                    color: isActive ? "var(--accent-text)" : "var(--label)",
                    fontWeight: isActive ? 600 : 500,
                  }}
                >
                  <Icon
                    className="h-4 w-4 shrink-0"
                    style={{ color: isActive ? "var(--accent-text)" : "var(--label-2)" }}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
            {isDesktop ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPlaylistId(null);
                    setActiveTab("library");
                    setLibrarySection("offline");
                  }}
                  aria-current={
                    activeTab === "library" && !selectedPlaylistId && librarySection === "offline"
                      ? "page"
                      : undefined
                  }
                  className="apple-press flex min-h-[36px] w-full items-center gap-3 rounded-lg px-2.5 text-left text-[14px] hover:bg-[var(--fill-subtle)]"
                  style={{
                    backgroundColor:
                      activeTab === "library" && !selectedPlaylistId && librarySection === "offline"
                        ? "var(--fill-subtle)"
                        : "transparent",
                    color:
                      activeTab === "library" && !selectedPlaylistId && librarySection === "offline"
                        ? "var(--accent-text)"
                        : "var(--label)",
                    fontWeight:
                      activeTab === "library" && !selectedPlaylistId && librarySection === "offline"
                        ? 600
                        : 500,
                  }}
                >
                  <Download
                    className="h-4 w-4 shrink-0"
                    style={{
                      color:
                        activeTab === "library" && !selectedPlaylistId && librarySection === "offline"
                          ? "var(--accent-text)"
                          : "var(--label-2)",
                    }}
                    aria-hidden="true"
                  />
                  <span>Đã tải về (Offline)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPlaylistId(null);
                    setActiveTab("library");
                    setLibrarySection("local");
                  }}
                  aria-current={
                    activeTab === "library" && !selectedPlaylistId && librarySection === "local"
                      ? "page"
                      : undefined
                  }
                  className="apple-press flex min-h-[36px] w-full items-center gap-3 rounded-lg px-2.5 text-left text-[14px] hover:bg-[var(--fill-subtle)]"
                  style={{
                    backgroundColor:
                      activeTab === "library" && !selectedPlaylistId && librarySection === "local"
                        ? "var(--fill-subtle)"
                        : "transparent",
                    color:
                      activeTab === "library" && !selectedPlaylistId && librarySection === "local"
                        ? "var(--accent-text)"
                        : "var(--label)",
                    fontWeight:
                      activeTab === "library" && !selectedPlaylistId && librarySection === "local"
                        ? 600
                        : 500,
                  }}
                >
                  <HardDrive
                    className="h-4 w-4 shrink-0"
                    style={{
                      color:
                        activeTab === "library" && !selectedPlaylistId && librarySection === "local"
                          ? "var(--accent-text)"
                          : "var(--label-2)",
                    }}
                    aria-hidden="true"
                  />
                  <span>Nhạc trên máy</span>
                </button>
              </>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-2)]">
                Playlist
              </p>
              <button
                type="button"
                onClick={() => setShowSidebarCreatePlaylist((prev) => !prev)}
                aria-label="Tạo playlist mới"
                title="Tạo playlist"
                className="apple-press flex h-7 w-7 min-h-[28px] min-w-[28px] items-center justify-center rounded-md text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {sidebarCreatePresence.shouldRender ? (
              <div
                data-open={sidebarCreatePresence.isVisible ? "true" : "false"}
                aria-hidden={!sidebarCreatePresence.isVisible || undefined}
                className={`apple-collapse ${sidebarCreatePresence.isVisible ? "" : "pointer-events-none"}`}
              >
                <div className="min-h-0 overflow-hidden">
                  <div className="rounded-xl border border-[var(--separator)] bg-[var(--bg-cell)] p-2.5">
                    <CreatePlaylistForm
                      compact
                      onCreated={(created) => {
                        setShowSidebarCreatePlaylist(false);
                        setSelectedPlaylistId(created.id);
                        setActiveTab("library");
                      }}
                      onCancel={() => setShowSidebarCreatePlaylist(false)}
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {playlists.length === 0 && !showSidebarCreatePlaylist && !sidebarCreatePresence.shouldRender ? (
              <button
                type="button"
                onClick={() => setShowSidebarCreatePlaylist(true)}
                className="apple-press flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)]"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Tạo playlist đầu tiên</span>
              </button>
            ) : (
              <ul className="max-h-56 space-y-0.5 overflow-y-auto">
                {playlists.map((playlist) => {
                  const isSelected =
                    activeTab === "library" && selectedPlaylistId === playlist.id;
                  return (
                    <li key={playlist.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPlaylistId(playlist.id);
                          setActiveTab("library");
                        }}
                        aria-current={isSelected ? "page" : undefined}
                        className="apple-press flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] hover:bg-[var(--fill-subtle)]"
                        style={{
                          backgroundColor: isSelected ? "var(--fill-subtle)" : "transparent",
                          color: isSelected ? "var(--accent-text)" : "var(--label)",
                          fontWeight: isSelected ? 600 : 500,
                        }}
                      >
                        <PlaylistArtwork
                          coverUrl={playlist.coverUrl}
                          name={playlist.name}
                          sizeClass="h-6 w-6"
                          iconSizeClass="h-3.5 w-3.5"
                          roundedClass="rounded-md"
                        />
                        <span className="min-w-0 flex-1 truncate">{playlist.name}</span>
                        <span className="shrink-0 text-[11px] text-[var(--label-2)]">
                          {playlist.trackCount ?? 0}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Account footer inside Desktop Sidebar */}
        <div className="shrink-0 space-y-2 border-t border-[var(--separator)] pt-3">
          {user ? (
            <button
              type="button"
              onClick={handleOpenAccount}
              className="apple-press flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1 text-left hover:bg-[var(--fill-subtle)]"
            >
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[13px] font-semibold text-[var(--label)]"
              >
                {initial}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-semibold text-[var(--label)]">
                  {displayName}
                </p>
                <p className="truncate text-[12px] text-[var(--label-2)]">
                  {user.email}
                </p>
              </div>
            </button>
          ) : (
            <div className="flex items-center gap-2.5 px-1.5">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[13px] font-semibold text-[var(--label)]"
              >
                <WifiOff className="h-4 w-4 text-[var(--accent-text)]" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-semibold text-[var(--label)]">
                  {displayName}
                </p>
                <p className="truncate text-[12px] text-[var(--label-2)]">
                  Không kết nối máy chủ
                </p>
              </div>
            </div>
          )}

          {isDesktop ? (
            <div className="space-y-1 rounded-lg bg-[var(--fill-subtle)] px-2.5 py-2">
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--label-2)]">
                <span className="truncate font-medium">
                  {desktopVersion ? `MuSound v${desktopVersion}` : "MuSound Desktop"}
                </span>
                <button
                  type="button"
                  disabled={isDesktopUpdateBusy}
                  onClick={() => {
                    if (desktopAvailableUpdate) {
                      void installDesktopUpdate();
                    } else {
                      void checkForDesktopUpdate({ silent: false });
                    }
                  }}
                  title={desktopUpdateError ?? undefined}
                  className="apple-press shrink-0 font-semibold text-[var(--accent-text)] hover:opacity-80 disabled:opacity-60"
                >
                  {desktopUpdateStatus === "installing"
                    ? "Đang cài..."
                    : desktopUpdateStatus === "downloading"
                      ? desktopUpdateProgress !== null
                        ? `${desktopUpdateProgress}%`
                        : "Đang tải..."
                      : desktopUpdateStatus === "checking"
                        ? "Đang kiểm tra..."
                        : desktopAvailableUpdate
                          ? `Cập nhật v${desktopAvailableUpdate.version}`
                          : "Kiểm tra cập nhật"}
                </button>
              </div>
              {desktopUpdateStatus === "up-to-date" ||
              desktopUpdateStatus === "unconfigured" ||
              desktopUpdateStatus === "error" ? (
                <p className="truncate text-[11px] text-[var(--label-2)]">
                  {desktopUpdateStatus === "up-to-date"
                    ? "Đã mới nhất"
                    : desktopUpdateStatus === "unconfigured"
                      ? "Chưa cấu hình khóa ký"
                      : desktopUpdateError ?? "Lỗi kiểm tra cập nhật"}
                </p>
              ) : null}
            </div>
          ) : null}

          {user ? (
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="apple-press flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] font-medium text-[var(--accent-text)] hover:bg-[var(--fill-subtle)] disabled:opacity-60"
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void retryOnline()}
              className="apple-press flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] font-medium text-[var(--accent-text)] hover:bg-[var(--fill-subtle)]"
            >
              <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Thử kết nối lại</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Layer (Opaque surfaces only — NEVER .apple-glass) */}
      <main
        className="min-w-0 flex-1 overflow-x-clip bg-[var(--bg-grouped)] px-4 pb-[calc(10.5rem+env(safe-area-inset-bottom,0px))] pt-6 min-[900px]:px-8 min-[900px]:pb-32 min-[900px]:pt-8"
        style={
          ambientTint
            ? ({
              "--ambient-tint": ambientTint,
              backgroundImage:
                "radial-gradient(ellipse 85% 42% at 50% 0%, var(--ambient-tint), transparent 72%)",
            } as CSSProperties)
            : undefined
        }
      >
        {offlineActive ? (
          <div
            role="status"
            className="mb-5 flex flex-col justify-between gap-3 rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] px-4 py-3.5 sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-2.5">
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
              <div>
                <p className="text-[14px] font-semibold text-[var(--label)]">
                  Đang ở chế độ Nghe Offline
                </p>
                <p className="text-[13px] text-[var(--label-2)]">
                  Không có kết nối mạng. Bạn vẫn có thể phát các bài đã tải về và thư viện nhạc trên
                  máy.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => void retryOnline()}
                className="apple-press inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--fill-subtle)] px-3.5 text-[13px] font-semibold text-[var(--accent-text)] hover:opacity-85"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Thử kết nối lại</span>
              </button>
              <Link
                href="/login"
                className="apple-press inline-flex min-h-[36px] items-center rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[13px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)]"
              >
                Đăng nhập
              </Link>
            </div>
          </div>
        ) : null}

        <DesktopUpdateBanner isDesktop={isDesktop} />

        {offlineActive ? (
          <LibraryView
            displayName={displayName}
            section={librarySection === "local" ? "local" : "offline"}
            onSectionChange={setLibrarySection}
            onSelectPlaylist={(id) => setSelectedPlaylistId(id)}
            onExploreSearch={() => handleNavigateTab("search")}
            isDesktop={isDesktop}
            isOfflineMode
          />
        ) : selectedCollection ? (
          <ExternalCollectionDetailView
            kind={selectedCollection.kind}
            id={selectedCollection.id}
            initialTitle={selectedCollection.title}
            onBack={() => setSelectedCollection(null)}
            onOpenPlaylist={(playlistId) => {
              setSelectedCollection(null);
              setSelectedPlaylistId(playlistId);
              setActiveTab("library");
            }}
          />
        ) : activeTab === "account" && user ? (
          <section aria-label="Tài khoản cá nhân" className="mx-auto max-w-xl space-y-5">
            <div className="min-[900px]:hidden">
              <button
                type="button"
                onClick={() => setActiveTab(previousTabBeforeAccount)}
                className="apple-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2 text-[14px] font-semibold text-[var(--accent-text)] hover:bg-[var(--fill-subtle)]"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Quay lại</span>
              </button>
            </div>
            <header>
              <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)]">
                Tài khoản
              </h1>
              <p className="mt-1 text-[14px] text-[var(--label-2)]">
                Thông tin phiên đăng nhập hiện tại của bạn.
              </p>
            </header>

            <div className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-5">
              <div className="flex items-center gap-3.5">
                <span
                  aria-hidden="true"
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[18px] font-semibold text-[var(--label)]"
                >
                  {initial}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[17px] font-semibold text-[var(--label)]">
                    {user.displayName}
                  </p>
                  <p className="truncate text-[14px] text-[var(--label-2)]">{user.email}</p>
                </div>
              </div>

              <div className="mt-5 border-t border-[var(--separator)] pt-4">
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="apple-press flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--fill-subtle)] px-4 text-[15px] font-semibold text-[var(--accent-text)] hover:opacity-85 disabled:opacity-60"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span>{loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}</span>
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Sparkles
                      className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
                      aria-hidden="true"
                    />
                    <h2 className="text-[17px] font-semibold text-[var(--label)]">
                      Gu âm nhạc của bạn
                    </h2>
                  </div>
                  <p className="mt-1 text-[13px] text-[var(--label-2)]">
                    {`Khu vực: ${formatExploreRegionLabel(exploreRegion)}`}
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <p className="text-[12px] font-semibold uppercase tracking-wide text-[var(--label-2)]">
                    Thể loại &amp; tâm trạng
                  </p>
                  {tasteGenres.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {tasteGenres.map((genre) => (
                        <span
                          key={`${genre.id}-${genre.params}`}
                          className="rounded-full bg-[var(--fill-subtle)] px-3 py-1 text-[13px] font-medium text-[var(--label)]"
                        >
                          {genre.title}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1 text-[13px] text-[var(--label-2)]">
                      Chưa chọn thể loại nào.
                    </p>
                  )}
                </div>

                <div>
                  <p className="text-[12px] font-semibold uppercase tracking-wide text-[var(--label-2)]">
                    Nghệ sĩ yêu thích
                  </p>
                  {tasteArtists.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {tasteArtists.map((artist) => (
                        <span
                          key={artist.id}
                          className="rounded-full bg-[var(--fill-subtle)] px-3 py-1 text-[13px] font-medium text-[var(--label)]"
                        >
                          {artist.name}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1 text-[13px] text-[var(--label-2)]">
                      Chưa chọn nghệ sĩ nào.
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-5 border-t border-[var(--separator)] pt-4">
                <button
                  type="button"
                  onClick={() => setManualWizardMode("edit")}
                  className="apple-press flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--fill-subtle)] px-4 text-[15px] font-semibold text-[var(--accent-text)] hover:opacity-85"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>Chỉnh sửa gu âm nhạc</span>
                </button>
              </div>
            </div>

            {isDesktop ? (
              <div className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Download
                        className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
                        aria-hidden="true"
                      />
                      <h2 className="text-[17px] font-semibold text-[var(--label)]">
                        Ứng dụng Desktop
                      </h2>
                    </div>
                    <p className="mt-1 text-[13px] text-[var(--label-2)]">
                      {desktopVersion
                        ? `Phiên bản hiện tại: v${desktopVersion}`
                        : "Phiên bản Desktop (Tauri v2)"}
                    </p>
                    <p className="mt-1 text-[13px] text-[var(--label-2)]">
                      {desktopUpdateStatusText}
                    </p>
                  </div>
                </div>

                <div className="mt-5 border-t border-[var(--separator)] pt-4">
                  <button
                    type="button"
                    disabled={isDesktopUpdateBusy}
                    onClick={() => {
                      if (desktopAvailableUpdate) {
                        void installDesktopUpdate();
                      } else {
                        void checkForDesktopUpdate({ silent: false });
                      }
                    }}
                    className={`apple-press flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold hover:opacity-90 disabled:opacity-60 ${
                      desktopAvailableUpdate
                        ? "text-white"
                        : "bg-[var(--fill-subtle)] text-[var(--accent-text)]"
                    }`}
                    style={
                      desktopAvailableUpdate
                        ? { backgroundColor: "var(--accent-fill)" }
                        : undefined
                    }
                  >
                    {isDesktopUpdateBusy ? (
                      <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>
                      {desktopUpdateStatus === "installing"
                        ? "Đang cài đặt..."
                        : desktopUpdateStatus === "downloading"
                          ? desktopUpdateProgress !== null
                            ? `Đang tải ${desktopUpdateProgress}%...`
                            : "Đang tải..."
                          : desktopUpdateStatus === "checking"
                            ? "Đang kiểm tra..."
                            : desktopAvailableUpdate
                              ? `Cập nhật ngay v${desktopAvailableUpdate.version}`
                              : "Kiểm tra cập nhật"}
                    </span>
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        ) : activeTab === "explore" ? (
          <ExploreView
            initial={initial}
            isOfflineMode={offlineActive}
            onOpenAccount={handleOpenAccount}
            onOpenCollection={(collection) => setSelectedCollection(collection)}
          />
        ) : activeTab === "search" ? (
          <YouTubeSearchView
            initial={initial}
            onOpenAccount={handleOpenAccount}
            onOpenCollection={(collection) => setSelectedCollection(collection)}
            onOpenPlaylist={(playlistId) => {
              setSelectedCollection(null);
              setSelectedPlaylistId(playlistId);
              setActiveTab("library");
            }}
          />
        ) : activeTab === "library" ? (
          selectedPlaylistId ? (
            <PlaylistDetailView
              playlistId={selectedPlaylistId}
              onBack={() => setSelectedPlaylistId(null)}
              onDeleted={() => setSelectedPlaylistId(null)}
              onGoToSearch={() => handleNavigateTab("search")}
            />
          ) : (
            <LibraryView
              displayName={displayName}
              initial={initial}
              onOpenAccount={handleOpenAccount}
              section={librarySection}
              onSectionChange={setLibrarySection}
              onSelectPlaylist={(id) => setSelectedPlaylistId(id)}
              onExploreSearch={() => handleNavigateTab("search")}
              isDesktop={isDesktop}
            />
          )
        ) : (
          <HomeView
            displayName={displayName}
            initial={initial}
            skippedBannerDismissed={skippedBannerDismissed}
            onDismissSkippedBanner={() => setSkippedBannerDismissed(true)}
            onOpenOnboarding={() => setManualWizardMode("initial")}
            onOpenAccount={handleOpenAccount}
            onOpenExplore={() => handleNavigateTab("explore")}
            onExploreSearch={() => handleNavigateTab("search")}
            onOpenLibrary={() => {
              setSelectedCollection(null);
              setSelectedPlaylistId(null);
              setLibrarySection("all");
              setActiveTab("library");
            }}
            onOpenPlaylists={() => {
              setSelectedCollection(null);
              setSelectedPlaylistId(null);
              setLibrarySection("playlists");
              setActiveTab("library");
            }}
            onOpenLikes={() => {
              setSelectedCollection(null);
              setSelectedPlaylistId(null);
              setLibrarySection("likes");
              setActiveTab("library");
            }}
            onOpenHistory={() => {
              setSelectedCollection(null);
              setSelectedPlaylistId(null);
              setLibrarySection("history");
              setActiveTab("library");
            }}
            onSelectPlaylist={(playlistId) => {
              setSelectedCollection(null);
              setSelectedPlaylistId(playlistId);
              setActiveTab("library");
            }}
            onOpenCollection={(collection) => setSelectedCollection(collection)}
          />
        )}
      </main>

      <AudioController />
      {isDesktopViewport === true ? (
        <>
          <NowPlayingBar />
          <LyricsDrawer />
          <QueueDrawer />
          <NowPlayingOverlay />
        </>
      ) : null}
      {isDesktopViewport === false ? <MobilePlayerSheet /> : null}
      <OnboardingWizard
        open={onboardingOpen}
        mode={onboardingMode}
        onClose={() => setManualWizardMode(null)}
      />
      <SleepTimerPanel />
      <ToastViewport />

      {isDesktopViewport === false ? (
        <MobileBottomDock
          activeTab={activeTab}
          onSelectTab={(tab: MobileDockTab) => {
            setSelectedCollection(null);
            if (tab === "library") {
              setSelectedPlaylistId(null);
              setLibrarySection("all");
            }
            setActiveTab(tab);
          }}
        />
      ) : null}
    </div>
  );
}

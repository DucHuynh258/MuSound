"use client";

import {
  Disc3,
  Download,
  HardDrive,
  Heart,
  Home,
  Library,
  ListMusic,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  User as UserIcon,
  WifiOff,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useAnimatedPresence } from "../hooks/useAnimatedPresence";
import { usePlayerShortcuts } from "../hooks/usePlayerShortcuts";
import { useTrackAmbientTint } from "../hooks/useTrackAmbientTint";
import { desktopBridge } from "../lib/desktopBridge";
import { useAuthStore } from "../store/authStore";
import { useLibraryStore } from "../store/libraryStore";
import { useLocalLibraryStore } from "../store/localLibraryStore";
import { useLyricsStore } from "../store/lyricsStore";
import { useOfflineStore } from "../store/offlineStore";
import { usePlayerStore } from "../store/playerStore";
import { usePlaylistsStore } from "../store/playlistsStore";
import { useSearchStore } from "../store/searchStore";
import { useTracksStore } from "../store/tracksStore";
import { AudioController } from "./AudioController";
import { CreatePlaylistForm } from "./CreatePlaylistForm";
import { type LibrarySectionFilter, LibraryView } from "./LibraryView";
import { LyricsDrawer } from "./LyricsDrawer";
import { MobileMiniPlayer } from "./MobileMiniPlayer";
import { MobilePlayerSheet } from "./MobilePlayerSheet";
import { NowPlayingBar } from "./NowPlayingBar";
import { NowPlayingOverlay } from "./NowPlayingOverlay";
import { PlaylistArtwork } from "./PlaylistArtwork";
import { PlaylistDetailView } from "./PlaylistDetailView";
import { QueueDrawer } from "./QueueDrawer";
import { RecentHistorySection } from "./RecentHistorySection";
import { ToastViewport } from "./ToastViewport";
import { TrackList } from "./TrackList";
import { TrackUploadCard } from "./TrackUploadCard";
import { YouTubeSearchView } from "./YouTubeSearchView";

type ActiveTab = "home" | "search" | "library" | "account";

const primaryNav = [
  { id: "home" as const, label: "Trang chủ", icon: Home },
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
  const selectedPlaylistId = usePlaylistsStore((state) => state.selectedPlaylistId);
  const setSelectedPlaylistId = usePlaylistsStore((state) => state.setSelectedPlaylistId);
  const loadPlaylists = usePlaylistsStore((state) => state.loadPlaylists);
  const resetPlaylists = usePlaylistsStore((state) => state.reset);
  const { loadLikes, loadHistory, reset: resetLibrary } = useLibraryStore();
  const loadLocalLibrary = useLocalLibraryStore((state) => state.loadLibrary);
  const loadOfflineCache = useOfflineStore((state) => state.loadOfflineCache);
  const subscribeDownloadProgress = useOfflineStore((state) => state.subscribeDownloadProgress);
  const resetLyrics = useLyricsStore((state) => state.reset);
  const resetPlayer = usePlayerStore((state) => state.reset);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const resetSearch = useSearchStore((state) => state.reset);
  const [isDesktop, setIsDesktop] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("home");
  const [librarySection, setLibrarySection] = useState<LibrarySectionFilter>("all");
  const [showSidebarCreatePlaylist, setShowSidebarCreatePlaylist] = useState(false);
  const sidebarCreatePresence = useAnimatedPresence(showSidebarCreatePlaylist, { durationMs: 260 });
  const [loggingOut, setLoggingOut] = useState(false);
  const offlineInitializedRef = useRef(false);
  const ambientTint = useTrackAmbientTint(currentTrack, "tint");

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

    return subscribeDesktopListener(subscribeDownloadProgress);
  }, [loadLocalLibrary, loadOfflineCache, subscribeDownloadProgress]);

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
      void loadTracks();
      void loadPlaylists();
      void loadLikes();
      void loadHistory();
    }
  }, [hydrated, status, user, loadTracks, loadPlaylists, loadLikes, loadHistory]);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      resetPlayer();
      resetLyrics();
      resetSearch();
      resetTracks();
      resetPlaylists();
      resetLibrary();
      await logout();
      router.replace("/login");
    } finally {
      setLoggingOut(false);
    }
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
          <p className="text-[15px] text-[var(--label-2)]">Đang khôi phục phiên đăng nhập...</p>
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
            className="mt-5 flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 text-[15px] font-semibold text-white"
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

  return (
    <div className="flex min-h-dvh flex-col min-[900px]:flex-row">
      {/* Sidebar Desktop (>= 900px) — Floating functional layer (Liquid Glass) */}
      <aside className="apple-glass hidden w-64 shrink-0 flex-col justify-between border-r border-[var(--separator)] p-4 min-[900px]:flex">
        <div className="space-y-6">
          <div className="flex items-center gap-2.5 px-2 pt-1">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-lg text-white"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <Disc3 className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-[17px] font-semibold tracking-tight text-[var(--label)]">
              MuSound
            </span>
          </div>

          <nav aria-label="Điều hướng chính" className="space-y-1">
            {primaryNav.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className="flex min-h-[36px] w-full items-center gap-3 rounded-lg px-2.5 text-left text-[14px] transition-colors hover:bg-[var(--fill-subtle)]"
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
                    setSelectedPlaylistId(null);
                    setActiveTab("library");
                    setLibrarySection(item.section);
                  }}
                  aria-current={isActive ? "page" : undefined}
                  className="flex min-h-[36px] w-full items-center gap-3 rounded-lg px-2.5 text-left text-[14px] transition-colors hover:bg-[var(--fill-subtle)]"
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
                  className="flex min-h-[36px] w-full items-center gap-3 rounded-lg px-2.5 text-left text-[14px] transition-colors hover:bg-[var(--fill-subtle)]"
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
                  className="flex min-h-[36px] w-full items-center gap-3 rounded-lg px-2.5 text-left text-[14px] transition-colors hover:bg-[var(--fill-subtle)]"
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
                className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] hover:text-[var(--label)]"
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
                        className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] transition-colors hover:bg-[var(--fill-subtle)]"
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
        <div className="space-y-2 border-t border-[var(--separator)] pt-3">
          <div className="flex items-center gap-2.5 px-1.5">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[13px] font-semibold text-[var(--label)]"
            >
              {user ? initial : <WifiOff className="h-4 w-4 text-[var(--accent-text)]" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-semibold text-[var(--label)]">
                {displayName}
              </p>
              <p className="truncate text-[12px] text-[var(--label-2)]">
                {user ? user.email : "Không kết nối máy chủ"}
              </p>
            </div>
          </div>

          {user ? (
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--fill-subtle)] disabled:opacity-60"
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void retryOnline()}
              className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--fill-subtle)]"
            >
              <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Thử kết nối lại</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Layer (Opaque surfaces only — NEVER .apple-glass) */}
      <main
        className="flex-1 bg-[var(--bg-grouped)] px-4 pb-44 pt-6 min-[900px]:px-8 min-[900px]:pb-32 min-[900px]:pt-8"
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
                  Không thể kết nối đến máy chủ API. Bạn vẫn có thể phát các bài đã tải về và thư
                  viện nhạc trên máy.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => void retryOnline()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--fill-subtle)] px-3.5 text-[13px] font-semibold text-[var(--accent-text)] transition-opacity hover:opacity-85"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Thử kết nối lại</span>
              </button>
              <Link
                href="/login"
                className="inline-flex min-h-[36px] items-center rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[13px] font-medium text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)]"
              >
                Đăng nhập
              </Link>
            </div>
          </div>
        ) : null}

        {offlineActive ? (
          <LibraryView
            displayName={displayName}
            section={librarySection === "local" ? "local" : "offline"}
            onSectionChange={setLibrarySection}
            onSelectPlaylist={(id) => setSelectedPlaylistId(id)}
            onExploreSearch={() => setActiveTab("search")}
            isDesktop={isDesktop}
            isOfflineMode
          />
        ) : activeTab === "account" && user ? (
          <section aria-label="Tài khoản cá nhân" className="mx-auto max-w-xl space-y-5">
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
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--fill-subtle)] px-4 text-[15px] font-semibold text-[var(--accent-text)] transition-opacity hover:opacity-85 disabled:opacity-60"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span>{loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}</span>
                </button>
              </div>
            </div>
          </section>
        ) : activeTab === "search" ? (
          <YouTubeSearchView
            onOpenPlaylist={(playlistId) => {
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
              onGoToSearch={() => setActiveTab("search")}
            />
          ) : (
            <LibraryView
              displayName={displayName}
              section={librarySection}
              onSectionChange={setLibrarySection}
              onSelectPlaylist={(id) => setSelectedPlaylistId(id)}
              onExploreSearch={() => setActiveTab("search")}
              isDesktop={isDesktop}
            />
          )
        ) : (
          <div className="space-y-6">
            <header className="flex items-start justify-between gap-4">
              <div>
                <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)]">
                  Trang chủ
                </h1>
                <p className="mt-1 text-[14px] text-[var(--label-2)]">
                  Xin chào, <span className="font-medium text-[var(--label)]">{displayName}</span>
                </p>
              </div>

              {/* Mobile quick account access (< 900px) */}
              <button
                type="button"
                onClick={() => setActiveTab("account")}
                aria-label={`Tài khoản ${displayName}`}
                className="flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--separator)] bg-[var(--bg-cell)] px-3 text-[13px] font-medium text-[var(--label)] min-[900px]:hidden"
              >
                <span
                  aria-hidden="true"
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[12px] font-semibold"
                >
                  {initial}
                </span>
                <span className="max-w-[110px] truncate">{displayName}</span>
              </button>
            </header>

            <RecentHistorySection
              maxItems={8}
              onExploreSearch={() => setActiveTab("search")}
            />
            <TrackUploadCard />
            <TrackList />
          </div>
        )}
      </main>

      <AudioController />
      <NowPlayingBar />
      <LyricsDrawer />
      <QueueDrawer />
      <MobileMiniPlayer />
      <MobilePlayerSheet />
      <NowPlayingOverlay />
      <ToastViewport />

      {/* Tab Bar Mobile (< 900px) — Floating functional layer (Liquid Glass) */}
      <nav
        aria-label="Thanh điều hướng di động"
        className="apple-glass fixed inset-x-0 bottom-0 z-20 flex h-14 items-center justify-around border-t border-[var(--separator)] px-2 min-[900px]:hidden"
      >
        <button
          type="button"
          onClick={() => setActiveTab("home")}
          aria-current={activeTab === "home" ? "page" : undefined}
          className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 px-2 text-[11px]"
          style={{
            color: activeTab === "home" ? "var(--accent-text)" : "var(--label-2)",
            fontWeight: activeTab === "home" ? 600 : 500,
          }}
        >
          <Home className="h-5 w-5" aria-hidden="true" />
          <span>Trang chủ</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("search")}
          aria-current={activeTab === "search" ? "page" : undefined}
          className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 px-2 text-[11px]"
          style={{
            color: activeTab === "search" ? "var(--accent-text)" : "var(--label-2)",
            fontWeight: activeTab === "search" ? 600 : 500,
          }}
        >
          <Search className="h-5 w-5" aria-hidden="true" />
          <span>Tìm kiếm</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSelectedPlaylistId(null);
            setActiveTab("library");
            setLibrarySection("all");
          }}
          aria-current={activeTab === "library" ? "page" : undefined}
          className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 px-2 text-[11px]"
          style={{
            color: activeTab === "library" ? "var(--accent-text)" : "var(--label-2)",
            fontWeight: activeTab === "library" ? 600 : 500,
          }}
        >
          <Library className="h-5 w-5" aria-hidden="true" />
          <span>Thư viện</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("account")}
          aria-current={activeTab === "account" ? "page" : undefined}
          className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 px-2 text-[11px]"
          style={{
            color: activeTab === "account" ? "var(--accent-text)" : "var(--label-2)",
            fontWeight: activeTab === "account" ? 600 : 500,
          }}
        >
          <UserIcon className="h-5 w-5" aria-hidden="true" />
          <span>Tài khoản</span>
        </button>
      </nav>
    </div>
  );
}

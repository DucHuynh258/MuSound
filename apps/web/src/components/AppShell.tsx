"use client";

import {
  Disc3,
  Heart,
  Home,
  Library,
  ListMusic,
  LogOut,
  Search,
  User as UserIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { usePlayerShortcuts } from "../hooks/usePlayerShortcuts";
import { useAuthStore } from "../store/authStore";
import { useLibraryStore } from "../store/libraryStore";
import { usePlayerStore } from "../store/playerStore";
import { useSearchStore } from "../store/searchStore";
import { useTracksStore } from "../store/tracksStore";
import { AudioController } from "./AudioController";
import { type LibrarySectionFilter, LibraryView } from "./LibraryView";
import { MobileMiniPlayer } from "./MobileMiniPlayer";
import { MobilePlayerSheet } from "./MobilePlayerSheet";
import { NowPlayingBar } from "./NowPlayingBar";
import { QueueDrawer } from "./QueueDrawer";
import { RecentHistorySection } from "./RecentHistorySection";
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
  { id: "library", section: "all", label: "Playlist của tôi", icon: ListMusic },
];

export function AppShell() {
  const router = useRouter();
  const { user, status, hydrated, hydrate, logout } = useAuthStore();
  const { loadTracks, reset: resetTracks } = useTracksStore();
  const { loadLikes, loadHistory, reset: resetLibrary } = useLibraryStore();
  const resetPlayer = usePlayerStore((state) => state.reset);
  const resetSearch = useSearchStore((state) => state.reset);
  const [activeTab, setActiveTab] = useState<ActiveTab>("home");
  const [librarySection, setLibrarySection] = useState<LibrarySectionFilter>("all");
  const [loggingOut, setLoggingOut] = useState(false);

  usePlayerShortcuts({
    onRequestSearchTab: () => setActiveTab("search"),
  });

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (hydrated && status === "unauthenticated") {
      router.replace("/login");
    }
  }, [hydrated, status, router]);

  useEffect(() => {
    if (hydrated && status === "authenticated" && user) {
      void loadTracks();
      void loadLikes();
      void loadHistory();
    }
  }, [hydrated, status, user, loadTracks, loadLikes, loadHistory]);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      resetPlayer();
      resetSearch();
      resetTracks();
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

  if (!user) {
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

  const initial = user.displayName.trim().charAt(0).toUpperCase() || "U";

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
              const isActive = activeTab === "library" && librarySection === item.section;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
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
          </div>
        </div>

        {/* Account footer inside Desktop Sidebar */}
        <div className="space-y-2 border-t border-[var(--separator)] pt-3">
          <div className="flex items-center gap-2.5 px-1.5">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[13px] font-semibold text-[var(--label)]"
            >
              {initial}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-semibold text-[var(--label)]">
                {user.displayName}
              </p>
              <p className="truncate text-[12px] text-[var(--label-2)]">{user.email}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--fill-subtle)] disabled:opacity-60"
          >
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Layer (Opaque surfaces only — NEVER .apple-glass) */}
      <main className="flex-1 bg-[var(--bg-grouped)] px-4 pb-44 pt-6 min-[900px]:px-8 min-[900px]:pb-32 min-[900px]:pt-8">
        {activeTab === "account" ? (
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
          <YouTubeSearchView />
        ) : activeTab === "library" ? (
          <LibraryView
            displayName={user.displayName}
            section={librarySection}
            onSectionChange={setLibrarySection}
            onExploreSearch={() => setActiveTab("search")}
          />
        ) : (
          <div className="space-y-6">
            <header className="flex items-start justify-between gap-4">
              <div>
                <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)]">
                  Trang chủ
                </h1>
                <p className="mt-1 text-[14px] text-[var(--label-2)]">
                  Xin chào, <span className="font-medium text-[var(--label)]">{user.displayName}</span>
                </p>
              </div>

              {/* Mobile quick account access (< 900px) */}
              <button
                type="button"
                onClick={() => setActiveTab("account")}
                aria-label={`Tài khoản ${user.displayName}`}
                className="flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--separator)] bg-[var(--bg-cell)] px-3 text-[13px] font-medium text-[var(--label)] min-[900px]:hidden"
              >
                <span
                  aria-hidden="true"
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--fill-subtle)] text-[12px] font-semibold"
                >
                  {initial}
                </span>
                <span className="max-w-[110px] truncate">{user.displayName}</span>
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
      <QueueDrawer />
      <MobileMiniPlayer />
      <MobilePlayerSheet />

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

"use client";

import { useLibraryStore } from "../store/libraryStore";
import { LocalLibrarySection } from "./LocalLibrarySection";
import { MobileAccountButton } from "./MobileAccountButton";
import { OfflineCacheSection } from "./OfflineCacheSection";
import { PlaylistsLibrarySection } from "./PlaylistsLibrarySection";
import { RecentHistorySection } from "./RecentHistorySection";
import { TrackCollectionCard } from "./TrackCollectionCard";
import { TrackList } from "./TrackList";
import { TrackUploadCard } from "./TrackUploadCard";

export type LibrarySectionFilter =
  | "all"
  | "playlists"
  | "likes"
  | "history"
  | "uploads"
  | "offline"
  | "local";

interface LibraryViewProps {
  displayName: string;
  initial?: string;
  onOpenAccount?: () => void;
  section: LibrarySectionFilter;
  onSectionChange: (section: LibrarySectionFilter) => void;
  onSelectPlaylist: (playlistId: string) => void;
  onExploreSearch: () => void;
  isDesktop?: boolean;
  isOfflineMode?: boolean;
}

const SECTION_OPTIONS: { id: LibrarySectionFilter; label: string }[] = [
  { id: "all", label: "Tất cả" },
  { id: "playlists", label: "Playlist" },
  { id: "likes", label: "Yêu thích" },
  { id: "history", label: "Nghe gần đây" },
  { id: "uploads", label: "Đã tải lên" },
];

export function LibraryView({
  displayName,
  initial,
  onOpenAccount,
  section,
  onSectionChange,
  onSelectPlaylist,
  onExploreSearch,
  isDesktop = false,
  isOfflineMode = false,
}: LibraryViewProps) {
  const likedTracks = useLibraryStore((state) => state.likedTracks);
  const likesLoading = useLibraryStore((state) => state.likesLoading);
  const likesError = useLibraryStore((state) => state.likesError);
  const loadLikes = useLibraryStore((state) => state.loadLikes);

  const visibleOptions: { id: LibrarySectionFilter; label: string }[] = isDesktop
    ? isOfflineMode
      ? [
          { id: "offline", label: "Đã tải về (Offline)" },
          { id: "local", label: "Nhạc trên máy" },
        ]
      : [
          ...SECTION_OPTIONS,
          { id: "offline", label: "Đã tải về (Offline)" },
          { id: "local", label: "Nhạc trên máy" },
        ]
    : SECTION_OPTIONS;

  const showPlaylists = !isOfflineMode && (section === "all" || section === "playlists");
  const showLikes = !isOfflineMode && (section === "all" || section === "likes");
  const showHistory = !isOfflineMode && (section === "all" || section === "history");
  const showUploads = !isOfflineMode && (section === "all" || section === "uploads");
  const showOffline = isDesktop && (section === "all" || section === "offline");
  const showLocal = isDesktop && (section === "all" || section === "local");

  return (
    <section aria-label="Thư viện" className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)]">Thư viện</h1>
            <p className="mt-1 text-[14px] text-[var(--label-2)]">
              {isOfflineMode
                ? "Phát trực tiếp bài hát đã tải về và thư mục nhạc trên máy khi không có kết nối."
                : `Playlist, bài hát yêu thích, nghe gần đây và nhạc cá nhân của ${displayName}.`}
            </p>
          </div>
          {!isOfflineMode && initial && onOpenAccount ? (
            <MobileAccountButton initial={initial} onClick={onOpenAccount} />
          ) : null}
        </div>

        {/* Apple HIG Segmented Control (Opaque Content Layer) */}
        <div
          role="tablist"
          aria-label="Lọc mục thư viện"
          className="flex flex-wrap gap-1 rounded-xl bg-[var(--fill-subtle)] p-1 sm:inline-flex"
        >
          {visibleOptions.map((option) => {
            const isSelected = section === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onSectionChange(option.id)}
                className="apple-press-subtle min-h-[44px] rounded-lg px-3 text-[13px] transition-colors min-[900px]:min-h-[32px]"
                style={{
                  backgroundColor: isSelected ? "var(--bg-cell)" : "transparent",
                  color: isSelected ? "var(--label)" : "var(--label-2)",
                  fontWeight: isSelected ? 600 : 500,
                }}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </header>

      {showPlaylists ? <PlaylistsLibrarySection onSelectPlaylist={onSelectPlaylist} /> : null}

      {showLikes ? (
        <TrackCollectionCard
          title="Bài hát yêu thích"
          subtitle={
            likedTracks.length > 0
              ? `${likedTracks.length} bài hát đã thả tim`
              : "Chạm biểu tượng trái tim để lưu bài hát yêu thích của bạn"
          }
          ariaLabel="Bài hát yêu thích"
          tracks={likedTracks}
          loading={likesLoading}
          error={likesError}
          onRefresh={() => void loadLikes()}
          refreshAriaLabel="Làm mới danh sách yêu thích"
          loadingText="Đang tải bài hát yêu thích..."
          emptyTitle="Chưa có bài hát yêu thích nào"
          emptyDescription="Bấm biểu tượng trái tim ở bất kỳ bài hát nào để thêm vào danh sách yêu thích và nghe lại nhanh chóng."
          emptyActionLabel="Khám phá bài hát"
          onEmptyAction={onExploreSearch}
        />
      ) : null}

      {showHistory ? <RecentHistorySection onExploreSearch={onExploreSearch} /> : null}

      {showUploads ? (
        <>
          <TrackUploadCard />
          <TrackList />
        </>
      ) : null}

      {showOffline ? <OfflineCacheSection /> : null}

      {showLocal ? <LocalLibrarySection /> : null}
    </section>
  );
}

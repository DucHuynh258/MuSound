"use client";

import { useLibraryStore } from "../store/libraryStore";
import { RecentHistorySection } from "./RecentHistorySection";
import { TrackCollectionCard } from "./TrackCollectionCard";
import { TrackList } from "./TrackList";

export type LibrarySectionFilter = "all" | "likes" | "history" | "uploads";

interface LibraryViewProps {
  displayName: string;
  section: LibrarySectionFilter;
  onSectionChange: (section: LibrarySectionFilter) => void;
  onExploreSearch: () => void;
}

const SECTION_OPTIONS: { id: LibrarySectionFilter; label: string }[] = [
  { id: "all", label: "Tất cả" },
  { id: "likes", label: "Yêu thích" },
  { id: "history", label: "Nghe gần đây" },
  { id: "uploads", label: "Đã tải lên" },
];

export function LibraryView({
  displayName,
  section,
  onSectionChange,
  onExploreSearch,
}: LibraryViewProps) {
  const likedTracks = useLibraryStore((state) => state.likedTracks);
  const likesLoading = useLibraryStore((state) => state.likesLoading);
  const likesError = useLibraryStore((state) => state.likesError);
  const loadLikes = useLibraryStore((state) => state.loadLikes);

  const showLikes = section === "all" || section === "likes";
  const showHistory = section === "all" || section === "history";
  const showUploads = section === "all" || section === "uploads";

  return (
    <section aria-label="Thư viện" className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)]">Thư viện</h1>
          <p className="mt-1 text-[14px] text-[var(--label-2)]">
            Bài hát yêu thích, nghe gần đây và nhạc cá nhân của {displayName}.
          </p>
        </div>

        {/* Apple HIG Segmented Control (Opaque Content Layer) */}
        <div
          role="tablist"
          aria-label="Lọc mục thư viện"
          className="grid grid-cols-4 rounded-xl bg-[var(--fill-subtle)] p-1 sm:inline-grid"
        >
          {SECTION_OPTIONS.map((option) => {
            const isSelected = section === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onSectionChange(option.id)}
                className="min-h-[38px] rounded-lg px-3 text-[13px] transition-colors min-[900px]:min-h-[32px]"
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
          emptyDescription="Bấm biểu tượng trái tim ở bất kỳ bài hát nào để thêm vào danh sách yêu thích và lưu đệm nhanh hơn."
          emptyActionLabel="Khám phá bài hát"
          onEmptyAction={onExploreSearch}
        />
      ) : null}

      {showHistory ? <RecentHistorySection onExploreSearch={onExploreSearch} /> : null}

      {showUploads ? <TrackList /> : null}
    </section>
  );
}

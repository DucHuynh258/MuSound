"use client";

import { useLibraryStore } from "../store/libraryStore";
import { TrackCollectionCard } from "./TrackCollectionCard";

interface RecentHistorySectionProps {
  onExploreSearch?: () => void;
  maxItems?: number;
}

export function RecentHistorySection({
  onExploreSearch,
  maxItems,
}: RecentHistorySectionProps) {
  const historyTracks = useLibraryStore((state) => state.historyTracks);
  const historyLoading = useLibraryStore((state) => state.historyLoading);
  const historyError = useLibraryStore((state) => state.historyError);
  const loadHistory = useLibraryStore((state) => state.loadHistory);

  const visibleCount =
    typeof maxItems === "number"
      ? Math.min(historyTracks.length, maxItems)
      : historyTracks.length;

  return (
    <TrackCollectionCard
      title="Nghe gần đây"
      subtitle={
        historyTracks.length > 0
          ? `${visibleCount} bài hát bạn vừa phát gần đây`
          : "Những bài hát bạn vừa nghe sẽ tự động hiển thị tại đây"
      }
      ariaLabel="Nghe gần đây"
      tracks={historyTracks}
      loading={historyLoading}
      error={historyError}
      onRefresh={() => void loadHistory()}
      refreshAriaLabel="Làm mới lịch sử nghe gần đây"
      loadingText="Đang tải lịch sử nghe gần đây..."
      emptyTitle="Chưa có lịch sử nghe nhạc"
      emptyDescription="Tìm bài hát trên YouTube hoặc phát nhạc cá nhân để tiếp tục nghe lại nhanh chóng."
      emptyActionLabel={onExploreSearch ? "Tìm bài hát trên YouTube" : undefined}
      onEmptyAction={onExploreSearch}
      maxItems={maxItems}
    />
  );
}

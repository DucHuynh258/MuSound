"use client";

import { useEffect } from "react";
import { HISTORY_PAGE_SIZE, useLibraryStore } from "../store/libraryStore";
import { TrackCollectionCard } from "./TrackCollectionCard";

interface RecentHistorySectionProps {
  onExploreSearch?: () => void;
  maxItems?: number;
}

export function RecentHistorySection({
  onExploreSearch,
  maxItems,
}: RecentHistorySectionProps) {
  const historyPage = useLibraryStore((state) => state.historyPage);
  const loadHistoryPage = useLibraryStore((state) => state.loadHistoryPage);

  useEffect(() => {
    if (historyPage.tracks.length === 0 && !historyPage.loading && !historyPage.error) {
      void loadHistoryPage(1);
    }
    // Load initial server page on mount only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totalPages = Math.max(1, Math.ceil(historyPage.total / (historyPage.pageSize || HISTORY_PAGE_SIZE)));

  return (
    <TrackCollectionCard
      title="Nghe gần đây"
      subtitle={
        historyPage.total > 0
          ? `${historyPage.total} bài hát trong lịch sử nghe`
          : "Những bài hát bạn vừa nghe sẽ tự động hiển thị tại đây"
      }
      ariaLabel="Nghe gần đây"
      tracks={historyPage.tracks}
      loading={historyPage.loading}
      error={historyPage.error}
      onRefresh={() => void loadHistoryPage(historyPage.page)}
      refreshAriaLabel="Làm mới lịch sử nghe gần đây"
      loadingText="Đang tải lịch sử nghe gần đây..."
      emptyTitle="Chưa có lịch sử nghe nhạc"
      emptyDescription="Tìm bài hát trên YouTube hoặc phát nhạc cá nhân để tiếp tục nghe lại nhanh chóng."
      emptyActionLabel={onExploreSearch ? "Tìm bài hát trên YouTube" : undefined}
      onEmptyAction={onExploreSearch}
      maxItems={maxItems}
      serverPagination={
        maxItems === undefined
          ? {
              page: historyPage.page,
              totalPages,
              onPageChange: (nextPage) => void loadHistoryPage(nextPage),
              disabled: historyPage.loading,
            }
          : undefined
      }
    />
  );
}

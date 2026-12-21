# 03: Hàng đợi 2 vùng & Autoplay nạp lại tối đa 8

**What to build:** Tách vùng *Tiếp theo* thành **Tiếp theo của bạn** và **Tự động phát**. Thuật toán chỉ tự thêm khi tổng bài *Tiếp theo* ≤ 3 và nạp cho đủ tối đa 8 bài (bài người dùng thêm không giới hạn và luôn nằm trước vùng tự động). Có nhãn "Vì bạn nghe X" và nút Làm mới gợi ý.

**Blocked by:** 02

**Status:** resolved

- [x] Client API trong `apps/web/src/lib/api.ts`: `fetchRecommendations`, `recordTrackFeedback`, `prefetchTrackStream`, `fetchHistoryPage`.
- [x] `playerStore`: bất biến 2 vùng, `AUTOPLAY_MAX_UPCOMING = 8`, `AUTOPLAY_REFILL_THRESHOLD = 3`, `maybeRefillAutoplay`, `refreshAutoplay`, `completedSeedIds`, `suggestionReasons`.
- [x] `QueueListContent`: tách 2 tiêu đề nhóm **Tiếp theo của bạn** và **Tự động phát**, nút Làm mới, nhãn "Vì bạn nghe X" và menu "…" có **Không quan tâm**.
- [x] Cập nhật `playerStore.autoplay.test.ts` cho toàn bộ kịch bản 2 vùng & nạp lại.

## Comments

- Verified `apps/web/src/store/playerStore.autoplay.test.ts` (7/7 passed). Polish pass hides empty "Tiếp theo của bạn" header when only auto-zone tracks exist.

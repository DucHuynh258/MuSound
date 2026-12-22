# 04: Tín hiệu phía client, đếm hiển thị Home & Toast Hoàn tác

**What to build:** Ghi tín hiệu tiêu cực/tích cực từ `playerStore` (chỉ áp dụng cho bài do thuật toán gợi ý), đếm số lần hiển thị ở Home (tối đa 1 lần/bài/ngày, đạt 3 lần gửi `suggestion_ignored`), thêm menu "Không quan tâm" ở hàng "Gợi ý cho bạn", và nâng cấp Toast hỗ trợ nút Hoàn tác.

**Blocked by:** 03

**Status:** resolved

- [x] `toastStore` và `ToastViewport` hỗ trợ `action` với thời lượng mặc định 5 giây.
- [x] `playerStore`: seam `setPlayerFeedbackClient`, `settleOutgoingTrack`, `removeFromQueue` (trả thông tin hoàn tác cho bài gợi ý), `markNotInterested`.
- [x] `apps/web/src/lib/recommendationImpressions.ts` + test.
- [x] `HomeView`: menu "…" → **Không quan tâm**, đếm impressions, reset khi phát và truyền `origin: "suggestion"`.
- [x] Test `playerStore.feedback.test.ts` và `recommendationImpressions.test.ts`.

## Comments

- Verified `playerStore.feedback.test.ts` (5/5 passed) and `recommendationImpressions.test.ts` (2/2 passed). Polish pass moved `ShelfCard` menu outside `overflow-hidden` artwork container and routed Home "Không quan tâm" through `playerStore.markNotInterested`.

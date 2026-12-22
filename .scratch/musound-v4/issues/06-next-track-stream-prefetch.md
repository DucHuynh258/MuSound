# 06: Tải trước luồng phát bài kế tiếp (Prefetch)

**What to build:** Bổ sung endpoint `POST /api/tracks/:id/prefetch` để làm nóng LRU cache đường dẫn stream YouTube (không ghi lịch sử, không kích hoạt cache B2). Khi bài đang phát còn ≤ 20 giây, client tự động gọi prefetch đúng 1 lần cho `queue[1]`.

**Blocked by:** None

**Status:** resolved

- [x] Schema `prefetchTrackResponseSchema` trong `@musound/shared`.
- [x] Route `POST /api/tracks/:id/prefetch` trong `apps/api/src/routes/tracks.ts`.
- [x] `playerStore`: seam `setPlayerPrefetchClient`, gọi prefetch khi `duration - currentTime <= 20`.
- [x] Test API xác minh không ghi `play_history` và test web xác minh chỉ gọi 1 lần.

## Comments

- Verified `apps/api/src/prefetch.test.ts` (1/1 passed) and prefetch test in `apps/web/src/store/playerStore.feedback.test.ts`.

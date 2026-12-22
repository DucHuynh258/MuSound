# 01: Lưu tín hiệu gợi ý & chặn 90 ngày (Shared + DB + API)

**What to build:** Bổ sung schema dùng chung, bảng PostgreSQL `track_feedback`, service xử lý điểm tín hiệu và endpoint `POST /api/library/feedback`. Thả tim bài hát xóa toàn bộ điểm âm và bỏ chặn; bài đang yêu thích không bao giờ bị chặn.

**Blocked by:** None

**Status:** resolved

- [x] Schema `@musound/shared`: `trackFeedbackEventSchema`, `recordTrackFeedbackInputSchema`, `recordTrackFeedbackResponseSchema`, và `reasonSeedByTrackId` tùy chọn trong `relatedTracksResponseSchema`.
- [x] Bảng `track_feedback` trong `apps/api/src/db/schema.ts` và migration `0006_track_feedback.sql`.
- [x] Service `apps/api/src/services/feedback.ts`: `applyTrackFeedback`, `getSuppressedTrackIds`, `clearTrackFeedback`.
- [x] Route `POST /api/library/feedback` (requireAuth, kiểm tra quyền truy cập bài).
- [x] `POST /api/tracks/:id/like` gọi `clearTrackFeedback`.
- [x] Test `apps/api/src/feedback.test.ts` xác minh cộng dồn điểm, chặn ở `-3`, bài thích không bị chặn, thả tim bỏ chặn, và hoàn tác.

## Comments

- Verified `apps/api/src/feedback.test.ts` (3/3 passed) and migration `0006_track_feedback.sql` applied cleanly.

# 02: Thịnh hành cộng đồng MuSound (bảo toàn riêng tư, không ngưỡng tối thiểu)

**What to build:** Người dùng vào Trang chủ thấy ngay kệ **Đang thịnh hành trên MuSound** bất cứ khi nào cơ sở dữ liệu có ít nhất 1 `Track` nguồn `youtube` được nghe hoặc yêu thích. Tín hiệu cộng đồng ưu tiên số người dùng khác nhau tương tác trong 30 ngày gần nhất (tự fallback sang toàn thời gian nếu 30 ngày trống), tuyệt đối loại trừ file `upload` cá nhân và danh tính người nghe, đồng thời lọc bỏ các bài bị `Suppression` theo từng người dùng.

**Blocked by:** 01 (Nền tảng `TasteProfile` & Onboarding 2 bước)

**Status:** resolved

- [x] Định nghĩa schema `HomeFeedResponse` và `RecommendationStage` dùng chung (tương thích ngược với toàn bộ contract hiện có).
- [x] Thêm migration idempotent tạo index giảm dần trên `play_history(played_at)` và đăng ký vào migration journal.
- [x] Xây dựng service `CommunityTrending` chỉ tổng hợp `tracks.source_type = 'youtube'`, tính điểm `2 * distinctPlayUsers + 0.5 * playCount + 6 * distinctLikeUsers`, không áp dụng ngưỡng người dùng tối thiểu, fallback từ cửa sổ 30 ngày sang toàn thời gian khi rỗng, cache LRU 5 phút (kèm helper xóa cache cho test), và lọc bỏ `Suppression` cùng bài rác theo từng người dùng.
- [x] Khởi tạo endpoint `GET /api/recommendations/home` có xác thực trả về `HomeFeedResponse` với `communityShelf` đã lọc sạch cho người dùng hiện tại.
- [x] Thêm helper `loadHomeFeed` có cache & in-flight deduplication trên frontend (xóa sạch trong `clearHomeRecommendationsCache` khi đăng xuất hoặc đổi gu) và hiển thị kệ **Đang thịnh hành trên MuSound** trên Trang chủ khi có ≥ 1 bài `youtube`.
- [x] Bổ sung test backend chứng minh: chỉ lấy `youtube`, tuyệt đối không lộ `upload` hay thông tin người nghe, hoạt động với 1 người dùng/1 lượt nghe, fallback 30 ngày → toàn thời gian, và lọc `Suppression` theo từng user.

## Comments

- Implemented in `829c51e` and merged into `feat/musound-v6` at `d91af21` (migration `0009_play_history_played_at_idx.sql` applied).
- Review polish `eb6240e` (merged `c40972d`) moved `isJunkCandidate` filtering ahead of the 30-day → all-time fallback check and added a dedicated test (`7/7` in `communityTrending.test.ts`).
- Verified in final full suite on `c40972d` (`419/419` tests, `typecheck`, `build` green).

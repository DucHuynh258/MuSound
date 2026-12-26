# 05: Chuyển tiếp Warm-up mượt (`cold` → `warming` → `warm`) cho Trang chủ & `Autoplay zone`

**What to build:** Khi người dùng mới bắt đầu nghe và thả tim những bài đầu tiên, hệ thống không nhảy đột ngột sang lịch sử hành vi khiến Trang chủ và `Autoplay zone` bị lệch gu. Dựa trên `activityScore = số bài nghe tích cực distinct + 2 × số bài thích`, cả Trang chủ lẫn `Autoplay zone` (khi không khóa `RadioSeed`) đều pha trộn mượt từ hồ sơ gu ban đầu sang thuật toán multi-seed hành vi qua mốc 0 → 10.

**Blocked by:** 03 (Trang chủ Cold-Start cho người đã chọn gu)

**Status:** resolved

- [x] Mở rộng tín hiệu người dùng (`getUserTasteSignals`) tính `positivePlayedTrackIds` (loại trừ bài có `track_feedback.score < -0.5` hoặc đang bị `Suppression`), `likedTrackCount`, `activityScore`, và `stage` (`0` → `"cold"`, `1..9` → `"warming"`, `>= 10` → `"warm"`).
- [x] Triển khai hàm `computeTasteWeight(activityScore)` (`0` → `1.0`; `1..9` → trượt tuyến tính `0.75` xuống `0.20`; `>= 10` → `0`).
- [x] Cập nhật `GET /api/recommendations/home`: ở `warming` chạy song song ứng viên từ hồ sơ gu và multi-seed hành vi rồi trộn theo `tasteWeight` / `(1 - tasteWeight)` với dedupe `songKey` và cap 2 bài/nghệ sĩ; ở `warm` dùng multi-seed hành vi kèm boost nhẹ `+0.25` cho `tasteArtists` (và dự phòng khi lịch sử gần đây bị ẩn hết).
- [x] Cập nhật bộ xếp hạng và `GET /api/recommendations`: nhận tùy chọn `tasteArtistKeys` để cộng boost nhẹ `+0.25`; khi `!radio` và `stage === "warming"` có `tasteArtists`, pha thêm khoảng 30% ứng viên từ tối đa 2 nghệ sĩ onboarding (tái sử dụng cache 6 giờ) vào pool trước khi rank; giữ nguyên hành vi khóa 1 `Seed` duy nhất khi `radio=1`.
- [x] Đảm bảo frontend `loadHomeFeed` dùng khóa cache bao gồm `onboardingStatus`, `exploreRegion`, chữ ký gu đã chọn và `seedKey`, tự động làm mới khi gu thay đổi và dọn sạch khi đăng xuất.
- [x] Bổ sung test backend cho phân loại `cold`/`warming`/`warm`, công thức `computeTasteWeight`, trộn Trang chủ `warming`, boost `+0.25` ở `warm`, Autoplay `warming` pha nghệ sĩ onboarding, và `radio=1` không bị pha; kèm test frontend cho cache invalidation của `loadHomeFeed`.

## Comments

- Implemented in `f000837` (`4053c01` after merging Ticket 04) and merged into `feat/musound-v6` at `e5aa607`.
- Review polish `eb6240e` (merged `c40972d`) typed `buildHomeFeedCacheKey` with `OnboardingStatus` and `ExploreRegion`.
- Verified in final full suite on `c40972d` (`419/419` tests, `typecheck`, `build` green).

# 04: Trang chủ dự phòng cho người bấm "Bỏ qua" & xử lý lỗi mạng

**What to build:** Người dùng bấm **Bỏ qua** onboarding (hoặc tài khoản `pending` chưa có hoạt động) vẫn có một Trang chủ đầy đủ nội dung để bấm nghe ngay: banner nhắc nhẹ có thể đóng kèm nút **Chọn gu ngay**, kệ chính trộn bảng xếp hạng khu vực với bài cộng đồng MuSound, kệ **Nổi bật tại [Khu vực]**, **Đang thịnh hành trên MuSound**, và thanh chip nhanh Tâm trạng/Thể loại. Khi toàn bộ nguồn upstream lỗi, Trang chủ hiển thị trạng thái lỗi gọn có nút **Thử lại** thay vì kẹt skeleton.

**Blocked by:** 02 (Thịnh hành cộng đồng MuSound), 03 (Trang chủ Cold-Start cho người đã chọn gu)

**Status:** resolved

- [x] Trong luồng cold-start khi người dùng không có `tasteArtists` và `tasteGenres` (trạng thái `skipped`/`pending` + `cold`), xây dựng kệ chính trộn khoảng 75% bài từ bảng xếp hạng `ExploreRegion` với tối đa 25% bài cộng đồng MuSound chưa nghe/chưa bị ẩn (gắn nhãn lý do `regional_chart` / `community_trending`, dedupe `songKey`, cap 2 bài/nghệ sĩ, upsert `Track`).
- [x] Trả về `regionalShelf` và danh sách `moods` trên `GET /api/recommendations/home` khi người dùng ở trạng thái `cold` + bỏ qua (hoặc khi nguồn chính thiếu bài).
- [x] Trên Trang chủ, hiển thị banner nhắc nhẹ có thể đóng trong phiên khi `onboardingStatus === "skipped"` và `activityScore === 0` với thông điệp khuyến khích chọn gu và nút **Chọn gu ngay** mở `OnboardingWizard`.
- [x] Hiển thị kệ **Nổi bật tại [Khu vực]** và thanh chip nhanh Tâm trạng/Thể loại (bấm vào chuyển thẳng sang tab Khám phá đúng thể loại tương ứng) cho người dùng chưa chọn gu.
- [x] Xử lý lỗi mạng toàn phần khi tải feed cold-start bằng khung thông báo gọn kèm nút **Thử lại** và lối tắt sang Khám phá / Tìm kiếm.
- [x] Bổ sung test backend (trộn ~75/25 regional/community cho user `skipped`, lọc `Suppression`, trả `regionalShelf` + `moods`) và test frontend (hiển thị/đóng banner, mở lại wizard).

## Comments

- Implemented in `da98a32` and merged into `feat/musound-v6` at `b755ea0`.
- Review polish `eb6240e` (merged `c40972d`) ensured `shouldShowColdStartErrorFallback` triggers only on real upstream errors (`failedHomeFeed`), moved mood chips below `regionalShelf` for skipped users, and reused `EXPLORE_REGION_LABELS`.
- Verified in final full suite on `c40972d` (`419/419` tests, `typecheck`, `build` green).

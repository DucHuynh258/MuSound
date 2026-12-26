# 07: Nâng cấp Trang chủ: `Khám phá mới cho bạn` & `Album từ nghệ sĩ bạn thích`

**What to build:** Trang chủ giữ vai trò không gian cá nhân hóa nhưng được nâng cấp để giới thiệu nhạc mới hợp gu ngay khi mở ứng dụng: kệ gợi ý chuyển sang **Khám phá mới cho bạn** (chế độ `discover`, có nút Làm mới, `Tạo Radio` và `Đề xuất ít hơn`), thêm kệ **Album từ nghệ sĩ bạn thích** mở chi tiết Album trong ứng dụng, và bổ sung nút **Khám phá ngay** cho tài khoản mới chưa có lịch sử nghe.

**Blocked by:** 02 (Gợi ý khám phá thông minh & bộ chọn 3 chế độ trong `Autoplay zone`), 03 (Tính năng "Tạo Radio từ bài này"), 04 (Tách component kệ dùng chung & cập nhật điều hướng), 05 (Màn hình chi tiết Album / Playlist YouTube Music & Lưu vào Thư viện 1 chạm)

**Status:** ready-for-agent

- [ ] Định nghĩa schema dùng chung cho `HomeAlbumsResponse` và bổ sung `getAlbumsForArtists(seedSourceIds, artistNames)` ở lớp metadata YouTube Music (LRU cache 6 giờ, ưu tiên album từ hồ sơ nghệ sĩ tương tự/liên quan và fallback sang tìm kiếm album khớp tên nghệ sĩ).
- [ ] Triển khai endpoint `GET /api/explore/home-albums` lấy nghệ sĩ/seed gần đây từ `play_history` và `likes` của người dùng hiện tại.
- [ ] Nâng cấp kệ gợi ý trên Trang chủ thành `Khám phá mới cho bạn`: gọi gợi ý với `mode=discover`, thêm nút **Làm mới** xóa cache & tải mẻ mới, và gắn hành động `Tạo Radio từ bài này` cùng `Đề xuất ít hơn` trên menu thẻ.
- [ ] Thêm kệ `Album từ nghệ sĩ bạn thích` trên Trang chủ sử dụng `exploreStore.homeAlbums`, bấm thẻ mở `ExternalCollectionDetailView` và bấm nút Play phát nhanh album.
- [ ] Cập nhật màn hình chào của tài khoản mới trên Trang chủ để có nút **Khám phá ngay** chuyển sang tab `Khám phá` bên cạnh Tìm kiếm và Thư viện.
- [ ] Test backend cho `GET /api/explore/home-albums` và cập nhật/bổ sung test cho `homeRecommendations` (chế độ `discover`, làm mới cache).

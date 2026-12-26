# 06: Tab Khám phá: Bộ chọn khu vực, 37 Tâm trạng & Thể loại và các kệ YouTube Music

**What to build:** Tab **Khám phá** hoàn chỉnh cho phép người dùng duyệt kho nội dung YouTube Music theo 5 khu vực (`VN`, `US`, `KR`, `JP`, `GB`), lọc nhanh tại chỗ qua thanh chip 37 Tâm trạng & Thể loại (kèm modal/sheet tìm lọc đủ 37 danh mục), và nghe/mở ngay các kệ Thịnh hành, Album & Đĩa đơn nổi bật, Playlist tuyển chọn và Video nhạc mới.

**Blocked by:** 01 (Đồng bộ tùy chọn người dùng trên PostgreSQL), 04 (Tách component kệ dùng chung & cập nhật điều hướng), 05 (Màn hình chi tiết Album / Playlist YouTube Music & Lưu vào Thư viện 1 chạm)

**Status:** ready-for-agent

- [ ] Định nghĩa schema dùng chung cho `MoodGenreItem`, `ExploreShelf`, `ExploreOverviewResponse`, và `ExploreMoodResponse`.
- [ ] Xây dựng pool client `Innertube` theo khu vực (`VN/vi`, `US/en`, `KR/ko`, `JP/ja`, `GB/en`, tái sử dụng instance mặc định cho `VN`) cùng `getExploreOverview(region)` (LRU cache 30 phút cho kệ, 6 giờ cho moods và album khu vực) và `getMoodCategory(params, region)` (LRU cache 1 giờ, hỗ trợ cả carousel và grid).
- [ ] Triển khai `GET /api/explore` (mặc định lấy `exploreRegion` từ `user_preferences`) và `GET /api/explore/mood`.
- [ ] Mở rộng `exploreStore` để cache kết quả overview theo `region`, mood theo `${region}:${params}`, và trạng thái `selectedMoodParams`.
- [ ] Xây dựng `ExploreView` thay thế màn hình chờ của tab `Khám phá`: header có bộ chọn khu vực đồng bộ `preferencesStore` + nút Tài khoản di động; thanh chip `Tất cả` + thể loại phổ biến + nút mở modal/sheet **Tất cả 37 thể loại** có ô lọc nhanh; bấm chip lọc trực tiếp bên dưới thanh chip (bấm `Tất cả` hoặc bấm lại chip đang chọn để về tổng quan); 4 kệ dùng component chung cho phép phát ngay bài hát (kèm `Tạo Radio`) hoặc mở `ExternalCollectionDetailView` cho Album/Playlist.
- [ ] Đảm bảo chế độ offline trên `DesktopShell` không bị lỗi khi không có mạng.
- [ ] Test backend cho `/api/explore` và `/api/explore/mood` (cache theo khu vực, parse 37 moods và các kệ) và test `exploreStore` (cache theo region/mood, đổi chọn chip).

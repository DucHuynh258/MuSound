# 07: Quản lý Playlist cá nhân

**What to build:** Người dùng có thể tạo mới, đổi tên, chỉnh mô tả và xóa `Playlist` cá nhân; thêm bất kỳ `Track` nào vào `Playlist` (tự động kích hoạt cache nền ngay lập tức nếu là bài YouTube chưa lưu đệm), xóa bài hoặc sắp xếp lại thứ tự bài trong `Playlist`, và bấm phát toàn bộ `Playlist` vào `Queue`.

**Blocked by:** 02: Upload nhạc cá nhân & phát trực tiếp qua StorageProvider, 04: Tự động lưu đệm nền lên StorageProvider theo CacheThreshold

**Status:** resolved

- [x] Có bảng `playlists` và `playlist_tracks` (với `position`) và chạy migration thành công lên Neon.
- [x] Các endpoint CRUD `Playlist` chỉ cho phép chủ sở hữu xem, sửa, xóa `Playlist` của mình.
- [x] Các endpoint quản lý bài trong `Playlist` hỗ trợ thêm bài (không cho thêm trùng, tự động kích hoạt cache nền ngay cho bài YouTube chưa lưu đệm), xóa bài và sắp xếp lại thứ tự `position`.
- [x] Sidebar (Desktop) và `Library` (Mobile) hiển thị danh sách `Playlist` và nút tạo nhanh; trang chi tiết `Playlist` cho phép phát từ đầu/ngẫu nhiên, thêm/bớt/đổi thứ tự bài hát và chỉnh sửa thông tin `Playlist`.
- [x] Test HTTP qua Supertest xác minh kiểm tra quyền sở hữu `Playlist`, chống trùng bài, sắp xếp lại thứ tự và tự động kích hoạt cache nền khi thêm bài YouTube.

## Comments

- Implemented on `ticket/07-playlists` (`453d858`) and merged into `feat/musound-v1` (`969d341`, idempotent migration `3dd3cfb`), plus shuffle-play fix and touch-target polish in `fix/review-polish` (`a91fce0`).

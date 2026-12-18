# 06: Thư viện cá nhân — Yêu thích (Likes) & Lịch sử nghe gần đây

**What to build:** Người dùng có thể bấm Yêu thích hoặc Bỏ yêu thích bất kỳ `Track` nào (tự động kích hoạt cache nền ngay lập tức lên `StorageProvider` nếu là bài YouTube chưa lưu đệm), xem danh sách bài hát Yêu thích trong `Library`, và xem Lịch sử nghe gần đây (gộp trùng theo lần phát mới nhất) trên Trang chủ và mục `Library`.

**Blocked by:** 02: Upload nhạc cá nhân & phát trực tiếp qua StorageProvider, 04: Tự động lưu đệm nền lên StorageProvider theo CacheThreshold

**Status:** resolved

- [x] Có bảng `likes` và `play_history` (kèm chỉ mục theo người dùng và thời gian phát) và chạy migration thành công lên Neon.
- [x] Endpoint phát nhạc tự động ghi nhận lượt nghe vào `play_history` cho người dùng hiện tại; endpoint lịch sử trả về danh sách các bài gần đây đã loại bỏ trùng lặp theo lần nghe mới nhất.
- [x] Endpoint Yêu thích hỗ trợ thêm/bỏ Like theo người dùng; khi thêm Like cho bài nguồn `youtube` chưa lưu đệm thì kích hoạt ngay tác vụ cache nền (không cần đợi `CacheThreshold`).
- [x] Giao diện Trang chủ hiển thị các bài Nghe gần đây; giao diện `Library` có mục Bài hát yêu thích và Nghe gần đây với trạng thái tim đồng bộ tức thì trên toàn bộ ứng dụng.
- [x] Test HTTP qua Supertest xác minh toggle Like, tự động kích hoạt cache khi Like, và thứ tự + khử trùng của Lịch sử nghe gần đây.

## Comments

- Implemented on `ticket/06-library` (`940d175`) and merged into `feat/musound-v1` (`a529f5b`). Verified again after review polish at `a91fce0`.

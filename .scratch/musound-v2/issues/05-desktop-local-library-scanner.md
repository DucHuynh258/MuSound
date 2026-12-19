# 05: Đọc & phát thư viện nhạc cục bộ từ ổ cứng trên Desktop

**What to build:** Người dùng ứng dụng Desktop có thể chọn các thư mục nhạc trên ổ cứng để MuSound quét đệ quy các tệp `.mp3`, `.m4a`, `.flac`, `.wav`, tự động trích xuất metadata (tiêu đề, nghệ sĩ, thời lượng) và ảnh bìa nhúng vào chỉ mục cục bộ trên thiết bị (không đẩy lên PostgreSQL), quản lý trong mục "Nhạc trên máy" ở thanh điều hướng và phát trực tiếp trong `Queue` thống nhất mà không cần gọi API mạng hay kích hoạt cache nền đám mây.

**Blocked by:** 04: Ứng dụng Desktop Tauri v2, System Tray & xác thực cross-origin

**Status:** resolved

- [x] Lớp Rust trên Desktop cung cấp các command chọn thư mục hệ điều hành, quét đệ quy tệp `.mp3`, `.m4a`, `.flac`, `.wav`, trích xuất metadata và ảnh bìa nhúng vào `app_data_dir`, lưu chỉ mục cục bộ (không ghi lên PostgreSQL), lấy danh sách thư viện cục bộ, xóa thư mục đã thêm, và cấp quyền asset protocol scope cho các thư mục đã chọn.
- [x] Kiểu nguồn `local` được hỗ trợ an toàn ở phía client kèm `localPath` (backend PostgreSQL vẫn chỉ lưu nguồn `youtube` và `upload`).
- [x] Có store quản lý thư viện cục bộ và mục "Nhạc trên máy" trong thanh điều hướng/thư viện chỉ hiển thị trên Desktop (ẩn trên Web/PWA), cho phép thêm thư mục, xóa thư mục và quét lại.
- [x] Trình phát và `Queue` thống nhất phát trực tiếp bài hát `local` qua Tauri asset protocol mà không gọi API từ xa và không kích hoạt cache nền B2; các thao tác cần máy chủ (như Like hoặc thêm vào Server Playlist) được ẩn hoặc vô hiệu hóa rõ ràng cho bài cục bộ.
- [x] Có `cargo test` cho logic lọc định dạng tệp âm thanh, chuẩn hóa metadata và quản lý chỉ mục thư viện cục bộ; cùng unit test frontend cho store và luồng chọn nguồn phát `local`.

## Comments

- Resolved on `feat/musound-v2` (commit `769b01a`, merged at `2e92291`; review polish `e3837a6` merged at `d19e87f` extracted shared Rust utilities + `atomic_replace_file` and removed static `$AUDIO/**`).
- Verified with `cargo test --lib` (15/15), `pnpm -r typecheck`, and `pnpm -r test`.

# 06: Bộ nhớ đệm nghe Offline & chế độ Offline trên Desktop

**What to build:** Người dùng ứng dụng Desktop có thể lưu từng bài hát hoặc toàn bộ một `Playlist` về ổ đĩa máy tính để nghe khi không có mạng (kèm tiến trình tải), quản lý danh sách đã tải và tổng dung lượng sử dụng ở mục "Đã tải về (Offline)" với thao tác xóa lẻ hoặc dọn toàn bộ bộ nhớ đệm. Trình phát tự động ưu tiên phát file offline trước khi gọi mạng, và khi Desktop mất kết nối máy chủ lúc khởi động vẫn cho phép vào chế độ Nghe Offline để phát toàn bộ bài đã tải lẫn thư viện nhạc trên máy.

**Blocked by:** 04: Ứng dụng Desktop Tauri v2, System Tray & xác thực cross-origin, 05: Đọc & phát thư viện nhạc cục bộ từ ổ cứng trên Desktop

**Status:** resolved

- [x] Lớp Rust trên Desktop quản lý thư mục cache offline và manifest chỉ mục trong `app_data_dir`: tải luồng audio từ URL kèm header xác thực xuống file tạm rồi đổi tên atomic, phát sự kiện tiến trình tải về giao diện, liệt kê bài đã lưu, tra cứu đường dẫn offline theo `trackId`, xóa từng bài, và dọn toàn bộ cache trả về số byte đã giải phóng.
- [x] Có store quản lý trạng thái tải offline (`idle` | `downloading` | `saved` | `error`), dung lượng đã dùng và đồng bộ với manifest Rust; cung cấp nút lưu offline trên từng bài hát, nút "Tải cả playlist" ở trang chi tiết `Playlist`, và mục "Đã tải về (Offline)" chỉ hiển thị trên Desktop.
- [x] Trình phát trên Desktop tuân thủ đúng thứ tự ưu tiên nguồn phát: `LocalLibrary` → `OfflineCache` → stream trực tuyến từ API; nếu có bản sao offline hợp lệ thì phát trực tiếp qua Tauri asset protocol ngay cả khi mất mạng.
- [x] Khi chạy trên Desktop và không kết nối được máy chủ API lúc khởi tạo phiên (`NETWORK_ERROR`), người dùng được phép vào chế độ Nghe Offline để phát các bài đã lưu trong `OfflineCache` và `LocalLibrary` mà không bị đẩy cưỡng bức ra màn hình đăng nhập.
- [x] Có `cargo test` cho logic quản lý manifest cache offline (thêm/đọc/xóa/tính dung lượng) và unit test frontend cho `offlineStore` cùng thứ tự ưu tiên phát file local/offline/online.

## Comments

- Resolved on `feat/musound-v2` (commit `e7381ff`, merged at `89b274d`; review polish `e3837a6` merged at `d19e87f` added `OfflineDownloadButton` to player/queue, safe `atomic_replace_file`, one-shot online fallback for corrupted offline files while online, and removed unused `enterOfflineMode`).
- Verified with `cargo test --lib` (15/15), `pnpm -r typecheck`, `pnpm -r test`, and `$env:TAURI_BUILD="1"; pnpm --filter @musound/web build`.

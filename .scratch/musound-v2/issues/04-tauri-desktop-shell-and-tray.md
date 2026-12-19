# 04: Ứng dụng Desktop Tauri v2, System Tray & xác thực cross-origin

**What to build:** Đóng gói lại toàn bộ giao diện Web hiện có vào ứng dụng Desktop Tauri v2 (Rust) siêu nhẹ theo ADR-0003. Ứng dụng hỗ trợ xác thực cross-origin ổn định (giữ nguyên HTTP-only Cookie cho Web/PWA và bổ sung Bearer token song song cho Desktop), có cầu nối `desktopBridge` an toàn (hoạt động như no-op trên Web/PWA), khay hệ thống (System Tray) tiếng Việt với tooltip đồng bộ bài đang phát, và tự thu nhỏ xuống khay hệ thống khi bấm đóng cửa sổ thay vì tắt nhạc.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Ứng dụng Web hỗ trợ build static export có điều kiện (`TAURI_BUILD=1`) và workspace cung cấp script chạy/build Desktop thuận tiện mà không ảnh hưởng build Web/PWA bình thường.
- [ ] Backend mở rộng CORS chấp nhận danh sách nhiều origin (bao gồm các origin Tauri mặc định như `tauri.localhost`), và middleware xác thực chấp nhận `Authorization: Bearer <jwt>` song song với HTTP-only Cookie (khi đăng nhập/đăng ký có header nhận diện desktop client thì trả kèm token để lưu cục bộ), giữ nguyên hoàn toàn hành vi Cookie cho Web/PWA.
- [ ] Dự án Tauri v2 (`apps/desktop`) đóng gói đầu ra static export của giao diện Web, bật asset protocol sẵn sàng cho nhạc cục bộ và cache offline.
- [ ] System Tray tiếng Việt có đầy đủ mục: Hiện MuSound, Phát / Tạm dừng, Bài tiếp theo, Bài trước, Thoát; đồng bộ tiêu đề bài hát đang phát và trạng thái phát vào tooltip của tray; bấm đóng cửa sổ sẽ ẩn xuống khay hệ thống và nhạc tiếp tục phát (chỉ thoát hẳn khi chọn Thoát từ tray).
- [ ] Có lớp cầu nối trừu tượng `desktopBridge` phía client kiểm tra môi trường an toàn (no-op trên Web/PWA, nối Tauri `invoke` / `listen` / chuyển đổi URL asset trên Desktop) và đồng bộ hai chiều sự kiện System Tray với trạng thái trình phát.
- [ ] Có HTTP test xác minh xác thực `Authorization: Bearer` hoạt động song song với Cookie, unit test cho `desktopBridge` (cả chế độ Web no-op lẫn Desktop mocked), kiểm tra `cargo check` và build static export với `TAURI_BUILD=1` thành công.

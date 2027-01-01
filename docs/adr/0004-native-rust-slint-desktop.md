# ADR-0004: Thay thế Tauri/WebView2 bằng ứng dụng Desktop Native Rust + Slint

- **Trạng thái:** Đã chốt (Accepted)
- **Ngày:** 2026-12-29
- **Thay thế một phần:** ADR-0003 (chỉ áp dụng cho nhánh Desktop v2.0; Web App + PWA trên `apps/web` vẫn giữ nguyên)

## Bối cảnh

Bản Desktop Tauri v2 (`WebView2` + `Next.js/React`) vẫn tiêu tốn ~185 MB RAM và ~7.5% GPU khi chạy trên Windows do gánh tiến trình Chromium đa process, V8 engine và lớp `backdrop-filter` / animation liên tục, ngay cả khi đã ẩn xuống System Tray. Người dùng muốn loại bỏ hoàn toàn phụ thuộc vào Chromium để đạt mức tiêu thụ tài nguyên tương xứng với ứng dụng viết bằng Rust.

## Quyết định

1. **Thay thế trực tiếp `apps/desktop`** bằng ứng dụng **100% Native Rust**:
   - **UI:** `slint` (`backend-winit` + `renderer-software`) với redraw theo sự kiện, không animation 60fps liên tục.
   - **Audio Engine:** `rodio` + `symphonia` chạy thuần Rust trên thread riêng, stream HTTP qua tệp đệm tạm có hỗ trợ `Read + Seek` (`SeekableTempStream`). Khi gọi `apps/api`, client gửi User-Agent tương thích Apple WebKit để ưu tiên luồng `audio/mp4` (AAC) giải mã thuần Rust mà không cần `libopus` C.
   - **Tích hợp OS:** `tray-icon` (khay hệ thống Windows), `souvlaki` (Windows SMTC / phím media phần cứng), `rfd` (hộp thoại chọn thư mục gốc).
   - **Tái sử dụng:** Giữ lại các module Rust thuần `utils.rs`, `local_library.rs`, `offline_cache.rs` và bộ icon.
2. **Chấp nhận đánh đổi:**
   - Gỡ bỏ fallback `YouTubeIframePlayer` (vì không còn Chromium/WebView).
   - Tách riêng UI Desktop (`apps/desktop/ui/*.slint`) với Web (`apps/web`), giữ nguyên `apps/api` và `apps/web`.
3. **Lộ trình theo chặng:**
   - **Chặng 1 (MVP — đã xong):** Đăng nhập/đăng ký, chế độ Offline, Trang chủ, Tìm kiếm (YT Music/YouTube), Yêu thích, Nghe gần đây, Playlist, Thư viện nhạc trên máy, Đã tải về Offline, Hàng đợi phát, Tray icon, Windows SMTC.
   - **Chặng 2–3 (đã hoàn tất):** UI Apple Music HIG (icon SVG, kệ card ngang, Now Playing toàn màn hình với màu ambient & Waveform), single-instance, Synced Lyrics (LRC + offset + đổi lời), Khám phá theo tâm trạng/khu vực + chi tiết Album/Playlist, Playlist CRUD + Import YouTube + Radio + Discovery mode + Track feedback, tải nhạc offline trực tiếp, Onboarding/Gu âm nhạc/Tài khoản, auto-updater native qua GitHub Releases.

## Hệ quả

- **Tích cực:** Mục tiêu ~12–25 MB RAM, ~0% GPU khi đứng yên/phát nhạc, <1% CPU khi stream audio, khởi động tức thì, không phụ thuộc WebView2.
- **Đánh đổi:** Cần bảo trì thêm UI `.slint` tách biệt với React web, không phát được video/iframe YouTube fallback.

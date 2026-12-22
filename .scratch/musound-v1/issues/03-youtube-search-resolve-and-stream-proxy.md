# 03: Tìm kiếm YouTube, dán link bài hát & phát ngay qua StreamProxy

**What to build:** Người dùng có thể tìm kiếm bài hát theo từ khóa trên YouTube/YouTube Music (có đệm kết quả 20 phút trong In-memory LRU Cache) hoặc dán trực tiếp một đường dẫn YouTube đơn lẻ để phân giải metadata thành `Track` và nghe ngay trong 1–2 giây qua `StreamProxy` (kèm cấu hình Docker Compose chạy backend với `yt-dlp` và `ffmpeg`), đồng thời tự động chuyển sang trình phát dự phòng YouTube IFrame nếu trích xuất luồng trực tiếp gặp lỗi.

**Blocked by:** 02: Upload nhạc cá nhân & phát trực tiếp qua StorageProvider

**Status:** resolved

- [x] Có cổng trừu tượng `MusicProvider` và bộ chuyển đổi YouTube sử dụng `yt-dlp` / `ffmpeg`, kèm file cấu hình chạy backend qua Docker Compose thuận tiện trên máy có Docker Desktop.
- [x] Endpoint tìm kiếm trả về danh sách ứng viên chuẩn hóa từ `MusicProvider` và lưu đệm trong In-memory LRU Cache (~20 phút) để tránh gọi lặp lại cùng từ khóa.
- [x] Endpoint phân giải URL YouTube nhận link hợp lệ, lấy metadata và upsert bản ghi vào bảng `tracks` (tái sử dụng nếu `source_id` đã tồn tại).
- [x] Endpoint phát nhạc kiểm tra nếu `Track` nguồn `youtube` chưa có `storage_key` thì phát trực tiếp qua `StreamProxy`; nếu `MusicProvider` lỗi trích xuất thì trả mã lỗi chuẩn `STREAM_UNAVAILABLE`.
- [x] Trình phát client tự động chuyển sang YouTube IFrame Player cho bài hát hiện tại khi gặp `STREAM_UNAVAILABLE` mà không làm gián đoạn trải nghiệm.
- [x] Test HTTP với fake `MusicProvider` xác minh hành vi cache tìm kiếm, phân giải URL, `StreamProxy` và mã lỗi `STREAM_UNAVAILABLE`, cùng test client xác nhận luồng fallback IFrame.

## Comments

- Implemented on `ticket/03-youtube` (`515778a`) and merged into `feat/musound-v1` (`3d147df`), plus direct stream URL LRU caching and fallback probe improvements in `fix/review-polish` (`a91fce0`).

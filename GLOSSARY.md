# Từ điển Thuật ngữ Miền (GLOSSARY) — MuSound

Tài liệu này thống nhất tên gọi các khái niệm cốt lõi trong mã nguồn, tài liệu kỹ thuật và giao tiếp giữa các phiên phát triển MuSound.

## Các khái niệm cốt lõi

- **Track (`Track`)**: Một bản nhạc duy nhất trong hệ thống (lưu trong bảng `tracks`), bao gồm metadata (`title`, `artist`, `duration_sec`, `thumbnail_url`), thông tin nguồn (`AudioSource`), và trạng thái lưu trữ (`storage_key`, `cache_status`). Metadata và file đã cache được dùng chung giữa các người dùng để tránh tải trùng.
- **Nguồn âm thanh (`AudioSource`)**: Nguồn gốc của một `Track`, thuộc một trong hai loại:
  - `youtube`: bài hát trích xuất từ YouTube / YouTube Music qua `yt-dlp`.
  - `upload`: file âm thanh do người dùng tự tải lên (`.mp3`, `.m4a`, `.flac`, `.wav`).
- **Bộ cung cấp lưu trữ (`StorageProvider`)**: Lớp trừu tượng lưu và cấp quyền truy cập file âm thanh / ảnh bìa, hỗ trợ 2 chế độ cấu hình qua biến môi trường:
  - `local`: lưu tạm trên ổ đĩa cục bộ (`.local-storage/`) khi phát triển offline.
  - `s3`: lưu trữ tương thích chuẩn S3 (`@aws-sdk/client-s3`), mặc định dùng **Backblaze B2** (Private Bucket + Presigned URL) và có thể chuyển sang **Cloudflare R2** bằng cấu hình `.env`.
- **Bài hát đã lưu đệm (`CachedTrack`)**: Một `Track` có nguồn `youtube` đã được tải file audio nhẹ (`.m4a` / `.opus`) lên `StorageProvider` (`cache_status = 'cached'` và có `storage_key`). Khi phát lại, backend cấp URL trực tiếp từ `StorageProvider` thay vì gọi lại YouTube.
- **Phát chuyển tiếp (`StreamProxy`)**: Cơ chế backend (`apps/api`) làm trung gian truyền luồng audio trực tiếp từ YouTube (`yt-dlp`) về trình phát web khi bài hát chưa trở thành `CachedTrack`, giúp người dùng nghe ngay trong ~1–2 giây mà không phải chờ tải xong toàn bộ file.
- **Ngưỡng lưu đệm (`CacheThreshold`)**: Điều kiện để tự động kích hoạt job nền tải một `Track` nguồn YouTube lên `StorageProvider`:
  - Nghe đạt `60` giây (với bài hát có thời lượng từ `90` giây trở lên), hoặc `Math.floor(duration_sec * 0.5)` giây (với bài hát ngắn dưới `90` giây).
  - Hoặc kích hoạt **ngay lập tức** khi người dùng bấm Yêu thích (`Like`) hay thêm bài vào `Playlist`.
- **Hàng đợi phát (`Queue`)**: Danh sách tạm thời các `Track` đang chờ phát trong phiên nghe hiện tại của người dùng ở phía client (hỗ trợ Next/Prev, Shuffle, Repeat).
- **Danh sách phát (`Playlist`)**: Danh sách `Track` do người dùng tạo, đặt tên và lưu bền vững trong cơ sở dữ liệu theo thứ tự `position`.
- **Thư viện cá nhân (`Library`)**: Không gian cá nhân của người dùng gồm các bài hát đã Yêu thích (`likes`), Lịch sử nghe gần đây (`play_history`), các file đã tự tải lên (`upload`) và danh sách `Playlist`.

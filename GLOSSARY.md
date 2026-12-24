# Từ điển Thuật ngữ Miền (GLOSSARY) — MuSound

Tài liệu này thống nhất tên gọi các khái niệm cốt lõi trong mã nguồn, tài liệu kỹ thuật và giao tiếp giữa các phiên phát triển MuSound.

## Các khái niệm cốt lõi

- **Track (`Track`)**: Một bản nhạc duy nhất trong hệ thống (lưu trong bảng `tracks`), bao gồm metadata (`title`, `artist`, `duration_sec`, `thumbnail_url`), thông tin nguồn (`AudioSource`), và trạng thái lưu trữ (`storage_key`, `cache_status`). Metadata và file đã cache được dùng chung giữa các người dùng để tránh tải trùng.
- **Nguồn âm thanh (`AudioSource`)**: Nguồn gốc của một `Track`, gồm 2 loại lưu bền vững trên máy chủ (`tracks.source_type`) và 1 loại client-only trên `DesktopShell`:
  - `youtube`: bài hát trích xuất từ YouTube / YouTube Music qua `yt-dlp`.
  - `upload`: file âm thanh do người dùng tự tải lên (`.mp3`, `.m4a`, `.flac`, `.wav`).
  - `local` (chỉ client-only trên `DesktopShell`, xem `LocalLibrary`): file âm thanh đọc trực tiếp từ ổ cứng người dùng, không lưu lên PostgreSQL.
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
- **Lời bài hát đồng bộ (`SyncedLyrics`)**: Lời bài hát chuẩn LRC gắn 1–1 với một `Track` (lưu cache dùng chung trong bảng `track_lyrics`), tra cứu qua cổng trừu tượng `LyricsProvider` (mặc định dùng LRCLIB miễn phí). Hỗ trợ 4 trạng thái (`synced`, `plain`, `instrumental`, `not_found`), tự cuộn làm nổi bật câu đang hát và bấm để tua.
- **Tự động phát tiếp (`Autoplay`)**: Cơ chế tự động xin gợi ý các bài hát liên quan (ưu tiên YouTube Mix/Radio qua `MusicProvider`, fallback sang dữ liệu PostgreSQL) và nối tiếp vào `Queue` khi phát hết bài cuối cùng ở chế độ không lặp (`repeatMode === "off"`).
- **Vỏ ứng dụng Desktop (`DesktopShell`)**: Ứng dụng desktop Tauri v2 (Rust) ở `apps/desktop` đóng gói trực tiếp giao diện Web static export, cung cấp System Tray tiếng Việt, chặn đóng cửa sổ để phát nền và lớp cầu nối `desktopBridge` (no-op an toàn trên Web/PWA).
- **Thư viện nhạc cục bộ (`LocalLibrary`)**: Chỉ mục nhạc quét đệ quy trực tiếp từ các thư mục trên ổ cứng người dùng (`.mp3`, `.m4a`, `.flac`, `.wav`) trong `DesktopShell`, lưu metadata và ảnh bìa nhúng cục bộ trong `app_data_dir` (không đẩy lên PostgreSQL) và phát trực tiếp qua Tauri asset protocol với nguồn client-only `local`.
- **Bộ nhớ đệm nghe Offline (`OfflineCache`)**: Kho lưu trữ file audio đã tải cùng manifest `index.json` trong `app_data_dir` của `DesktopShell`, cho phép lưu lẻ bài hát hoặc cả `Playlist` để nghe khi mất mạng. Thứ tự ưu tiên nguồn phát trên Desktop là `LocalLibrary` → `OfflineCache` → stream trực tuyến từ API.
- **Vùng Tự động phát (`Autoplay zone`)**: Phần cuối của danh sách *Tiếp theo* trong `Queue` chứa các bài do thuật toán gợi ý tự động nối vào (sau phần *Tiếp theo của bạn* do người dùng tự thêm).
- **Tín hiệu gợi ý (`Track feedback`)**: Điểm phản hồi lưu theo cặp `(user_id, track_id)` trong bảng `track_feedback` chỉ áp dụng cho bài do thuật toán gợi ý (xóa khỏi hàng đợi `-2`, skip sớm `-1`, hiển thị không nghe `-0.5`, nghe hết `+1`).
- **Chặn gợi ý (`Suppression`)**: Trạng thái ẩn tạm thời 90 ngày một bài hát khỏi gợi ý (`suppressed_until > now()`) khi điểm `<= -3` hoặc người dùng chọn "Không quan tâm". Thả tim sẽ xóa điểm âm và bỏ chặn; bài đang yêu thích không bao giờ bị chặn.
- **Seed**: Tối đa 3 bài hát gốc (bài đang phát và tối đa 2 bài nghe hết gần nhất) dùng để xin gợi ý trộn xen kẽ qua `GET /api/recommendations`.
- **Chế độ khám phá (`DiscoveryMode`)**: Tùy chọn mức độ ưu tiên bài hát chưa từng nghe trong `Autoplay zone` gồm `discover` (Khám phá — gần như 100% bài mới), `balanced` (Cân bằng — mặc định ~75% mới / 25% quen), và `familiar` (Quen thuộc — ~30% mới / 70% quen).
- **Khu vực khám phá (`ExploreRegion`)**: Mã thị trường âm nhạc (`VN`, `US`, `KR`, `JP`, `GB`, mặc định `VN`) dùng để khởi tạo client `Innertube` theo vùng cho tab **Khám phá**.
- **Bộ sưu tập ngoài (`ExternalCollection`)**: Album (`MPREb_...`) hoặc Playlist công khai trên YouTube Music có thể xem trước trong ứng dụng qua `GET /api/explore/collections/:kind/:id` mà không tạo bản ghi rác trong bảng `tracks`, và lưu 1 chạm thành `Playlist` cá nhân qua `POST /api/playlists/import-collection`.
- **Khóa Radio (`RadioSeed`)**: Trạng thái khóa `Autoplay zone` xoay quanh duy nhất 1 bài `Seed` theo chế độ `discover` (`radio=1`) do hành động **Tạo Radio từ bài này** kích hoạt; tự động hủy khi người dùng thoát khóa hoặc chủ động phát bộ sưu tập/bài hát khác.
- **Tùy chọn người dùng (`UserPreferences`)**: Bản ghi 1–1 theo tài khoản trong bảng `user_preferences` lưu bền vững `discovery_mode`, `explore_region` và tối đa 10 `recent_searches` để đồng bộ giữa Web, PWA và `DesktopShell`.

# Đặc tả Kỹ thuật: MuSound v2.0

**Status:** ready-for-agent

## Problem Statement

Sau bản MuSound v1.0 (MVP Web + PWA), người dùng đã có thể tìm kiếm, phát nhạc Hybrid không quảng cáo và quản lý `Library`/`Playlist` mượt mà. Tuy nhiên, để trở thành một trình nghe nhạc cá nhân hoàn chỉnh ngang tầm các ứng dụng streaming chuyên nghiệp trên cả Web lẫn Desktop, vẫn còn 4 thiếu hụt lớn:

1. Người dùng chưa xem được lời bài hát đồng bộ theo thời gian thực khi nghe nhạc (Synced Lyrics).
2. Việc đưa các bộ sưu tập nhạc lớn từ YouTube vào `Playlist` vẫn phải dán từng đường dẫn bài hát lẻ thay vì nhập cả playlist.
3. Khi phát hết `Queue`, trình phát dừng hẳn thay vì tự động gợi ý và nối tiếp các bài hát liên quan (Autoplay / Up Next).
4. Theo ADR-0003, ứng dụng chạy trên trình duyệt chưa có trải nghiệm hệ điều hành sâu trên máy tính như khay hệ thống (System Tray), quét trực tiếp kho nhạc cá nhân sẵn có trên ổ cứng mà không cần tải lên máy chủ, và lưu bài hát nghe khi mất mạng (Offline Cache).

## Solution

Xây dựng **MuSound v2.0** trên nền tảng Monorepo v1.0 với ràng buộc giữ nguyên **chi phí hạ tầng \$0 / không cần thẻ thanh toán** (PostgreSQL, Backblaze B2/local storage, API miễn phí LRCLIB, không dựng Redis hay dịch vụ trả phí mới). Bản v2.0 bổ sung 4 trụ cột:

1. **Lời bài hát đồng bộ (Synced Lyrics):** Tự động tra cứu lời bài hát chuẩn LRC từ LRCLIB (miễn phí, không cần API key), lưu cache dùng chung trong PostgreSQL (`track_lyrics`) để tránh gọi lặp lại, và hiển thị giao diện lời bài hát phong cách Apple Music (tự cuộn, làm nổi bật câu đang hát, bấm vào câu để tua).
2. **Nhập Playlist hàng loạt từ YouTube:** Cho phép dán liên kết playlist YouTube / YouTube Music để nhập nhanh metadata (tối đa 100 bài mỗi lần) vào `Playlist` mới hoặc `Playlist` có sẵn, tự bỏ qua bài trùng và giữ nguyên thứ tự gốc mà không gây quá tải quota lưu trữ đám mây.
3. **Autoplay / Up Next thông minh:** Khi phát hết `Queue` ở chế độ không lặp, trình phát tự động xin danh sách bài liên quan (ưu tiên YouTube Mix/Radio qua `MusicProvider`, dự phòng bằng dữ liệu trong PostgreSQL khi gặp lỗi hoặc với bài `upload`) và nối tiếp phát liên tục. Có nút bật/tắt ngay trong `Queue`.
4. **Ứng dụng Desktop Tauri v2 (Rust):** Đóng gói lại 100% giao diện Web hiện có bằng Tauri v2 siêu nhẹ (dùng WebView hệ điều hành, không dùng Electron) với:
   - **System Tray:** điều khiển Phát/Tạm dừng, Bài tiếp, Bài trước, Hiện/Ẩn cửa sổ, Thoát; bấm đóng cửa sổ sẽ thu xuống khay hệ thống và tiếp tục phát nhạc.
   - **Thư viện nhạc cục bộ trên ổ cứng:** chọn thư mục trên máy, quét đệ quy `.mp3`, `.m4a`, `.flac`, `.wav`, đọc metadata & ảnh bìa nhúng bằng Rust, lưu chỉ mục cục bộ và phát trực tiếp không cần upload.
   - **Bộ nhớ đệm nghe Offline:** lưu bài hát hoặc toàn bộ `Playlist` về ổ đĩa cục bộ trên Desktop, tự ưu tiên phát file offline trước khi gọi mạng, và cho phép vào chế độ nghe offline khi mất kết nối máy chủ.

## User Stories

### Synced Lyrics
1. As a listener, I want to open a lyrics panel for the currently playing `Track` on desktop and inside the mobile player sheet, so that I can follow along with the song.
2. As a listener, I want synced LRC lyrics to highlight the active line and scroll automatically as playback progresses, so that I never lose my place in the song.
3. As a listener, I want to click or tap any synced lyric line to seek the player directly to that timestamp, so that I can replay my favorite verse immediately.
4. As a listener, I want automatic scrolling to pause briefly when I manually scroll the lyrics panel, so that I can read ahead or back without fighting the UI.
5. As a listener, I want plain-text lyrics to be displayed cleanly when synced timestamps are unavailable, and a clear Vietnamese status when a `Track` is instrumental or has no lyrics found, so that I always get accurate feedback.
6. As a listener, I want lyrics lookups to be cached in the database and shared across users, so that repeat views load instantly and respect external API rate limits.
7. As a listener, I want lyrics lookup failures or timeouts to never interrupt active audio playback, so that listening remains smooth.

### YouTube Playlist Import
8. As a listener, I want to paste a YouTube or YouTube Music playlist URL to import its tracks into a new `Playlist` in one step, so that I do not have to add songs individually.
9. As a listener, I want to optionally supply a custom name or import the YouTube playlist into one of my existing `Playlist` collections, so that I can organize songs the way I want.
10. As a listener, I want duplicate tracks to be skipped automatically and track order preserved during import, so that my `Playlist` stays clean and faithful to the original list.
11. As a listener, I want a clear summary after import showing how many tracks were imported, how many duplicates were skipped, and whether the list was truncated at the 100-track limit, so that I know exactly what was added.
12. As a listener, I want pasted search queries that contain a playlist parameter to suggest importing as a `Playlist`, so that the import workflow is effortless to discover.

### Smart Autoplay / Up Next
13. As a listener, I want MuSound to automatically suggest and play related tracks when my `Queue` reaches the end and repeat is off, so that music keeps playing seamlessly without manual queuing.
14. As a listener, I want an Autoplay toggle switch inside the `Queue` drawer persisted across reloads, so that I can turn automatic continuation on or off anytime.
15. As a listener, I want Autoplay suggestions to avoid repeating tracks that are already in my current `Queue` or recently played, so that listening stays fresh.
16. As a listener, I want Autoplay to gracefully fall back to tracks from my `Library`, cached tracks, or play history when YouTube radio lookup fails or when playing an uploaded `Track`, so that playback still continues.

### Tauri v2 Desktop Shell & System Tray
17. As a desktop listener, I want to run MuSound as a lightweight native desktop app built with Tauri v2 that reuses the full Apple HIG Web interface, so that it consumes minimal RAM and disk space.
18. As a desktop listener, I want closing the app window to minimize MuSound to the OS system tray while music continues playing in the background, so that I do not accidentally interrupt playback.
19. As a desktop listener, I want Vietnamese system tray controls (Show, Play/Pause, Next, Previous, Quit) and a tooltip reflecting the current `Track` and play state, so that I can control playback from anywhere.
20. As a desktop listener, I want authentication to work reliably when the desktop app communicates with the backend API across origins (using Bearer token support alongside the existing HTTP-only cookie used by Web/PWA), so that I can stay signed in seamlessly.

### Desktop Local Disk Library
21. As a desktop listener, I want to add and remove local music folders on my computer and scan them recursively for `.mp3`, `.m4a`, `.flac`, and `.wav` files, so that I can play my existing collection without uploading it to the cloud.
22. As a desktop listener, I want embedded tags (title, artist, duration, cover art) to be extracted automatically during scanning and indexed locally on my device, so that my local library feels polished and never pollutes the cloud database.
23. As a desktop listener, I want local tracks to play directly inside the unified `Queue` and player controls via the Tauri asset protocol without hitting the remote API or triggering cloud caching, so that playback and seeking are instantaneous.

### Desktop Offline Cache & Sync
24. As a desktop listener, I want to save individual tracks or an entire `Playlist` for offline listening on my computer with visible download progress, so that I can listen without internet access.
25. As a desktop listener, I want the desktop player to automatically prefer locally cached offline audio over network streaming whenever an offline copy exists, so that playback is instant and saves bandwidth.
26. As a desktop listener, I want a dedicated Offline section showing saved tracks, total disk space used, and controls to remove individual items or clear the entire cache, so that I can manage local storage easily.
27. As a desktop listener, I want the desktop app to let me enter an offline mode when the API server is unreachable on startup, so that I can still play my saved offline tracks and local disk library.

## Implementation Decisions

- **Kiến trúc & Từ điển miền:** Mở rộng Monorepo v1 (`packages/shared`, `apps/api`, `apps/web`) và bổ sung gói desktop (`apps/desktop` chạy Tauri v2 + Rust). Giữ nguyên toàn bộ khái niệm v1 và bổ sung các khái niệm mới trong `GLOSSARY.md`: `SyncedLyrics`, `Autoplay`, `DesktopShell`, `LocalLibrary`, `OfflineCache`. Mọi ràng buộc chi phí \$0 và cơ chế Hybrid của ADR-0001/ADR-0002/ADR-0003 vẫn được giữ nguyên.
- **Tài khoản & Tương thích Desktop Cross-Origin:**
  - Backend mở rộng cấu hình CORS chấp nhận nhiều origin (phân tách bằng dấu phẩy, mặc định bao gồm các origin Tauri như `tauri.localhost`).
  - Middleware xác thực giữ nguyên HTTP-only JWT Cookie làm mặc định cho Web/PWA, đồng thời chấp nhận `Authorization: Bearer <jwt>` khi client desktop gọi qua cross-origin. Khi đăng nhập/đăng ký có header nhận diện desktop client, phản hồi trả kèm token để lưu cục bộ an toàn.
- **Synced Lyrics (LRCLIB + Database Cache):**
  - Thêm bảng `track_lyrics` trong PostgreSQL liên kết 1–1 với `tracks` (`onDelete: cascade`), lưu `status` (`synced` | `plain` | `instrumental` | `not_found`), `synced_lyrics`, `plain_lyrics`, `source` (`lrclib`), `fetched_at`.
  - Định nghĩa cổng trừu tượng `LyricsProvider` với bộ chuyển đổi `LrcLibProvider`: làm sạch hậu tố rác trên tiêu đề YouTube trước khi tra cứu, gọi exact lookup trước rồi fallback sang search theo chênh lệch thời lượng nhỏ nhất (≤ 5 giây), giới hạn timeout ngắn (6 giây), và cache cả kết quả `not_found` trong 7 ngày.
  - Đưa hàm thuần phân tích LRC và tìm dòng lời đang hoạt động vào gói dùng chung để cả API lẫn Web tái sử dụng nhất quán.
  - Giao diện tuân thủ Apple HIG, tôn trọng `prefers-reduced-motion`, tạm dừng tự cuộn 4 giây khi người dùng thao tác cuộn tay.
- **YouTube Playlist Import:**
  - Giới hạn tối đa **100 bài** mỗi lần nhập (`MAX_IMPORT_PLAYLIST_TRACKS`).
  - Mở rộng `MusicProvider` thêm khả năng phân giải metadata playlist phẳng (1 lệnh `yt-dlp --flat-playlist --dump-single-json --playlist-end`), lọc bỏ video ẩn/đã xóa.
  - Endpoint nhập playlist thực hiện batch upsert vào bảng `tracks` (tái sử dụng bản ghi theo `source_id`), tạo `Playlist` mới hoặc nối vào `Playlist` thuộc sở hữu người dùng, bỏ qua trùng lặp và giữ nguyên thứ tự gốc.
  - Không tự động kích hoạt tác vụ cache nền hàng loạt lên `StorageProvider` khi import để bảo vệ quota miễn phí Backblaze B2; cơ chế `CacheThreshold` và cache khi Like/tải offline thủ công vẫn giữ nguyên.
- **Smart Autoplay / Up Next:**
  - Mở rộng `MusicProvider` thêm phương thức lấy bài liên quan (sử dụng YouTube Mix/Radio `list=RD<sourceId>` kèm `LRUCache` TTL 30 phút trong RAM backend, không dựng Redis).
  - Endpoint lấy bài liên quan nhận danh sách ID cần loại trừ và giới hạn số lượng; tự động fallback sang truy vấn PostgreSQL (cùng nghệ sĩ → bài đã cache gần đây / lịch sử nghe của người dùng) khi `MusicProvider` lỗi hoặc bài hạt giống là `upload`.
  - Phía client quản lý cờ `autoplayEnabled` (mặc định bật, lưu trong `localStorage`) và trạng thái đang tải gợi ý trong player store; chỉ kích hoạt khi phát đến cuối `Queue` và `repeatMode === "off"`.
- **Tauri v2 Desktop Shell, Local Library & Offline Cache:**
  - Giao diện Web hỗ trợ build static export có điều kiện (`TAURI_BUILD=1`) để Tauri đóng gói trực tiếp đầu ra của `apps/web` mà không nhân đôi code UI.
  - Tạo lớp cầu nối trừu tượng phía client (`desktopBridge`) hoạt động như no-op an toàn trên Web/PWA và chỉ gọi API Tauri khi chạy trong môi trường Desktop.
  - **System Tray:** Menu tiếng Việt, đồng bộ tooltip theo bài đang phát/trạng thái phát, chặn sự kiện đóng cửa sổ để ẩn xuống khay hệ thống (chỉ thoát hẳn khi người dùng chọn Thoát từ tray).
  - **Local Library:** Chỉ mục lưu cục bộ trong `app_data_dir` (không đẩy metadata file ổ cứng lên PostgreSQL). Dùng `walkdir` và `lofty` trong Rust để quét đệ quy, đọc tags và trích xuất ảnh bìa nhúng. Trên client, mở rộng kiểu nguồn cục bộ `local` kèm đường dẫn phát qua Tauri asset protocol; ẩn các thao tác server-only (như Like hoặc thêm vào Server Playlist) đối với bài cục bộ.
  - **Offline Cache:** Lưu file audio đã tải cùng manifest `index.json` trong `app_data_dir` của Tauri; phát sự kiện tiến trình tải về giao diện, hỗ trợ tải lẻ hoặc tải cả `Playlist`, xóa từng bài và dọn toàn bộ cache. Khi phát nhạc trên Desktop, thứ tự ưu tiên nguồn là: `LocalLibrary` → `OfflineCache` → stream trực tuyến từ API.

## Testing Decisions

Tuân thủ nguyên tắc kiểm thử hành vi quan sát được từ bên ngoài tại các ranh giới (seams) cao nhất, hạn chế mock chi tiết nội bộ:

1. **Ranh giới hàm thuần dùng chung (`packages/shared`):** Unit test cho bộ phân tích LRC, tìm dòng lời đang hoạt động, nhận diện YouTube playlist ID, và kiểm tra Zod schemas mới.
2. **Ranh giới HTTP Backend (`apps/api` + Supertest + PostgreSQL thật):**
   - Kế thừa 2 seam hiện có (`StorageProvider`, `MusicProvider`) và bổ sung đúng 1 seam mới ở ranh giới ngoài: **`LyricsProvider`** (fake adapter trong test).
   - Kiểm thử luồng `lyrics` (synced/plain/instrumental/not_found, cache DB ngăn gọi lặp, xử lý lỗi/timeout provider), luồng `import-youtube` (tạo mới, nối playlist có sẵn, bỏ qua trùng, giới hạn 100 bài, URL sai), luồng `related` (gợi ý, loại trừ `exclude`, LRU cache, fallback DB), và xác thực `Authorization: Bearer` song song Cookie.
3. **Ranh giới State & Client Bridge (`apps/web`):**
   - Vitest cho `lyricsStore` (đồng bộ dòng active và click-to-seek).
   - Vitest cho `playerStore` Autoplay (gọi `fetchRelatedTracks` qua seam client giả lập khi hết `Queue` và `repeatMode === "off"`, không gọi khi tắt Autoplay hoặc bật Repeat).
   - Vitest cho `offlineStore` / `desktopBridge` (xác minh ưu tiên phát file offline/local và fallback no-op an toàn trên Web).
4. **Ranh giới Rust Core (`apps/desktop/src-tauri`):**
   - `cargo test` cho logic lọc định dạng file nhạc cục bộ, chuẩn hóa metadata và quản lý manifest cache offline (thêm/đọc/xóa/tính dung lượng).
   - `cargo check` và build static export Web xác minh đóng gói đồng bộ.

## Out of Scope

- Viết lại backend server `apps/api` sang Rust (giữ nguyên TypeScript theo thiết kế tối ưu hiện tại; Rust chỉ dùng cho lớp native Tauri Desktop).
- Phòng nghe chung đồng bộ thời gian thực cùng bạn bè (Listening Rooms).
- Gợi ý bài hát bằng LLM / AI API trả phí.
- Dựng Redis hoặc dịch vụ cache phân tán bên ngoài.
- Nhập playlist từ Spotify hoặc SoundCloud.
- Xác thực bên thứ ba (OAuth), mã mời (Invite Code), quên mật khẩu qua email.
- Tự động đồng bộ cache offline hai chiều giữa nhiều thiết bị hoặc chạy offline trên trình duyệt di động (Service Worker cache file nhạc dung lượng lớn).

## Further Notes

- Môi trường máy phát triển đã có sẵn `rustc 1.100.1` và `cargo 1.100.1`. Khi bắt đầu triển khai các ticket Tauri (từ Ticket 04), cần đảm bảo máy Windows đã cài Visual Studio C++ Build Tools (MSVC) để Cargo biên dịch app Desktop.
- Nên triển khai trên nhánh tích hợp mới `feat/musound-v2` theo thứ tự: đợt 1 gồm Web + API (Lyrics → Import Playlist → Autoplay), đợt 2 gồm Tauri Desktop (Shell/Tray → Local Library → Offline Cache).

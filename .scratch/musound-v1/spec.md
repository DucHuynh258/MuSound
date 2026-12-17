# Đặc tả Kỹ thuật: MuSound v1.0 (MVP)

**Status:** ready-for-agent

## Problem Statement

Người dùng cá nhân và nhóm bạn nhỏ muốn có một ứng dụng nghe nhạc trực tuyến không quảng cáo, phát nền mượt mà trên cả máy tính lẫn điện thoại, mang phong cách tối giản tinh tế như Apple Music nhưng không bị ràng buộc bởi phí thuê bao hay hạ tầng trả phí (không cần thẻ thanh toán). Các trình phát nhúng đơn thuần (như YouTube IFrame) thường chèn quảng cáo và bị hạn chế chạy nền trên trình duyệt di động, trong khi việc tải toàn bộ bài hát về máy chủ trước khi phát lại gây độ trễ ở lần nghe đầu tiên và dễ lãng phí dung lượng lưu trữ cho những bài chỉ nghe lướt.

## Solution

Xây dựng **MuSound v1.0 (MVP)** — một ứng dụng Web + PWA tiếng Việt tuân thủ phong cách giao diện Apple HIG, kết hợp kho nhạc từ YouTube và nhạc cá nhân tự tải lên thông qua kiến trúc phát nhạc Hybrid:

- Khi người dùng chọn một `Track`, hệ thống kiểm tra xem bài hát đã trở thành `CachedTrack` trên `StorageProvider` (hoặc là file `upload`) chưa. Nếu đã có, hệ thống cấp URL phát trực tiếp để trình duyệt phát và tua tức thì.
- Nếu là `Track` nguồn `youtube` chưa lưu đệm, backend dùng `StreamProxy` truyền luồng âm thanh trực tiếp về trình phát ngay sau 1–2 giây, đồng thời chỉ kích hoạt tác vụ nền tải file audio nhẹ lên `StorageProvider` khi đạt `CacheThreshold` (nghe đủ 60 giây hoặc 50% thời lượng với bài dưới 90 giây, hoặc ngay khi người dùng bấm Yêu thích / Thêm vào `Playlist`).
- Nếu quá trình trích xuất trực tiếp tạm thời gặp sự cố, trình phát phía client tự động chuyển sang cơ chế dự phòng YouTube IFrame để trải nghiệm nghe không bị gián đoạn.

## User Stories

1. As a listener, I want to register an account with my email, password, and display name, so that I have a personal `Library` and `Playlist` space.
2. As a listener, I want to sign in with my email and password and stay signed in across page reloads, so that I do not have to log in every time I open the app.
3. As a listener, I want to sign out of my account, so that my session is cleared on shared devices.
4. As a listener, I want to search for songs and artists by keyword from YouTube, so that I can discover and play tracks immediately.
5. As a listener, I want to paste a direct YouTube track URL into the search or import input, so that I can resolve its metadata and play that exact `Track` right away.
6. As a listener, I want to upload personal audio files (`.mp3`, `.m4a`, `.flac`, `.wav`) from my device, so that I can listen to my own music alongside online tracks.
7. As a listener, I want an uncached YouTube `Track` to begin playing within a couple of seconds via `StreamProxy`, so that I do not have to wait for a full download before hearing music.
8. As a listener, I want a `Track` to be cached in the background to `StorageProvider` only after I reach `CacheThreshold` (60 seconds of playback, or 50% of duration for tracks under 90 seconds), so that skipped tracks with long intros do not waste cloud storage.
9. As a listener, I want a `Track` I already favorited or added to a `Playlist` to be cached immediately in the background, so that my saved songs are always fast and reliable to replay.
10. As a listener, I want cached and uploaded tracks to stream directly via `StorageProvider` with HTTP Range support, so that seeking along the progress bar responds instantaneously without re-querying YouTube.
11. As a listener, I want the player to seamlessly fall back to YouTube IFrame playback when direct stream extraction fails, so that my listening session continues without dead-end errors.
12. As a listener, I want standard playback controls (Play/Pause, Seek, Volume, Mute, Next, Previous, Shuffle, and Repeat Off/All/One), so that I have full control over how my music plays.
13. As a listener, I want a `Queue` drawer where I can view upcoming tracks, reorder or remove queued items, and play tracks next, so that I can curate my current session on the fly.
14. As a listener, I want a persistent floating Now Playing bar on desktop and a compact mini-player above the mobile tab bar that expands into a full-screen player sheet, so that playback controls are always reachable without obscuring content.
15. As a listener, I want to control playback using keyboard shortcuts (Space, Left/Right arrows, Up/Down arrows, M, and `/` to focus search) and hardware media keys via Media Session API, so that controlling MuSound feels native on both desktop and mobile OS lock screens.
16. As a listener, I want to like and unlike any `Track`, so that I can quickly find my favorite songs in my `Library`.
17. As a listener, I want to view my recently played tracks in chronological order (deduplicated by most recent play), so that I can easily resume songs I heard earlier.
18. As a listener, I want to create, rename, edit descriptions, and delete my own `Playlist` collections, so that I can organize tracks by mood or activity.
19. As a listener, I want to add tracks to, remove tracks from, and reorder tracks inside a `Playlist`, so that I can shape the exact listening flow of each list.
20. As a listener, I want the interface in Vietnamese to automatically follow my operating system's Light/Dark appearance with Apple HIG typography, generous neutral surfaces, album-art-driven color, and translucent Liquid Glass limited strictly to floating control bars, so that the app feels calm and native.
21. As a listener, I want to install MuSound as a standalone PWA on desktop or mobile, so that it launches in its own app window without browser chrome.

## Implementation Decisions

- **Kiến trúc tổng thể & Ngôn ngữ miền:** Tuân thủ cấu trúc Monorepo (`pnpm` workspaces) gồm gói chia sẻ kiểu/schema dùng chung, backend Express + TypeScript kết nối PostgreSQL qua Drizzle ORM, và frontend Next.js App Router + Tailwind CSS + Zustand. Mọi thực thể tuân thủ từ điển thuật ngữ miền (`Track`, `AudioSource`, `StorageProvider`, `CachedTrack`, `StreamProxy`, `CacheThreshold`, `Queue`, `Playlist`, `Library`).
- **Tài khoản & Phiên đăng nhập:** Xác thực bằng Email + Mật khẩu (băm bằng `bcryptjs`), cấp phiên qua HTTP-only JWT Cookie. Không áp dụng đăng nhập mạng xã hội hay mã mời ở v1.0.
- **Lược đồ cơ sở dữ liệu PostgreSQL (Drizzle ORM):**
  - `users`: lưu `id`, `email` (duy nhất), `password_hash`, `display_name`, `created_at`.
  - `tracks`: dùng chung metadata và file đã lưu đệm giữa mọi người dùng; gồm `id`, `source_type` (`youtube` | `upload`), `source_id` (duy nhất cho YouTube video ID, nullable), `title`, `artist`, `duration_sec`, `thumbnail_url`, `storage_key` (nullable), `mime_type`, `file_size_bytes`, `cache_status` (`none` | `caching` | `cached` | `failed`), `uploaded_by` (nullable FK tới `users`), `created_at`.
  - `playlists` và `playlist_tracks`: quản lý danh sách phát cá nhân và thứ tự bài (`position`) với khóa chính kép `(playlist_id, track_id)`.
  - `likes`: khóa chính kép `(user_id, track_id)`.
  - `play_history`: lưu lịch sử phát với chỉ mục `(user_id, played_at DESC)`.
  - Khi backend khởi động lại, đặt lại mọi bản ghi đang kẹt ở `cache_status = 'caching'` về `'none'` để tránh treo vĩnh viễn.
- **Lớp trừu tượng `StorageProvider`:** Định nghĩa một giao diện lưu trữ thống nhất với hai bộ chuyển đổi: `local` (lưu tạm cục bộ cho phát triển offline) và `s3` (`@aws-sdk/client-s3` kết hợp `@aws-sdk/s3-request-presigner`). Mặc định triển khai S3 với Backblaze B2 Private Bucket (cấp Presigned URL thời hạn 1 giờ tại chỗ, không tốn lượt API; hỗ trợ chuyển sang Cloudflare R2 qua biến môi trường).
- **Lớp trừu tượng `MusicProvider` & Luồng Hybrid:**
  - Bộ chuyển đổi YouTube sử dụng `yt-dlp` và `ffmpeg` (đã đóng gói sẵn trong Docker của backend).
  - Kết quả tìm kiếm (TTL ~20 phút) và URL trích xuất tạm được đệm trong In-memory LRU Cache ngay trên backend (không dựng thêm Redis/NoSQL).
  - Endpoint phát nhạc kiểm tra `storage_key`: nếu có thì trả `302 Redirect` về Presigned URL (hoặc endpoint phục vụ file local có hỗ trợ HTTP `Range`); nếu chưa có thì phát qua `StreamProxy`, đồng thời ghi nhận lịch sử phát vào `play_history`.
  - Kích hoạt cache nền qua endpoint riêng (trả `202 Accepted` ngay), có cơ chế khóa chống tải trùng trong RAM theo `trackId` + kiểm tra trạng thái DB; ưu tiên tải định dạng audio nhẹ (`.m4a`/`.opus` ~128kbps). Nếu trích xuất thất bại, trả mã lỗi chuẩn `STREAM_UNAVAILABLE` để client bật fallback YouTube IFrame.
  - Upload nhạc cá nhân giới hạn các định dạng `.mp3`, `.m4a`, `.flac`, `.wav` với dung lượng tối đa 50 MB mỗi tệp.
- **Giao diện Apple HIG & Trình phát Client:**
  - Tôn trọng `prefers-color-scheme`, `prefers-reduced-transparency` và `prefers-reduced-motion`; sử dụng system font stack, màu nhấn `#FA2D48` (Light) / `#FF375F` (Dark) và biến thể chữ tương phản cao `#C8102E` / `#FF5C77` đạt WCAG >= 4.5:1; vùng chạm tối thiểu `44×44 px` trên mobile và `28×28 px` trên desktop.
  - Bố cục tự thích ứng ở ngưỡng ~900 px: Sidebar trái + Now Playing bar nổi kính mờ trên desktop; Tab Bar dưới cùng + Mini-player mở thành Full-screen Player Sheet trên mobile.
  - Player store quản lý `<audio>` HTML5, `Queue`, `Shuffle`, `Repeat`, bộ đếm thời gian nghe thực tế kích hoạt `CacheThreshold`, phím tắt bàn phím, Media Session API, và PWA `manifest.json`.

## Testing Decisions

Kiểm thử tập trung vào **hành vi quan sát được từ bên ngoài** thông qua các ranh giới (seams) ở mức cao nhất của hệ thống, không kiểm thử chi tiết cài đặt nội bộ hay mock từng truy vấn SQL:

- **Ranh giới kiểm thử Backend (HTTP Seam):** Kiểm thử toàn bộ các luồng nghiệp vụ thông qua ứng dụng Express (`createApp()` với Supertest) và kết nối PostgreSQL thật (trên nhánh/DB kiểm thử), chỉ thay thế 2 cổng phụ thuộc bên ngoài ở ranh giới hệ thống:
  1. **`StorageProvider` seam:** thay bằng fake/in-memory storage adapter trong test để xác minh logic upload, sinh URL phát và chuyển trạng thái `CachedTrack` mà không cần gọi Backblaze B2 thật.
  2. **`MusicProvider` seam:** thay bằng fake provider trong test để xác minh tìm kiếm (kèm LRU cache), phân giải link YouTube, `StreamProxy`, chống tải trùng khi kích hoạt cache đồng thời, và trả mã `STREAM_UNAVAILABLE` cho fallback mà không gọi YouTube thật hoặc yêu cầu `yt-dlp`.
- **Ranh giới kiểm thử Frontend (State & ApiClient Seam):** Kiểm thử `playerStore` và các luồng điều khiển phát nhạc (Queue, Shuffle, Repeat, tính toán ngưỡng `CacheThreshold`, chuyển đổi fallback IFrame khi nhận `STREAM_UNAVAILABLE`) thông qua ranh giới `ApiClient` giả lập.
- **Kế thừa bài test hiện có:** Mở rộng trên nền tảng Vitest + Supertest đang có sẵn ở gói chia sẻ và backend.

## Out of Scope

- Đóng gói Desktop App bằng Tauri (Rust), tích hợp system tray, đọc file nhạc cục bộ từ ổ cứng và lưu trữ nghe offline (thuộc v2.0 theo ADR-0003).
- Đồng bộ lời bài hát theo thời gian thực (synced lyrics), phòng nghe chung cùng bạn bè, và gợi ý bài hát bằng AI.
- Import hàng loạt toàn bộ playlist từ YouTube hoặc Spotify/SoundCloud.
- Xác thực bên thứ ba (OAuth), mã mời (Invite Code), xác minh email, khôi phục mật khẩu qua email và bảo mật nâng cao.
- Dựng thêm NoSQL engine hoặc Redis phân tán riêng cho cache.

## Further Notes

- Dự án sử dụng Docker Desktop cho backend để đảm bảo môi trường có sẵn `yt-dlp` và `ffmpeg` đồng nhất giữa phát triển cục bộ trên Windows và khi deploy lên cloud.
- Trước khi bắt đầu triển khai các ticket bằng `/implement` hoặc `/implement-spec`, cần khởi tạo Git (`git init`) và tạo commit gốc cho trạng thái Giai đoạn 0 + 1 hiện tại.

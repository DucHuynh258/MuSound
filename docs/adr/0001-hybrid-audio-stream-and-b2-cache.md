# ADR-0001: Cơ chế phát nhạc Hybrid (StreamProxy + Cache nền lên Backblaze B2)

- **Trạng thái:** Đã chốt (Accepted)
- **Ngày:** 2026-12-18

## Bối cảnh

MuSound phục vụ cá nhân và nhóm bạn nhỏ với trải nghiệm nghe nhạc không quảng cáo như Apple Music, đồng thời không tốn chi phí hạ tầng và không bắt buộc nhập thẻ thanh toán. Nếu dùng YouTube IFrame đơn thuần, người dùng không có YouTube Premium sẽ bị gián đoạn bởi quảng cáo và hạn chế chạy nền trên mobile. Ngược lại, nếu tải trọn vẹn file âm thanh về server rồi mới phát thì người dùng phải chờ 3–10 giây ở lần nghe đầu tiên và dễ phát sinh file rác khi nghe lướt.

## Quyết định

Áp dụng mô hình phát nhạc **Hybrid**:

1. **Ưu tiên phát từ bộ nhớ lưu trữ (`StorageProvider`):** Khi nhận `GET /api/tracks/:id/stream`, nếu `Track` đã có `storage_key` (đã cache hoặc tự upload), backend sinh S3 Presigned URL (tạo cục bộ với Backblaze B2 Private Bucket, tốn 0 API call) và `302 Redirect` để trình duyệt phát trực tiếp với HTTP Range Requests (tua tức thì).
2. **Stream ngay qua `StreamProxy` cho bài chưa cache:** Nếu chưa có `storage_key`, backend dùng `yt-dlp` trích xuất stream và proxy thẳng luồng audio về trình phát HTML5 `<audio>` ngay lập tức (~1–2 giây).
3. **Cache nền có điều kiện (`CacheThreshold`):** Chỉ chạy job nền tải audio nhẹ (`.m4a`/`.opus`) lên Backblaze B2 khi người dùng nghe đạt `60` giây (hoặc `50%` thời lượng với bài `< 90` giây), hoặc ngay lập tức khi bấm Yêu thích / Thêm vào Playlist. Có khóa chống trùng lặp (`Set<trackId>` + trạng thái `caching`) để tránh tải nhiều lần.
4. **Fallback an toàn:** Nếu `yt-dlp` tạm thời không trích xuất được luồng phát, backend trả mã lỗi chuẩn `STREAM_UNAVAILABLE` để frontend tự động chuyển sang phát bài đó bằng YouTube IFrame Player.

## Hệ quả

- **Tích cực:** Lần đầu phát nhanh, những lần nghe lại bài quen phát tức thì và miễn phí phụ thuộc YouTube; tiết kiệm dung lượng Free 10 GB và băng thông 1 GB/ngày của Backblaze B2; không cần thẻ thanh toán.
- **Đánh đổi:** Cần chạy `apps/api` trên môi trường Node.js có cài `yt-dlp` và `ffmpeg` (như Docker trên VPS/máy nhà qua Cloudflare Tunnel) thay vì Cloudflare Workers thuần.

## Cập nhật (2026-12-23)

1. **Tách metadata sang YouTube Music InnerTube (`youtubei.js`):** Các thao tác `search`, `getRelated` (Up Next Radio) và `resolvePlaylist` ưu tiên gọi `YouTubeMusicInnerTubeClient` ngay trong Node.js (ưu tiên bản Official Audio/Songs, tự backfill Video nếu `< 5` kết quả) và tự động fail-open fallback về `yt-dlp` qua `HybridMusicProvider` khi lỗi hoặc rỗng (có thể tắt bằng `YTMUSIC_INNERTUBE_ENABLED=false`).
2. **Tối ưu `StreamProxy` & `HEAD` probe:** Deduplicate các lời gọi `getDirectStreamUrl` đang chạy song song (`inFlightDirectStreams`), dùng HTTP `HEAD` (fallback `Range: bytes=0-0` nếu gặp `405`) qua `probeStream()` khi frontend probe stream, và tái sử dụng direct URL còn hạn trong `downloadLightweightAudio()` để tránh spawn `yt-dlp` lần thứ 2.
3. **Nâng cấp `CacheManager`:** Giới hạn số job tải nền đồng thời (`CACHE_CONCURRENCY`, mặc định `2`), upload S3/B2 bằng `fs.createReadStream` (không nạp toàn bộ file vào RAM), và tự động dọn cache theo **LRU Eviction** khi tổng dung lượng bài YouTube đã cache vượt `CACHE_MAX_BYTES` (mặc định `8 GiB` trên gói 10 GB Free, dọn về `85%`, tuyệt đối giữ nguyên bài Upload / đã Like / trong Playlist).
4. **Gia cố chống chặn bot & triển khai miễn phí:** Hỗ trợ tùy chọn `YTDLP_COOKIES_FILE`, `YTDLP_PLAYER_CLIENTS` và `YTDLP_POT_PROVIDER_URL` (plugin `bgutil-ytdlp-pot-provider` cài sẵn trong `Dockerfile`, sidecar `pot-provider` qua profile `pot`). Hỗ trợ triển khai miễn phí với `apps/web` trên Cloudflare Pages và `apps/api` chạy sau Cloudflare Tunnel (profile `tunnel` trong `docker-compose.yml`).

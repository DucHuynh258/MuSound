# 03: Autoplay / Up Next thông minh khi hết Queue

**What to build:** Khi người dùng phát hết bài cuối cùng trong `Queue` ở chế độ không lặp (`repeatMode === "off"`) và công tắc Autoplay đang bật (mặc định bật và lưu qua `localStorage`), trình phát tự động lấy danh sách các bài hát liên quan (ưu tiên YouTube Mix/Radio kèm LRU cache, fallback thông minh sang dữ liệu `Library` / bài đã cache / lịch sử nghe khi lỗi hoặc với bài `upload`), tránh lặp bài đang có trong `Queue`, và nối tiếp phát mượt mà không dừng giữa chừng.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Gói dùng chung cung cấp schema phản hồi danh sách bài gợi ý liên quan (`seedTrackId`, nguồn `youtube_radio` | `library_fallback` | `mixed`, danh sách `tracks`).
- [x] `MusicProvider` hỗ trợ lấy danh sách bài liên quan (`getRelated`) qua YouTube Mix/Radio (`list=RD<sourceId>`), lọc bỏ chính bài hạt giống, và lưu đệm kết quả trong in-memory LRU cache (TTL 30 phút) để tránh gọi lặp.
- [x] Endpoint `GET /api/tracks/:id/related` (yêu cầu đăng nhập) hỗ trợ tham số `exclude` và `limit`, upsert metadata các bài gợi ý vào bảng `tracks` khi lấy từ `MusicProvider`, loại trừ các ID đã yêu cầu, và tự động fallback sang truy vấn PostgreSQL (ưu tiên cùng nghệ sĩ → bài đã cache gần đây / lịch sử nghe của người dùng) khi provider lỗi hoặc bài hạt giống là `upload`.
- [x] Trình phát phía client lưu trạng thái `autoplayEnabled` (mặc định bật, persist qua `localStorage`), cờ `isFetchingAutoplay`, và cung cấp seam client giả lập để kiểm thử; chỉ kích hoạt gọi gợi ý khi phát hết bài cuối cùng trong `Queue`, `repeatMode === "off"`, và `autoplayEnabled === true`, rồi nối gợi ý vào `Queue` và phát bài kế tiếp.
- [x] Ngăn kéo `Queue` hiển thị nút gạt "Tự động phát tiếp (Autoplay)" theo chuẩn Apple HIG cùng chỉ báo nhỏ khi đang tải gợi ý.
- [x] Có HTTP seam test (với fake `MusicProvider` và PostgreSQL thật) xác minh gợi ý từ provider, loại trừ `exclude`, LRU cache hit, và fallback database khi lỗi hoặc bài `upload`; cùng unit test frontend xác minh Autoplay chỉ chạy đúng điều kiện và không chạy khi tắt hoặc đang bật Repeat.

## Comments

- Resolved on `feat/musound-v2` (commit `7d80b8c`, merged at `42ff235`; review polish `e3837a6` merged at `d19e87f` switched to shared safe `upsertYouTubeTracks`, added liked/uploaded Library fallback, and excluded recently played track IDs).
- Verified with `pnpm -r typecheck` and `pnpm -r test`.

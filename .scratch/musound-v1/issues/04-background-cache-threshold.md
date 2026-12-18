# 04: Tự động lưu đệm nền lên StorageProvider theo CacheThreshold

**What to build:** Khi người dùng nghe một `Track` nguồn YouTube chưa lưu đệm đạt ngưỡng `CacheThreshold` (60 giây, hoặc 50% thời lượng đối với bài ngắn dưới 90 giây), client gửi tín hiệu kích hoạt để backend chạy tác vụ nền tải file audio nhẹ (`.m4a`/`.opus`) lên `StorageProvider` (có khóa chống tải trùng và tự phục hồi trạng thái khi server khởi động lại) biến bài hát thành `CachedTrack` cho các lần phát lại tức thì sau đó.

**Blocked by:** 03: Tìm kiếm YouTube, dán link bài hát & phát ngay qua StreamProxy

**Status:** resolved

- [x] Khi backend khởi động lại, mọi bản ghi trong bảng `tracks` đang ở trạng thái `cache_status = 'caching'` được tự động đặt lại về `'none'`.
- [x] Endpoint kích hoạt cache nền trả về `202 Accepted` ngay lập tức, bỏ qua nếu `Track` đã là `CachedTrack` và chống tải trùng bằng khóa trong RAM khi nhiều yêu cầu đến đồng thời.
- [x] Tác vụ nền tải audio nhẹ qua `MusicProvider`, đẩy lên `StorageProvider`, cập nhật `storage_key`, kích thước tệp và `cache_status = 'cached'` (hoặc `'failed'` nếu lỗi).
- [x] Trình phát phía client theo dõi thời gian nghe thực tế của bài hiện tại và gọi kích hoạt cache nền đúng một lần mỗi bài khi đạt `CacheThreshold`.
- [x] Test tích hợp backend (fake `MusicProvider` + fake `StorageProvider`) xác minh chống tải trùng đồng thời, cập nhật trạng thái thành `CachedTrack`, và lần phát tiếp theo chuyển sang phát từ `StorageProvider`; test frontend xác minh công thức tính và kích hoạt đúng `CacheThreshold`.

## Comments

- Implemented on `ticket/04-cache` (`dc34b86`) and merged into `feat/musound-v1` (`45ac4e2`), plus accurate `.m4a`/`.opus`/`.webm` temp-file extension handling in `fix/review-polish` (`a91fce0`).

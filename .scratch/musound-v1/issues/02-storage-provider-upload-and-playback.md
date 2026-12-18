# 02: Upload nhạc cá nhân & phát trực tiếp qua StorageProvider

**What to build:** Người dùng đã đăng nhập có thể tải file âm thanh cá nhân (`.mp3`, `.m4a`, `.flac`, `.wav`, tối đa 50 MB) lên hệ thống thông qua lớp trừu tượng `StorageProvider` (hỗ trợ cả `local` và `s3` chuẩn Backblaze B2 Private Bucket + Presigned URL), xem danh sách các `Track` đã tải lên và phát/tua nhạc mượt mà trên thanh Now Playing nổi dạng Liquid Glass cơ bản.

**Blocked by:** 01: Đăng ký, đăng nhập & phiên tài khoản cá nhân

**Status:** ready-for-agent

- [ ] Có bảng `tracks` trong PostgreSQL và chạy migration thành công lên Neon, hỗ trợ đầy đủ `AudioSource` (`youtube` | `upload`), `storage_key` và `cache_status`.
- [ ] Lớp `StorageProvider` hỗ trợ chế độ `local` (phục vụ file có HTTP `Range` để tua nhạc) và chế độ `s3` (tải file lên bucket private và cấp Presigned URL thời hạn 1 giờ tại chỗ).
- [ ] Endpoint upload kiểm tra đăng nhập, kiểm tra định dạng hợp lệ và giới hạn 50 MB, lưu file qua `StorageProvider` và ghi metadata vào bảng `tracks`.
- [ ] Endpoint phát nhạc kiểm tra quyền truy cập và chuyển hướng (`302 Redirect`) sang Presigned URL (khi dùng `s3`) hoặc phục vụ luồng byte hỗ trợ HTTP `Range` (khi dùng `local`).
- [ ] Giao diện cho phép chọn file từ máy để tải lên, hiển thị danh sách `Track` cá nhân và phát/tạm dừng/tua bài hát ngay trên thanh Now Playing nổi (Liquid Glass chỉ dùng cho thanh điều khiển nổi).
- [ ] Test HTTP với fake `StorageProvider` xác minh upload hợp lệ, từ chối định dạng/dung lượng vượt ngưỡng, và luồng cấp URL phát nhạc hoạt động đúng.

# ADR-0003: Ưu tiên Web App + PWA cho v1.0, nâng cấp Tauri (Rust) ở v2.0

- **Trạng thái:** Đã chốt (Accepted)
- **Ngày:** 2026-12-18

## Bối cảnh

Người dùng muốn trải nghiệm MuSound tốt trên cả trình duyệt lẫn ứng dụng cài trên máy tính, phân vân giữa Electron, Rust (Tauri), hoặc chạy Web thuần. Electron tiêu tốn nhiều RAM (150–400 MB) và dung lượng bộ cài lớn (~100–200 MB), trong khi việc viết song song Desktop App ngay từ đầu sẽ làm chậm tiến độ ra mắt bản v1.0.

## Quyết định

1. **Giai đoạn v1.0 (MVP):** Xây dựng **Web App + PWA (Progressive Web App)** responsive chuẩn Apple HIG trên `apps/web`, kết hợp **Media Session API** để hỗ trợ phím tắt media phần cứng và thanh điều khiển nhạc của Windows/macOS/iOS/Android.
2. **Giai đoạn v2.0:** Khi cần tính năng hệ điều hành sâu hơn (chạy ẩn dưới khay hệ thống / system tray, đọc file `.mp3`/`.flac` trực tiếp từ ổ cứng, lưu cache nghe offline), bọc lại giao diện `apps/web` bằng **Tauri (Rust)** thay vì Electron.

## Hệ quả

- **Tích cực:** Giao hàng v1.0 nhanh, có thể cài đặt như app độc lập trên cả Desktop và Mobile qua PWA với 0 chi phí bảo trì code native; giữ nguyên 100% giao diện Web khi chuyển sang Tauri ở v2.0.
- **Đánh đổi:** Ở v1.0 chưa có system tray riêng hay đọc thư mục nhạc cục bộ tự động (người dùng upload file thủ công lên thư viện).

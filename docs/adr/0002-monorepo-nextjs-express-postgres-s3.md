# ADR-0002: Kiến trúc Monorepo Next.js + Express + PostgreSQL + S3 Storage

- **Trạng thái:** Đã chốt (Accepted)
- **Ngày:** 2026-12-18

## Bối cảnh

MuSound cần tách biệt giao diện người dùng (có thể triển khai lên Cloudflare Pages / Vercel) với lớp xử lý media (`yt-dlp` + `ffmpeg`, bắt buộc chạy trên môi trường Node.js/Linux), đồng thời dùng chung kiểu dữ liệu và schema xác thực giữa frontend và backend. Về lưu trữ, cần chi phí \$0 và không yêu cầu thẻ thanh toán ở giai đoạn đầu nhưng vẫn dễ dàng chuyển đổi nhà cung cấp khi mở rộng.

## Quyết định

1. **Monorepo (`pnpm` workspaces):**
   - `packages/shared`: TypeScript types, constants và Zod schemas dùng chung.
   - `apps/web`: Next.js (App Router, TypeScript, Tailwind CSS, Zustand).
   - `apps/api`: Express (TypeScript, Drizzle ORM, `yt-dlp`, `ffmpeg`, đóng gói sẵn `Dockerfile`).
2. **Database quan hệ:** Dùng **PostgreSQL** (Neon hoặc Supabase free tier) qua **Drizzle ORM** cho dữ liệu có cấu trúc (`users`, `tracks`, `playlists`, `playlist_tracks`, `likes`, `play_history`).
3. **Object Storage chuẩn S3 (`StorageProvider`):** Dùng `@aws-sdk/client-s3` làm giao diện chung. Mặc định dùng **Backblaze B2** (Private Bucket, 10 GB miễn phí + 1 GB egress/ngày, không cần thẻ) và hỗ trợ `local` cho dev offline; khi muốn chuyển sang Cloudflare R2 chỉ cần thay 4 biến môi trường `S3_*`.
4. **Không dựng thêm NoSQL/Redis riêng:** Sử dụng **In-memory LRU Cache** ngay trong `apps/api` để cache kết quả tìm kiếm YouTube và URL stream tạm thời, giảm độ phức tạp vận hành và chi phí.

## Hệ quả

- **Tích cực:** Chia sẻ kiểu dữ liệu chặt chẽ qua `@musound/shared`; có thể deploy Web lên Cloudflare Pages miễn phí và API lên Render/VPS/Cloudflare Tunnel; thay đổi nhà cung cấp S3 mà không phải sửa code nghiệp vụ.
- **Đánh đổi:** Khi `apps/api` mở rộng lên nhiều instance trong tương lai, in-memory LRU cache và khóa chống tải trùng sẽ cần nâng cấp lên store dùng chung (như Redis).

# Cloudflare Worker CDN trước Backblaze B2 Private Bucket

Worker này tận dụng **Cloudflare Bandwidth Alliance** (egress từ Backblaze B2 → Cloudflare hoàn toàn **miễn phí**) và cache file âm thanh tại edge Cloudflare gần người dùng Việt Nam nhất.

- Backend `apps/api` ký URL ngắn hạn bằng HMAC-SHA256 (`?exp=...&sig=...`) và trả `302 Redirect` sang Worker.
- Worker xác thực chữ ký cục bộ bằng Web Crypto API, rồi trả file từ `caches.default` (hỗ trợ tự động `206 Partial Content` khi tua bài).
- Khi cache miss, Worker ký AWS SigV4 để đọc từ Private Bucket Backblaze B2 rồi lưu vào edge cache (`max-age=2592000, immutable`).

## Các bước triển khai

1. Triển khai Worker bằng Wrangler:
   ```powershell
   cd deploy/cloudflare-b2-cdn
   npx wrangler deploy
   ```
2. Đặt các **Secrets** cho Worker (Dashboard → Worker → **Settings → Variables and Secrets**, hoặc `npx wrangler secret put <TEN_BIEN>`):
   - `B2_ENDPOINT`: Endpoint S3 của B2 (vd: `https://s3.us-west-004.backblazeb2.com`)
   - `B2_REGION`: Region của bucket (vd: `us-west-004`)
   - `B2_BUCKET`: Tên private bucket trên B2
   - `B2_ACCESS_KEY_ID`: Application keyID (quyền đọc bucket)
   - `B2_SECRET_ACCESS_KEY`: Application key
   - `CDN_SIGNING_SECRET`: Chuỗi ngẫu nhiên >= 32 ký tự (tạo bằng `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - *(Tùy chọn)* `ALLOWED_ORIGIN`: Origin frontend (vd: `https://<ten-du-an>.pages.dev`, mặc định `*`)
3. Cấu hình trên **Render (`apps/api`)**:
   - `CDN_BASE_URL`: URL Worker (hoặc custom domain gắn vào Worker, vd: `https://cdn.example.com`)
   - `CDN_SIGNING_SECRET`: Giống hệt secret đã đặt trên Worker.
4. *(Tùy chọn)* Nếu không đặt `CDN_BASE_URL`, backend sẽ tự động quay về redirect trực tiếp bằng S3 Presigned URL của Backblaze B2 như cũ.

> [!NOTE]
> `caches.default` của Cloudflare chỉ hoạt động đầy đủ khi Worker được gắn **custom domain** (zone trên Cloudflare); trên subdomain `*.workers.dev`, cache API có thể không lưu giữa các POP.

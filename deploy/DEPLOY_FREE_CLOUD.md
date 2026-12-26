# Hướng dẫn Deploy Miễn Phí: Hugging Face Spaces + Cloudflare Pages + Cron Worker

Kiến trúc 100% cloud miễn phí (không cần chạy trên máy cá nhân, không cần thẻ thanh toán):
- **Backend (`apps/api`):** Hugging Face Spaces (Docker SDK, CPU Basic Free: 2 vCPU / 16 GB RAM, tích hợp sẵn `yt-dlp` + `ffmpeg` + PO Token server `bgutil-ytdlp-pot-provider`).
- **Frontend (`apps/web`):** Cloudflare Pages.
- **Database:** Neon PostgreSQL Free.
- **Storage:** Backblaze B2 Private Bucket Free (10 GB, LRU tự dọn khi vượt 8 GiB).
- **Keep-alive:** Cloudflare Worker Cron Trigger ping `GET /api/ping` mỗi 12 giờ (không đánh thức Neon DB để tiết kiệm compute hours).

---

## 1. Deploy Backend lên Hugging Face Spaces (Docker)

1. Tạo Space mới trên https://huggingface.co/new-space:
   - **SDK:** `Docker` (Blank).
   - **Hardware:** `CPU basic (Free)`.
   - **Visibility:** `Public` *(gọi URL API trực tiếp `https://<user>-<space>.hf.space` không cần Bearer HF token; không đẩy file `.env` hay secret vào repo)*.
2. Trong repo Space, tạo/cập nhật file `README.md` có YAML header ở đầu:
   ```yaml
   ---
   title: MuSound API
   emoji: 🎵
   colorFrom: pink
   colorTo: indigo
   sdk: docker
   app_port: 7860
   ---
   ```
3. Push mã nguồn monorepo cần thiết (`pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`, `tsconfig.base.json`, `packages/shared/`, `apps/api/`) và đặt file `Dockerfile` ở gốc Space (copy nội dung từ `apps/api/Dockerfile`).
4. Vào **Settings → Variables and secrets**, thêm các **Secrets** sau:
   - `NODE_ENV=production`
   - `PORT=7860`
   - `JWT_SECRET=<chuỗi ngẫu nhiên >= 32 ký tự>`
   - `DATABASE_URL=<Neon Postgres connection string>`
   - `DATABASE_URL_UNPOOLED=<Neon direct connection string để chạy migration (tùy chọn)>`
   - `WEB_ORIGIN=https://<ten-du-an>.pages.dev`
   - `COOKIE_SAME_SITE=lax` *(khuyến nghị khi dùng Cloudflare Pages Functions reverse proxy cùng domain để Safari/iOS không chặn cookie; chỉ đổi sang `none` nếu Web gọi trực tiếp cross-site tới `hf.space`)*
   - `ALLOW_REGISTRATION=true` *(đặt `false` sau khi đã tạo tài khoản cá nhân để khóa đăng ký công khai)*
   - `REGISTRATION_INVITE_CODE=<tùy chọn: mã mời khi mở cho bạn bè>`
   - `MAX_USER_UPLOAD_BYTES=524288000` *(mặc định 500 MiB/user; đặt `0` để tắt)*
   - `RUN_MIGRATIONS_ON_STARTUP=true` *(tự chạy `dist/db/migrate.js` khi container khởi động)*
   - `STORAGE_PROVIDER=s3`
   - `S3_ENDPOINT=<Backblaze B2 S3 endpoint>`
   - `S3_REGION=<vd: us-west-004>`
   - `S3_BUCKET=<tên private bucket>`
   - `S3_ACCESS_KEY_ID=<keyID>`
   - `S3_SECRET_ACCESS_KEY=<applicationKey>`
   - *(Tùy chọn)* `CACHE_CONCURRENCY=2`
   - *(Tùy chọn)* `CACHE_MAX_BYTES=8589934592` *(8 GiB)*
   - *(Tùy chọn nếu YouTube chặn IP Space)* `YTDLP_COOKIES_BASE64=<nội dung file cookies.txt của tài khoản Google phụ mã hóa base64>`
     - Tạo nhanh trên PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("cookies.txt"))`
5. Đợi Space build xong, kiểm tra:
   - `https://<user>-<space>.hf.space/api/ping` → trả `200 {"status":"ok","service":"musound-api",...}` (không gọi DB).
   - `https://<user>-<space>.hf.space/api/health` → trả `200` khi `databaseConnected: true` và `storageProvider: "s3"` (trả `503` với `status: "degraded"` nếu mất kết nối DB).
6. **Cấu hình CORS trên Backblaze B2 Private Bucket:**
   - Vì API trả `302 Redirect` sang presigned URL của B2 khi phát file đã cache/upload, đảm bảo rule CORS trên bucket cho phép origin `https://<ten-du-an>.pages.dev` (hoặc custom domain) với method `GET`, `HEAD` và expose header `Content-Range`, `Content-Length`, `Accept-Ranges`.

> [!NOTE]
> `start-container.sh` tự động chạy Drizzle migrations (`dist/db/migrate.js`) khi có `DATABASE_URL`/`DATABASE_URL_UNPOOLED` (trừ khi đặt `RUN_MIGRATIONS_ON_STARTUP=false`), rồi khởi chạy `bgutil-ytdlp-pot-provider` nội bộ ở `http://127.0.0.1:4416` và tự đặt `YTDLP_POT_PROVIDER_URL` nếu bạn chưa cấu hình.

---

## 2. Deploy Frontend lên Cloudflare Pages (Static Export + Same-Origin Proxy)

1. Vào Cloudflare Dashboard → **Workers & Pages → Create → Pages → Connect to Git**.
2. Chọn repo MuSound:
   - **Root directory:** `apps/web` *(để Cloudflare Pages tự nhận diện `apps/web/functions/api/[[path]].ts` làm reverse proxy `/api/*`)*
   - **Build command:** `pnpm --filter @musound/shared build && pnpm --filter @musound/web build:static` *(nếu đặt Root directory ở gốc repo thì dùng `pnpm run build:web:static` và Output directory là `apps/web/out`)*
   - **Build output directory:** `out`
   - **Environment variables:**
     - `NEXT_PUBLIC_API_URL=/` *(chế độ same-origin qua Pages Function, giúp cookie `SameSite=Lax` hoạt động ổn định trên Safari/iOS/Firefox/Brave)*
     - `API_UPSTREAM_URL=https://<user>-<space>.hf.space` *(biến runtime cho Pages Function `functions/api/[[path]].ts`)*
3. Sau khi có domain `https://<ten-du-an>.pages.dev`, cập nhật lại `WEB_ORIGIN` trên Hugging Face Space cho khớp (có thể truyền nhiều origin cách nhau bằng dấu phẩy).
   - *(Lưu ý: nếu đổi sang build Tauri Desktop, đặt `NEXT_PUBLIC_API_URL=https://<user>-<space>.hf.space` khi chạy `build:desktop`; Desktop tự dùng `Authorization: Bearer` và `streamToken` riêng cho `<audio>`).*

---

## 3. Tạo Cloudflare Worker Cron Trigger giữ Space thức

### Cách A — Deploy bằng Wrangler CLI
1. Mở [wrangler.toml](file:///c:/Users/DO%20HUYNH%20DUC/Documents/DOHUYNHDUC/Hoc_tap/myproject/MuSound/deploy/cloudflare-keepalive/wrangler.toml) và thay `API_PING_URL` bằng URL `/api/ping` của Space.
2. Chạy:
   ```powershell
   cd deploy/cloudflare-keepalive
   npx wrangler deploy
   ```

### Cách B — Dán trực tiếp trên Cloudflare Dashboard (không cần cài CLI)
1. Vào **Workers & Pages → Create → Create Worker**, đặt tên `musound-keepalive`.
2. Mở **Edit code**, dán nội dung từ `deploy/cloudflare-keepalive/src/index.ts`.
3. Vào **Settings → Variables** thêm biến `API_PING_URL` = `https://<user>-<space>.hf.space/api/ping`.
4. Vào **Settings → Triggers → Cron Triggers → Add Cron Trigger**, nhập `0 */12 * * *` (ping mỗi 12 giờ, hoàn toàn đủ giữ HF Spaces thức trước hạn ngủ 48 giờ).
5. Truy cập URL Worker vừa tạo 1 lần để test thủ công → thấy trả `{"ok":true,"status":200,...}` là xong.

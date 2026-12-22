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
   - `WEB_ORIGIN=https://<ten-du-an>.pages.dev`
   - `COOKIE_SAME_SITE=none` *(bắt buộc vì Web ở `pages.dev` còn API ở `hf.space`)*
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
   - `https://<user>-<space>.hf.space/api/health` → xác nhận `databaseConnected: true` và `storageProvider: "s3"`.

> [!NOTE]
> `start-container.sh` tự động khởi chạy `bgutil-ytdlp-pot-provider` nội bộ ở `http://127.0.0.1:4416` và tự đặt `YTDLP_POT_PROVIDER_URL` nếu bạn chưa cấu hình.

---

## 2. Deploy Frontend lên Cloudflare Pages

1. Vào Cloudflare Dashboard → **Workers & Pages → Create → Pages → Connect to Git**.
2. Chọn repo MuSound:
   - **Root directory:** `apps/web`
   - **Build command:** `pnpm --filter @musound/shared build && pnpm --filter @musound/web build` *(hoặc cấu hình theo adapter Cloudflare Pages đang dùng)*
   - **Environment variables:**
     - `NEXT_PUBLIC_API_URL=https://<user>-<space>.hf.space`
3. Sau khi có domain `https://<ten-du-an>.pages.dev`, cập nhật lại `WEB_ORIGIN` trên Hugging Face Space cho khớp (có thể truyền nhiều origin cách nhau bằng dấu phẩy).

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

# Hướng dẫn phát hành & tự cập nhật MuSound Desktop (Windows)

App Desktop Tauri v2 (`apps/desktop`) sử dụng `tauri-plugin-updater` kết hợp **GitHub Releases + GitHub Actions**:
- Toàn bộ quá trình build, ký số, lưu trữ bộ cài `.exe` và file `latest.json` chạy trên GitHub.
- **0% ảnh hưởng tới Render** (app kiểm tra và tải bản cập nhật thẳng từ `github.com`).
- Dữ liệu người dùng (`LocalLibrary`, `OfflineCache`, phiên đăng nhập) nằm trong `%APPDATA%\com.musound.desktop`, nên cập nhật đè không làm mất dữ liệu.

---

## 1. Thiết lập 1 lần duy nhất

### Bước 1: Chuyển repo GitHub sang Public
Trên GitHub → repo `DucHuynh258/MuSound` → **Settings → Danger Zone → Change visibility → Make public**.

*(Bắt buộc để app Tauri tải được `https://github.com/DucHuynh258/MuSound/releases/latest/download/latest.json` mà không cần token, đồng thời dùng GitHub Actions miễn phí không giới hạn phút.)*

### Bước 2: Tạo cặp khóa ký bản cập nhật (Ed25519)
Chạy trên PowerShell:
```powershell
New-Item -ItemType Directory -Force "$HOME\.tauri" | Out-Null
npx --yes @tauri-apps/cli@2 signer generate --ci -w "$HOME\.tauri\musound.key"
```
Lệnh này tạo 2 file:
- `$HOME\.tauri\musound.key.pub` (Public Key): copy **toàn bộ nội dung** và dán vào trường `plugins.updater.pubkey` trong `apps/desktop/src-tauri/tauri.conf.json` (thay cho chuỗi `REPLACE_WITH_TAURI_SIGNER_PUBLIC_KEY`).
- `$HOME\.tauri\musound.key` (Private Key): giữ bí mật tuyệt đối, **không commit vào repo**.

*(Nếu bạn muốn đặt mật khẩu bảo vệ private key thì bỏ cờ `--ci` và nhớ thêm secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` ở bước 3.)*

### Bước 3: Thêm GitHub Actions Secrets
Trên GitHub → **Settings → Secrets and variables → Actions → New repository secret**, thêm:
- `NEXT_PUBLIC_API_URL`: URL API production trên Render (ví dụ `https://musound-api.onrender.com`, không có dấu `/` cuối).
- `TAURI_SIGNING_PRIVATE_KEY`: dán **toàn bộ nội dung** file `$HOME\.tauri\musound.key`.
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` *(tùy chọn)*: chỉ thêm nếu khi tạo key bạn có đặt mật khẩu.

Sau đó commit và push thay đổi `pubkey` trong `tauri.conf.json` lên nhánh `main`.

---

## 2. Phát hành phiên bản mới (mỗi lần update)

1. Tăng cùng một số `version` (ví dụ `0.1.0` → `0.2.0`) ở 2 file:
   - `apps/desktop/src-tauri/tauri.conf.json` (`"version"`)
   - `apps/desktop/src-tauri/Cargo.toml` (`version = "..."`)
2. Commit, gắn tag và push:
   ```powershell
   git add apps/desktop/src-tauri/tauri.conf.json apps/desktop/src-tauri/Cargo.toml
   git commit -m "chore(desktop): release v0.2.0"
   git tag v0.2.0
   git push origin main --tags
   ```
3. Đợi workflow **Release Desktop (Windows)** trong tab **Actions** chạy xong (~5–10 phút).
4. GitHub Releases tự động đăng bản cài NSIS (`.exe`), chữ ký (`.sig`) và `latest.json`.
   - Người dùng mở app MuSound bản cũ sẽ thấy banner **Có bản cập nhật mới v0.2.0** (hoặc bấm **Kiểm tra cập nhật** ở sidebar / trang Tài khoản).
   - Bấm **Cập nhật ngay** để app tự tải, kiểm tra chữ ký, cài đè và khởi động lại.

> [!NOTE]
> Workflow có bước kiểm tra trước (pre-flight check): tag Git phải khớp chính xác với `v<version>` trong `tauri.conf.json`, và `pubkey` không được để giá trị placeholder.

> [!IMPORTANT]
> Cài đặt lần đầu tiên từ file `.exe` tải bằng trình duyệt có thể bị Windows SmartScreen cảnh báo *"Unknown publisher"* do không mua chứng chỉ Authenticode trả phí (chọn **More info → Run anyway**). Các lần auto-update sau chạy cài đè trực tiếp trong app ở chế độ `passive`.

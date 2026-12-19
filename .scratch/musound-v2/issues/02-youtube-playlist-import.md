# 02: Nhập hàng loạt Playlist từ YouTube URL

**What to build:** Người dùng có thể dán một đường dẫn playlist YouTube hoặc YouTube Music để nhập nhanh hàng loạt metadata bài hát (tối đa 100 bài mỗi lần) vào một `Playlist` mới (tên tùy chọn hoặc lấy theo tiêu đề playlist gốc) hoặc nối vào một `Playlist` hiện có của mình, tự động bỏ qua bài trùng và giữ nguyên thứ tự gốc, không xả tải cache nền hàng loạt lên `StorageProvider`, kèm tóm tắt kết quả sau khi nhập và gợi ý nhập playlist khi dán URL có `list=` ở màn hình Tìm kiếm.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Gói dùng chung cung cấp hằng số giới hạn `MAX_IMPORT_PLAYLIST_TRACKS = 100`, hàm nhận diện YouTube playlist ID từ các dạng URL YouTube / YouTube Music hợp lệ, và các schema nhập/xuất playlist kèm unit test.
- [x] `MusicProvider` hỗ trợ phân giải metadata playlist phẳng (`resolvePlaylist`) trong một lượt trích xuất `yt-dlp`, tôn trọng giới hạn số lượng bài, cờ `truncated` khi vượt giới hạn, và lọc bỏ video riêng tư/đã xóa.
- [x] Endpoint `POST /api/playlists/import-youtube` (yêu cầu đăng nhập) kiểm tra URL hợp lệ, quyền sở hữu nếu chọn `targetPlaylistId`, batch upsert metadata vào bảng `tracks` (tái sử dụng theo `source_id`), chèn vào `playlist_tracks` theo đúng thứ tự gốc, bỏ qua bài trùng lặp, và trả về chi tiết `Playlist` kèm `importedCount`, `skippedCount`, `truncated`.
- [x] Quá trình nhập hàng loạt không tự động kích hoạt tác vụ cache nền lên `StorageProvider` cho toàn bộ bài hát để bảo vệ quota miễn phí của Backblaze B2 (giữ nguyên cơ chế `CacheThreshold` khi nghe hoặc khi bấm Like/tải offline thủ công).
- [x] Giao diện thư viện `Playlist` có hộp thoại "Nhập từ YouTube" cho phép dán URL, tùy chọn đặt tên mới hoặc chọn `Playlist` đích hiện có, hiển thị trạng thái đang phân tích và tóm tắt kết quả sau khi nhập; màn hình Tìm kiếm hiển thị gợi ý nhập cả `Playlist` khi người dùng dán đường dẫn có tham số `list=`.
- [x] Có HTTP seam test (với fake `MusicProvider` và PostgreSQL thật) xác minh nhập tạo `Playlist` mới, nhập nối vào `Playlist` có sẵn, bỏ qua trùng lặp, giữ đúng thứ tự, giới hạn 100 bài (`truncated`), và từ chối URL không hợp lệ hoặc playlist của người dùng khác.

## Comments

- Resolved on `feat/musound-v2` (commit `befea48`, merged at `45e1eb8`; review polish `e3837a6` merged at `d19e87f` extracted shared `upsertYouTubeTracks` / `parseYouTubeUrl` and fixed `truncated` check against filtered valid entries).
- Verified with `pnpm -r typecheck` and `pnpm -r test`.

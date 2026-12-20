# 06: Bấm trực tiếp cả dòng bài hát để phát và đầy đủ nút hành động trong Tìm kiếm YouTube

**What to build:** Cho phép người dùng single-click vào bất kỳ vị trí nào trên dòng bài hát ở mọi danh sách (Tìm kiếm YouTube, Thư viện, `Playlist`, `LocalLibrary`, `OfflineCache`) để phát/tạm dừng ngay lập tức, bỏ nút chữ "Phát" thừa trong Tìm kiếm, và bổ sung đầy đủ nút hành động trực tiếp (Yêu thích, Thêm vào `Playlist`, Tải xuống `OfflineCache` trên `DesktopShell`, Phát tiếp theo, Thêm vào `Queue`) ngay trên từng kết quả tìm kiếm YouTube.

**Blocked by:** 01: Nền tảng chuyển động Apple, phản hồi nút bấm, Micro-Toast và Animation Modal/Drawer; 02: Cơ chế Hàng đợi Up Next tự xóa bài đã nghe và ngăn xếp lịch sử phiên

**Status:** resolved

- [x] Trên toàn bộ các danh sách bài hát (Tìm kiếm YouTube, Kho nhạc đã tải lên/lưu đệm, Nghe gần đây, Bài hát yêu thích, Chi tiết `Playlist`, `LocalLibrary`, `OfflineCache`), single-click vào cả dòng bài hát sẽ phát hoặc tạm dừng bài đó ngay; bỏ hoàn toàn nút chữ `"Phát"` riêng lẻ ở kết quả Tìm kiếm YouTube.
- [x] Hover vào dòng bài hát hiện overlay Play/Pause tinh tế trên ảnh bìa; bài đang phát hiển thị chỉ báo sóng nhạc `PlayingEqualizer` và tiêu đề màu nhấn rõ ràng.
- [x] Kết quả Tìm kiếm YouTube hiển thị trực tiếp đủ các nút trên từng dòng: **Yêu thích**, **Thêm vào `Playlist`**, **Tải xuống Offline** (trên `DesktopShell`), **Phát tiếp theo**, và **Thêm vào `Queue`**. Trên Desktop, nút phụ mặc định dịu nhẹ và sáng rõ khi hover dòng, còn trạng thái đang bật (đã yêu thích, đã tải offline) luôn hiển thị nổi bật; trên Mobile luôn hiện rõ.
- [x] Cơ chế phân giải bài hát YouTube ngầm trong Tìm kiếm tự kiểm tra bài đã tồn tại trong `Library`/kho nhạc theo `sourceId`, lưu bộ đệm cục bộ và gộp các promise đang chạy cùng lúc để thao tác nhiều nút trên cùng một bài không gọi trùng API phân giải; chỉ hiển thị trạng thái tải nhỏ trên đúng nút/dòng đang xử lý.
- [x] Mọi nút hành động phụ trên dòng bài hát (và các modal mở từ dòng) đều chặn lan truyền sự kiện (`stopPropagation`) để không kích hoạt phát/tạm dừng nhầm, đồng thời hiển thị micro-toast kính mờ gọn gàng khi thêm vào hàng đợi / phát tiếp theo / yêu thích / tải offline.
- [x] Chạy `pnpm --filter @musound/web test`, `pnpm --filter @musound/web typecheck`, và `pnpm --filter @musound/web build` đều PASS 100%.

## Comments

- Merged `ticket/v3-06-click-to-play-rows-and-youtube-search-actions` into `feat/musound-v3` at `e762ec0` (feature commit `1442894`).
- Polish pass (`fix/v3-review-polish`, merged at `a02742e`) removed `min-[900px]:opacity-65` from desktop search action buttons to maintain >= 4.5:1 contrast, moved `durationLabel` outside `stopPropagation` wrappers in 4 list components, deferred Like success toast until resolution, and extracted `buildSettledQueueState` in `searchStore.ts`.

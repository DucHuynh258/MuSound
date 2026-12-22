# 02: Cơ chế Hàng đợi Up Next tự xóa bài đã nghe và ngăn xếp lịch sử phiên

**What to build:** Đại tu máy trạng thái `Queue` để hàng đợi luôn chỉ hiển thị 1 bài *Đang phát* và danh sách *Tiếp theo*: mọi bài đã nghe xong hoặc đã chuyển qua sẽ tự động rời `Queue` vào ngăn xếp lịch sử phiên ngầm (`historyStack`) mà không làm hỏng nút Bài trước (`Prev`) hay chế độ Lặp tất cả (`Repeat All`). Khi đang nghe bài `#3` và bấm trực tiếp sang bài `#6` trong `Queue`, bài `#3` rời hàng đợi còn các bài chưa nghe `#4` và `#5` vẫn được giữ nguyên.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Máy trạng thái `Queue` duy trì bất biến: khi đang có bài, `queue[0] === currentTrack` (`queueIndex === 0`), `queue.slice(1)` là danh sách *Tiếp theo*, và `historyStack` lưu tối đa 50 bài đã rời hàng đợi.
- [x] Khi chuyển bài kế tiếp (`nextTrack`) hoặc phát hết bài, bài đang phát rời `Queue` vào `historyStack` (nếu bật `Repeat All`, bài đó đồng thời được nối về cuối `Queue` để lặp liên tục không mất bài); chế độ `Shuffle` chỉ rút bài ngẫu nhiên từ vùng *Tiếp theo* mà giữ nguyên mọi bài chưa nghe còn lại.
- [x] Khi đang ở `#3` và chọn trực tiếp `#6` trong `Queue` (`playQueueIndex`), bài `#3` đi vào `historyStack`, `#6` lên phát ở vị trí `0`, và các bài chưa nghe `#4`, `#5`, `#7`... vẫn giữ nguyên thứ tự trong *Tiếp theo*.
- [x] Nút Bài trước (`prevTrack`) khi `currentTime <= 3s` lấy bài gần nhất từ `historyStack` phát lại và đẩy bài đang phát về đầu *Tiếp theo* (khi `currentTime > 3s` vẫn tua bài hiện tại về `0:00`).
- [x] Bổ sung hành động xóa danh sách chờ (`clearUpcoming`) xóa sạch *Tiếp theo* nhưng giữ nguyên bài đang phát; chặn kéo thả sắp xếp đè lên vị trí `0`; đồng thời bổ sung trạng thái đóng/mở trang Phát nhạc toàn màn hình (`isNowPlayingOpen`).
- [x] `Autoplay` loại trừ đầy đủ các bài trong `queue`, `historyStack`, và `recentlyPlayedTrackIds`; khi nhận gợi ý mới, bài vừa phát xong đi vào `historyStack` và hàng đợi cập nhật bằng danh sách gợi ý mới.
- [x] Giao diện danh sách `Queue` tách rõ 2 khu vực *Đang phát* và *Tiếp theo* (nút Xóa gọi `clearUpcoming`, hỗ trợ tuỳ chọn `theme="adaptive" | "immersive"` và `hideCurrent` để tái sử dụng cho Now Playing); con số badge trên nút Hàng đợi ở thanh phát đếm đúng số bài sắp phát (`Math.max(0, queue.length - 1)`).
- [x] Cập nhật và bổ sung đầy đủ unit test ở seam `playerStore` (bao gồm cả Autoplay và Local track), trong đó có test xác minh trực tiếp kịch bản `#3 → #6` giữ nguyên `#4, #5` và `Prev` quay lại `#3`; `test`, `typecheck`, `build` đều PASS 100%.

## Comments

- Merged `ticket/v3-02-up-next-queue-pruning` into `feat/musound-v3` at `b589a35` (feature commit `de61448`).
- Polish pass (`fix/v3-review-polish`, merged at `a02742e`) ensured Autoplay response filtering also excludes `recentlyPlayedTrackIds` after `clearQueue()` empties `historyStack`, fixed `.np-immersive` contrast in `QueueListContent` (removed `#ff5c77` override, forwarded `theme` to `OfflineDownloadButton`), and added `hideAutoplay`.

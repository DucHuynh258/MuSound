# 05: Trang chủ chuẩn Spotify & Apple Music và di dời khung Tải nhạc lên vào Thư viện

**What to build:** Thiết kế lại hoàn toàn Trang chủ (Tổng quan) thành không gian nghe nhạc và khám phá hiện đại kiểu Spotify / Apple Music với lời chào theo khung giờ, lưới Truy cập nhanh (Quick Picks), các hàng cuộn ngang bìa vuông (*Nghe gần đây*, *Gợi ý cho bạn*, *Playlist của bạn*, *Bài hát yêu thích*), đồng thời dời khung tải nhạc cá nhân lên máy chủ sang mục *Thư viện → Đã tải lên* để Trang chủ sạch tuyệt đối.

**Blocked by:** 01: Nền tảng chuyển động Apple, phản hồi nút bấm, Micro-Toast và Animation Modal/Drawer

**Status:** resolved

- [x] Trang chủ hiển thị lời chào theo khung giờ trong ngày (*Chào buổi sáng / chiều / tối*, tên người dùng) cùng nút truy cập nhanh tài khoản trên Mobile.
- [x] Có lưới Truy cập nhanh (Quick Picks 2 hàng, tối đa 6–8 thẻ ngang gọn) kết hợp thẻ *Bài hát yêu thích* (nếu có), các `Playlist` gần nhất và các bài nghe gần đây; hover vào thẻ hiện nút Play tròn nổi mượt mà để phát ngay trong 1 lần bấm.
- [x] Có các hàng cuộn ngang bìa vuông kiểu Apple Music kèm mũi tên cuộn trái/phải mượt trên Desktop: *Nghe gần đây*, *Gợi ý cho bạn* (gọi endpoint bài liên quan sẵn có dựa trên bài gần nhất/yêu thích và lưu cache theo phiên để chuyển tab không gọi lại liên tục, có skeleton giữ khung tránh CLS lúc tải), *Playlist của bạn* (bấm thẻ mở chi tiết, bấm nút Play tròn trên thẻ phát ngay), và *Bài hát yêu thích* (kèm lối tắt Xem tất cả).
- [x] Khi người dùng mới chưa có lịch sử, playlist hay bài yêu thích, Trang chủ hiển thị 1 thẻ trạng thái trống sạch sẽ kiểu Apple mời tìm bài hát đầu tiên trên YouTube hoặc mở Thư viện.
- [x] Khung tải tệp nhạc cá nhân (`TrackUploadCard`) được gỡ khỏi Trang chủ và đặt gọn gàng trong mục *Thư viện → Đã tải lên* (ngay trên danh sách bài đã tải lên & lưu đệm).
- [x] Toàn bộ thẻ nội dung trên Trang chủ dùng bề mặt đặc (không lạm dụng `.apple-glass` lên content layer), tương phản rõ ở cả Light Mode & Dark Mode; `test`, `typecheck`, `build` PASS 100%.

## Comments

- Merged `ticket/v3-05-home-redesign-and-library-upload` into `feat/musound-v3` at `5beb604` (feature commit `a96b684`).
- Polish pass (`fix/v3-review-polish`, merged at `a02742e`) removed duplicate sibling Play button on track `ShelfCard`s, removed the unrequested `onlyUploadsExist` banner, and wired the *Playlist của bạn* "Xem tất cả" shortcut to filter Library directly to `"playlists"`.

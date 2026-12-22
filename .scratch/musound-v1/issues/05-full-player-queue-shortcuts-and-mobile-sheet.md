# 05: Trình phát hoàn chỉnh, Queue, phím tắt, Media Session & Mobile Player Sheet

**What to build:** Hoàn thiện trải nghiệm trình phát chuẩn Apple Music trên cả Desktop và Mobile/PWA: đầy đủ nút điều khiển (Shuffle, Repeat Off/All/One, Volume/Mute, Next/Prev, Seek), ngăn kéo `Queue` quản lý hàng đợi, phím tắt bàn phím (`Space`, mũi tên, `M`, `/`), đồng bộ điều khiển hệ điều hành qua Media Session API, và Mini-player di động mở thành Full-screen Player Sheet phía trên Tab Bar.

**Blocked by:** 02: Upload nhạc cá nhân & phát trực tiếp qua StorageProvider

**Status:** resolved

- [x] Player store hỗ trợ đầy đủ `Queue` (phát ngay, thêm vào cuối hàng đợi, phát tiếp theo, xóa khỏi hàng đợi, thay đổi thứ tự), Shuffle và 3 chế độ Repeat (Off / All / One).
- [x] Thanh Now Playing trên Desktop có đầy đủ điều khiển âm lượng, tiến độ, Shuffle, Repeat và nút mở/đóng ngăn kéo `Queue`.
- [x] Hỗ trợ phím tắt bàn phím (`Space` phát/tạm dừng, `←`/`→` tua ±5s, `↑`/`↓` âm lượng, `M` tắt tiếng, `/` nhảy vào ô tìm kiếm) mà không kích hoạt nhầm khi đang gõ trong ô nhập liệu.
- [x] Tích hợp Media Session API cập nhật ảnh bìa, tên bài, nghệ sĩ và xử lý nút Play/Pause/Next/Prev từ bàn phím media hoặc màn hình khóa thiết bị.
- [x] Trên màn hình nhỏ (`< 900px`), Mini-player nằm gọn phía trên Tab Bar và mở ra Full-screen Player Sheet (kèm tab xem `Queue`) với vùng chạm tối thiểu `44×44 px`.
- [x] Test unit/integration cho player store xác minh chuyển bài, Shuffle, Repeat Off/All/One và thao tác `Queue`.

## Comments

- Implemented on `ticket/05-player` (`3e3fc20`) and merged into `feat/musound-v1` (`699e5a1`), plus mobile touch-target / typography polish and IFrame volume/mute sync in `fix/review-polish` (`a91fce0`).

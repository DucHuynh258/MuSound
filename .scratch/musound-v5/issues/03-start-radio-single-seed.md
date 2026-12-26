# 03: Tính năng "Tạo Radio từ bài này" (khóa phiên 1 `Seed`)

**What to build:** Từ menu bài hát trên trình phát, dòng hàng đợi hoặc dòng bài hát trong Thư viện, người dùng có thể bấm **Tạo Radio từ bài này** để phát ngay bài đó (nếu chưa phát) và khóa toàn bộ `Autoplay zone` xoay quanh duy nhất bài `Seed` đó theo chế độ khám phá, kèm badge Radio có nút tắt ngay trong hàng đợi.

**Blocked by:** 02 (Gợi ý khám phá thông minh & bộ chọn 3 chế độ trong `Autoplay zone`)

**Status:** ready-for-agent

- [ ] `GET /api/recommendations` hỗ trợ tham số `radio=1`, sử dụng duy nhất 1 `Seed`, áp chế độ `discover` và gắn lý do `Radio theo <tên bài>` trong `reasonByTrackId`.
- [ ] Mở rộng `playerStore` với `radioSeedTrack`, `startRadio(track)` (bỏ qua bài `local`, phát ngay bài nếu khác bài hiện tại, xóa gợi ý cũ trong `Autoplay zone`, bật `autoplayEnabled`, nạp 8 bài Radio mới) và `clearRadioSeed()`.
- [ ] Bắt đầu phát playlist/album mới hoặc chọn một bài không liên quan sẽ tự động xóa `radioSeedTrack` để tránh kẹt ở `Seed` cũ.
- [ ] Trong `Autoplay zone`, khi Radio đang bật, hiển thị badge `Radio: <tên bài>` kèm nút `×` để thoát khóa về chế độ đa seed bình thường.
- [ ] Thêm hành động **Tạo Radio từ bài này** (ẩn với bài `local`) vào menu trình phát, menu dòng trong hàng đợi và các dòng bài hát trong Thư viện, kèm toast xác nhận `Đã tạo Radio theo <tên bài>`.
- [ ] Test backend cho `radio=1` (1 seed, ưu tiên mới, nhãn lý do) và test `playerStore` cho `startRadio`, `clearRadioSeed`, bỏ qua bài `local` và tự hủy khóa khi đổi ngữ cảnh phát.

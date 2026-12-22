# 03: Thanh tua sóng âm tương tác (Waveform Scrubber) và thanh âm lượng Apple tối giản

**What to build:** Thay thế các thẻ `<input type="range">` mặc định của trình duyệt bằng thanh tua sóng âm đặc trưng kiểu Apple (mảnh gọn `4px` lúc nghỉ, nở mượt thành dải sóng âm hữu cơ riêng cho từng `Track` kèm tooltip thời gian khi hover/kéo) và thanh âm lượng frameless mảnh hỗ trợ cuộn chuột, áp dụng đồng bộ cho cả thanh phát đáy Desktop và Mobile.

**Blocked by:** 01: Nền tảng chuyển động Apple, phản hồi nút bấm, Micro-Toast và Animation Modal/Drawer

**Status:** resolved

- [x] Có hàm thuần sinh sóng âm hữu cơ cố định theo mã `Track` (deterministic seeded envelope, mảng giá trị mượt trong `[0.18, 1.0]`), hoạt động nhất quán trên mọi `AudioSource` (kể cả YouTube iframe fallback, `LocalLibrary`, `OfflineCache`) mà không cần giải mã audio, kèm unit test xác minh tính deterministic, độ dài mảng và sự khác biệt giữa các bài.
- [x] Component thanh tua sóng âm duy trì chiều cao vùng tương tác cố định (không gây nhảy layout / CLS = 0): trạng thái nghỉ là thanh pill `4px`; khi hover hoặc kéo tua chuyển mượt sang dải sóng âm 3 lớp màu (đã phát / vùng preview tới con trỏ / chưa phát) kèm tooltip thời gian nổi bám theo con trỏ chuột.
- [x] Thanh tua hỗ trợ pointer capture khi kéo ra ngoài ranh giới, chạm kéo mượt trên Mobile, đầy đủ bàn phím (`role="slider"`, `ArrowLeft`/`ArrowRight` ±5s, `Home`/`End`, `aria-valuetext`), tuỳ chọn `theme="adaptive" | "immersive"`, và tuỳ chọn hiển thị thời gian tổng hoặc thời gian còn lại (`-1:35`).
- [x] Component thanh âm lượng Apple tối giản (pill `4px` nở `6px` + hiện chấm thumb tròn tinh tế khi hover/kéo/focus), hỗ trợ kéo pointer capture, cuộn con lăn chuột tăng/giảm ±5%, phím mũi tên, và 2 chế độ `adaptive` / `immersive`.
- [x] Thay thế hoàn toàn `<input type="range">` cũ trên thanh phát đáy Desktop và Mobile Player Sheet bằng 2 component mới; toàn bộ `test`, `typecheck`, `build` PASS 100%.

## Comments

- Merged `ticket/v3-03-waveform-scrubber-volume` into `feat/musound-v3` at `a4f6252` (feature commit `b73e77b`).
- Polish pass (`fix/v3-review-polish`, merged at `a02742e`) extracted shared `clamp01`/`getRatioFromClientX` helper into `apps/web/src/lib/slider.ts` with unit tests.

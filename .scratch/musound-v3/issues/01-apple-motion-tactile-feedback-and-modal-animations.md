# 01: Nền tảng chuyển động Apple, phản hồi nút bấm, Micro-Toast và Animation Modal/Drawer

**What to build:** Thiết lập hệ thống chuyển động chuẩn Apple (`cubic-bezier(0.32, 0.72, 0, 1)`), phản hồi hover/press xúc giác thống nhất cho toàn bộ nút bấm và dòng tương tác, chỉ báo sóng nhạc nhỏ (`PlayingEqualizer`) cho bài đang phát, hệ thống thông báo kính mờ nhỏ gọn (micro-toast), và animation vào/ra mượt mà (kèm Portal chống kẹt `transform`/`overflow`) cho toàn bộ modal, drawer và form tạo playlist inline hiện có.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Hệ thống CSS token bổ sung đường cong chuyển động Apple (`--ease-apple`, thời lượng ngắn 160–340ms), lớp nút/hàng/thẻ tương tác có `cursor: pointer`, hiệu ứng hover mượt và press feedback (`active:scale-[0.95]`), cùng token Clear Liquid Glass cho nền tối Now Playing — tuân thủ tuyệt đối phân lớp Liquid Glass (chỉ dùng kính mờ cho tầng chức năng nổi) và tôn trọng `prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast`.
- [x] Có component chỉ báo sóng nhạc 3 cột mảnh cho bài đang phát (chuyển động khi `isPlaying`, dừng tĩnh khi tạm dừng hoặc `prefers-reduced-motion: reduce`).
- [x] Có store thông báo micro-toast gọn nhẹ và viewport kính mờ nổi phía trên thanh phát đáy (Desktop & Mobile), hỗ trợ `role="status"` / `aria-live="polite"`, thay thế thông báo mới gọn gàng khi thao tác liên tiếp, tự ẩn sau ~2.4 giây, kèm unit test cho store.
- [x] Có helper quản lý vòng đời mount/unmount gọn nhẹ (không cài thêm thư viện ngoài) giúp modal/drawer hoàn tất animation thoát trước khi gỡ khỏi DOM.
- [x] Tất cả modal và drawer hiện có (Queue drawer, Lyrics drawer, Playlist picker modal, YouTube playlist import dialog, form tạo playlist inline ở Sidebar và Thư viện) đều có animation vào và ra mượt mà; các modal toàn màn hình render qua Portal vào `document.body` (có guard SSR an toàn) và chặn sự kiện click lan truyền xuống dòng phía dưới.
- [x] Chạy `pnpm --filter @musound/web test`, `pnpm --filter @musound/web typecheck`, và `pnpm --filter @musound/web build` đều PASS 100%.

## Comments

- Merged `ticket/v3-01-apple-motion-toast-modals` into `feat/musound-v3` at `749045b` (feature commit `a0fcb0a`).
- Polish pass (`fix/v3-review-polish`, merged at `a02742e`) added `useDialogA11y` (capture-phase Escape stack, Tab focus trap, focus restore), immersive `ToastViewport` centering/glass styling, deferred Like toast timing, and missing `.apple-press` coverage.

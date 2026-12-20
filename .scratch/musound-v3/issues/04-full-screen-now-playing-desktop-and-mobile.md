# 04: Trang Phát nhạc toàn màn hình (Now Playing) cho Desktop & Mobile kiểu Apple Music

**What to build:** Tạo trải nghiệm Phát nhạc toàn màn hình nhập vai khi người dùng bấm vào ảnh bìa bài hát trên thanh phát: nền ảnh bìa làm mờ pha tối (immersive dark ambient canvas) đạt chuẩn tương phản cao ở cả Light và Dark mode, bố cục 2 cột trên Desktop (ảnh bìa + điều khiển bên trái, Hàng đợi / Lời bài hát bên phải) và nâng cấp Mobile Player Sheet đồng bộ phong cách Apple Music (không thêm thanh reaction emoji SharePlay).

**Blocked by:** 01: Nền tảng chuyển động Apple, phản hồi nút bấm, Micro-Toast và Animation Modal/Drawer; 02: Cơ chế Hàng đợi Up Next tự xóa bài đã nghe và ngăn xếp lịch sử phiên; 03: Thanh tua sóng âm tương tác (Waveform Scrubber) và thanh âm lượng Apple tối giản

**Status:** resolved

- [x] Trên Desktop (`>= 900px`), bấm vào ảnh bìa bài hát trên thanh phát đáy (có hiệu ứng hover zoom nhẹ + icon mở rộng tinh tế) sẽ mở lớp phủ Now Playing toàn màn hình với animation trượt/phóng mượt, tự đóng các drawer `Queue`/`SyncedLyrics` bên ngoài, và đóng lại mượt bằng nút `X` góc trên trái hoặc phím `Esc`.
- [x] Nền toàn màn hình dùng chính ảnh bìa bài hát phóng lớn làm mờ phủ lớp tối chuyển sắc (hoạt động mượt cả với ảnh bìa YouTube không dính CORS, fallback sang màu chiết xuất từ metadata khi không có ảnh bìa, và chuyển nền đặc tối khi bật `prefers-reduced-transparency`), đảm bảo chữ trắng và điều khiển đạt tương phản ≥ 4.5:1 trên mọi ảnh bìa sáng/tối.
- [x] Bố cục Desktop 2 cột chuẩn Apple Music: thanh trên gồm nút đóng `X` kính mờ góc trái và cụm âm lượng kính pill góc phải; cột trái hiển thị ảnh bìa vuông lớn (co nhẹ khi Pause, nở đầy khi Play), tên bài, nghệ sĩ, nút Yêu thích/Tải xuống/Playlist, thanh tua sóng âm với thời gian đã phát & còn lại (`-1:35`), cụm transport rộng thoáng; cột phải chuyển đổi giữa `Queue` (kèm pill bật/tắt `Autoplay` và nút Xóa *Tiếp theo*) và `SyncedLyrics` bằng 2 nút kính nổi góc dưới phải; khi tắt cả 2 panel thì cột trái tự căn giữa mượt mà.
- [x] Nâng cấp Mobile Player Sheet (`< 900px`) dùng chung nền ảnh bìa mờ pha tối, bỏ thanh segmented tab đóng hộp ở đỉnh, chuyển 2 nút `SyncedLyrics` và `Queue` xuống thanh đáy; khi mở Hàng đợi hoặc Lời bài hát sẽ thu gọn phần đầu thành mini-header (ảnh bìa nhỏ + tên bài + nút Yêu thích + hàng pill Shuffle/Repeat/Autoplay) trong khi vẫn giữ thanh tua và transport ở phía dưới; không thêm thanh emoji SharePlay.
- [x] Các thành phần dùng chung (`LyricsContent`, `LikeButton`, `OfflineDownloadButton`, cụm nút điều khiển) hỗ trợ chế độ `theme="immersive"` sắc nét trên nền tối; `test`, `typecheck`, `build` PASS 100%.

## Comments

- Merged `ticket/v3-04-full-screen-now-playing` into `feat/musound-v3` at `cb579e8` (feature commit `8ed4ae3`).
- Polish pass (`fix/v3-review-polish`, merged at `a02742e`) fixed immersive active icon contrast (`var(--accent-text)` >= 4.5:1), removed `opacity-75` on inactive desktop lyrics, replaced `maxWidth`/`marginLeft` transitions with compositor-only `transform`+`opacity`, removed numeric `%` beside desktop volume pill, added `hideAutoplay` to eliminate duplicate Mobile Queue Autoplay toggle, and wired viewport-guarded `useDialogA11y` focus trap/Escape.

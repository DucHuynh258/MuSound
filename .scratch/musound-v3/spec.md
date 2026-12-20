# Đặc tả Kỹ thuật: MuSound v3.0 — Apple-Clean UI/UX Overhaul

**Status:** resolved

## Problem Statement

Sau bản MuSound v2.0, hệ thống đã đầy đủ các tính năng cốt lõi (Hybrid `StreamProxy` + `CachedTrack`, `SyncedLyrics`, nhập `Playlist` YouTube, `Autoplay`, `DesktopShell` Tauri v2 với `LocalLibrary` và `OfflineCache`). Tuy nhiên, trải nghiệm giao diện và tương tác hằng ngày (UI/UX) vẫn còn nhiều điểm thô và chưa đạt độ tinh tế như Apple Music / Spotify:

1. Thanh tua thời lượng và thanh âm lượng đang dùng thanh trượt mặc định của trình duyệt, thiếu điểm nhấn tương tác và chưa thật gọn gàng.
2. Hiệu ứng hover và phản hồi khi nhấn trên các nút bấm còn mờ nhạt, thiếu cảm giác xúc giác (tactile) và chưa có phản hồi ngắn (toast) rõ ràng.
3. `Queue` hiện giữ nguyên cả các bài đã nghe qua ở phía trên bài đang phát, gây rối danh sách chờ.
4. Khi chọn nhạc (đặc biệt trong tìm kiếm và các danh sách bài hát), người dùng phải nhắm bấm vào nút "Phát" hoặc nút tròn nhỏ thay vì bấm trực tiếp vào cả dòng bài hát.
5. Nhiều modal và drawer (hàng đợi, lời bài hát, chọn playlist, nhập playlist YouTube, form tạo playlist) xuất hiện và biến mất đột ngột không có chuyển động.
6. Trang chủ (Tổng quan) hiện hiển thị danh sách dọc đơn điệu cùng khung tải tệp âm thanh lên máy chủ, chưa mang lại không gian khám phá và nghe nhạc tức thì kiểu Spotify / Apple Music.
7. Trên màn hình rộng (Desktop), bấm vào ảnh bìa bài hát trên thanh phát chưa mở được trang Phát nhạc toàn màn hình (Now Playing) nhập vai như Apple Music / Spotify; bản Mobile vẫn dùng khung tab đóng hộp trên đỉnh.
8. Trong kết quả tìm kiếm YouTube, các nút hành động quen thuộc như Yêu thích, Thêm vào hàng đợi / Phát tiếp theo, và Tải xuống Offline chưa xuất hiện trực tiếp như ở danh sách bài đã nghe.

## Solution

Xây dựng **MuSound v3.0** tập trung toàn diện vào nâng cấp UI/UX và luồng tương tác phía client theo ngôn ngữ thiết kế tối giản, sạch sẽ chuẩn **Apple HIG** (giữ nguyên hệ màu Light/Dark và phân lớp Liquid Glass từ v2, không màu mè thừa, không thay đổi schema cơ sở dữ liệu hay hạ tầng \$0):

1. **Thanh tua sóng âm tương tác (Waveform Scrubber) & thanh âm lượng Apple tối giản:** Trạng thái nghỉ là thanh pill mảnh gọn; khi hover hoặc kéo tua, thanh nở mượt lộ dải sóng âm hữu cơ riêng cho từng `Track` kèm nhãn thời gian nổi theo con trỏ chuột (hoạt động mượt trên mọi `AudioSource` kể cả YouTube iframe fallback, `LocalLibrary`, và `OfflineCache`). Thanh âm lượng tùy biến mảnh, hiện nút kéo tinh tế khi hover/kéo và hỗ trợ cuộn chuột.
2. **Trang Phát nhạc toàn màn hình (Now Playing) cho Desktop & Mobile:** Bấm vào ảnh bìa trên thanh phát mở lớp phủ toàn màn hình với nền ảnh bìa làm mờ pha tối (immersive dark ambient canvas) đảm bảo độ tương phản cao ở cả Light/Dark mode. Trên Desktop bố cục 2 cột (trái: ảnh bìa lớn, thông tin, thanh tua sóng âm với thời gian còn lại, cụm transport; phải: chuyển đổi mượt giữa `Queue` có nút `Autoplay`/Xóa và `SyncedLyrics`, hoặc thu gọn để căn giữa ảnh bìa). Trên Mobile đồng bộ nền mờ tràn viền, chuyển nút Lời bài hát & Hàng đợi xuống thanh đáy, thu gọn mini-header khi mở danh sách chờ (không thêm thanh reaction emoji SharePlay).
3. **Trang chủ kiểu Spotify & Apple Music:** Thay thế giao diện tổng quan cũ bằng không gian "Nghe ngay" gồm lời chào theo khung giờ, lưới Truy cập nhanh (Quick Picks), và các hàng cuộn ngang bìa vuông (*Nghe gần đây*, *Gợi ý cho bạn* dùng nguồn bài liên quan sẵn có, *Playlist của bạn*, *Bài hát yêu thích*). Khung tải nhạc cá nhân lên máy chủ được dời gọn sang mục *Thư viện → Đã tải lên*.
4. **Cơ chế `Queue` tự xóa bài đã nghe (Up Next):** Hàng đợi chỉ hiển thị 1 bài *Đang phát* và danh sách *Tiếp theo*. Ngay khi chuyển bài, bài đã nghe tự động rời `Queue` vào lịch sử phiên ngầm (`historyStack`) để nút Bài trước và chế độ Lặp tất cả vẫn hoạt động trọn vẹn. Đặc biệt, khi đang nghe bài `#3` và nhảy trực tiếp sang bài `#6` trong `Queue`, các bài chưa nghe `#4` và `#5` vẫn được giữ nguyên trong *Tiếp theo*.
5. **Bấm trực tiếp cả dòng bài hát để phát & đầy đủ nút trong Tìm kiếm:** Cho phép single-click vào toàn bộ dòng bài hát ở mọi danh sách (bỏ nút chữ "Phát" thừa ở Tìm kiếm), kèm overlay Play trên ảnh bìa khi hover và cột sóng equalizer nhỏ cho bài đang phát. Kết quả tìm kiếm YouTube hiển thị trực tiếp đầy đủ nút Yêu thích, Thêm vào `Playlist`, Tải xuống `OfflineCache` (trên `DesktopShell`), Phát tiếp theo, và Thêm vào `Queue` với cơ chế phân giải bài hát ngầm có bộ đệm chống gọi trùng.
6. **Phản hồi xúc giác, Micro-Toast & Animation đồng bộ:** Chuẩn hóa hiệu ứng hover/press mượt cho toàn bộ nút bấm, bổ sung thanh thông báo kính mờ nhỏ gọn khi thêm hàng đợi/yêu thích/tải offline, và thống nhất chuyển động vào/ra theo đường cong Apple (`cubic-bezier(0.32, 0.72, 0, 1)`) cho tất cả modal, drawer và sheet, tôn trọng đầy đủ `prefers-reduced-motion` và `prefers-reduced-transparency`.

## User Stories

### Thanh tua sóng âm & Thanh âm lượng
1. As a listener, I want the seek bar to look like a minimal thin pill at rest and smoothly expand into an organic waveform when I hover or drag over it, so that scrubbing feels tactile and distinctive without visual clutter.
2. As a listener, I want a floating timestamp tooltip to follow my pointer while hovering or dragging the waveform scrubber, so that I can jump to an exact moment accurately.
3. As a listener, I want the waveform scrubber to work smoothly and consistently across all `AudioSource` types (direct stream, `CachedTrack`, YouTube iframe fallback, `LocalLibrary`, and `OfflineCache`) without extra network downloads, so that the experience never degrades.
4. As a listener, I want a clean frameless Apple-style volume slider that subtly expands on hover/drag and responds to mouse wheel scrolling, so that adjusting volume feels effortless and refined.
5. As a keyboard user, I want both the waveform scrubber and volume slider to support standard slider keyboard navigation and ARIA announcements, so that playback controls remain fully accessible.

### Trang Phát nhạc toàn màn hình (Now Playing)
6. As a desktop listener, I want clicking the album artwork on the bottom player bar to open an immersive full-screen Now Playing view with a blurred ambient background derived from the current `Track` artwork, so that I can enjoy a focused Apple Music-style listening experience.
7. As a desktop listener, I want the full-screen Now Playing view to display large album artwork, track metadata, favorite/download/playlist actions, the waveform scrubber with elapsed and remaining time, and playback transport controls on the left, alongside a switchable `Queue` or `SyncedLyrics` panel on the right, so that everything I need is harmoniously organized.
8. As a desktop listener, I want to toggle the right-side `Queue` and `SyncedLyrics` panels on or off from bottom-right glass pills—smoothly centering the artwork when both panels are hidden—so that I can choose between multitasking and pure focus.
9. As a desktop listener, I want opening the full-screen Now Playing view to automatically close any floating side drawers and allow dismissing smoothly via the top-left close button or the `Esc` key, so that modal layers never stack awkwardly.
10. As a mobile listener, I want the full-screen player sheet to share the same dark-tinted blurred-artwork aesthetic with bottom toggles for `SyncedLyrics` and `Queue` (collapsing the artwork into a compact top header when viewing the queue or lyrics), so that mobile and desktop feel like one cohesive Apple-inspired product.
11. As a listener in either Light Mode or Dark Mode, I want the full-screen Now Playing canvas to maintain crisp legibility and contrast even when the album artwork is very bright, so that text and controls are always easy to read.

### Trang chủ kiểu Spotify & Apple Music
12. As a listener, I want the Home screen to greet me by time of day and present a compact Quick Picks grid of my Liked Songs, recent `Playlist` collections, and recently played tracks, so that I can resume listening in a single click.
13. As a listener, I want the Home screen to organize my music into clean horizontal scrollable artwork shelves (*Nghe gần đây*, *Gợi ý cho bạn*, *Playlist của bạn*, and *Bài hát yêu thích*) with circular hover play buttons on cards, so that browsing feels modern and inspiring like Spotify and Apple Music.
14. As a listener, I want the *Gợi ý cho bạn* shelf on Home to surface related tracks seeded from my recent listening or likes without re-fetching unnecessarily when switching tabs, so that music discovery feels instant and lightweight.
15. As a listener, I want the file upload card moved out of Home and placed inside *Thư viện → Đã tải lên*, so that Home remains purely focused on listening and discovery while personal uploads remain easy to access.
16. As a new listener with no listening history or playlists yet, I want Home to display a clean empty state inviting me to search my first song or open my library, so that I immediately know how to start.

### Hàng đợi phát (`Queue`) tự xóa bài đã nghe
17. As a listener, I want `Queue` to show only the currently playing `Track` and upcoming tracks (*Tiếp theo*), automatically removing tracks once they have finished or been skipped past, so that the queue never accumulates stale played songs.
18. As a listener, I want jumping directly from track `#3` to track `#6` inside `Queue` to remove only the already-played `#3` while keeping unplayed tracks `#4` and `#5` intact in *Tiếp theo*, so that I do not lose upcoming songs I still want to hear.
19. As a listener, I want the Previous button to still rewind to the previously played track from a hidden session history stack—placing the current track back at the top of *Tiếp theo*—so that removing played tracks from `Queue` never breaks backward navigation.
20. As a listener, I want Repeat All mode to cycle played tracks back to the end of *Tiếp theo* instead of losing them, and `Autoplay` to continue excluding recently played tracks cleanly, so that continuous listening behaves predictably.
21. As a listener, I want a Clear action in `Queue` that clears upcoming tracks without stopping the currently playing song, and a queue badge on the bottom bar that counts only upcoming tracks, so that queue controls match standard streaming apps.

### Chọn bài trực tiếp & Nút hành động trong Tìm kiếm
22. As a listener, I want single-clicking anywhere on a track row across Search, `Library`, `Playlist`, `LocalLibrary`, and `OfflineCache` to play or pause that `Track` immediately without having to aim for a separate "Phát" button, so that starting music feels effortless.
23. As a listener, I want hovering a track row to reveal a subtle play/pause overlay on its artwork and the currently playing row to show a small animated equalizer indicator, so that playback status is immediately clear at a glance.
24. As a listener searching YouTube, I want direct buttons on every search result row to Like, add to a `Playlist`, save to `OfflineCache` (on `DesktopShell`), Play Next, and Enqueue—with silent background resolution and caching so repeated actions on the same song do not duplicate requests—so that I can curate music straight from search results without having to play the song first.
25. As a listener clicking an action button (Like, Queue, Playlist, Download) on a track row, I want that click to never accidentally trigger row playback, so that row interactions remain predictable.

### Phản hồi nút bấm, Micro-Toast & Animation Modal/Drawer
26. As a listener, I want every button and interactive row across the app to have smooth hover transitions, subtle press feedback, and pointer cursors, so that the entire interface feels responsive and crafted.
27. As a listener, I want a lightweight frosted-glass micro-toast notification when I add a track to `Queue`, toggle Like, or start an offline download, so that I receive clear confirmation without disruptive alerts.
28. As a listener, I want every modal, drawer, popover, and inline creation panel (Queue drawer, Lyrics drawer, Playlist picker, YouTube playlist import dialog, Now Playing overlay, and inline playlist forms) to animate smoothly on both enter and exit using Apple's easing curve, and honor `prefers-reduced-motion` and `prefers-reduced-transparency`, so that transitions feel fluid and accessible.

## Implementation Decisions

- **Ngôn ngữ thiết kế & Phân lớp Apple HIG:**
  - Giữ nguyên bảng màu Light/Dark và màu nhấn đỏ Apple Music từ v2.
  - Tuân thủ nghiêm nguyên tắc 2 lớp của Liquid Glass: chỉ áp dụng hiệu ứng kính mờ cho tầng chức năng nổi (Sidebar, thanh phát đáy, drawer, modal, toast, nút nổi trên Now Playing); tầng nội dung (thẻ trên Trang chủ, danh sách bài hát) dùng bề mặt đặc.
  - Thống nhất đường cong chuyển động Apple (`cubic-bezier(0.32, 0.72, 0, 1)`), tốc độ ngắn gọn (`160ms` cho nút, `260ms–340ms` cho modal/drawer/sheet), giữ kích thước vùng chạm tối thiểu `44×44px` trên Mobile và `28×28px` trên Desktop, và tôn trọng `prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast`.
- **Thanh tua sóng âm & Thanh âm lượng:**
  - Mô-đun tạo sóng âm thuần túy sinh mảng biên độ hữu cơ cố định theo mã `Track` (deterministic seeded envelope) thay vì giải mã Web Audio API, đảm bảo hoạt động 100% trên cả luồng dự phòng YouTube iframe và không tốn thêm băng thông.
  - Thanh tua duy trì chiều cao vùng tương tác cố định để tránh dịch chuyển bố cục (zero layout shift) khi chuyển giữa trạng thái pill mảnh và trạng thái sóng âm.
  - Thanh âm lượng tùy biến hỗ trợ kéo pointer capture, phím mũi tên và cuộn con lăn chuột (±5%).
- **Bất biến Máy trạng thái `Queue` (Client Player Store):**
  - Mọi trạng thái phát tuân thủ bất biến:
    ```text
    When active:  queue[0] === currentTrack, queueIndex === 0
    Upcoming:     queue.slice(1)   (badge count = Math.max(0, queue.length - 1))
    Played:       pushed onto historyStack (capped at 50) and removed from queue
    Jump #3 → #6: historyStack.push(#3); queue = [#6, #4, #5, #7, ...] (unplayed #4, #5 preserved)
    Prev (<=3s):  prev = historyStack.pop(); queue = [prev, ...queue] (current moves to top of Upcoming)
    Repeat All:   on nextTrack, played queue[0] goes to historyStack AND appends to tail of queue
    Clear UpNext: queue = queue.slice(0, 1) (keeps currentTrack playing)
    ```
  - Chặn kéo thả sắp xếp đè lên vị trí `0` (bài đang phát luôn cố định đầu danh sách).
- **Trang Phát nhạc toàn màn hình (Now Playing):**
  - Dùng chính ảnh bìa thật làm lớp nền mờ phóng lớn phủ lớp tối chuyển sắc (tránh giới hạn CORS canvas đối với ảnh YouTube và đảm bảo tương phản chữ trắng ≥ 4.5:1 trên mọi ảnh bìa), fallback về màu chiết xuất từ metadata khi bài không có ảnh bìa.
  - Trên Desktop, mở Now Playing tự đóng các ngăn kéo `Queue`/`SyncedLyrics` bên ngoài; đóng lại bằng nút đóng hoặc phím `Esc`. Các thành phần con dùng chung (`QueueListContent`, `LyricsContent`, `LikeButton`, `OfflineDownloadButton`, cụm nút điều khiển) hỗ trợ chế độ hiển thị `immersive` để tái sử dụng sạch mà không nhân bản logic.
- **Trang chủ (Home) & Di dời Upload:**
  - Trang chủ kết hợp dữ liệu sẵn có từ `Library` (yêu thích, nghe gần đây), `Playlist`, và gợi ý bài liên quan (cache theo `seedTrackId` trong phiên để tránh gọi lặp API).
  - Khung tải tệp nhạc cá nhân được chuyển vào *Thư viện → Đã tải lên*.
- **Click-to-Play & Hành động trực tiếp trên Kết quả Tìm kiếm:**
  - Toàn bộ dòng bài hát là vùng bấm phát/tạm dừng trực tiếp; mọi nút phụ trên dòng và lớp phủ modal (render qua Portal gắn vào `document.body` để không bị kẹt bởi `transform`/`overflow` của dòng) đều chặn lan truyền sự kiện (`stopPropagation`).
  - Trong Tìm kiếm YouTube, mọi hành động trên ứng viên chưa có trong DB dùng chung một hàm phân giải có bộ đệm theo `sourceId` (kiểm tra trước trong danh sách bài đã tải/yêu thích/lịch sử và gộp các promise đang chạy cùng lúc) để tránh gọi trùng endpoint phân giải.
  - Nút hành động giữ trực tiếp trên dòng (không ẩn sau menu `...`), làm mờ nhẹ lúc nghỉ trên Desktop và sáng rõ khi hover dòng (trạng thái đang bật như đã yêu thích/đã tải luôn sáng rõ).
- **Animation Modal/Drawer & Micro-Toast:**
  - Bổ sung một trình bao bọc vòng đời mount/unmount gọn nhẹ (không cài thêm thư viện animation bên ngoài) để mọi modal/drawer hoàn tất hiệu ứng thoát trước khi gỡ khỏi DOM.
  - Bổ sung store thông báo micro-toast gọn nhẹ cho các phản hồi nhanh (thêm hàng đợi, yêu thích, tải offline).

## Testing Decisions

- **Nguyên tắc kiểm thử:** Chỉ kiểm thử hành vi quan sát được từ bên ngoài (state transitions, output thuần, build/typecheck), không kiểm thử chi tiết nội bộ CSS/DOM dễ vỡ.
- **Các seam kiểm thử ưu tiên (tận dụng tối đa seam sẵn có):**
  1. **Seam `playerStore` (có sẵn — seam chính):** Kiểm thử đầy đủ máy trạng thái `Queue` v3: tự xóa bài đã nghe vào `historyStack`; nhảy `#3 → #6` giữ nguyên `#4, #5`; `prevTrack` khôi phục `#3` và đẩy `#6` về đầu *Tiếp theo*; `Repeat All` xoay vòng không mất bài; `Shuffle` không làm mất bài chưa nghe; `clearUpcoming` giữ nhạc đang phát; `Autoplay` loại trừ đúng `historyStack` + `queue` + `recentlyPlayedTrackIds`; và đóng/mở trạng thái Now Playing.
  2. **Seam hàm thuần sinh sóng âm (mới, tương tự seam `artworkColor` và `playerShortcuts`):** Kiểm thử tính deterministic theo `trackId`, độ dài mảng khớp `barCount`, mọi biên độ nằm trong `[0.18, 1.0]`, và hai bài khác nhau sinh hình sóng khác nhau.
  3. **Seam `toastStore` (mới, nhỏ gọn):** Kiểm thử hiển thị, thay thế thông báo mới khi thao tác liên tiếp, và tự động ẩn sau thời gian cấu hình.
  4. **Seam kiểm chứng tích hợp Web:** Toàn bộ unit tests hiện có + mới PASS, kiểm tra kiểu tĩnh TypeScript sạch lỗi, và build production Next.js thành công không lỗi SSR/hydration (đặc biệt với các Portal modal).
- **Prior art trong codebase:** Theo đúng phong cách unit test Vitest đang dùng cho các store (`playerStore`, `libraryStore`, `lyricsStore`) và pure helpers (`artworkColor`, `playerShortcuts`).

## Out of Scope

- Không thay đổi schema cơ sở dữ liệu PostgreSQL hoặc thêm API backend mới (tái sử dụng hoàn toàn các endpoint hiện có gồm liên quan/related, likes, playlists, resolve YouTube, lyrics).
- Không triển khai tính năng nghe chung (SharePlay) hay thanh thả cảm xúc emoji như trong ảnh minh họa di động của Apple Music.
- Không giải mã toàn bộ file audio bằng Web Audio API để vẽ sóng âm thực (nhằm tương thích 100% với YouTube iframe fallback và tránh tốn băng thông).
- Không gom các nút hành động trên dòng bài hát vào menu `...` (theo quyết định của người dùng giữ các nút trực tiếp trên dòng).
- Không cài thêm thư viện animation nặng bên ngoài (dùng CSS transitions + helper vòng đời nhẹ chuẩn Apple).

## Further Notes

- Toàn bộ các quyết định thiết kế đã được thống nhất qua 2 vòng phỏng vấn và kiểm tra mã nguồn hiện trạng (baseline 19 file test / 72 tests PASS, typecheck sạch).
- Bước tiếp theo trong quy trình phát triển: chạy `/to-tickets` dựa trên file spec này để tách thành các vertical-slice tickets độc lập dưới `.scratch/musound-v3/issues/`, sau đó triển khai bằng `/implement-spec` hoặc `/implement` theo từng ticket.

## Comments

- Resolved on branch `feat/musound-v3` via `/implement-spec` (tickets 01–06 merged with zero conflicts, followed by parallel Standards & Spec code reviews and polish pass `a02742e`).
- Final verification (`@musound/web`): 24 test files / 103 tests PASS, `typecheck` exit 0, `next build` exit 0.

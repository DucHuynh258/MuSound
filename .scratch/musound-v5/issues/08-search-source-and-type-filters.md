# 08: Tìm kiếm đa nguồn (`YouTube Music` / `YouTube`) & Lọc loại nội dung

**What to build:** Trang Tìm kiếm cho phép người dùng mặc định tìm bản nhạc chuẩn trên **YouTube Music** (lọc theo **Bài hát**, **Album**, **Playlist**, **Video nhạc**) hoặc chủ động chuyển sang **YouTube** để tìm đủ các video remix, cover, live, mashup hay nonstop dài không bị lọc cắt thời lượng. Kết quả Album/Playlist hiển thị dạng lưới thẻ mở thẳng chi tiết trong ứng dụng kèm nút phát nhanh và lưu 1 chạm, vẫn giữ nguyên luồng dán link video/playlist.

**Blocked by:** 03 (Tính năng "Tạo Radio từ bài này"), 05 (Màn hình chi tiết Album / Playlist YouTube Music & Lưu vào Thư viện 1 chạm)

**Status:** ready-for-agent

- [ ] Mở rộng schema tìm kiếm dùng chung với `SearchSource` (`ytmusic | youtube`), `SearchFilterType` (`song | video | album | playlist`), và `collections` tùy chọn trong phản hồi tìm kiếm.
- [ ] Mở rộng `search` trong lớp metadata và `GET /api/search` để nhận `source` và `type` (cache tách riêng theo `${source}:${type}:${query.toLowerCase()}`): `youtube` giữ nguyên toàn bộ kết quả video không lọc cắt thời lượng/từ khóa và fail-open về `yt-dlp` qua `HybridMusicProvider`; `ytmusic` hỗ trợ đủ `song` (backfill video nếu `< 5`), `video`, `album` và `playlist`.
- [ ] Mở rộng `searchStore` với `source`, `filterType`, `collections`, action `setSource` (chuyển sang `youtube` dùng mức video) và `setFilterType`; tự động tìm lại khi đổi bộ lọc nếu đã có từ khóa đã tìm.
- [ ] Nâng cấp giao diện Tìm kiếm: segmented toggle **YouTube Music / YouTube**, dải pill lọc **Bài hát / Album / Playlist / Video nhạc** khi ở YouTube Music, lưới thẻ Album/Playlist (mở `ExternalCollectionDetailView`, phát nhanh, lưu 1 chạm), và nút **Tạo Radio** trên từng kết quả bài/video; đảm bảo dán link video và link playlist vẫn hoạt động bình thường trên cả 2 tab.
- [ ] Test backend cho `GET /api/search` (đủ `source`/`type`, không lọc cắt ở `youtube`, fail-open `yt-dlp`, tách key cache) và test `searchStore` khi đổi bộ lọc và nhận `collections`.

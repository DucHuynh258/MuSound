# 03: Trang chủ Cold-Start cho người đã chọn gu (kệ chính, album, thể loại & `Track feedback`)

**What to build:** Người dùng mới hoàn tất onboarding (0 lượt nghe, 0 like, 0 `Playlist`) vào Trang chủ không còn gặp màn hình chào mừng rỗng mà thấy ngay 3–4 kệ nhạc sống động bám sát nghệ sĩ và thể loại đã chọn: **Dành cho gu nhạc của bạn** (20 bài có nút Làm mới, `Tạo Radio từ bài này`, `Không quan tâm`), **Album từ nghệ sĩ bạn chọn**, tối đa 2 kệ **Tuyển chọn theo thể loại bạn thích**, và kệ cộng đồng. Phản hồi tiêu cực áp dụng ngay lập tức để ẩn bài và hạ điểm nghệ sĩ dù từng chọn trong onboarding.

**Blocked by:** 01 (Nền tảng `TasteProfile` & Onboarding 2 bước), 02 (Thịnh hành cộng đồng MuSound)

**Status:** ready-for-agent

- [ ] Mở công khai `getArtistProfile` trên lớp metadata YouTube Music (tái sử dụng cache 6 giờ; nếu ID không phải `UC...` thì tìm theo tên nghệ sĩ hoặc fallback song catalog) và mở rộng `getAlbumsForArtists` nhận thêm danh sách `artistIds` từ onboarding.
- [ ] Xây dựng service điều phối cold-start cho trạng thái `cold` + đã chọn gu: gom ứng viên từ tối đa 4 `tasteArtists` (xoay vòng khi `refresh=1`) cộng `similarArtistTracks` và tối đa 2 `tasteGenres`, chỉ boost bài cộng đồng khớp nghệ sĩ đã chọn hoặc ngôn ngữ/script phù hợp, lọc bài rác/`Suppression`, áp dụng điều chỉnh `artistFeedbackScore` (kể cả nghệ sĩ onboarding), dedupe `songKey`, cap tối đa 2 bài/nghệ sĩ, và `upsertYouTubeTracks` để mọi bài đều có UUID `Track` hợp lệ.
- [ ] Hoàn thiện `GET /api/recommendations/home` (hỗ trợ `limit` và `refresh=1`) trả về `primaryShelf`, `genreShelves` (tối đa 2), `communityShelf`, và nhãn lý do gợi ý (`taste_artist`, `taste_genre`, `community_trending`).
- [ ] Cập nhật `GET /api/explore/home-albums` lấy thêm `tasteArtists` (ID và tên) từ `UserPreferences` khi người dùng chưa có hoặc có ít lịch sử nghe/like.
- [ ] Cập nhật Trang chủ để gọi `loadHomeFeed` và `loadHomeAlbums` ngay cả khi chưa có lịch sử nghe/like/playlist (nếu có `tasteArtists`), hiển thị các kệ **Dành cho gu nhạc của bạn** (kèm Làm mới, Tạo Radio, Không quan tâm gọi `Track feedback`), **Album từ nghệ sĩ bạn chọn** (đổi thành "bạn thích" khi rời giai đoạn `cold`), và kệ thể loại; tự làm mới cache ngay sau khi lưu/chỉnh sửa onboarding.
- [ ] Bổ sung test backend và frontend kiểm chứng: 0 lịch sử nhưng có `tasteArtists` vẫn nhận đủ bài/album hợp lệ, không trộn bài cộng đồng lệch gu, `Không quan tâm`/`Suppression` loại bài ngay lập tức, dedupe `songKey`, và cap 2 bài/nghệ sĩ.

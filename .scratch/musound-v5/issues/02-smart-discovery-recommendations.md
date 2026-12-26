# 02: Gợi ý khám phá thông minh & bộ chọn 3 chế độ trong `Autoplay zone`

**What to build:** `Autoplay zone` ưu tiên đề xuất các bài hát chưa từng nghe hợp gu thay vì lặp lại lịch sử nghe. Hệ thống nhận diện bài đã nghe theo cả `trackId` lẫn `songKey` chuẩn hóa, áp dụng cooldown 14 ngày, khai thác thêm bài nổi bật từ nghệ sĩ tương tự (`Similar Artists`) trên YouTube Music, ưu tiên fallback bài YouTube chưa nghe trong PostgreSQL, trả nhãn lý do rõ ràng và cung cấp bộ chuyển 3 chế độ (`Khám phá`, `Cân bằng`, `Quen thuộc`) ngay trên vùng `Autoplay zone` đồng bộ theo tài khoản.

**Blocked by:** 01 (Đồng bộ tùy chọn người dùng trên PostgreSQL)

**Status:** ready-for-agent

- [ ] Mở rộng schema phản hồi gợi ý dùng chung với `mode` và `reasonByTrackId` (`{ kind, label, seedTrackId? }`), giữ tương thích ngược với `reasonSeedByTrackId`.
- [ ] Mở rộng `getUserTasteSignals` bằng truy vấn giới hạn (300 lượt nghe gần nhất + `likes`) để tính `heardTrackIds`, `heardSongKeys`, cooldown 14 ngày (`recentCooldownTrackIds`, `recentCooldownSongKeys`), và `recentSessionArtistKeys` (20 bài gần nhất).
- [ ] Mở rộng lớp metadata YouTube Music với `getDiscoveryPool(sourceId)` chạy song song `getUpNext` và `getRelated`, tách riêng `relatedSongs`, `upNextSongs`, `similarArtists` (lấy top tracks từ tối đa 3 nghệ sĩ tương tự, cache profile 6 giờ) và giữ tương thích ngược với các mock chỉ có `getRelated`.
- [ ] Tách ứng viên thành 2 rổ **Novel** và **Familiar**, chấm điểm bài mới bằng position + consensus + channel (`related_song` / `similar_artist` cao hơn `up_next`) + fresh-artist + clamped artist feedback (không cộng ưu ái nghệ sĩ quen cho bài mới), và áp đúng tỉ lệ cho `discover` (~100% mới), `balanced` (~75% mới / 25% quen, xen kẽ dẫn đầu bằng bài mới) và `familiar` (~30% mới / 70% quen); giữ nguyên quy tắc `Suppression` 90 ngày của `Track feedback`.
- [ ] Cập nhật fallback PostgreSQL để ưu tiên các `Track` YouTube người dùng chưa từng nghe (không trùng `songKey`, không bị chặn) trước khi lùi về cùng nghệ sĩ, thư viện hoặc lịch sử nghe.
- [ ] `GET /api/recommendations` chấp nhận tham số `mode` (mặc định đọc từ `user_preferences`), trả `mode` và nhãn lý do tiếng Việt chi tiết trong `reasonByTrackId`.
- [ ] Trên giao diện `Autoplay zone`, hiển thị nhãn lý do mới cho từng bài gợi ý và thêm bộ chọn 3 chế độ (`Khám phá` / `Cân bằng` / `Quen thuộc`); đổi chế độ cập nhật `preferencesStore` và làm mới ngay các bài gợi ý mà không ảnh hưởng các bài người dùng tự thêm.
- [ ] Test phủ khử trùng `songKey`, cooldown 14 ngày, tỉ lệ 3 chế độ, mở rộng nghệ sĩ tương tự, fallback ưu tiên bài chưa nghe, nhãn lý do, và test `playerStore` khi đọc/đổi `discoveryMode`.

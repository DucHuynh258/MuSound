# 05: Màn hình chi tiết Album / Playlist YouTube Music & Lưu vào Thư viện 1 chạm

**What to build:** Người dùng có thể mở xem trước bất kỳ Album (`MPREb_...`) hoặc Playlist công khai YouTube Music nào ngay trong MuSound để xem metadata và danh sách bài hát, bấm Phát tất cả / Xáo trộn hoặc phát lẻ từng bài, và bấm **Lưu vào Thư viện** 1 chạm để biến thành `Playlist` cá nhân mà không làm phát sinh bản ghi rác trong bảng `tracks` khi chỉ mở xem trước.

**Blocked by:** 04 (Tách component kệ dùng chung & cập nhật điều hướng)

**Status:** ready-for-agent

- [ ] Định nghĩa schema dùng chung cho `ExternalCollectionKind` (`album | playlist`), `SearchCollectionCandidate`, `ExternalCollectionDetail`, phản hồi chi tiết bộ sưu tập và input `import-collection`.
- [ ] Bổ sung `getCollectionDetail(kind, id)` ở lớp metadata YouTube Music (LRU cache 30 phút, hỗ trợ album và playlist, **không** ghi bản ghi vào PostgreSQL khi xem trước) và endpoint `GET /api/explore/collections/:kind/:id`.
- [ ] Tách helper transaction nhập playlist dùng chung giữa `POST /api/playlists/import-youtube` và endpoint mới `POST /api/playlists/import-collection` (hỗ trợ tên tùy chọn và `targetPlaylistId`, chống trùng và giữ nguyên hành vi cũ).
- [ ] Thêm state cache chi tiết bộ sưu tập trong `exploreStore` và state `selectedCollection` ở shell ứng dụng để mở màn hình chi tiết từ bất kỳ tab nào (Trang chủ, Khám phá, Tìm kiếm) và quay lại đúng tab xuất phát.
- [ ] Xây dựng `ExternalCollectionDetailView` hiển thị ảnh bìa, nhãn loại, tên, nghệ sĩ/mô tả, năm, số bài, danh sách bài hát, thao tác từng bài (yêu thích, thêm vào playlist, phát tiếp, thêm hàng đợi, Tạo Radio), nút `Phát tất cả` / `Xáo trộn` (ưu tiên resolve bài đầu nhanh để phát ngay theo ADR-0001) và nút `Lưu vào Thư viện` 1 chạm kèm toast có nút mở `Playlist` vừa tạo.
- [ ] Test backend cho `GET /api/explore/collections/:kind/:id`, `POST /api/playlists/import-collection` (kể cả xác minh không chèn rác vào bảng `tracks` khi preview), và test unit cho `exploreStore`.

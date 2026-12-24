# 09: Gợi ý tìm kiếm tức thì (Autocomplete) & Lịch sử tìm kiếm gần đây

**What to build:** Khi focus vào ô tìm kiếm trống, người dùng thấy tối đa 10 từ khóa tìm kiếm gần đây (đồng bộ qua PostgreSQL) có nút xóa từng mục và xóa tất cả. Khi gõ từ khóa (không phải URL, từ 2 ký tự trở lên), hệ thống hiển thị dropdown gợi ý tức thì theo đúng nguồn đang chọn (`YouTube Music` / `YouTube`) và hỗ trợ chọn nhanh bằng bàn phím.

**Blocked by:** 01 (Đồng bộ tùy chọn người dùng trên PostgreSQL), 08 (Tìm kiếm đa nguồn `YouTube Music` / `YouTube` & Lọc loại nội dung)

**Status:** ready-for-agent

- [ ] Thêm schema phản hồi `SearchSuggestionsResponse`, phương thức `getSearchSuggestions(query, source)` ở lớp metadata (LRU cache 15 phút, tối đa 8 gợi ý sạch), và endpoint `GET /api/search/suggestions?q=...&source=...`.
- [ ] Mở rộng `searchStore` với `suggestions`, `loadingSuggestions`, và `loadSuggestions(query)`.
- [ ] Trong giao diện Tìm kiếm: khi focus ô rỗng hiện danh sách `recentSearches` từ `preferencesStore` kèm nút xóa từng mục và `Xóa tất cả`; khi gửi tìm kiếm không phải URL tự lưu vào `recentSearches`.
- [ ] Khi gõ ≥ 2 ký tự (không phải URL), debounce gọi `loadSuggestions` và hiển thị tối đa 8 gợi ý hỗ trợ điều hướng bàn phím (`ArrowUp`, `ArrowDown`, `Enter`, `Escape`) và đóng dropdown khi chọn hoặc click ra ngoài.
- [ ] Test backend cho `GET /api/search/suggestions` (validation, cache, giới hạn 8 mục) và test `searchStore` cho `loadSuggestions` (kể cả xóa gợi ý khi input rỗng).

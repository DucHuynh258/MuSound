# 01: Đồng bộ tùy chọn người dùng trên PostgreSQL (`user_preferences`)

**What to build:** Người dùng có các tùy chọn khám phá (`discoveryMode`, `exploreRegion`) và danh sách tối đa 10 từ khóa tìm kiếm gần nhất (`recentSearches`) được lưu bền vững theo tài khoản trên PostgreSQL để đồng bộ giữa Web, PWA và Desktop. Giao diện cập nhật lạc quan tức thì khi thay đổi và đồng bộ nền về máy chủ, tự nạp khi đăng nhập và xóa sạch khi đăng xuất.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Định nghĩa schema và kiểu dùng chung cho `DiscoveryMode` (`discover | balanced | familiar`), `ExploreRegion` (`VN | US | KR | JP | GB`), `MAX_RECENT_SEARCHES = 10`, `UserPreferences`, và payload cập nhật từng phần.
- [ ] Thêm bảng `user_preferences` (quan hệ 1–1 với `users`, xóa cascade) kèm migration Drizzle idempotent và cập nhật migration journal.
- [ ] Triển khai `GET /api/preferences` (yêu cầu đăng nhập, trả về mặc định `balanced` / `VN` / `[]` nếu chưa có dòng) và `PATCH /api/preferences` (validate bằng Zod, upsert, chuẩn hóa `recentSearches`: trim, bỏ rỗng, khử trùng không phân biệt hoa thường, giữ tối đa 10 mục mới nhất).
- [ ] Xây dựng `preferencesStore` ở frontend với các action nạp khi đăng nhập, xóa khi đăng xuất, cập nhật lạc quan `discoveryMode`, `exploreRegion`, thêm/xóa/xóa hết `recentSearches` và đồng bộ nền an toàn trước race condition.
- [ ] Test backend cho `GET/PATCH /api/preferences` (mặc định, validation lỗi, cập nhật từng phần, khử trùng và giới hạn 10 từ khóa) và test unit cho `preferencesStore`.

# 05: Phân trang gọn & Trang chủ 20 mục

**What to build:** Thêm component `Pager` gọn (`‹  2 / 5  ›`, ẩn khi chỉ có 1 trang) cho các danh sách trong Thư viện; chuyển Lịch sử sang phân trang server (`GET /api/history?page=&pageSize=`); nâng các hàng Trang chủ lên 20 mục với nút `‹ ›` lật đúng 1 trang (không có chỉ báo trang).

**Blocked by:** None

**Status:** resolved

- [x] Schema `historyListResponseSchema` hỗ trợ `page`, `pageSize`, `total` tùy chọn; `GET /api/history` hỗ trợ phân trang server giữ nguyên mặc định không tham số.
- [x] `pagination.ts`, `usePagination.ts`, `Pager.tsx` (accessibility + reduced motion).
- [x] Áp dụng `Pager` cho Yêu thích (20), Lịch sử server (20), Đã tải lên (20), Playlist (12), Offline (20), Nhạc trên máy (20).
- [x] `HomeView` và `homeRecommendations.ts`: `MAX_SHELF_ITEMS = 20`, đa seed (tối đa 3), lật trang theo `clientWidth`.
- [x] Test `library.test.ts`, `pagination.test.ts`, `homeRecommendations.test.ts`.

## Comments

- Verified `pagination.test.ts` (2/2), `homeRecommendations.test.ts` (5/5), and `library.test.ts` server pagination assertions. Footer border around `Pager` only renders when `totalPages > 1`.

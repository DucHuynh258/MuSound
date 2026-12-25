# 01: Nền tảng `TasteProfile` & Onboarding 2 bước (tạo, bỏ qua, chỉnh sửa trong Tài khoản)

**What to build:** Người dùng mới đăng nhập (hoặc tài khoản cũ có `OnboardingStatus` là `pending` và chưa có lịch sử nghe, bài yêu thích hay `Playlist`, trừ chế độ Offline trên `DesktopShell`) được mở wizard toàn màn hình 2 bước để chọn `ExploreRegion`, 1–5 thể loại/tâm trạng và nghệ sĩ yêu thích (gợi ý động từ YouTube Music kèm ô tìm kiếm trực tiếp, luôn có nút **Bỏ qua**). Lựa chọn được lưu bền vững trong `UserPreferences` trên PostgreSQL và có thể xem/chỉnh sửa lại bất cứ lúc nào tại mục **Gu âm nhạc của bạn** trong màn hình Tài khoản.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Định nghĩa schema dùng chung và mở rộng `UserPreferences` với `onboardingStatus` (`"pending" | "completed" | "skipped"`), `onboardingCompletedAt`, `tasteArtists` (tối đa 10), `tasteGenres` (tối đa 5), `ArtistCandidate`, hằng số giới hạn và schema request/response cho onboarding.
- [x] Thêm migration PostgreSQL idempotent mở rộng bảng `user_preferences` với 4 cột mới (`onboarding_status`, `onboarding_completed_at`, `taste_artists`, `taste_genres`) và đăng ký vào migration journal.
- [x] Mở rộng service `UserPreferences` để chuẩn hóa/dedupe `tasteArtists` & `tasteGenres`, hỗ trợ hoàn tất và bỏ qua onboarding.
- [x] Bổ sung `searchArtists(query, region)` (LRU cache 30 phút) và `getSuggestedArtists(region, genreParams)` (gom từ overview vùng và tối đa 2 thể loại, enrichment có giới hạn concurrency, LRU cache 6 giờ, fallback tĩnh gọn theo 5 vùng `VN`/`US`/`KR`/`JP`/`GB` khi YouTube Music lỗi/rỗng) trên lớp metadata YouTube Music và `MusicProvider`.
- [x] Mount router `/api/onboarding` có xác thực gồm `GET /suggestions`, `GET /artists/search`, `POST /complete` (yêu cầu ≥ 1 nghệ sĩ hoặc ≥ 1 thể loại), và `POST /skip`.
- [x] Mở rộng `preferencesStore` và client API với trạng thái onboarding, `saveOnboardingTaste`, `skipOnboardingFlow` và dọn sạch khi đăng xuất.
- [x] Xây dựng `OnboardingWizard` toàn màn hình responsive (hỗ trợ `mode="initial"` có nút **Bỏ qua** ở mọi bước và `mode="edit"` điền sẵn lựa chọn cũ, có nút **Đóng** và Escape), bước 1 chọn khu vực + thể loại, bước 2 gợi ý động + tìm kiếm debounced 300ms + chip bỏ chọn nhanh (khuyến khích ≥ 3 nghệ sĩ).
- [x] Tự động kích hoạt wizard trong app shell chỉ khi đã đăng nhập, không ở chế độ Offline trên `DesktopShell`, mọi store đã nạp xong, `onboardingStatus === "pending"` và `history === 0 && likes === 0 && playlists === 0`.
- [x] Thêm thẻ **Gu âm nhạc của bạn** kèm nút **Chỉnh sửa gu âm nhạc** trong màn hình Tài khoản để mở wizard ở `mode="edit"`.
- [x] Bổ sung test backend (`supertest` cho `/api/onboarding/*` và `/api/preferences`, bao gồm fallback tĩnh khi YouTube Music lỗi) và test frontend (`preferencesStore` + predicate tự động mở wizard).

## Comments

- Implemented in `30f82f0` and merged into `feat/musound-v6` at `1ec1e8c` (migration `0008_user_preferences_taste_profile.sql` applied).
- Review polish `eb6240e` (merged `c40972d`) kept Step 1 `exploreRegion` local until Save and extracted shared `EXPLORE_REGION_LABELS`.
- Verified: 32/32 targeted API tests, 222/222 web tests, and final full suite on `c40972d` (`419/419` tests, `typecheck`, `build` green).

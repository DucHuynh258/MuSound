# 02: Gợi ý đa seed & lọc bản trùng/rác (API)

**What to build:** Xây dựng `GET /api/recommendations` trộn tối đa 3 seed, lọc video rác (> 12 phút hoặc tiêu đề kiểu compilation/mix/playlist nhưng giữ "remix"), gộp bản trùng theo `songKey`, loại trừ bài bị chặn trong `track_feedback`, và áp dụng cùng bộ lọc cho `GET /api/tracks/:id/related`.

**Blocked by:** 01

**Status:** resolved

- [x] Service `apps/api/src/services/recommendations.ts`: `isJunkCandidate`, `songKey`, `interleaveBySeed`, `getRecommendations`, `queryFallbackRelatedTracks`.
- [x] Route `GET /api/recommendations?seeds=...&exclude=...&limit=8` mount tại `/api/recommendations`.
- [x] `GET /api/tracks/:id/related` tái sử dụng `getRecommendations`.
- [x] Test `apps/api/src/recommendations.test.ts` bao phủ unit test lọc rác/trùng/trộn và HTTP seam test đa seed/chặn.

## Comments

- Verified `apps/api/src/recommendations.test.ts` (4/4 passed) and `apps/api/src/related.test.ts` (5/5 passed).

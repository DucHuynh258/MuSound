# Đặc tả Kỹ thuật: MuSound v6.0 — Hệ thống Đề xuất Nhạc cho Người mới (Cold-Start & Warm-up)

**Status:** ready-for-agent

## Problem Statement

Hiện tại trong MuSound, người dùng mới tạo tài khoản (hoặc tài khoản cũ chưa từng nghe nhạc, thả tim hay tạo `Playlist`) rơi vào trạng thái **Cold-Start** hoàn toàn:

1. **Trang chủ trống trơn, không có nhạc để bấm nghe ngay:** Khi người dùng chưa có lịch sử nghe, bài yêu thích hay `Playlist`, Trang chủ chỉ hiển thị một thẻ chào mừng tĩnh kèm các nút chuyển tab, khiến trải nghiệm lần đầu bị đứt gãy.
2. **Hệ thống đề xuất bắt buộc phải có bài `Seed`:** Endpoint gợi ý chính hiện trả lỗi nếu thiếu `Seed` track, và kệ album cá nhân hóa trên Trang chủ trả danh sách rỗng khi người dùng chưa có lịch sử hay lượt thích.
3. **Thiếu luồng thu thập khẩu vị ban đầu (Onboarding) và giai đoạn chuyển tiếp (`Warm-up`):** Người dùng không có cách khai báo nhanh khu vực, thể loại hay nghệ sĩ yêu thích khi mới vào ứng dụng (hoặc chỉnh sửa lại sau này). Ngoài ra, nếu chỉ dùng dữ liệu lịch sử ngay từ bài nghe đầu tiên, một lượt bấm nghe thử ngẫu nhiên có thể làm toàn bộ gợi ý trên Trang chủ và `Autoplay zone` lệch khỏi gu mong muốn.
4. **Chưa tận dụng tín hiệu cộng đồng MuSound:** Dù bảng `tracks`, `likes` và `play_history` đều lưu dùng chung trên PostgreSQL, hệ thống chưa khai thác độ phổ biến nội bộ từ các bài nguồn `youtube` công khai để hỗ trợ gợi ý cho người mới và tạo kệ thịnh hành riêng của cộng đồng MuSound.

## Solution

Xây dựng trọn vòng đời đề xuất **Cold-Start → Warm-up → Personalized** phù hợp với kiến trúc hiện có của MuSound (PostgreSQL + Drizzle, `youtubei.js` InnerTube + bộ nhớ đệm `LRUCache`, Next.js 15 + Zustand, Tauri v2 `DesktopShell`; tuân thủ ADR-0001, ADR-0002, ADR-0003):

1. **Onboarding nhẹ 2 bước (có nút "Bỏ qua") & cho phép chỉnh sửa lại gu:**
   - Tự động mở wizard toàn màn hình cho người dùng đăng nhập khi trạng thái khởi tạo đang là `pending` **và** tài khoản chưa có lịch sử nghe, bài thích hay `Playlist` nào (bỏ qua khi ở chế độ Offline trên `DesktopShell`). Tài khoản cũ đã có dữ liệu sẵn không bị làm phiền.
   - Bước 1 cho phép chọn khu vực nghe chính (`ExploreRegion`: `VN`, `US`, `KR`, `JP`, `GB`, mặc định `VN`, đồng bộ thẳng vào `UserPreferences`) và 1–5 thể loại/tâm trạng (ánh xạ trực tiếp tới danh mục Moods & Genres của YouTube Music).
   - Bước 2 gợi ý động danh sách nghệ sĩ nổi bật theo khu vực và thể loại vừa chọn (cache 6 giờ, kèm danh sách tĩnh nhỏ dự phòng khi YouTube Music lỗi/rỗng) kết hợp ô tìm kiếm nghệ sĩ trực tiếp. Khuyến khích chọn ≥ 3 nghệ sĩ (tối đa 10), cho phép hoàn tất linh hoạt khi có ≥ 1 nghệ sĩ hoặc ≥ 1 thể loại, và luôn có nút **Bỏ qua** ở mọi bước.
   - Cho phép xem và chỉnh sửa lại gu âm nhạc bất cứ lúc nào tại mục **Gu âm nhạc của bạn** trong màn hình **Tài khoản**.
2. **Đề xuất Hybrid (YouTube Music + Cộng đồng MuSound):**
   - Khai thác hồ sơ nghệ sĩ, nghệ sĩ tương tự, danh mục thể loại/tâm trạng và bảng xếp hạng khu vực từ YouTube Music kết hợp với bảng xếp hạng **Thịnh hành cộng đồng MuSound** từ PostgreSQL.
   - Tín hiệu cộng đồng chỉ tổng hợp các `Track` có `AudioSource` là `youtube` (tuyệt đối loại trừ file `upload` cá nhân để bảo vệ quyền riêng tư), ưu tiên số người dùng khác nhau tương tác, hoạt động **không cần ngưỡng người dùng tối thiểu** (có ≥ 1 bài đủ điều kiện là hiển thị), sử dụng cửa sổ 30 ngày gần nhất và tự fallback sang toàn thời gian nếu cửa sổ 30 ngày trống.
   - Kệ **Đang thịnh hành trên MuSound** luôn tách riêng trên Trang chủ. Trong kệ gợi ý chính, nếu người dùng đã chọn gu thì chỉ cộng điểm boost cho các bài cộng đồng khớp nghệ sĩ hoặc ngôn ngữ/gu đã chọn; nếu người dùng bỏ qua onboarding thì pha trực tiếp tối đa ~25% bài cộng đồng vào kệ nổi bật (~75% bảng xếp hạng khu vực).
3. **Chuyển tiếp trượt mượt (`Cold` → `Warming` → `Warm`) & tích hợp `Track feedback` tức thì:**
   - Tính điểm hoạt động `activityScore = số bài nghe tích cực distinct + 2 × số bài đã thích` với ba giai đoạn: `cold` (`0`), `warming` (`1..9`), `warm` (`≥ 10`).
   - Ở `cold`: 100% từ hồ sơ gu (hoặc khu vực + cộng đồng nếu bỏ qua). Ở `warming`: pha trộn trượt tuyến tính giữa hồ sơ gu (`75% → 20%`) và thuật toán multi-seed hành vi (`25% → 80%`) trên cả Trang chủ lẫn `Autoplay zone` (khi không khóa `RadioSeed`). Ở `warm`: hành vi thực tế dẫn dắt chính, hồ sơ gu chỉ còn boost nhẹ và dự phòng khi lịch sử gần đây bị ẩn hết.
   - Mọi phản hồi tiêu cực (`skip`, `Không quan tâm`, `Suppression` 90 ngày) áp dụng ngay lập tức cho bài gợi ý ở giai đoạn `cold`/`warming`, hạ điểm ưu tiên nghệ sĩ tương ứng ngay cả khi nghệ sĩ đó được chọn trong onboarding.
4. **Trang chủ sống động ngay lần mở đầu tiên (3–4 kệ):**
   - Người đã chọn gu thấy: **Dành cho gu nhạc của bạn**, **Album từ nghệ sĩ bạn chọn**, tối đa 2 kệ **Tuyển chọn theo thể loại bạn thích**, và **Đang thịnh hành trên MuSound** (khi có dữ liệu).
   - Người bấm **Bỏ qua** thấy: banner nhắc nhẹ có thể đóng kèm nút **Chọn gu ngay**, **Đang thịnh hành trên MuSound**, **Nổi bật tại [Khu vực]**, và thanh chip nhanh Tâm trạng/Thể loại.

## User Stories

1. As a newly registered listener, I want a lightweight two-step onboarding wizard right after entering the app, so that MuSound immediately learns my initial music taste without feeling tedious.
2. As an impatient listener, I want a visible `Bỏ qua` button on every onboarding step, so that I can jump straight into the app without being blocked by setup.
3. As a listener on step 1 of onboarding, I want to pick my primary `ExploreRegion` (`VN`, `US`, `KR`, `JP`, or `GB`, defaulting to `VN`), so that genres, suggested artists, and fallback charts match my preferred music market.
4. As a listener changing `ExploreRegion` on step 1 of onboarding, I want the available Moods & Genres list to refresh for the selected region and my choice to persist to my `UserPreferences`, so that my region stays synchronized across Home, Explore, and devices.
5. As a listener on step 1 of onboarding, I want to select between 1 and 5 Moods & Genres from YouTube Music categories, so that recommendations cover my vibe even if I select few artists or skip step 2.
6. As a listener on step 2 of onboarding, I want to see a dynamically populated grid of popular artists matching my chosen region and genres, so that I can pick familiar favorites with minimal typing.
7. As a listener on step 2 of onboarding, I want the artist suggestion endpoint to fall back gracefully to a curated regional fallback list if YouTube Music fails or returns empty results, so that onboarding never appears broken.
8. As a listener on step 2 of onboarding, I want a debounced artist search input backed by YouTube Music artist search, so that I can find and select niche or favorite artists not shown in the suggested grid.
9. As a listener on step 2 of onboarding, I want to see chips for every artist I have selected (up to 10) with one-tap removal and a gentle indicator encouraging at least 3 picks, so that I can easily review and curate my choices.
10. As a listener completing onboarding, I want to submit successfully as soon as I have selected at least 1 artist or at least 1 genre, so that I am never blocked unnecessarily.
11. As a listener after saving onboarding, I want Home recommendations and artist albums caches to invalidate and refresh immediately with a confirmation toast, so that my personalized shelves appear right away.
12. As a listener who wants to adjust my initial taste later, I want a `Gu âm nhạc của bạn` card inside the Account screen displaying my current region, genres, and artists with a `Chỉnh sửa gu âm nhạc` button, so that I can reopen the wizard in edit mode and update my profile anytime.
13. As a listener opening the wizard in edit mode from Account, I want my previously saved region, genres, and artists pre-populated, plus a `Đóng` button and Escape key dismissal, so that editing feels safe and reversible.
14. As a new listener with zero plays, likes, or playlists who finished onboarding, I want Home to immediately display a `Dành cho gu nhạc của bạn` shelf of up to 20 playable tracks, so that I can start listening on the very first screen.
15. As a new listener who finished onboarding, I want Home to display an `Album từ nghệ sĩ bạn chọn` shelf sourced from my chosen artists (including direct YouTube Music artist channel lookups), so that I can browse and play full albums matching my taste immediately.
16. As a new listener who selected genres during onboarding, I want Home to display up to 2 genre curation shelves while I am in the `cold` or `warming` stage, so that I can explore tracks and collections across the moods and genres I picked.
17. As a new listener who skipped onboarding, I want Home to never show an empty dead-end screen, displaying instead a dismissible reminder banner with a `Chọn gu ngay` button, regional trending content, community trending tracks (when available), and quick Mood/Genre chips.
18. As a listener who skipped onboarding and dismissed the reminder banner, I want the banner to stay hidden for the current session without blocking playback or navigation, so that Home stays uncluttered.
19. As an existing listener with no listening history, no likes, and no playlists whose onboarding status is still `pending`, I want to receive the same automatic onboarding wizard as a newly registered user, so that no empty account falls into a blank welcome state.
20. As an existing listener who already has play history, likes, or playlists, I want the app to skip the automatic onboarding popup entirely and take me straight to Home, so that my established workflow is never interrupted.
21. As a listener opening MuSound on `DesktopShell` in offline mode, I want the onboarding wizard to stay suppressed and offline/local library behavior to remain unchanged, so that offline listening works seamlessly.
22. As a listener browsing Home, I want a dedicated `Đang thịnh hành trên MuSound` shelf whenever the database has at least one public `youtube` `Track` with a play or like, so that I can discover what other MuSound listeners are enjoying.
23. As a privacy-conscious listener, I want the community trending query to include strictly `youtube` source tracks and completely exclude personal `upload` files and any listener identity metadata, so that private uploads and listening histories are never exposed.
24. As a listener in a small or newly deployed MuSound instance, I want community trending to fall back from the last 30 days to all-time public `youtube` activity if the 30-day window is empty, so that early activity still powers the shelf without waiting for a minimum user threshold.
25. As a listener who completed onboarding, I want the primary recommendation shelf to boost community trending tracks only when they match my selected artists or inferred language/script, so that unrelated trending tracks do not dilute my chosen taste.
26. As a listener who skipped onboarding, I want my fallback primary feed to blend roughly 75% regional chart tracks with up to 25% community trending tracks, so that the default feed balances global freshness with MuSound community favorites.
27. As a listener transitioning from onboarding into real listening (`activityScore` between 1 and 9), I want Home recommendations to blend smoothly from my saved taste profile (`75%` down to `20%`) toward behavioral multi-seed recommendations (`25%` up to `80%`), so that playing one exploratory song does not suddenly overwrite my entire feed.
28. As a listener who reaches `activityScore >= 10` (`warm` stage), I want behavioral multi-seed recommendations to drive my Home feed and `Autoplay zone`, while my saved taste artists remain a gentle tie-breaking boost and fallback if recent history is muted, so that the system adapts naturally as my taste evolves.
29. As a listener in the `warming` stage playing a track without an active `RadioSeed` lock, I want `Autoplay zone` refills to blend a share (~30%) of candidates from my onboarding taste artists with the seed-based pool, so that autoplay stays cohesive with my chosen taste during early sessions.
30. As a listener who actively starts a single-seed `RadioSeed` (`radio=1`), I want Radio to remain locked strictly to that single seed without injecting onboarding artists, so that explicit Radio sessions behave predictably.
31. As a listener receiving cold-start or warming recommendations on Home, I want every recommended track to be persisted as a valid `Track` record before rendering, so that Like, Add to Playlist, Queue, `Tạo Radio từ bài này`, and `Không quan tâm` all work identically to warm recommendations.
32. As a listener disliking a cold-start or warming suggestion via `Không quan tâm` or repeated early skips, I want `Track feedback` and 90-day `Suppression` to apply immediately (and reduce the artist's ranking score even if I originally selected that artist during onboarding), so that negative feedback always overrides static initial choices.
33. As a listener viewing the primary Home shelf, I want a `Làm mới` button that rotates through my onboarding artists and fetches a fresh batch of suggestions, so that I can explore beyond the initial set of tracks.
34. As a listener using Home during cold-start, I want duplicate song uploads (normalized by `songKey`) removed, junk/compilation entries excluded, and a maximum of 2 tracks per artist per batch, so that shelves remain clean and varied.
35. As a listener experiencing a complete upstream failure when loading Home recommendations, I want a graceful error fallback with a `Thử lại` action and quick links to Explore and Search, so that I am never stuck on an infinite skeleton.
36. As a listener using MuSound across Web, Mobile PWA, and `DesktopShell`, I want my onboarding status, completion timestamp, selected artists, and selected genres stored in PostgreSQL inside `UserPreferences`, so that my taste profile syncs automatically across devices.
37. As a listener logging out of my account, I want client-side onboarding state and cached Home feed data cleared completely, so that switching accounts never leaks the previous user's taste profile or recommendations.

## Implementation Decisions

- **Domain & Shared Contracts (`@musound/shared`):**
  - Keep all existing `UserPreferences`, `Track`, `Explore`, and `Recommendation` contracts backward-compatible with safe defaults.
  - Introduce canonical constants: `MAX_TASTE_ARTISTS = 10`, `MAX_TASTE_GENRES = 5`, `WARMUP_ACTIVITY_THRESHOLD = 10`, `COMMUNITY_TRENDING_WINDOW_DAYS = 30`.
  - Define canonical shapes and enums:
    ```ts
    type OnboardingStatus = "pending" | "completed" | "skipped";
    type RecommendationStage = "cold" | "warming" | "warm";

    type TasteArtist = {
      id: string;
      name: string;
      thumbnailUrl?: string | null;
    };

    type TasteGenre = {
      id: string;
      title: string;
      params: string;
    };

    type ArtistCandidate = {
      id: string;
      name: string;
      subtitle?: string | null;
      thumbnailUrl: string | null;
    };
    ```
  - Extend `RecommendationReason` kinds with `"taste_artist"`, `"taste_genre"`, `"community_trending"`, and `"regional_chart"`.
  - Extend `UserPreferences` and partial preference updates with `onboardingStatus` (default `"pending"`), `onboardingCompletedAt` (`string | null`), `tasteArtists` (`TasteArtist[]`), and `tasteGenres` (`TasteGenre[]`).
  - Add schemas for completing onboarding (requires at least 1 artist or 1 genre), onboarding suggestions (`region`, `genres`, `artists`), artist search (`query`, `artists`), and the unified Home feed:
    ```ts
    type HomeFeedResponse = {
      stage: RecommendationStage;
      activityScore: number;
      onboardingStatus: OnboardingStatus;
      primaryShelf: {
        title: string;
        subtitle?: string;
        seedTrackId?: string | null;
        tracks: Track[];
        reasonByTrackId?: Record<string, RecommendationReason>;
      };
      genreShelves: ExploreShelf[];
      communityShelf: {
        title: string;
        subtitle?: string;
        tracks: Track[];
      } | null;
      regionalShelf: ExploreShelf | null;
      moods: MoodGenreItem[];
    };
    ```

- **Database Schema & Migration (`@musound/api`):**
  - Extend the existing 1-to-1 `user_preferences` table rather than creating extra join tables (matching how `recent_searches` is stored):
    - `onboarding_status` (`text`, default `'pending'`, not null)
    - `onboarding_completed_at` (`timestamptz`, nullable)
    - `taste_artists` (`jsonb`, default `'[]'`, not null)
    - `taste_genres` (`jsonb`, default `'[]'`, not null)
  - Add a descending index on `play_history(played_at)` to accelerate 30-day community trending aggregation.
  - Provide an idempotent Drizzle migration (`ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`) registered in the migration journal.

- **Preferences & Onboarding State Service (`@musound/api`):**
  - Normalize `tasteArtists` (trim, dedupe by ID or normalized name, cap at 10) and `tasteGenres` (trim, dedupe by `params` or ID, cap at 5).
  - Add operations to complete onboarding (persists `exploreRegion`, normalized artists/genres, sets `onboarding_status = 'completed'` and `onboarding_completed_at = now()`) and skip onboarding (sets `onboarding_status = 'skipped'`).

- **YouTube Music Artist Metadata Extensions (`@musound/api`):**
  - Respect ADR-0001 and ADR-0002: no new external API keys, no Redis; use existing `LRUCache` inside `@musound/api`.
  - Expose optional `searchArtists`, `getSuggestedArtists`, and public `getArtistProfile` methods on the `MusicProvider` interface so existing mocks remain compatible.
  - `getArtistProfile` reuses the 6-hour artist profile cache. When given an ID that is not a canonical `UC...` YouTube channel ID (e.g. from static fallback), resolve it via `searchArtists` by artist name or fall back to song catalog search.
  - `searchArtists(query, region)` queries YouTube Music artist search, normalizes to `ArtistCandidate`, and caches for 30 minutes in LRU.
  - `getSuggestedArtists(region, genreParams)` aggregates candidate artists from regional explore overview and up to 2 selected mood/genre categories, enriches missing avatars/channel IDs via bounded-concurrency `searchArtists` (max 4 concurrent), caches for 6 hours in LRU keyed by region and sorted genre params, and falls back to a compact static regional list (`VN`, `US`, `KR`, `JP`, `GB`) only when YouTube Music fails or returns empty.
  - Extend `getAlbumsForArtists` to accept optional `artistIds` (`UC...` from onboarding) so Home albums can fetch directly from artist profiles before falling back to album search.

- **Community Trending Service (`@musound/api`):**
  - Aggregate strictly `tracks.source_type = 'youtube'` (never `upload` rows, never exposing user IDs).
  - Compute community popularity score over the last 30 days using:
    `communityScore = 2 * distinctPlayUsers + 0.5 * playCount + 6 * distinctLikeUsers`
  - Require **no minimum user threshold** (any single public `youtube` track with a play or like qualifies). If the 30-day window returns zero rows, automatically fall back to all-time public `youtube` activity.
  - Cache the raw community ranking for 5 minutes in LRU (with a cache-clear helper for tests), then filter per user against `Suppression` and junk-candidate rules.

- **Warm-up Activity Scoring & Cold-Start Orchestration (`@musound/api`):**
  - Extend user taste signal loading to compute:
    - `positivePlayedTrackIds` (distinct played tracks excluding tracks with `track_feedback.score < -0.5` or currently suppressed)
    - `likedTrackCount`
    - `activityScore = positivePlayedTrackIds.size + 2 * likedTrackCount`
    - `stage`: `0` → `"cold"`, `1..9` → `"warming"`, `>= 10` → `"warm"`
  - Define the smooth taste-blending weight function:
    - `activityScore === 0` → `1.0`
    - `1 <= activityScore <= 9` → `Math.max(0.2, 0.75 - ((activityScore - 1) / 8) * 0.55)`
    - `activityScore >= 10` → `0`
  - Build taste candidates by querying up to 4 selected artists (rotating selection when `refresh=1`) plus similar-artist tracks from representative top tracks, and up to 2 selected genres.
  - Enforce community blending rules:
    - Users with saved artists/genres: only boost community tracks matching selected artists or inferred Unicode-script language affinity.
    - Users who skipped onboarding (no saved artists/genres): blend ~75% regional chart tracks with up to ~25% unheard/unsuppressed community tracks.
  - Apply existing quality guards across all stages: `isJunkCandidate`, 90-day `Suppression`, artist feedback score adjustments (overriding initial onboarding preferences when negative), `songKey` deduplication, max 2 tracks per artist cap, and `upsertYouTubeTracks` so every returned item has a persistent `Track` UUID.
  - Coordinate `getHomeRecommendationsFeed`:
    - `cold`: primary shelf is 100% taste candidates (or regional + community fallback if skipped).
    - `warming`: run taste candidates and behavioral multi-seed recommendations in parallel and interleave proportionally to `tasteWeight` / `(1 - tasteWeight)` with deduplication.
    - `warm`: primary shelf uses behavioral multi-seed recommendations with a gentle `+0.25` boost for saved taste artists.
    - Always attach `communityShelf` when ≥ 1 public `youtube` track exists, up to 2 `genreShelves` when `stage !== "warm"` and genres were selected, and `regionalShelf` + `moods` for skipped/cold fallback states.
  - Extend the existing recommendation ranking and `getRecommendations`:
    - Accept optional `tasteArtistKeys` for the gentle `+0.25` boost.
    - When `!radio` and `stage === "warming"` with saved taste artists, mix roughly 30% candidates from up to 2 cached onboarding artists into the pool before ranking so `Autoplay zone` stays aligned during warm-up.

- **API Routes (`@musound/api`):**
  - Mount authenticated `/api/onboarding` router:
    - `GET /suggestions?region=&genres=` — returns localized genres and dynamic/fallback suggested artists.
    - `GET /artists/search?q=&region=` — returns matching YouTube Music artists.
    - `POST /complete` — validates and persists onboarding taste profile, returns updated `UserPreferences`.
    - `POST /skip` — marks onboarding as `skipped`, returns updated `UserPreferences`.
  - Add `GET /api/recommendations/home?limit=&refresh=1` returning `HomeFeedResponse`, keeping `GET /api/recommendations?seeds=...` 100% backward-compatible.
  - Update `GET /api/explore/home-albums` to include `tasteArtists` (channel IDs and names) from `UserPreferences` alongside artists derived from `likes` and `play_history`.

- **Frontend State, Onboarding Wizard & Home Experience (`@musound/web`):**
  - Extend client API helpers and `preferencesStore` with `onboardingStatus`, `onboardingCompletedAt`, `tasteArtists`, `tasteGenres`, `saveOnboardingTaste`, and `skipOnboardingFlow`; reset cleanly on logout.
  - Add caching and in-flight deduplication for `loadHomeFeed` inside the Home recommendations helper (keyed by onboarding status, region, taste signature, and seed key), invalidated whenever taste preferences change or the user logs out.
  - Build a responsive full-screen `OnboardingWizard` overlay matching MuSound's Liquid Glass / Apple HIG design system (reused automatically by `DesktopShell` per ADR-0003) supporting `mode="initial"` (always shows `Bỏ qua`) and `mode="edit"` (pre-filled, shows `Đóng`, supports Escape).
  - Trigger `OnboardingWizard` automatically in the app shell strictly when authenticated, not in Desktop offline mode, all stores hydrated/loaded, `onboardingStatus === "pending"`, and `history === 0 && likes === 0 && playlists === 0`.
  - Add a `Gu âm nhạc của bạn` section with `Chỉnh sửa gu âm nhạc` inside the Account screen.
  - Update Home view to consume `loadHomeFeed` even when the user has zero history/likes/playlists, rendering the dismissible skipped-onboarding banner, dynamic primary shelf (with refresh, `Tạo Radio từ bài này`, and `Không quan tâm` wired to `Track feedback`), artist albums shelf, genre shelves, community trending shelf, and regional shelf + quick Mood/Genre chips. Trigger `loadHomeAlbums` when either library content or saved `tasteArtists` exist. Keep a compact retry/navigation fallback only when upstream calls fail completely.

## Testing Decisions

- **What makes a good test:** Assert external behavior (HTTP status codes, Zod-validated JSON shapes, privacy guarantees, stage/blending ratios, suppression/feedback overrides, preference normalization, store transitions, and wizard trigger invariants) rather than internal helper implementation details.
- **Testing seams (highest seam, reusing repository conventions):**
  1. **Backend HTTP/App seam (`supertest` against `createApp` with mock `MusicProvider` and test PostgreSQL):** covers `/api/onboarding/suggestions`, `/api/onboarding/artists/search`, `/api/onboarding/complete`, `/api/onboarding/skip`, `/api/recommendations/home`, `/api/recommendations` (warming blend vs `radio=1`), `/api/explore/home-albums` (with onboarding artists and zero history), and extended `/api/preferences`.
  2. **Backend service seam (direct module calls with test DB / mock `MusicProvider`):** covers community trending (`youtube`-only, zero `upload` leakage, no minimum user threshold, 30-day → all-time fallback, `Suppression` filtering), `computeTasteWeight`, `activityScore` stage classification (`0` / `1..9` / `>= 10`), `cold` + `completed` (strict taste-matching community boost, immediate `Track feedback` override), `cold` + `skipped` (75/25 regional/community blend), `warming` blending + `songKey` deduplication + max 2 per artist cap, and static fallback when YouTube Music artist suggestions fail.
  3. **Frontend store & helper seam (Vitest against Zustand stores and pure helpers with mocked API clients):** covers `preferencesStore` (`saveOnboardingTaste`, `skipOnboardingFlow`, hydration, logout reset), `homeRecommendations` (`loadHomeFeed` caching, in-flight dedupe, cache invalidation), and the automatic onboarding trigger predicate (`pending` + zero content + online only).
- **Prior art in this repository:**
  - Backend: `apps/api/src/preferences.test.ts`, `apps/api/src/explore.test.ts`, `apps/api/src/recommendations.test.ts`, `apps/api/src/feedback.test.ts`, `apps/api/src/ytMusicMetadata.test.ts`.
  - Frontend: `apps/web/src/store/preferencesStore.test.ts`, `apps/web/src/lib/homeRecommendations.test.ts`, `apps/web/src/store/playerStore.autoplay.test.ts`.
- **Verification commands:** `pnpm -r typecheck`, `pnpm -r test`, and `pnpm build`.

## Out of Scope

- Full **Artist Detail Page** (complete discography, bio, similar artists browsing screen).
- Third-party recommendation engines or external API keys (Spotify, Last.fm, ListenBrainz).
- External ML / embedding pipelines, `pgvector`, or Redis (adhering to ADR-0001 and ADR-0002).
- Collaborative filtering matrix factorization or user-to-user taste clustering.
- Showing or aggregating personal `upload` tracks or `LocalLibrary` files in community trending.
- Enforcing mandatory (non-skippable) onboarding before accessing Home.
- Changing onboarding behavior for offline `DesktopShell` sessions.
- Backfilling or normalizing a separate `artists` / `genres` relational catalog table in PostgreSQL.

## Further Notes

- New domain concepts introduced by this feature — **Hồ sơ gu âm nhạc (`TasteProfile`)**, **Trạng thái khởi tạo (`OnboardingStatus`)**, **Giai đoạn đề xuất (`ColdStartStage`)**, and **Thịnh hành cộng đồng (`CommunityTrending`)** — should be added to `GLOSSARY.md` during implementation.
- Respects all existing ADRs:
  - ADR-0001 (hybrid audio stream + YouTube Music InnerTube metadata with zero external API cost).
  - ADR-0002 (monorepo Next.js + Express + PostgreSQL/Drizzle + in-memory `LRUCache`, no Redis/NoSQL).
  - ADR-0003 (PWA-first responsive Web UI reused 100% by `DesktopShell`).

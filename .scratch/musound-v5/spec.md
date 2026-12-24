# Đặc tả Kỹ thuật: MuSound v5.0 — Khám phá thông minh, Tab Khám phá YouTube Music & Bộ lọc Tìm kiếm

**Status:** ready-for-agent

## Problem Statement

Sau MuSound v4.0, cơ chế hai vùng trong `Queue` và `Track feedback` đã cải thiện khả năng kiểm soát hàng đợi, nhưng trải nghiệm khám phá nhạc mới và duyệt nội dung ngoài `Library` vẫn gặp bốn vấn đề lớn:

1. **Hàng đợi `Autoplay zone` toàn bài đã từng nghe:** Thuật toán gợi ý hiện chỉ loại trừ các bài đang có trong phiên phát hiện tại, chưa kiểm tra lịch sử nghe (`play_history`) hay bài yêu thích (`likes`) của các phiên trước, đồng thời cộng điểm ưu ái cho nghệ sĩ quen thuộc và chỉ lấy ứng viên từ `getUpNext` (ưu tiên 2:1) và danh sách bài của `getRelated` mà bỏ qua hoàn toàn danh sách nghệ sĩ tương tự. Khi fallback về PostgreSQL, hệ thống cũng đổ lại toàn bộ bài cùng nghệ sĩ, yêu thích và lịch sử nghe.
2. **Trang chủ thiếu nội dung khám phá từ YouTube Music nhưng nếu nhồi chung sẽ bị loãng:** Người dùng muốn duyệt các tâm trạng & thể loại, bảng xếp hạng thịnh hành, album nổi bật và playlist tuyển chọn của YouTube Music trực tiếp trong MuSound mà không phải rời ứng dụng hay copy link nhập thủ công. Trên di động, thanh điều hướng dưới đang dành một slot cho màn hình Tài khoản dù nút tài khoản ở góc trên bên phải đã có sẵn.
3. **Trang Tìm kiếm chưa tách nguồn YouTube Music và YouTube, chưa hỗ trợ tìm Album/Playlist hay gợi ý tức thì:** Người dùng cần mặc định tìm bản âm thanh chuẩn trên YouTube Music (theo Bài hát, Album, Playlist, Video nhạc) và có thể chủ động chuyển sang YouTube thường để tìm các bản remix, live, cover, mashup hoặc nonstop dài không bị lọc cắt, đồng thời có gợi ý từ khóa tức thì và lịch sử tìm kiếm gần đây.
4. **Tùy chọn khám phá và lịch sử tìm kiếm cần đồng bộ đa thiết bị:** Vì MuSound chạy chủ yếu trên web (và PWA / `DesktopShell`), lưu tùy chọn chế độ khám phá, khu vực khám phá và lịch sử tìm kiếm chỉ ở `localStorage` sẽ làm mất cấu hình khi đổi trình duyệt, thiết bị hoặc xóa cache trình duyệt.

## Solution

Xây dựng **MuSound v5.0** tập trung vào bốn trụ cột:

1. **Thuật toán khám phá & `Autoplay zone` có kiểm soát:**
   - Nhận diện bài đã từng nghe bằng cả `trackId` lẫn `songKey` chuẩn hóa (gộp tên bài và nghệ sĩ để các bản Official MV / Lyric / Audio của cùng một bài không bị xem là bài mới), kèm thời gian hồi (cooldown) 14 ngày.
   - Mở rộng nguồn ứng viên từ YouTube Music: ưu tiên bài liên quan từ `getRelated`, khai thác thêm các bài nổi bật từ tối đa 3 nghệ sĩ tương tự (`Similar Artists`), giữ `getUpNext` ở vai trò thứ cấp, và đổi fallback PostgreSQL sang ưu tiên bài YouTube người dùng chưa từng nghe trước khi lùi về lịch sử/thư viện cá nhân.
   - Hỗ trợ 3 chế độ khám phá ngay trên vùng `Autoplay zone` (**Khám phá**, **Cân bằng** — mặc định, **Quen thuộc**), kèm hành động **Tạo Radio từ bài này** (khóa phiên khám phá xoay quanh một `Seed` duy nhất) và nhãn lý do gợi ý chi tiết cho từng bài.
2. **Tách tab Khám phá (`Explore`) riêng, giữ Trang chủ cá nhân hóa & chuyển Tài khoản lên góc trên phải ở di động:**
   - Trên di động (`< 900px`), thanh điều hướng dưới giữ 4 tab: **Trang chủ**, **Khám phá**, **Thư viện**, **Tìm kiếm**; nút avatar **Tài khoản** đặt ở góc trên bên phải các màn hình chính và mở màn hình Tài khoản có nút Quay lại. Trên desktop (`>= 900px`), sidebar hiển thị **Trang chủ**, **Khám phá**, **Tìm kiếm** ở mục điều hướng chính và giữ phần Tài khoản ở chân sidebar.
   - **Tab Khám phá** cung cấp bộ chọn khu vực (`VN`, `US`, `KR`, `JP`, `GB`), thanh chip **37 Tâm trạng & Thể loại** lọc trực tiếp tại chỗ kèm khung xem đủ 37 danh mục, và các kệ YouTube Music: Thịnh hành, Album & Đĩa đơn nổi bật theo khu vực, Playlist tuyển chọn, Video nhạc mới.
   - **Trang chủ** tập trung không gian cá nhân với kệ **Khám phá mới cho bạn** (chế độ Khám phá, có nút Làm mới và Tạo Radio) và kệ **Album từ nghệ sĩ bạn thích**.
   - **Màn hình chi tiết Album / Playlist YouTube Music trong ứng dụng** cho phép xem danh sách bài, phát tất cả / xáo trộn, phát lẻ từng bài và **Lưu vào Thư viện** chỉ bằng một chạm (tạo `Playlist` cá nhân mà không tạo bản ghi rác trong bảng `tracks` khi chỉ mở xem).
3. **Trang Tìm kiếm đa nguồn có lọc nội dung & gợi ý tức thì:**
   - Bộ chuyển nguồn **YouTube Music** (mặc định) và **YouTube** (giữ nguyên toàn bộ video kết quả không lọc cắt thời lượng hay từ khóa).
   - Khi ở YouTube Music, cho phép lọc theo **Bài hát**, **Album**, **Playlist**, **Video nhạc** (bấm vào Album/Playlist mở thẳng màn hình chi tiết).
   - Bổ sung gợi ý từ khóa tức thì (autocomplete) khi gõ và danh sách tối đa 10 từ khóa tìm kiếm gần đây khi focus ô tìm kiếm trống.
4. **Lưu trữ tùy chọn người dùng trên PostgreSQL:**
   - Lưu `discovery_mode`, `explore_region` và `recent_searches` theo tài khoản trong PostgreSQL để đồng bộ giữa Web, Mobile PWA và `DesktopShell`, với cập nhật lạc quan tức thì ở phía client.

## User Stories

1. As a listener, I want the `Autoplay zone` to prioritize songs I have never heard before by default, so that my listening sessions introduce new music that still matches my taste.
2. As a listener, I want previously heard tracks to be recognized across duplicate uploads (such as Official MV, Lyric Video, or Audio versions) using normalized song identity, so that another upload of a song I already played is not treated as a fresh discovery.
3. As a listener, I want a 14-day cooldown on recently played tracks in discovery recommendations, so that songs from the past two weeks do not keep reappearing in my `Autoplay zone`.
4. As a listener, I want recommendations to pull top tracks from similar artists discovered via YouTube Music, so that I discover unfamiliar artists who share a similar vibe with what I am listening to.
5. As a listener, I want recommendations to favor related songs over repetitive Up Next hits, so that the queue does not loop back to the same popular artist over and over.
6. As a listener, I want to avoid seeing more than one track from the same new artist in a single discovery batch (and at most two in balanced/familiar batches), so that my queue feels varied and exploratory.
7. As a listener, I want to switch the `Autoplay zone` between three discovery modes (`Khám phá`, `Cân bằng`, `Quen thuộc`), so that I can control how adventurous or comfortable my queue is for my current mood.
8. As a listener using `Khám phá` mode, I want nearly 100% of suggested tracks to be unheard tracks outside the 14-day cooldown (falling back to non-cooldown familiar tracks only if sources run dry), so that I maximize music discovery.
9. As a listener using `Cân bằng` mode, I want roughly 75% unheard tracks and up to 25% familiar taste-matching tracks outside the 14-day cooldown, interleaved with new tracks leading the queue, so that I get fresh music grounded in songs I enjoy.
10. As a listener using `Quen thuộc` mode, I want roughly 30% new tracks and 70% familiar tracks that match my taste, while still avoiding tracks already in the current session, so that I can relax with comforting favorites and occasional surprises.
11. As a listener, I want switching the discovery mode to refresh the `Autoplay zone` immediately without disturbing tracks I manually added to my upcoming queue, so that the new mode takes effect right away.
12. As a listener, I want each suggested track in the `Autoplay zone` to display a clear reason label (for example, `Cùng gu với <bài>`, `Nghệ sĩ tương tự · <nghệ sĩ>`, `Radio theo <bài>`, or `Quen thuộc · Hợp gu với <bài>`), so that I understand why a song was chosen.
13. As a listener, I want database fallback recommendations to prefer cached YouTube `Track` records I have never heard before falling back to same-artist, liked, uploaded, or history tracks, so that even during upstream hiccups the queue tries to stay fresh.
14. As a listener, I want to trigger `Tạo Radio từ bài này` from the song menu on the player, Home, Explore, Search, Library, and Queue (for non-local tracks), so that I can start a focused discovery session around any song's vibe.
15. As a listener who starts a Radio session from a track, I want that track to start playing immediately (if it is not already current), old suggestions in the `Autoplay zone` to be replaced with 8 discovery tracks seeded solely by that track, a confirmation toast to appear, and an active Radio badge with a dismiss button to show in the `Autoplay zone`, so that I can stay in or exit the Radio seed deliberately.
16. As a listener, I want starting a different playlist, album, or unrelated track manually to clear any active Radio seed automatically, so that I do not get stuck with recommendations locked to an old song.
17. As a listener, I want my discovery mode preference, explore region, and recent searches stored in PostgreSQL on my account, so that they persist across browsers, devices, PWA installs, and cache clears.
18. As a listener, I want changing my discovery mode, explore region, or recent searches to update the UI immediately while syncing to the server in the background, so that the app feels instantaneous.
19. As a listener on a desktop screen, I want a dedicated `Khám phá` item in the main sidebar navigation alongside `Trang chủ` and `Tìm kiếm`, so that personal listening and YouTube Music catalog browsing stay cleanly separated.
20. As a listener on a mobile screen (`< 900px`), I want the bottom dock to contain four tabs (`Trang chủ`, `Khám phá`, `Thư viện`, `Tìm kiếm`), so that I can reach the Explore catalog with one tap.
21. As a listener on a mobile screen, I want an account avatar button in the top-right corner of the main views that opens my Account screen with a Back button, so that removing Account from the bottom dock does not make account controls harder to find.
22. As a listener on a mobile screen viewing the Account screen, I want the bottom dock's active pill highlight hidden and the collapsed orb preserving my last primary tab, so that navigation state remains accurate.
23. As a listener opening the `Khám phá` tab, I want to browse YouTube Music shelves for Trending (`Thịnh hành`), Featured Albums & Singles (`Album & Đĩa đơn nổi bật`), Curated Playlists (`Playlist tuyển chọn`), and New Music Videos (`Video nhạc mới`), so that I can listen to fresh catalog content without leaving MuSound.
24. As a listener in the `Khám phá` tab, I want to switch the discovery region between Vietnam (`VN`), US-UK (`US`), Korea (`KR`), Japan (`JP`), and United Kingdom (`GB`), so that regional trending charts, new music, and featured albums reflect my target market.
25. As a listener in the `Khám phá` tab, I want a horizontal bar of Mood & Genre chips starting with `Tất cả`, followed by popular categories and a button to open all 37 categories, so that I can jump into music for any mood or genre in one tap.
26. As a listener clicking a Mood or Genre chip, I want the shelves below the chip bar to update in place while the chip bar stays visible (and clicking `Tất cả` or the active chip returns to the overview), so that I can flip quickly between moods without extra page navigation.
27. As a listener opening the `Tất cả 37 thể loại` modal/sheet, I want a quick search input to filter the 37 categories grouped into moods and genres, so that I can locate niche genres rapidly.
28. As a listener on the `Trang chủ` (Home) screen, I want a `Khám phá mới cho bạn` shelf powered by discovery mode with a refresh button and per-card actions (`Tạo Radio từ bài này`, `Đề xuất ít hơn`), so that Home greets me with unheard songs tailored to my history and likes.
29. As a listener on the `Trang chủ` screen, I want an `Album từ nghệ sĩ bạn thích` shelf derived from artists I like or listen to and similar artists, so that I can jump straight into full albums matching my personal taste.
30. As a new listener with no listening history or likes, I want the Home welcome state to offer a quick `Khám phá ngay` action alongside Search and Library, so that I can start playing trending music and playlists right away instead of hitting a dead end.
31. As a listener clicking any YouTube Music Album or public Playlist card (from Home, Explore, or Search), I want to open an in-app detail screen showing its artwork, type badge, title, artist or description, year, track count, and track list, so that I can inspect the collection before playing or saving it.
32. As a listener on the Album/Playlist detail screen, I want to press `Phát tất cả` or `Xáo trộn` to begin playback immediately and click any individual track to play it (plus like, add to playlist, queue next, enqueue, or start Radio), so that external collections feel native to MuSound.
33. As a listener on the Album/Playlist detail screen, I want a one-tap `Lưu vào Thư viện` button that imports the collection as a personal `Playlist` and shows a toast with an action to open it, so that I do not have to copy URLs and import manually.
34. As a listener merely previewing an external Album or Playlist, I want the database not to persist its tracks until I actually play a track or save the collection, so that browsing does not pollute the shared `tracks` catalog.
35. As a listener on the `Tìm kiếm` (Search) screen, I want a clear segmented toggle between `YouTube Music` (default) and `YouTube`, so that I can choose clean official audio metadata or full YouTube video search.
36. As a listener searching on `YouTube Music`, I want content-type filter pills for `Bài hát`, `Album`, `Playlist`, and `Video nhạc`, so that I can find full albums and curated playlists as easily as individual songs.
37. As a listener searching on `YouTube`, I want full video results returned without duration or junk-title filtering, so that I can still find long live concerts, covers, mashups, remixes, and nonstop mixes.
38. As a listener on either search source tab, I want pasting a YouTube/YouTube Music video link or playlist link to continue working seamlessly, so that existing direct-URL playback and playlist import flows remain intact.
39. As a listener switching search source or content-type filter while a query has already been run, I want the search to re-run automatically with the new filter and display results immediately (using a per-filter cache key), so that I do not have to submit twice.
40. As a listener viewing Album or Playlist results in Search, I want a card grid where clicking opens the in-app detail screen and quick actions let me play or save in one tap, so that collection results are visually scannable and immediately playable.
41. As a listener focusing an empty search input, I want to see my up to 10 recent search queries with individual remove buttons and a `Xóa tất cả` button, so that I can repeat previous searches quickly and manage my history.
42. As a listener typing at least 2 characters (non-URL) into the search input, I want debounced search autocomplete suggestions (up to 8 items) with keyboard navigation (`ArrowUp`, `ArrowDown`, `Enter`, `Escape`), so that I can finish queries faster on both desktop and mobile.
43. As a listener whose device or upstream YouTube Music InnerTube call fails for `YouTube` search, I want the backend to fail-open to `yt-dlp` via the existing `HybridMusicProvider` strategy (respecting ADR-0001), so that search stays resilient.
44. As a listener with `local` tracks in `LocalLibrary` on `DesktopShell`, I want `Tạo Radio từ bài này` to stay hidden for local files and discovery recommendations to exclude local IDs, so that desktop local files never trigger broken backend recommendation calls.
45. As a listener liking a track that was previously suppressed via `Track feedback`, I want existing behavior preserved (clearing negative score and un-suppressing it) and liked tracks allowed to appear in the familiar pool outside the 14-day cooldown, so that positive feedback continues to cooperate with discovery.
46. As a listener using `Home` or `Explore` offline on `DesktopShell`, I want offline mode behavior preserved (defaulting to `OfflineCache` and `LocalLibrary` without breaking on missing network responses), so that existing offline playback keeps working.

## Implementation Decisions

- **Domain & Shared Contracts (`@musound/shared`):**
  - Keep all existing recommendation, search, and playlist schemas backward-compatible by adding optional fields where extending existing responses.
  - Define canonical enums and limits:
    ```ts
    type DiscoveryMode = "discover" | "balanced" | "familiar";
    type ExploreRegion = "VN" | "US" | "KR" | "JP" | "GB"; // default "VN"
    const MAX_RECENT_SEARCHES = 10;

    type SearchSource = "ytmusic" | "youtube"; // default "ytmusic"
    type SearchFilterType = "song" | "video" | "album" | "playlist"; // default "song"
    type ExternalCollectionKind = "album" | "playlist";

    type RecommendationReason = {
      kind: "similar_track" | "similar_artist" | "radio" | "familiar";
      label: string;
      seedTrackId?: string;
    };
    ```
  - Extend recommendation response schema with optional `mode` and `reasonByTrackId` while retaining `reasonSeedByTrackId`.
  - Extend search response schema with optional `source`, `type`, and `collections` (array of normalized Album/Playlist candidates), plus add a dedicated search suggestions response shape.
  - Add schemas for mood/genre items, explore shelves, explore overview, mood category response, home artist albums response, external collection detail response, and import-collection request input.

- **Database Persistence (`@musound/api`):**
  - Add a `user_preferences` table (1-to-1 with `users`, `user_id` PK referencing `users.id` with `ON DELETE CASCADE`):
    - `discovery_mode` (`text`, default `'balanced'`, not null)
    - `explore_region` (`text`, default `'VN'`, not null)
    - `recent_searches` (`jsonb` string array, default `[]`, not null)
    - `updated_at` (`timestamptz`, default `now()`, not null)
  - Ship an idempotent Drizzle migration (`0007_user_preferences.sql`) and register it in the Drizzle migration journal.
  - Implement a preferences service and authenticated `/api/preferences` router supporting `GET` (returning defaults if no row exists yet) and `PATCH` (partial updates with Zod validation, normalizing `recentSearches` by trimming, removing empties, deduplicating case-insensitively, and capping at 10 entries, newest first).

- **YouTube Music & YouTube Metadata Layer (`@musound/api`):**
  - Respect ADR-0001 and ADR-0002: no new npm packages, no external API keys, and use in-memory `LRUCache` inside `@musound/api` (no Redis).
  - Maintain a lazy regional `Innertube` client pool keyed by `ExploreRegion` (`VN/vi`, `US/en`, `KR/ko`, `JP/ja`, `GB/en`), sharing the default instance for `VN`.
  - Extend search to accept `source` and `type`:
    - `source = "youtube"` queries standard YouTube videos with no duration or junk-title filtering and fails open to `yt-dlp` on error or empty result.
    - `source = "ytmusic"` supports `song` (with video backfill when fewer than 5 songs), `video`, `album` (`MPREb_...`), and `playlist` (`VLPL...` / `PL...`).
  - Add search suggestions (`getSearchSuggestions`) cached for 15 minutes in LRU, returning up to 8 cleaned suggestions.
  - Add a `getDiscoveryPool(sourceId)` capability that runs `getUpNext` and `getRelated` in parallel, keeps `relatedSongs`, `upNextSongs`, `similarArtists`, and `relatedAlbums` separated, and fetches artist profiles (cached 6 hours) for up to 3 similar artists in parallel to produce `similarArtistTracks` tagged with `viaArtistName`.
  - Add `getExploreOverview(region)` (cached 30 minutes for shelves, 6 hours for moods and regional albums), returning all 37 moods/genres plus four normalized shelves: Trending, Featured Albums & Singles, Curated Playlists, and New Music Videos.
  - Add `getMoodCategory(params, region)` (cached 1 hour) browsing YouTube Music's mood/genre category endpoint and normalizing carousel and grid renderers into shelves.
  - Add `getCollectionDetail(kind, id)` (cached 30 minutes) supporting both albums and playlists without persisting tracks to PostgreSQL.
  - Add `getAlbumsForArtists(seedSourceIds, artistNames)` (cached 6 hours) to power the personalized album shelf on Home using artist profiles from related artists with a matching artist album search fallback.
  - Keep `HybridMusicProvider` backward-compatible by delegating new metadata methods to the InnerTube client and exposing optional methods on the `MusicProvider` interface so existing mocks and tests continue working seamlessly.

- **Taste Signals & Smart Discovery Engine (`@musound/api`):**
  - Extend user taste signal loading (`getUserTasteSignals`) with a single bounded `play_history` query (up to 300 recent plays) plus existing `likes` to compute:
    - `heardTrackIds` and `heardSongKeys`
    - `recentCooldownTrackIds` and `recentCooldownSongKeys` (14-day window)
    - `recentSessionArtistKeys` (most recent 20 plays, used for fresh-artist bonus)
  - Separate ranked candidates into two pools:
    - **Novel pool:** neither `trackId` nor `songKey` in heard sets, and not in 14-day cooldown.
    - **Familiar pool:** already heard, outside the 14-day cooldown (for `familiar` mode, tracks outside the current session and penalized if played in the last 3 days).
  - Apply target ratios by `mode`:
    - `discover` (and `radio=1`): target 100% novel, max 1 track per new artist; only pull non-cooldown familiar tracks if novel pool is exhausted.
    - `balanced`: target ~75% novel / 25% familiar, max 1 track per new artist and max 2 per artist overall; interleave so the leading tracks are top-scoring novel discoveries.
    - `familiar`: target ~30% novel / 70% familiar.
  - Score novel candidates using position score, multi-seed consensus bonus, channel bonus (preferring `related_song` and `similar_artist` over `up_next`), fresh-artist bonus (avoiding artists from the last 20 plays), and clamped artist feedback adjustment. Do **not** boost novel scores with liked-artist or recent-artist counts.
  - Keep existing `Track feedback` suppression rules intact (score `<= -3` suppressed for 90 days unless liked; liking clears negative score).
  - Update fallback resolution so that when upstream discovery cannot fill the limit, PostgreSQL queries first try YouTube `Track` records the user has never heard (excluding heard IDs and `songKey`s, respecting suppression), and only then fall back to same-artist, liked, uploaded, and history tracks.
  - Extend `GET /api/recommendations` to accept optional `mode` (defaulting to the user's persisted `discoveryMode`) and `radio=1` (single-seed discovery lock), returning `mode` and human-readable Vietnamese labels in `reasonByTrackId`.

- **Explore, Search & Collection Import Routes (`@musound/api`):**
  - Add authenticated `/api/explore` routes: overview (`GET /`), mood category (`GET /mood`), personalized Home albums (`GET /home-albums`), and external collection detail (`GET /collections/:kind/:id`). Missing `region` defaults to the user's persisted `exploreRegion`.
  - Update `GET /api/search` to accept `source` and `type`, cache separately by `${source}:${type}:${query.toLowerCase()}`, and add `GET /api/search/suggestions`.
  - Extract the shared playlist import transaction helper so `POST /api/playlists/import-youtube` and the new `POST /api/playlists/import-collection` (for any YouTube Music album or playlist ID, optional custom name or `targetPlaylistId`) share identical deduplication, upsert, and track-insertion semantics.

- **Frontend State & Navigation (`@musound/web`):**
  - Add `preferencesStore` (hydrating on login, clearing on logout, optimistic updates synced via `PATCH /api/preferences`).
  - Add `exploreStore` (client caching by region, `${region}:${params}`, and `${kind}:${id}`, plus `homeAlbums` and `selectedMoodParams`).
  - Extend `searchStore` with `source`, `filterType`, `collections`, `suggestions`, and `loadingSuggestions`; changing `source` or `filterType` re-runs the active search when a query has already been searched (switching to `youtube` forces video-level search).
  - Extend `playerStore` with `radioSeedTrack` and `suggestionReasonLabels`:
    - `maybeRefillAutoplay` uses the active `discoveryMode` from `preferencesStore`, or switches to single-seed `mode: "discover"` + `radio: true` when `radioSeedTrack` is active.
    - `startRadio(track)` ignores local tracks, activates `track` immediately if different, drops prior suggested items in the `Autoplay zone`, enables `autoplayEnabled`, locks `radioSeedTrack`, and fetches 8 fresh radio suggestions.
    - `clearRadioSeed()` releases the lock back to multi-seed recommendations.
    - Calling `playNow` for a new collection or `playTrack` for an unrelated track clears `radioSeedTrack`.
  - Refactor navigation:
    - Mobile bottom dock switches its 4 tabs to `Trang chủ`, `Khám phá`, `Thư viện`, `Tìm kiếm`; hides the active pill highlight when viewing Account while preserving the last primary tab for the collapsed orb.
    - Introduce a reusable top-right mobile account avatar button used across Home, Explore, Library, and Search; add a Back button to the Account screen on mobile.
    - Add `Khám phá` between `Trang chủ` and `Tìm kiếm` on the desktop sidebar.
    - Manage `selectedCollection` state at the app shell level so opening an Album/Playlist detail screen from Home, Explore, or Search returns cleanly to the originating tab on Back.
  - Extract shared shelf components (`HorizontalShelf`, `ShelfCard`, skeleton row) from Home so Home and Explore share consistent layout, snap scrolling, keyboard focus, and overflow menu actions (`Tạo Radio từ bài này`, `Đề xuất ít hơn`).
  - Build Explore view (region selector, chip bar with `Tất cả` + popular chips + searchable 37-category modal/sheet, in-place mood filtering, 4 overview shelves) and External Collection detail view (artwork, metadata, Play All, Shuffle, per-track actions, one-tap Save to Library with toast link to open the created `Playlist`).
  - When playing all or shuffling from an External Collection detail view, resolve the first track immediately to start playback fast (following ADR-0001 responsiveness) and resolve remaining tracks safely without blocking initial audio start.
  - Enhance Search view with source segmented toggle (`YouTube Music` / `YouTube`), type filter pills when on YouTube Music, recent-search dropdown when empty + debounced keyboard-navigable autocomplete when typing, Album/Playlist card grid with open/play/save actions, and `Tạo Radio` action on track/video results.
  - Enhance `Autoplay zone` in the Queue drawer/sheet with a compact 3-mode discovery selector, active Radio badge with dismiss button, updated reason labels, and `Tạo Radio từ bài này` in queue row, player more menu, and library track rows (always hidden for `local` tracks).

## Testing Decisions

- **What makes a good test:** Verify external behavior (API HTTP responses, status codes, Zod-validated payloads, recommendation ratios/exclusion/reasons, preference persistence and normalization, store state transitions, and UI/navigation invariants) without coupling to internal helper structures.
- **Preferred seams (highest seam, reusing existing test patterns):**
  1. **Backend HTTP/App seam (`supertest` against `createApp` with injected mock `MusicProvider` and test DB):** covers `/api/recommendations`, `/api/preferences`, `/api/explore/*`, `/api/search` + `/api/search/suggestions`, and `/api/playlists/import-collection`.
  2. **Backend recommendation & metadata unit seam (direct module calls with mock `MusicProvider` / `InnertubeLike`):** covers `songKey` deduplication, 14-day cooldown, `discover` / `balanced` / `familiar` ratios, Similar Artists expansion, novelty-first fallback, Radio single-seed lock, regional client pooling, mood/collection parsing, and YouTube vs YouTube Music search parsing.
  3. **Frontend store & pure helper seam (Vitest against Zustand stores and helpers with mocked API clients):** covers `preferencesStore`, `exploreStore`, `searchStore` (source/type/collections/suggestions), `playerStore` (`discoveryMode`, `startRadio`, `clearRadioSeed`, `suggestionReasonLabels`), `homeRecommendations`, and `mobileDockScroll` with the updated 4-tab layout.
- **Prior art in this repository:**
  - Backend: `apps/api/src/recommendations.test.ts`, `apps/api/src/feedback.test.ts`, `apps/api/src/playlists.test.ts`, `apps/api/src/youtube.test.ts`, `apps/api/src/ytMusicMetadata.test.ts`, `apps/api/src/music.test.ts`.
  - Frontend: `apps/web/src/store/playerStore.autoplay.test.ts`, `apps/web/src/store/searchStore.test.ts`, `apps/web/src/lib/homeRecommendations.test.ts`, `apps/web/src/lib/mobileDockScroll.test.ts`.
- **Verification commands:** `pnpm --filter @musound/shared build`, `pnpm -r typecheck`, `pnpm -r test`, and `pnpm build`.

## Out of Scope

- Full **Artist Detail Page** (top tracks, full discography, similar artists browsing screen) — deferred to a follow-up milestone.
- Third-party recommendation APIs (Last.fm, ListenBrainz, Spotify) requiring external API keys.
- Google/YouTube account OAuth login or syncing private YouTube Music libraries.
- Persisting `autoplayEnabled` or queue contents in PostgreSQL (only `discovery_mode`, `explore_region`, and `recent_searches` move to `user_preferences` in this milestone).
- Applying discovery filters or duration caps when the user explicitly selects the `YouTube` search source.
- Generating Radio seeds from client-only `LocalLibrary` files on `DesktopShell`.

## Further Notes

- Check `GLOSSARY.md` after implementation if new domain concepts (`DiscoveryMode`, `ExploreRegion`, `ExternalCollection`, `RadioSeed`, `UserPreferences`) become permanent fixtures in the codebase.
- Respect all three existing ADRs: ADR-0001 (hybrid streaming + InnerTube metadata with `yt-dlp` fail-open), ADR-0002 (Next.js + Express + PostgreSQL + in-memory LRU cache, no Redis), and ADR-0003 (PWA-first web UI reused by `DesktopShell`).

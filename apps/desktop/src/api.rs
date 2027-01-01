use crate::models::{
    ApiErrorBody, AuthResponse, CacheQueueResponse, CacheQueueTrack, CacheTriggerResponse,
    DeletePlaylistResponse,
    ExploreMoodResponse, ExploreOverviewResponse, ExternalCollectionDetail,
    ExternalCollectionDetailResponse, HistoryListResponse, HomeAlbumsResponse, HomeFeedResponse,
    ImportYouTubePlaylistResponse, LikesListResponse, LyricsSearchCandidate, LyricsSearchResponse,
    OnboardingArtistSearchResponse, OnboardingSuggestionsResponse, Playlist, PlaylistDetail,
    PlaylistDetailResponse, PlaylistResponse, PlaylistsListResponse, RecordTrackFeedbackResponse,
    RelatedTracksResponse, SearchCandidate, SearchResponse, SearchSuggestionsResponse,
    TasteArtist, TasteGenre, ToggleLikeResponse, Track, TrackLyrics, TrackLyricsResponse,
    TrackResponse, UserPreferences, UserPreferencesResponse,
};
use reqwest::{Client, Method, RequestBuilder, StatusCode};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use std::sync::{Arc, RwLock};
use std::time::Duration;

pub const DESKTOP_CLIENT_HEADER: &str = "x-musound-client";
pub const DESKTOP_CLIENT_VALUE: &str = "desktop";
/// Default desktop stream UA so `apps/api` uses its fast direct proxy (`fastStream.ts`),
/// which already prefers `audio/mp4` (AAC) and streams byte 0 immediately.
pub const STREAM_USER_AGENT: &str = "MuSoundDesktop/2.0";
/// Fallback UA used only if direct proxy returns an unsupported codec (e.g. WebM/Opus)
/// or fails to decode, requesting `apps/api`'s server-prepared Apple-safe M4A stream.
pub const FALLBACK_M4A_USER_AGENT: &str =
    "MuSoundDesktop/2.0 AppleWebKit/605.1.15 Safari/605.1.15";

#[inline]
fn log_api_detail(context: &str, detail: &dyn std::fmt::Display) {
    #[cfg(debug_assertions)]
    eprintln!("[api] {context}: {detail}");
    #[cfg(not(debug_assertions))]
    let _ = (context, detail);
}

#[derive(Clone)]
pub struct ApiClient {
    http: Client,
    inner: Arc<RwLock<ApiAuthState>>,
}

#[derive(Debug, Clone)]
struct ApiAuthState {
    base_url: String,
    auth_token: Option<String>,
    stream_token: Option<String>,
}

fn encode_query_component(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            _ => {
                out.push_str(&format!("%{byte:02X}"));
            }
        }
    }
    out
}

impl ApiClient {
    pub fn new(base_url: String, auth_token: Option<String>, stream_token: Option<String>) -> Self {
        let http = Client::builder()
            .pool_max_idle_per_host(6)
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(30))
            .build()
            .expect("Failed to initialize HTTP client");

        Self {
            http,
            inner: Arc::new(RwLock::new(ApiAuthState {
                base_url: base_url.trim_end_matches('/').to_string(),
                auth_token,
                stream_token,
            })),
        }
    }

    pub fn http(&self) -> Client {
        self.http.clone()
    }

    pub fn set_base_url(&self, base_url: &str) {
        if let Ok(mut guard) = self.inner.write() {
            guard.base_url = base_url.trim().trim_end_matches('/').to_string();
        }
    }

    pub fn set_tokens(&self, auth_token: Option<String>, stream_token: Option<String>) {
        if let Ok(mut guard) = self.inner.write() {
            guard.auth_token = auth_token;
            guard.stream_token = stream_token;
        }
    }

    pub fn tokens(&self) -> (Option<String>, Option<String>) {
        self.inner
            .read()
            .map(|g| (g.auth_token.clone(), g.stream_token.clone()))
            .unwrap_or((None, None))
    }

    pub fn stream_url(&self, track_id: &str) -> String {
        let (base, stream_token) = self
            .inner
            .read()
            .map(|g| (g.base_url.clone(), g.stream_token.clone()))
            .unwrap_or_default();
        let encoded_id = encode_query_component(track_id);
        let url = format!("{base}/api/tracks/{encoded_id}/stream");
        if let Some(st) = stream_token.filter(|s| !s.trim().is_empty()) {
            format!("{url}?st={}", encode_query_component(&st))
        } else {
            url
        }
    }

    fn build_request(&self, method: Method, path: &str, attach_desktop_header: bool) -> RequestBuilder {
        let (base, auth_token) = self
            .inner
            .read()
            .map(|g| (g.base_url.clone(), g.auth_token.clone()))
            .unwrap_or_default();
        let url = format!("{base}{path}");
        let mut req = self.http.request(method, url);
        if attach_desktop_header {
            req = req.header(DESKTOP_CLIENT_HEADER, DESKTOP_CLIENT_VALUE);
        }
        if let Some(token) = auth_token.filter(|t| !t.trim().is_empty()) {
            req = req.bearer_auth(token);
        }
        req
    }

    async fn send_json<T: DeserializeOwned>(&self, req: RequestBuilder) -> Result<T, String> {
        let response = req.send().await.map_err(|err| {
            log_api_detail("request", &err);
            "Không thể kết nối mạng. Vui lòng thử lại.".to_string()
        })?;
        let status = response.status();
        let text = response.text().await.map_err(|err| {
            log_api_detail("read_body", &err);
            "Đã xảy ra lỗi khi tải dữ liệu. Vui lòng thử lại.".to_string()
        })?;

        if !status.is_success() {
            if let Ok(err_body) = serde_json::from_str::<ApiErrorBody>(&text) {
                if let Some(msg) = err_body.error.or(err_body.message) {
                    let trimmed = msg.trim();
                    let lower = trimmed.to_ascii_lowercase();
                    let is_technical = lower.contains("luồng âm thanh")
                        || lower.contains("trích xuất")
                        || lower.contains("stream_")
                        || lower.contains("backend")
                        || lower.contains("api ");
                    if !trimmed.is_empty() && !is_technical {
                        return Err(msg);
                    }
                    if is_technical {
                        log_api_detail("server_msg_sanitized", &trimmed);
                    }
                }
            }
            if status == StatusCode::UNAUTHORIZED {
                return Err("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.".to_string());
            }
            log_api_detail("http_status", &status.as_u16());
            return Err("Đã xảy ra lỗi. Vui lòng thử lại sau.".to_string());
        }

        serde_json::from_str::<T>(&text).map_err(|err| {
            log_api_detail("decode_json", &err);
            "Đã xảy ra lỗi khi tải dữ liệu. Vui lòng thử lại.".to_string()
        })
    }

    // --- Auth ---

    pub async fn login(&self, email: &str, password: &str) -> Result<AuthResponse, String> {
        let req = self
            .build_request(Method::POST, "/api/auth/login", true)
            .json(&json!({
                "email": email.trim(),
                "password": password,
            }));
        let res: AuthResponse = self.send_json(req).await?;
        self.set_tokens(res.token.clone(), res.stream_token.clone());
        Ok(res)
    }

    pub async fn register(
        &self,
        email: &str,
        password: &str,
        display_name: &str,
        invite_code: Option<&str>,
    ) -> Result<AuthResponse, String> {
        let mut body = json!({
            "email": email.trim(),
            "password": password,
            "displayName": display_name.trim(),
        });
        if let Some(code) = invite_code.map(str::trim).filter(|c| !c.is_empty()) {
            body["inviteCode"] = json!(code);
        }
        let req = self
            .build_request(Method::POST, "/api/auth/register", true)
            .json(&body);
        let res: AuthResponse = self.send_json(req).await?;
        self.set_tokens(res.token.clone(), res.stream_token.clone());
        Ok(res)
    }

    pub async fn fetch_me(&self) -> Result<AuthResponse, String> {
        let req = self.build_request(Method::GET, "/api/auth/me", true);
        let res: AuthResponse = self.send_json(req).await?;
        let (existing_auth, existing_stream) = self.tokens();
        self.set_tokens(
            res.token.clone().or(existing_auth),
            res.stream_token.clone().or(existing_stream),
        );
        Ok(res)
    }

    pub async fn logout(&self) -> Result<(), String> {
        let req = self.build_request(Method::POST, "/api/auth/logout", true);
        let _ = req.send().await;
        self.set_tokens(None, None);
        Ok(())
    }

    // --- Home & Explore ---

    pub async fn fetch_home_feed(&self, refresh: bool) -> Result<HomeFeedResponse, String> {
        let path = if refresh {
            "/api/recommendations/home?refresh=1"
        } else {
            "/api/recommendations/home"
        };
        self.send_json(self.build_request(Method::GET, path, false)).await
    }

    pub async fn fetch_home_albums(&self) -> Result<HomeAlbumsResponse, String> {
        self.send_json(self.build_request(Method::GET, "/api/explore/home-albums", false))
            .await
    }

    pub async fn fetch_explore_overview(&self, region: &str) -> Result<ExploreOverviewResponse, String> {
        let path = format!("/api/explore?region={}", encode_query_component(region));
        self.send_json(self.build_request(Method::GET, &path, false)).await
    }

    pub async fn fetch_explore_mood(
        &self,
        params: &str,
        region: &str,
    ) -> Result<ExploreMoodResponse, String> {
        let path = format!(
            "/api/explore/mood?params={}&region={}",
            encode_query_component(params),
            encode_query_component(region)
        );
        self.send_json(self.build_request(Method::GET, &path, false)).await
    }

    pub async fn fetch_collection_detail(
        &self,
        kind: &str,
        id: &str,
    ) -> Result<ExternalCollectionDetail, String> {
        let path = format!(
            "/api/explore/collections/{}/{}",
            encode_query_component(kind),
            encode_query_component(id)
        );
        let res: ExternalCollectionDetailResponse =
            self.send_json(self.build_request(Method::GET, &path, false)).await?;
        Ok(res.collection)
    }

    // --- Search ---

    pub async fn search(
        &self,
        query: &str,
        source: &str,
        filter_type: &str,
    ) -> Result<SearchResponse, String> {
        let effective_type = if source == "youtube" { "video" } else { filter_type };
        let path = format!(
            "/api/search?q={}&source={}&type={}",
            encode_query_component(query.trim()),
            encode_query_component(source),
            encode_query_component(effective_type)
        );
        self.send_json(self.build_request(Method::GET, &path, false)).await
    }

    pub async fn fetch_search_suggestions(
        &self,
        query: &str,
        source: &str,
    ) -> Result<Vec<String>, String> {
        let path = format!(
            "/api/search/suggestions?q={}&source={}",
            encode_query_component(query.trim()),
            encode_query_component(source)
        );
        let res: SearchSuggestionsResponse =
            self.send_json(self.build_request(Method::GET, &path, false)).await?;
        Ok(res.suggestions)
    }

    pub async fn resolve_youtube(&self, candidate: &SearchCandidate) -> Result<Track, String> {
        let url = if !candidate.webpage_url.trim().is_empty() {
            candidate.webpage_url.clone()
        } else {
            format!("https://music.youtube.com/watch?v={}", candidate.source_id)
        };
        let req = self
            .build_request(Method::POST, "/api/tracks/resolve-youtube", false)
            .json(&json!({
                "url": url,
                "title": candidate.title,
                "artist": candidate.artist,
                "durationSec": candidate.duration_sec,
                "thumbnailUrl": candidate.thumbnail_url,
            }));
        let res: TrackResponse = self.send_json(req).await?;
        Ok(res.track)
    }

    // --- Library & Feedback ---

    pub async fn fetch_likes(&self) -> Result<LikesListResponse, String> {
        self.send_json(self.build_request(Method::GET, "/api/likes", false)).await
    }

    pub async fn like_track(&self, track_id: &str) -> Result<ToggleLikeResponse, String> {
        let path = format!("/api/tracks/{}/like", encode_query_component(track_id));
        self.send_json(self.build_request(Method::POST, &path, false)).await
    }

    pub async fn unlike_track(&self, track_id: &str) -> Result<ToggleLikeResponse, String> {
        let path = format!("/api/tracks/{}/like", encode_query_component(track_id));
        self.send_json(self.build_request(Method::DELETE, &path, false)).await
    }

    pub async fn fetch_history(&self) -> Result<HistoryListResponse, String> {
        self.send_json(self.build_request(Method::GET, "/api/history", false)).await
    }

    pub async fn record_history(&self, track_id: &str) -> Result<(), String> {
        let req = self
            .build_request(Method::POST, "/api/history", false)
            .json(&json!({ "trackId": track_id }));
        let _ = req.send().await.map_err(|err| {
            log_api_detail("record_history", &err);
            "Không thể lưu lịch sử nghe.".to_string()
        })?;
        Ok(())
    }

    pub async fn send_track_feedback(
        &self,
        track_id: &str,
        event: &str,
    ) -> Result<RecordTrackFeedbackResponse, String> {
        let req = self
            .build_request(Method::POST, "/api/library/feedback", false)
            .json(&json!({ "trackId": track_id, "event": event }));
        self.send_json(req).await
    }

    // --- Playlists CRUD & Import ---

    pub async fn fetch_playlists(&self) -> Result<Vec<Playlist>, String> {
        let res: PlaylistsListResponse =
            self.send_json(self.build_request(Method::GET, "/api/playlists", false)).await?;
        Ok(res.playlists)
    }

    pub async fn fetch_playlist_detail(&self, playlist_id: &str) -> Result<PlaylistDetail, String> {
        let path = format!("/api/playlists/{}", encode_query_component(playlist_id));
        let res: PlaylistDetailResponse =
            self.send_json(self.build_request(Method::GET, &path, false)).await?;
        Ok(res.playlist)
    }

    pub async fn create_playlist(
        &self,
        name: &str,
        description: Option<&str>,
    ) -> Result<Playlist, String> {
        let mut body = json!({ "name": name.trim() });
        if let Some(desc) = description.map(str::trim).filter(|s| !s.is_empty()) {
            body["description"] = json!(desc);
        }
        let req = self
            .build_request(Method::POST, "/api/playlists", false)
            .json(&body);
        let res: PlaylistResponse = self.send_json(req).await?;
        Ok(res.playlist)
    }

    pub async fn update_playlist(
        &self,
        playlist_id: &str,
        name: &str,
        description: Option<&str>,
    ) -> Result<Playlist, String> {
        let path = format!("/api/playlists/{}", encode_query_component(playlist_id));
        let req = self
            .build_request(Method::PATCH, &path, false)
            .json(&json!({
                "name": name.trim(),
                "description": description.map(str::trim).filter(|s| !s.is_empty()),
            }));
        let res: PlaylistResponse = self.send_json(req).await?;
        Ok(res.playlist)
    }

    pub async fn delete_playlist(&self, playlist_id: &str) -> Result<DeletePlaylistResponse, String> {
        let path = format!("/api/playlists/{}", encode_query_component(playlist_id));
        self.send_json(self.build_request(Method::DELETE, &path, false)).await
    }

    pub async fn add_playlist_track(
        &self,
        playlist_id: &str,
        track_id: &str,
    ) -> Result<PlaylistDetail, String> {
        let path = format!("/api/playlists/{}/tracks", encode_query_component(playlist_id));
        let req = self
            .build_request(Method::POST, &path, false)
            .json(&json!({ "trackId": track_id }));
        let res: PlaylistDetailResponse = self.send_json(req).await?;
        Ok(res.playlist)
    }

    pub async fn remove_playlist_track(
        &self,
        playlist_id: &str,
        track_id: &str,
    ) -> Result<PlaylistDetail, String> {
        let path = format!(
            "/api/playlists/{}/tracks/{}",
            encode_query_component(playlist_id),
            encode_query_component(track_id)
        );
        let res: PlaylistDetailResponse =
            self.send_json(self.build_request(Method::DELETE, &path, false)).await?;
        Ok(res.playlist)
    }

    pub async fn import_youtube_playlist(
        &self,
        url: &str,
        name: Option<&str>,
    ) -> Result<ImportYouTubePlaylistResponse, String> {
        let mut body = json!({ "url": url.trim() });
        if let Some(n) = name.map(str::trim).filter(|s| !s.is_empty()) {
            body["name"] = json!(n);
        }
        let req = self
            .build_request(Method::POST, "/api/playlists/import-youtube", false)
            .json(&body);
        self.send_json(req).await
    }

    pub async fn import_collection(
        &self,
        kind: &str,
        id: &str,
        name: Option<&str>,
    ) -> Result<ImportYouTubePlaylistResponse, String> {
        let mut body = json!({ "kind": kind, "id": id });
        if let Some(n) = name.map(str::trim).filter(|s| !s.is_empty()) {
            body["name"] = json!(n);
        }
        let req = self
            .build_request(Method::POST, "/api/playlists/import-collection", false)
            .json(&body);
        self.send_json(req).await
    }

    // --- Recommendations & Radio ---

    pub async fn fetch_recommendations(
        &self,
        seeds: &[String],
        exclude: &[String],
        limit: usize,
        mode: Option<&str>,
        radio: bool,
    ) -> Result<RelatedTracksResponse, String> {
        let mut params = vec![format!("limit={}", limit.max(1))];
        if !seeds.is_empty() {
            let joined = seeds
                .iter()
                .take(3)
                .map(|s| s.as_str())
                .collect::<Vec<_>>()
                .join(",");
            params.push(format!("seeds={}", encode_query_component(&joined)));
        }
        if !exclude.is_empty() {
            let joined = exclude
                .iter()
                .take(40)
                .map(|s| s.as_str())
                .collect::<Vec<_>>()
                .join(",");
            params.push(format!("exclude={}", encode_query_component(&joined)));
        }
        if let Some(m) = mode.filter(|s| !s.is_empty()) {
            params.push(format!("mode={}", encode_query_component(m)));
        }
        if radio {
            params.push("radio=1".to_string());
        }
        let path = format!("/api/recommendations?{}", params.join("&"));
        self.send_json(self.build_request(Method::GET, &path, false)).await
    }

    // --- Lyrics ---

    pub async fn fetch_lyrics(&self, track_id: &str, refresh: bool) -> Result<TrackLyrics, String> {
        let path = if refresh {
            format!("/api/tracks/{}/lyrics?refresh=1", encode_query_component(track_id))
        } else {
            format!("/api/tracks/{}/lyrics", encode_query_component(track_id))
        };
        let res: TrackLyricsResponse =
            self.send_json(self.build_request(Method::GET, &path, false)).await?;
        Ok(res.lyrics)
    }

    pub async fn search_lyrics(
        &self,
        track_id: &str,
        query: &str,
    ) -> Result<Vec<LyricsSearchCandidate>, String> {
        let path = format!(
            "/api/tracks/{}/lyrics/search?q={}",
            encode_query_component(track_id),
            encode_query_component(query.trim())
        );
        let res: LyricsSearchResponse =
            self.send_json(self.build_request(Method::GET, &path, false)).await?;
        Ok(res.candidates)
    }

    pub async fn select_lyrics(
        &self,
        track_id: &str,
        status: &str,
        synced_lyrics: Option<&str>,
        plain_lyrics: Option<&str>,
    ) -> Result<TrackLyrics, String> {
        let path = format!("/api/tracks/{}/lyrics", encode_query_component(track_id));
        let req = self
            .build_request(Method::PUT, &path, false)
            .json(&json!({
                "status": status,
                "syncedLyrics": synced_lyrics,
                "plainLyrics": plain_lyrics,
            }));
        let res: TrackLyricsResponse = self.send_json(req).await?;
        Ok(res.lyrics)
    }

    pub async fn update_lyrics_offset(
        &self,
        track_id: &str,
        offset_sec: f64,
    ) -> Result<TrackLyrics, String> {
        let path = format!("/api/tracks/{}/lyrics/offset", encode_query_component(track_id));
        let req = self
            .build_request(Method::PATCH, &path, false)
            .json(&json!({ "offsetSec": offset_sec }));
        let res: TrackLyricsResponse = self.send_json(req).await?;
        Ok(res.lyrics)
    }

    // --- Preferences & Onboarding ---

    pub async fn fetch_preferences(&self) -> Result<UserPreferences, String> {
        let res: UserPreferencesResponse =
            self.send_json(self.build_request(Method::GET, "/api/preferences", false)).await?;
        Ok(res.preferences)
    }

    pub async fn update_preferences(&self, patch: Value) -> Result<UserPreferences, String> {
        let req = self
            .build_request(Method::PATCH, "/api/preferences", false)
            .json(&patch);
        let res: UserPreferencesResponse = self.send_json(req).await?;
        Ok(res.preferences)
    }

    pub async fn fetch_onboarding_suggestions(
        &self,
        region: &str,
        genre_params: &[String],
    ) -> Result<OnboardingSuggestionsResponse, String> {
        let mut params = vec![format!("region={}", encode_query_component(region))];
        if !genre_params.is_empty() {
            params.push(format!(
                "genres={}",
                encode_query_component(&genre_params.join(","))
            ));
        }
        let path = format!("/api/onboarding/suggestions?{}", params.join("&"));
        self.send_json(self.build_request(Method::GET, &path, false)).await
    }

    pub async fn search_onboarding_artists(
        &self,
        query: &str,
        region: &str,
    ) -> Result<OnboardingArtistSearchResponse, String> {
        let path = format!(
            "/api/onboarding/artists/search?q={}&region={}",
            encode_query_component(query.trim()),
            encode_query_component(region)
        );
        self.send_json(self.build_request(Method::GET, &path, false)).await
    }

    pub async fn complete_onboarding(
        &self,
        region: &str,
        artists: &[TasteArtist],
        genres: &[TasteGenre],
    ) -> Result<UserPreferences, String> {
        let req = self
            .build_request(Method::POST, "/api/onboarding/complete", false)
            .json(&json!({
                "exploreRegion": region,
                "tasteArtists": artists,
                "tasteGenres": genres,
            }));
        let res: UserPreferencesResponse = self.send_json(req).await?;
        Ok(res.preferences)
    }

    pub async fn skip_onboarding(&self) -> Result<UserPreferences, String> {
        let res: UserPreferencesResponse =
            self.send_json(self.build_request(Method::POST, "/api/onboarding/skip", false)).await?;
        Ok(res.preferences)
    }

    // --- Streaming cache / prefetch ---

    pub async fn trigger_cache(&self, track_id: &str) -> Result<CacheTriggerResponse, String> {
        let path = format!("/api/tracks/{}/cache", encode_query_component(track_id));
        self.send_json(self.build_request(Method::POST, &path, false)).await
    }

    pub async fn fetch_cache_queue(&self, limit: usize) -> Result<Vec<CacheQueueTrack>, String> {
        let clamped = limit.clamp(1, 15);
        let path = format!("/api/tracks/cache-queue?limit={clamped}");
        let res: CacheQueueResponse =
            self.send_json(self.build_request(Method::GET, &path, false)).await?;
        Ok(res.tracks)
    }

    pub async fn upload_track_cache(&self, track_id: &str, bytes: Vec<u8>) -> Result<(), String> {
        let path = format!("/api/tracks/{}/cache-upload", encode_query_component(track_id));
        let response = self
            .build_request(Method::POST, &path, false)
            .header(reqwest::header::CONTENT_TYPE, "audio/mp4")
            .timeout(Duration::from_secs(60))
            .body(bytes)
            .send()
            .await
            .map_err(|err| {
                log_api_detail("cache_upload", &err);
                "Không thể tải bộ nhớ đệm lên máy chủ.".to_string()
            })?;
        if !response.status().is_success() {
            log_api_detail("cache_upload_status", &response.status().as_u16());
            return Err(format!("cache-upload HTTP {}", response.status().as_u16()));
        }
        Ok(())
    }

    pub async fn prefetch_track(&self, track_id: &str) -> Result<(), String> {
        let path = format!("/api/tracks/{}/prefetch", encode_query_component(track_id));
        let _ = self
            .build_request(Method::POST, &path, false)
            .send()
            .await
            .map_err(|err| {
                log_api_detail("prefetch", &err);
                "Không thể tải trước bài hát.".to_string()
            })?;
        Ok(())
    }
}

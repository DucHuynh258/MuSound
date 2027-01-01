use crate::local_library::LocalTrackRecord;
use crate::offline_cache::OfflineTrackRecord;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct User {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AuthResponse {
    pub user: User,
    #[serde(default)]
    pub token: Option<String>,
    #[serde(default)]
    pub stream_token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ApiErrorBody {
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub source_type: String,
    #[serde(default)]
    pub source_id: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub duration_sec: u64,
    #[serde(default)]
    pub thumbnail_url: Option<String>,
    #[serde(default)]
    pub cache_status: Option<String>,
    #[serde(default)]
    pub is_cached: bool,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub file_size_bytes: Option<u64>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TrackResponse {
    pub track: Track,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CacheTriggerResponse {
    #[serde(default)]
    pub accepted: bool,
    #[serde(default)]
    pub track: Option<Track>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CacheQueueTrack {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub source_id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub duration_sec: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CacheQueueResponse {
    #[serde(default)]
    pub tracks: Vec<CacheQueueTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RecommendationReason {
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub seed_track_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RelatedTracksResponse {
    #[serde(default)]
    pub seed_track_id: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub tracks: Vec<Track>,
    #[serde(default)]
    pub reason_by_track_id: HashMap<String, RecommendationReason>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchCandidate {
    #[serde(default)]
    pub source_id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub duration_sec: u64,
    #[serde(default)]
    pub thumbnail_url: Option<String>,
    #[serde(default)]
    pub webpage_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchCollectionCandidate {
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub thumbnail_url: Option<String>,
    #[serde(default)]
    pub year: Option<String>,
    #[serde(default)]
    pub track_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default, rename = "type")]
    pub filter_type: Option<String>,
    #[serde(default)]
    pub candidates: Vec<SearchCandidate>,
    #[serde(default)]
    pub collections: Vec<SearchCollectionCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchSuggestionsResponse {
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub suggestions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MoodGenreItem {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub params: String,
    #[serde(default)]
    pub section: String,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ExploreShelfItem {
    Track { track: SearchCandidate },
    Collection { collection: SearchCollectionCandidate },
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExploreShelf {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub items: Vec<ExploreShelfItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExploreOverviewResponse {
    #[serde(default)]
    pub region: String,
    #[serde(default)]
    pub moods: Vec<MoodGenreItem>,
    #[serde(default)]
    pub shelves: Vec<ExploreShelf>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExploreMoodResponse {
    #[serde(default)]
    pub region: String,
    #[serde(default)]
    pub params: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub shelves: Vec<ExploreShelf>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HomeAlbumsResponse {
    #[serde(default)]
    pub albums: Vec<SearchCollectionCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExternalCollectionDetail {
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub thumbnail_url: Option<String>,
    #[serde(default)]
    pub year: Option<String>,
    #[serde(default)]
    pub track_count: u64,
    #[serde(default)]
    pub tracks: Vec<SearchCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExternalCollectionDetailResponse {
    pub collection: ExternalCollectionDetail,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HomeFeedPrimaryShelf {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub seed_track_id: Option<String>,
    #[serde(default)]
    pub tracks: Vec<Track>,
    #[serde(default)]
    pub reason_by_track_id: HashMap<String, RecommendationReason>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HomeFeedCommunityShelf {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HomeFeedResponse {
    #[serde(default)]
    pub stage: String,
    #[serde(default)]
    pub activity_score: u64,
    #[serde(default)]
    pub onboarding_status: String,
    #[serde(default)]
    pub primary_shelf: HomeFeedPrimaryShelf,
    #[serde(default)]
    pub genre_shelves: Vec<ExploreShelf>,
    #[serde(default)]
    pub community_shelf: Option<HomeFeedCommunityShelf>,
    #[serde(default)]
    pub regional_shelf: Option<ExploreShelf>,
    #[serde(default)]
    pub moods: Vec<MoodGenreItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LikesListResponse {
    #[serde(default)]
    pub tracks: Vec<Track>,
    #[serde(default)]
    pub liked_track_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ToggleLikeResponse {
    #[serde(default)]
    pub liked: bool,
    #[serde(default)]
    pub track_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlayHistoryEntry {
    pub track: Track,
    #[serde(default)]
    pub played_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HistoryListResponse {
    #[serde(default)]
    pub tracks: Vec<Track>,
    #[serde(default)]
    pub entries: Vec<PlayHistoryEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub cover_url: Option<String>,
    #[serde(default)]
    pub track_count: Option<u64>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistResponse {
    pub playlist: Playlist,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistsListResponse {
    #[serde(default)]
    pub playlists: Vec<Playlist>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistDetail {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub cover_url: Option<String>,
    #[serde(default)]
    pub track_count: u64,
    #[serde(default)]
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistDetailResponse {
    pub playlist: PlaylistDetail,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeletePlaylistResponse {
    #[serde(default)]
    pub ok: bool,
    #[serde(default)]
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportYouTubePlaylistResponse {
    pub playlist: PlaylistDetail,
    #[serde(default)]
    pub imported_count: u64,
    #[serde(default)]
    pub skipped_count: u64,
    #[serde(default)]
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RecordTrackFeedbackResponse {
    #[serde(default)]
    pub track_id: String,
    #[serde(default)]
    pub score: f64,
    #[serde(default)]
    pub suppressed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NonMusicSegment {
    #[serde(default)]
    pub start_sec: f64,
    #[serde(default)]
    pub end_sec: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    #[serde(default)]
    pub time_sec: f64,
    #[serde(default)]
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TrackLyrics {
    #[serde(default)]
    pub track_id: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub synced_lyrics: Option<String>,
    #[serde(default)]
    pub plain_lyrics: Option<String>,
    #[serde(default)]
    pub lines: Vec<LyricLine>,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub fetched_at: String,
    #[serde(default)]
    pub offset_sec: f64,
    #[serde(default)]
    pub non_music_segments: Vec<NonMusicSegment>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TrackLyricsResponse {
    pub lyrics: TrackLyrics,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LyricsSearchCandidate {
    #[serde(default)]
    pub id: u64,
    #[serde(default)]
    pub track_name: String,
    #[serde(default)]
    pub artist_name: String,
    #[serde(default)]
    pub album_name: Option<String>,
    #[serde(default)]
    pub duration_sec: f64,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub synced_lyrics: Option<String>,
    #[serde(default)]
    pub plain_lyrics: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LyricsSearchResponse {
    #[serde(default)]
    pub candidates: Vec<LyricsSearchCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TasteArtist {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub thumbnail_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TasteGenre {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub params: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArtistCandidate {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub thumbnail_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserPreferences {
    #[serde(default = "default_discovery_mode")]
    pub discovery_mode: String,
    #[serde(default = "default_region")]
    pub explore_region: String,
    #[serde(default)]
    pub recent_searches: Vec<String>,
    #[serde(default = "default_onboarding_status")]
    pub onboarding_status: String,
    #[serde(default)]
    pub onboarding_completed_at: Option<String>,
    #[serde(default)]
    pub taste_artists: Vec<TasteArtist>,
    #[serde(default)]
    pub taste_genres: Vec<TasteGenre>,
    #[serde(default)]
    pub updated_at: String,
}

fn default_discovery_mode() -> String {
    "balanced".to_string()
}

fn default_region() -> String {
    "VN".to_string()
}

fn default_onboarding_status() -> String {
    "pending".to_string()
}

impl Default for UserPreferences {
    fn default() -> Self {
        Self {
            discovery_mode: default_discovery_mode(),
            explore_region: default_region(),
            recent_searches: Vec::new(),
            onboarding_status: default_onboarding_status(),
            onboarding_completed_at: None,
            taste_artists: Vec::new(),
            taste_genres: Vec::new(),
            updated_at: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UserPreferencesResponse {
    pub preferences: UserPreferences,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingSuggestionsResponse {
    #[serde(default)]
    pub region: String,
    #[serde(default)]
    pub genres: Vec<MoodGenreItem>,
    #[serde(default)]
    pub artists: Vec<ArtistCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingArtistSearchResponse {
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub artists: Vec<ArtistCandidate>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlayableTrack {
    pub id: String,
    pub source_type: String,
    pub source_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub duration_sec: u64,
    pub thumbnail_url: Option<String>,
    pub local_path: Option<String>,
    pub cover_path: Option<String>,
    pub is_cached: bool,
    pub mime_type: Option<String>,
}

impl PlayableTrack {
    pub fn is_local(&self) -> bool {
        self.source_type == "local"
    }

    pub fn artwork_key(&self) -> Option<String> {
        self.cover_path
            .clone()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| self.thumbnail_url.clone().filter(|s| !s.trim().is_empty()))
    }
}

impl From<Track> for PlayableTrack {
    fn from(t: Track) -> Self {
        Self {
            id: t.id,
            source_type: t.source_type,
            source_id: t.source_id,
            title: t.title,
            artist: t.artist,
            duration_sec: t.duration_sec,
            thumbnail_url: t.thumbnail_url,
            local_path: None,
            cover_path: None,
            is_cached: t.is_cached || t.cache_status.as_deref() == Some("cached"),
            mime_type: t.mime_type,
        }
    }
}

impl From<&Track> for PlayableTrack {
    fn from(t: &Track) -> Self {
        Self::from(t.clone())
    }
}

impl From<LocalTrackRecord> for PlayableTrack {
    fn from(r: LocalTrackRecord) -> Self {
        Self {
            id: r.id,
            source_type: "local".to_string(),
            source_id: None,
            title: r.title,
            artist: r.artist,
            duration_sec: r.duration_sec,
            thumbnail_url: None,
            local_path: Some(r.local_path),
            cover_path: r.cover_path,
            is_cached: true,
            mime_type: Some(r.mime_type),
        }
    }
}

impl From<OfflineTrackRecord> for PlayableTrack {
    fn from(r: OfflineTrackRecord) -> Self {
        Self {
            id: r.track_id,
            source_type: r.source_type,
            source_id: r.source_id,
            title: r.title,
            artist: r.artist,
            duration_sec: r.duration_sec,
            thumbnail_url: r.thumbnail_url,
            local_path: Some(r.file_path),
            cover_path: None,
            is_cached: true,
            mime_type: r.mime_type,
        }
    }
}

pub fn format_duration_sec(sec: u64) -> String {
    let mins = sec / 60;
    let rem = sec % 60;
    format!("{mins}:{rem:02}")
}

pub fn format_bytes(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.2} GB", b / GB)
    } else if b >= MB {
        format!("{:.1} MB", b / MB)
    } else if b >= KB {
        format!("{:.0} KB", b / KB)
    } else {
        format!("{bytes} B")
    }
}

pub fn region_label(code: &str) -> &'static str {
    match code {
        "VN" => "Việt Nam",
        "US" => "US-UK",
        "KR" => "Hàn Quốc",
        "JP" => "Nhật Bản",
        "GB" => "Anh Quốc",
        _ => "Việt Nam",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_duration_and_bytes() {
        assert_eq!(format_duration_sec(0), "0:00");
        assert_eq!(format_duration_sec(65), "1:05");
        assert_eq!(format_duration_sec(245), "4:05");
        assert_eq!(format_bytes(512), "512 B");
        assert_eq!(format_bytes(2048), "2 KB");
        assert_eq!(format_bytes(5 * 1024 * 1024), "5.0 MB");
    }

    #[test]
    fn deserializes_home_feed_with_missing_optional_fields() {
        let json = r#"{
            "stage": "warm",
            "primaryShelf": {
                "title": "Dành cho bạn",
                "tracks": [{ "id": "t1", "title": "Song", "artist": "Artist", "sourceType": "youtube" }],
                "reasonByTrackId": { "t1": { "kind": "similar_artist", "label": "Nghệ sĩ tương tự" } }
            },
            "genreShelves": [
                {
                    "id": "g1",
                    "title": "Pop",
                    "items": [
                        { "kind": "track", "track": { "sourceId": "abc", "title": "T", "artist": "A" } },
                        { "kind": "collection", "collection": { "kind": "album", "id": "c1", "title": "Al" } }
                    ]
                }
            ],
            "moods": [{ "id": "m1", "title": "Chill", "params": "p1", "section": "mood" }]
        }"#;
        let parsed: HomeFeedResponse = serde_json::from_str(json).unwrap();
        assert_eq!(parsed.primary_shelf.tracks.len(), 1);
        assert_eq!(parsed.genre_shelves[0].items.len(), 2);
        assert_eq!(parsed.moods.len(), 1);
        assert_eq!(
            parsed.primary_shelf.reason_by_track_id["t1"].label,
            "Nghệ sĩ tương tự"
        );
    }

    #[test]
    fn deserializes_lyrics_and_preferences_payloads() {
        let lyrics_json = r#"{
            "lyrics": {
                "trackId": "t1",
                "status": "synced",
                "lines": [{ "timeSec": 12.5, "text": "Hello" }],
                "source": "lrclib",
                "offsetSec": -0.5,
                "nonMusicSegments": [{ "startSec": 0, "endSec": 4.2 }]
            }
        }"#;
        let parsed: TrackLyricsResponse = serde_json::from_str(lyrics_json).unwrap();
        assert_eq!(parsed.lyrics.lines.len(), 1);
        assert_eq!(parsed.lyrics.offset_sec, -0.5);

        let prefs_json = r#"{
            "preferences": {
                "discoveryMode": "discover",
                "exploreRegion": "KR",
                "recentSearches": ["ballad"],
                "onboardingStatus": "completed",
                "tasteArtists": [{ "id": "UC123", "name": "IU" }],
                "tasteGenres": [{ "id": "g1", "title": "K-Pop", "params": "pp" }]
            }
        }"#;
        let prefs: UserPreferencesResponse = serde_json::from_str(prefs_json).unwrap();
        assert_eq!(prefs.preferences.explore_region, "KR");
        assert_eq!(prefs.preferences.taste_artists[0].name, "IU");
    }
}

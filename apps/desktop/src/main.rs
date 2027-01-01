#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod api;
mod artwork;
mod audio;
mod config;
mod local_library;
mod lyrics;
mod media_controls;
mod models;
mod offline_cache;
mod queue;
mod single_instance;
mod sleep_timer;
mod tray;
mod updater;
mod utils;
mod youtube_direct;

use api::{ApiClient, FALLBACK_M4A_USER_AGENT, STREAM_USER_AGENT};
use artwork::{
    derive_ambient_palette, generate_track_waveform, ArtworkLoader, DecodedArtwork,
};
use audio::{is_unsupported_direct_mime, AudioEngine, AudioEvent};
use config::{app_data_dir, load_config, normalize_api_url, save_config, AppConfig};
use local_library::{
    add_folder_to_index, covers_dir_path, index_file_path, load_index, normalize_folder_path,
    remove_folder_from_index, rescan_all_folders, save_index, scan_directory_into_index,
    LocalLibraryIndex,
};
use lyrics::{
    clamp_offset_sec, compute_sync_offset_for_line, find_active_lyric_index,
    lyric_time_to_playback_time, parse_lrc, playback_time_to_lyric_time,
};
use media_controls::{MediaAction, MediaController};
use models::{
    format_bytes, format_duration_sec, region_label, ArtistCandidate, ExploreOverviewResponse,
    ExploreShelf, ExploreShelfItem, ExternalCollectionDetail, LyricLine, LyricsSearchCandidate,
    MoodGenreItem, PlayableTrack, Playlist, SearchCandidate, SearchCollectionCandidate,
    TasteArtist, TasteGenre, TrackLyrics, UserPreferences,
};
use offline_cache::{
    clear_cache, delete_track_and_file, download_audio_file_with_client, load_manifest,
    lookup_track_path, offline_cache_dir_path, offline_index_file_path, reconcile_manifest,
    record_downloaded_track, save_manifest, OfflineCacheIndex, OfflineDownloadRequest,
};
use queue::QueueState;
use serde_json::json;
use sleep_timer::SleepTimerState;
use slint::{
    Color, ComponentHandle, Image, Model, ModelRc, SharedString, Timer, TimerMode, VecModel,
};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tray::{TrayAction, TrayController};
use updater::AvailableUpdate;

slint::include_modules!();

const MAX_RECENT_SEARCHES: usize = 10;
const MAX_VISIBLE_RECENT_SEARCHES: usize = 6;
const MAX_EXPLORE_QUICK_MOODS: usize = 8;
const MAX_TASTE_GENRES: usize = 5;
const MAX_TASTE_ARTISTS: usize = 10;
const WAVEFORM_BAR_COUNT: usize = 48;
const MAX_HOME_SHELF_ITEMS: usize = 20;
const TRACKS_PAGE_SIZE: usize = 20;
const PLAYLISTS_PAGE_SIZE: usize = 12;

fn paginate_bounds(
    total: usize,
    requested_page: usize,
    page_size: usize,
) -> (usize, usize, usize, usize) {
    let safe_size = page_size.max(1);
    let total_pages = total.div_ceil(safe_size).max(1);
    let page = requested_page.clamp(1, total_pages);
    let start = (page - 1) * safe_size;
    let end = (start + safe_size).min(total);
    (page, total_pages, start, end)
}

thread_local! {
    static APP_CTX: RefCell<Option<Rc<AppContext>>> = const { RefCell::new(None) };
}

fn with_app<F: FnOnce(&Rc<AppContext>)>(f: F) {
    let ctx = APP_CTX.with(|slot| slot.borrow().as_ref().cloned());
    if let Some(ctx) = ctx {
        f(&ctx);
    }
}

fn user_initial_for(display_name: &str) -> String {
    display_name
        .trim()
        .chars()
        .next()
        .map(|c| c.to_uppercase().to_string())
        .unwrap_or_else(|| "U".to_string())
}

#[derive(Clone)]
enum QuickPickEntry {
    Likes,
    Playlist(Playlist),
    Track(PlayableTrack),
}

fn build_quick_picks(
    liked_tracks: &[PlayableTrack],
    playlists: &[Playlist],
    history_tracks: &[PlayableTrack],
) -> Vec<QuickPickEntry> {
    const MAX_QUICK_PICKS: usize = 8;
    let mut items = Vec::with_capacity(MAX_QUICK_PICKS);
    if !liked_tracks.is_empty() {
        items.push(QuickPickEntry::Likes);
    }
    let remaining = MAX_QUICK_PICKS.saturating_sub(items.len());
    let max_initial_playlists = if !history_tracks.is_empty() {
        playlists.len().min(3)
    } else {
        playlists.len().min(remaining)
    };
    for pl in playlists.iter().take(max_initial_playlists) {
        if items.len() >= MAX_QUICK_PICKS {
            break;
        }
        items.push(QuickPickEntry::Playlist(pl.clone()));
    }
    for tr in history_tracks {
        if items.len() >= MAX_QUICK_PICKS {
            break;
        }
        items.push(QuickPickEntry::Track(tr.clone()));
    }
    for pl in playlists.iter().skip(max_initial_playlists) {
        if items.len() >= MAX_QUICK_PICKS {
            break;
        }
        items.push(QuickPickEntry::Playlist(pl.clone()));
    }
    items
}

fn to_slint_image(art: &DecodedArtwork) -> Image {
    Image::from_rgba8(art.pixels.clone())
}

fn apply_ambient_palette(ui: &AppWindow, palette: [(u8, u8, u8); 3]) {
    let [top, mid, bot] = palette;
    ui.set_ambient_color(Color::from_rgb_u8(top.0, top.1, top.2));
    ui.set_ambient_top(Color::from_rgb_u8(top.0, top.1, top.2));
    ui.set_ambient_mid(Color::from_rgb_u8(mid.0, mid.1, mid.2));
    ui.set_ambient_bot(Color::from_rgb_u8(bot.0, bot.1, bot.2));
}

fn sanitize_shelf_subtitle(raw: Option<&str>) -> &str {
    let trimmed = raw.unwrap_or("").trim();
    let lower = trimmed.to_lowercase();
    if lower.contains("cùng gu với") || lower.contains("hợp gu với") {
        ""
    } else {
        trimmed
    }
}

fn compute_cache_threshold_sec(duration_sec: u64) -> f64 {
    if duration_sec == 0 {
        0.0
    } else if duration_sec < 90 {
        (duration_sec as f64 * 0.5).floor()
    } else {
        60.0
    }
}

fn local_hour() -> u32 {
    #[cfg(windows)]
    {
        #[repr(C)]
        struct SystemTimeWin {
            year: u16,
            month: u16,
            day_of_week: u16,
            day: u16,
            hour: u16,
            minute: u16,
            second: u16,
            millis: u16,
        }
        extern "system" {
            fn GetLocalTime(lp_system_time: *mut SystemTimeWin);
        }
        let mut st = SystemTimeWin {
            year: 0,
            month: 0,
            day_of_week: 0,
            day: 0,
            hour: 0,
            minute: 0,
            second: 0,
            millis: 0,
        };
        unsafe { GetLocalTime(&mut st) };
        st.hour as u32
    }
    #[cfg(not(windows))]
    {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        (((secs / 3600) + 7) % 24) as u32
    }
}

fn home_greeting() -> &'static str {
    match local_hour() {
        5..=11 => "Chào buổi sáng",
        12..=17 => "Chào buổi chiều",
        _ => "Chào buổi tối",
    }
}

fn format_offset_label(offset_sec: f64) -> String {
    if offset_sec.abs() < 0.01 {
        "0.0s".to_string()
    } else if offset_sec > 0.0 {
        format!("+{offset_sec:.1}s")
    } else {
        format!("{offset_sec:.1}s")
    }
}

fn format_remaining_sec(elapsed_sec: u64, duration_sec: u64) -> String {
    let remaining = duration_sec.saturating_sub(elapsed_sec);
    format!("-{}", format_duration_sec(remaining))
}

fn build_waveform_model(track_id: &str) -> ModelRc<UiWaveformBar> {
    let amps = generate_track_waveform(track_id, WAVEFORM_BAR_COUNT);
    let len = amps.len().max(1) as f32;
    let bars: Vec<UiWaveformBar> = amps
        .into_iter()
        .enumerate()
        .map(|(i, amp)| UiWaveformBar {
            amplitude: amp,
            position: (i as f32 + 0.5) / len,
        })
        .collect();
    ModelRc::new(VecModel::from(bars))
}

fn to_ui_mood(item: &MoodGenreItem, selected: bool) -> UiMoodItem {
    UiMoodItem {
        id: SharedString::from(&item.id),
        title: SharedString::from(&item.title),
        params: SharedString::from(&item.params),
        section: SharedString::from(&item.section),
        selected,
    }
}

struct AppData {
    config: AppConfig,
    offline_mode: bool,
    authenticated: bool,
    preferences: UserPreferences,
    onboarding_checked: bool,

    // Onboarding wizard transient state
    onboarding_region: String,
    onboarding_genres: Vec<MoodGenreItem>,
    onboarding_selected_genres: Vec<TasteGenre>,
    onboarding_artists: Vec<ArtistCandidate>,
    onboarding_selected_artists: Vec<TasteArtist>,

    // Home
    quick_picks: Vec<QuickPickEntry>,
    home_primary: Vec<PlayableTrack>,
    home_community: Vec<PlayableTrack>,
    home_albums: Vec<SearchCollectionCandidate>,
    home_extra_shelves: Vec<ExploreShelf>,
    home_moods: Vec<MoodGenreItem>,

    // Explore & Collection Detail
    explore_cache: HashMap<String, ExploreOverviewResponse>,
    explore_mood_cache: HashMap<String, Vec<ExploreShelf>>,
    explore_moods: Vec<MoodGenreItem>,
    filtered_moods: Vec<MoodGenreItem>,
    selected_mood_params: String,
    explore_shelves: Vec<ExploreShelf>,
    collection_return_tab: String,
    active_collection: Option<ExternalCollectionDetail>,
    collection_play_seq: u64,

    // Search
    search_candidates: Vec<SearchCandidate>,
    search_collections: Vec<SearchCollectionCandidate>,
    search_source: String,
    search_filter_type: String,
    search_suggest_seq: u64,
    last_searched_query: String,

    // Library / Playlists / Offline / Local
    liked_tracks: Vec<PlayableTrack>,
    history_tracks: Vec<PlayableTrack>,
    playlists: Vec<Playlist>,
    active_playlist_id: String,
    active_playlist_tracks: Vec<PlayableTrack>,
    playlist_picker_track: Option<PlayableTrack>,
    offline_index: OfflineCacheIndex,
    offline_tracks: Vec<PlayableTrack>,
    active_downloads: HashMap<String, u8>,
    local_index: LocalLibraryIndex,
    local_tracks: Vec<PlayableTrack>,

    // Pagination state (1-indexed)
    likes_page: usize,
    history_page: usize,
    playlists_page: usize,
    playlist_detail_page: usize,
    offline_page: usize,
    local_page: usize,
    search_page: usize,
    collection_page: usize,

    // Player & Queue
    queue: QueueState,
    sleep_timer: SleepTimerState,
    sleep_fade_gain: f32,
    is_playing: bool,
    is_buffering: bool,
    is_muted: bool,
    current_duration_sec: f64,
    current_elapsed_sec: f64,
    active_play_seq: u64,
    recorded_history_seq: Option<u64>,
    cache_triggered_ids: HashSet<String>,
    prefetched_track_ids: HashSet<String>,
    autoplay_in_flight: bool,
    requested_artwork: HashSet<String>,
    hero_artwork_source: String,
    last_elapsed_u64: u64,
    last_duration_u64: u64,
    eq_step: i32,

    // Lyrics
    lyrics_track_id: String,
    lyrics_data: Option<TrackLyrics>,
    lyrics_lines: Vec<LyricLine>,
    active_lyric_index: isize,
    lyric_candidates: Vec<LyricsSearchCandidate>,

    // Native Updater
    available_update: Option<AvailableUpdate>,
    downloaded_update_path: Option<PathBuf>,
}

struct AppContext {
    window: slint::Weak<AppWindow>,
    rt: tokio::runtime::Handle,
    data_dir: PathBuf,
    api: ApiClient,
    audio: AudioEngine,
    artwork: ArtworkLoader,
    tray: Option<TrayController>,
    media: RefCell<Option<MediaController>>,
    sleep_tick_timer: Timer,
    cache_relay_notify: Arc<tokio::sync::Notify>,
    cache_relay_started: Arc<AtomicBool>,
    offline_flag: Arc<AtomicBool>,
    state: RefCell<AppData>,
}

impl AppContext {
    fn ui(&self) -> Option<AppWindow> {
        self.window.upgrade()
    }

    fn set_error(&self, msg: impl Into<String>) {
        if let Some(ui) = self.ui() {
            ui.set_error_message(SharedString::from(msg.into()));
        }
    }

    fn clear_error(&self) {
        if let Some(ui) = self.ui() {
            ui.set_error_message(SharedString::default());
        }
    }

    fn set_status(&self, msg: impl Into<String>) {
        if let Some(ui) = self.ui() {
            ui.set_status_message(SharedString::from(msg.into()));
        }
    }

    fn apply_effective_volume(&self) {
        let effective = {
            let st = self.state.borrow();
            if st.is_muted {
                0.0
            } else {
                (st.config.volume * st.sleep_fade_gain).clamp(0.0, 1.0)
            }
        };
        self.audio.set_volume(effective);
    }

    fn sync_sleep_timer_ui(&self) {
        let now = std::time::Instant::now();
        let (mode_str, label, progress, is_countdown) = {
            let st = self.state.borrow();
            (
                st.sleep_timer.mode_str(),
                st.sleep_timer.label(now),
                st.sleep_timer.progress(now),
                st.sleep_timer.is_countdown(),
            )
        };
        if let Some(ui) = self.ui() {
            ui.set_sleep_timer_mode(SharedString::from(mode_str));
            ui.set_sleep_timer_label(SharedString::from(label));
            ui.set_sleep_timer_progress(progress);
        }
        if is_countdown {
            if !self.sleep_tick_timer.running() {
                self.sleep_tick_timer.start(
                    TimerMode::Repeated,
                    std::time::Duration::from_millis(250),
                    || {
                        with_app(|ctx| ctx.tick_sleep_timer());
                    },
                );
            }
        } else {
            self.sleep_tick_timer.stop();
        }
    }

    fn tick_sleep_timer(&self) {
        let now = std::time::Instant::now();
        let (tick, was_playing, gain_changed) = {
            let mut st = self.state.borrow_mut();
            let was_playing = st.is_playing;
            let tick = st.sleep_timer.tick(now, was_playing);
            let gain_changed = (st.sleep_fade_gain - tick.fade_gain).abs() >= 0.005 || tick.expired;
            st.sleep_fade_gain = tick.fade_gain;
            (tick, was_playing, gain_changed)
        };
        if gain_changed {
            self.apply_effective_volume();
        }
        if tick.expired {
            self.sleep_tick_timer.stop();
            if was_playing {
                self.audio.pause();
            }
            self.sync_sleep_timer_ui();
            self.set_status(if was_playing {
                "Đã hết hẹn giờ ngủ · Đã tạm dừng nhạc"
            } else {
                "Đã kết thúc hẹn giờ ngủ"
            });
        } else if let Some(ui) = self.ui() {
            ui.set_sleep_timer_label(SharedString::from(tick.label));
            ui.set_sleep_timer_progress(tick.progress);
        }
    }

    fn persist_config(&self) {
        let cfg = self.state.borrow().config.clone();
        let dir = self.data_dir.clone();
        let _ = save_config(&dir, &cfg);
    }

    fn maybe_request_artwork(&self, source: Option<String>) {
        let Some(src) = source.filter(|s| !s.trim().is_empty()) else {
            return;
        };
        if self.artwork.get_cached(&src).is_some() {
            return;
        }
        {
            let mut st = self.state.borrow_mut();
            if !st.requested_artwork.insert(src.clone()) {
                return;
            }
        }
        self.artwork.request(&self.rt, src, |ready_src, art_opt| {
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| {
                    ctx.state.borrow_mut().requested_artwork.remove(&ready_src);
                    if art_opt.is_some() {
                        ctx.refresh_artwork_for_source(&ready_src);
                    }
                });
            });
        });
    }

    fn maybe_request_hero_artwork(&self, source: Option<String>) {
        let Some(src) = source.filter(|s| !s.trim().is_empty()) else {
            self.state.borrow_mut().hero_artwork_source.clear();
            if let Some(ui) = self.ui() {
                ui.set_current_track_has_hero_artwork(false);
                ui.set_current_track_hero_artwork(Image::default());
            }
            return;
        };
        {
            let mut st = self.state.borrow_mut();
            if st.hero_artwork_source == src {
                return;
            }
            st.hero_artwork_source = src.clone();
        }
        if let Some(ui) = self.ui() {
            ui.set_current_track_has_hero_artwork(false);
            ui.set_current_track_hero_artwork(Image::default());
        }
        self.artwork.request_hero(&self.rt, src, |ready_src, art_opt| {
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| {
                    let matches = {
                        let st = ctx.state.borrow();
                        st.hero_artwork_source == ready_src
                            && st
                                .queue
                                .current_track
                                .as_ref()
                                .and_then(|t| t.artwork_key())
                                .as_deref()
                                == Some(ready_src.as_str())
                    };
                    if !matches {
                        return;
                    }
                    match art_opt {
                        Some(decoded) => {
                            if let Some(ui) = ctx.ui() {
                                ui.set_current_track_hero_artwork(to_slint_image(&decoded));
                                ui.set_current_track_has_hero_artwork(true);
                                apply_ambient_palette(&ui, decoded.ambient_palette);
                            }
                        }
                        None => {
                            let mut st = ctx.state.borrow_mut();
                            if st.hero_artwork_source == ready_src {
                                st.hero_artwork_source.clear();
                            }
                        }
                    }
                });
            });
        });
    }

    fn request_unique_artwork(&self, urls: Vec<String>) {
        let mut seen = HashSet::new();
        for url in urls.into_iter().filter(|u| seen.insert(u.clone())) {
            self.maybe_request_artwork(Some(url));
        }
    }

    fn section_page_start(&self, section: &str) -> usize {
        let st = self.state.borrow();
        match section {
            "likes" => paginate_bounds(st.liked_tracks.len(), st.likes_page, TRACKS_PAGE_SIZE).2,
            "history" => {
                paginate_bounds(st.history_tracks.len(), st.history_page, TRACKS_PAGE_SIZE).2
            }
            "playlist" => paginate_bounds(
                st.active_playlist_tracks.len(),
                st.playlist_detail_page,
                TRACKS_PAGE_SIZE,
            )
            .2,
            "offline" => {
                paginate_bounds(st.offline_tracks.len(), st.offline_page, TRACKS_PAGE_SIZE).2
            }
            "local" => paginate_bounds(st.local_tracks.len(), st.local_page, TRACKS_PAGE_SIZE).2,
            _ => 0,
        }
    }

    fn lookup_art(&self, url: Option<&str>, fetch_urls: &mut Vec<String>) -> (Image, bool) {
        let Some(key) = url.filter(|s| !s.trim().is_empty()) else {
            return (Image::default(), false);
        };
        match self.artwork.get_cached(key) {
            Some(decoded) => (to_slint_image(&decoded), true),
            None => {
                fetch_urls.push(key.to_string());
                (Image::default(), false)
            }
        }
    }

    fn to_ui_track(&self, track: &PlayableTrack, st: &AppData, is_queue_row: bool, queue_idx: usize) -> UiTrack {
        let is_current = st
            .queue
            .current_track
            .as_ref()
            .map(|c| c.id == track.id)
            .unwrap_or(false);
        let is_offline = !track.is_local() && lookup_track_path(&st.offline_index, &track.id).is_some();
        let dl_pct = st.active_downloads.get(&track.id).copied();
        let (artwork, has_artwork) = match track
            .artwork_key()
            .as_deref()
            .and_then(|s| self.artwork.get_cached(s))
        {
            Some(decoded) => (to_slint_image(&decoded), true),
            None => (Image::default(), false),
        };
        let is_liked = st.queue.liked_ids.contains(&track.id);
        let is_autoplay = is_queue_row && st.queue.is_autoplay_item(queue_idx, &track.id);
        let reason_label = if is_autoplay {
            st.queue
                .reason_labels
                .get(&track.id)
                .cloned()
                .unwrap_or_default()
        } else {
            String::new()
        };

        UiTrack {
            id: SharedString::from(&track.id),
            title: SharedString::from(&track.title),
            artist: SharedString::from(&track.artist),
            duration_text: SharedString::from(format_duration_sec(track.duration_sec)),
            artwork,
            has_artwork,
            is_liked,
            is_playing: is_current,
            is_local: track.is_local(),
            is_offline,
            is_downloading: dl_pct.is_some(),
            download_progress: dl_pct.unwrap_or(0) as i32,
            subtitle: SharedString::from(&track.artist),
            reason_label: SharedString::from(reason_label),
            is_autoplay,
        }
    }

    fn build_track_model(&self, tracks: &[PlayableTrack], is_queue: bool) -> (ModelRc<UiTrack>, Vec<String>) {
        let st = self.state.borrow();
        let mut to_fetch = Vec::new();
        let items: Vec<UiTrack> = tracks
            .iter()
            .enumerate()
            .map(|(idx, t)| {
                if let Some(src) = t.artwork_key() {
                    if self.artwork.get_cached(&src).is_none() {
                        to_fetch.push(src);
                    }
                }
                self.to_ui_track(t, &st, is_queue, idx)
            })
            .collect();
        (ModelRc::new(VecModel::from(items)), to_fetch)
    }

    fn build_track_cards(&self, tracks: &[PlayableTrack], st: &AppData, fetch_urls: &mut Vec<String>) -> ModelRc<UiShelfItem> {
        let items: Vec<UiShelfItem> = tracks
            .iter()
            .map(|t| {
                let is_current = st
                    .queue
                    .current_track
                    .as_ref()
                    .map(|c| c.id == t.id)
                    .unwrap_or(false);
                let (artwork, has_artwork) = self.lookup_art(t.artwork_key().as_deref(), fetch_urls);
                UiShelfItem {
                    is_collection: false,
                    id: SharedString::from(&t.id),
                    kind: SharedString::from("track"),
                    title: SharedString::from(&t.title),
                    subtitle: SharedString::from(&t.artist),
                    duration_text: SharedString::from(format_duration_sec(t.duration_sec)),
                    artwork,
                    has_artwork,
                    is_playing: is_current,
                    is_offline: !t.is_local() && lookup_track_path(&st.offline_index, &t.id).is_some(),
                    is_liked: st.queue.liked_ids.contains(&t.id),
                }
            })
            .collect();
        ModelRc::new(VecModel::from(items))
    }

    fn build_collection_model(
        &self,
        cols: &[SearchCollectionCandidate],
        fetch_urls: &mut Vec<String>,
    ) -> ModelRc<UiCollection> {
        let items: Vec<UiCollection> = cols
            .iter()
            .map(|c| {
                let (artwork, has_artwork) = self.lookup_art(c.thumbnail_url.as_deref(), fetch_urls);
                UiCollection {
                    kind: SharedString::from(&c.kind),
                    id: SharedString::from(&c.id),
                    title: SharedString::from(&c.title),
                    subtitle: SharedString::from(&c.subtitle),
                    year: SharedString::from(c.year.as_deref().unwrap_or("")),
                    track_count_text: SharedString::from(
                        c.track_count
                            .map(|n| format!("{n} bài"))
                            .unwrap_or_default(),
                    ),
                    artwork,
                    has_artwork,
                }
            })
            .collect();
        ModelRc::new(VecModel::from(items))
    }

    fn build_shelf_model(&self, shelves: &[ExploreShelf], fetch_urls: &mut Vec<String>) -> ModelRc<UiExploreShelf> {
        let items: Vec<UiExploreShelf> = shelves
            .iter()
            .map(|shelf| {
                let row_items: Vec<UiShelfItem> = shelf
                    .items
                    .iter()
                    .map(|entry| match entry {
                        ExploreShelfItem::Track { track } => {
                            let (artwork, has_artwork) =
                                self.lookup_art(track.thumbnail_url.as_deref(), fetch_urls);
                            UiShelfItem {
                                is_collection: false,
                                id: SharedString::from(&track.source_id),
                                kind: SharedString::from("track"),
                                title: SharedString::from(&track.title),
                                subtitle: SharedString::from(&track.artist),
                                duration_text: SharedString::from(format_duration_sec(track.duration_sec)),
                                artwork,
                                has_artwork,
                                is_playing: false,
                                is_offline: false,
                                is_liked: false,
                            }
                        }
                        ExploreShelfItem::Collection { collection } => {
                            let (artwork, has_artwork) =
                                self.lookup_art(collection.thumbnail_url.as_deref(), fetch_urls);
                            UiShelfItem {
                                is_collection: true,
                                id: SharedString::from(&collection.id),
                                kind: SharedString::from(&collection.kind),
                                title: SharedString::from(&collection.title),
                                subtitle: SharedString::from(&collection.subtitle),
                                duration_text: SharedString::default(),
                                artwork,
                                has_artwork,
                                is_playing: false,
                                is_offline: false,
                                is_liked: false,
                            }
                        }
                    })
                    .collect();
                UiExploreShelf {
                    id: SharedString::from(&shelf.id),
                    title: SharedString::from(&shelf.title),
                    subtitle: SharedString::from(sanitize_shelf_subtitle(shelf.subtitle.as_deref())),
                    items: ModelRc::new(VecModel::from(row_items)),
                }
            })
            .collect();
        ModelRc::new(VecModel::from(items))
    }

    fn build_search_model(
        &self,
        cands: &[SearchCandidate],
    ) -> (ModelRc<UiSearchCandidate>, Vec<String>) {
        let mut to_fetch = Vec::new();
        let items: Vec<UiSearchCandidate> = cands
            .iter()
            .map(|c| {
                let (artwork, has_artwork) = self.lookup_art(c.thumbnail_url.as_deref(), &mut to_fetch);
                UiSearchCandidate {
                    source_id: SharedString::from(&c.source_id),
                    title: SharedString::from(&c.title),
                    artist: SharedString::from(&c.artist),
                    duration_text: SharedString::from(format_duration_sec(c.duration_sec)),
                    artwork,
                    has_artwork,
                }
            })
            .collect();
        (ModelRc::new(VecModel::from(items)), to_fetch)
    }

    fn sync_preferences_ui(&self) {
        let Some(ui) = self.ui() else { return };
        let st = self.state.borrow();
        let prefs = &st.preferences;
        ui.set_explore_region(SharedString::from(&prefs.explore_region));
        ui.set_discovery_mode(SharedString::from(&st.queue.discovery_mode));
        ui.set_onboarding_status(SharedString::from(&prefs.onboarding_status));
        let genres_summary = prefs
            .taste_genres
            .iter()
            .map(|g| g.title.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        let artists_summary = prefs
            .taste_artists
            .iter()
            .map(|a| a.name.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        ui.set_taste_summary_genres(SharedString::from(genres_summary));
        ui.set_taste_summary_artists(SharedString::from(artists_summary));
        let recent: Vec<SharedString> = prefs
            .recent_searches
            .iter()
            .take(MAX_VISIBLE_RECENT_SEARCHES)
            .map(SharedString::from)
            .collect();
        ui.set_recent_searches(ModelRc::new(VecModel::from(recent)));
    }

    fn sync_all_models(&self) {
        let Some(ui) = self.ui() else { return };
        let active_tab = ui.get_active_tab().to_string();
        let pl_detail_open = ui.get_playlist_detail_open();
        let home_visible = active_tab == "home";
        let mut fetch_urls = Vec::new();
        let mut hidden_urls = Vec::new();
        let (
            qp_row1,
            qp_row2,
            home_recent_cards,
            home_p_cards,
            home_c_cards,
            home_albums_model,
            home_extra_model,
            home_moods_model,
            home_playlist_cards,
            home_liked_cards,
            likes_slice,
            likes_meta,
            hist_slice,
            hist_meta,
            pl_tracks_slice,
            pl_tracks_meta,
            off_slice,
            off_meta,
            loc_slice,
            loc_meta,
            folders,
            playlists_ui,
            playlists_page_ui,
            playlists_meta,
            offline_size,
            upcoming,
            radio_title,
        ) = {
            let mut st = self.state.borrow_mut();
            st.quick_picks = build_quick_picks(&st.liked_tracks, &st.playlists, &st.history_tracks);
            let qp_ui: Vec<UiQuickPick> = st
                .quick_picks
                .iter()
                .map(|entry| match entry {
                    QuickPickEntry::Likes => {
                        let is_playing = st.is_playing
                            && st
                                .queue
                                .current_track
                                .as_ref()
                                .map(|c| st.queue.liked_ids.contains(&c.id))
                                .unwrap_or(false);
                        UiQuickPick {
                            kind: SharedString::from("likes"),
                            id: SharedString::from("quick-likes"),
                            title: SharedString::from("Bài hát yêu thích"),
                            subtitle: SharedString::from(format!("{} bài hát", st.liked_tracks.len())),
                            artwork: Image::default(),
                            has_artwork: false,
                            is_playing,
                        }
                    }
                    QuickPickEntry::Playlist(pl) => {
                        let target = if home_visible { &mut fetch_urls } else { &mut hidden_urls };
                        let (artwork, has_artwork) =
                            self.lookup_art(pl.cover_url.as_deref(), target);
                        UiQuickPick {
                            kind: SharedString::from("playlist"),
                            id: SharedString::from(&pl.id),
                            title: SharedString::from(&pl.name),
                            subtitle: SharedString::from(format!("{} bài hát", pl.track_count.unwrap_or(0))),
                            artwork,
                            has_artwork,
                            is_playing: false,
                        }
                    }
                    QuickPickEntry::Track(tr) => {
                        let target = if home_visible { &mut fetch_urls } else { &mut hidden_urls };
                        let (artwork, has_artwork) =
                            self.lookup_art(tr.artwork_key().as_deref(), target);
                        let is_playing = st.is_playing
                            && st
                                .queue
                                .current_track
                                .as_ref()
                                .map(|c| c.id == tr.id)
                                .unwrap_or(false);
                        UiQuickPick {
                            kind: SharedString::from("track"),
                            id: SharedString::from(&tr.id),
                            title: SharedString::from(&tr.title),
                            subtitle: SharedString::from(&tr.artist),
                            artwork,
                            has_artwork,
                            is_playing,
                        }
                    }
                })
                .collect();
            let split_at = qp_ui.len().min(4);
            let qp_row1 = ModelRc::new(VecModel::from(qp_ui[..split_at].to_vec()));
            let qp_row2 = ModelRc::new(VecModel::from(qp_ui[split_at..].to_vec()));

            let home_target = if home_visible { &mut fetch_urls } else { &mut hidden_urls };
            let home_recent_cards = self.build_track_cards(
                &st.history_tracks[..st.history_tracks.len().min(MAX_HOME_SHELF_ITEMS)],
                &st,
                home_target,
            );
            let home_p_cards = self.build_track_cards(
                &st.home_primary[..st.home_primary.len().min(MAX_HOME_SHELF_ITEMS)],
                &st,
                home_target,
            );
            let home_c_cards = self.build_track_cards(
                &st.home_community[..st.home_community.len().min(MAX_HOME_SHELF_ITEMS)],
                &st,
                home_target,
            );
            let home_albums_model = self.build_collection_model(&st.home_albums, home_target);
            let home_extra_model = self.build_shelf_model(&st.home_extra_shelves, home_target);
            let home_moods_model = ModelRc::new(VecModel::from(
                st.home_moods.iter().map(|m| to_ui_mood(m, false)).collect::<Vec<_>>(),
            ));
            let home_playlist_items: Vec<UiShelfItem> = st
                .playlists
                .iter()
                .take(MAX_HOME_SHELF_ITEMS)
                .map(|p| {
                    let (artwork, has_artwork) =
                        self.lookup_art(p.cover_url.as_deref(), home_target);
                    UiShelfItem {
                        is_collection: true,
                        id: SharedString::from(&p.id),
                        kind: SharedString::from("playlist"),
                        title: SharedString::from(&p.name),
                        subtitle: SharedString::from(format!("{} bài hát", p.track_count.unwrap_or(0))),
                        duration_text: SharedString::default(),
                        artwork,
                        has_artwork,
                        is_playing: false,
                        is_offline: false,
                        is_liked: false,
                    }
                })
                .collect();
            let home_playlist_cards = ModelRc::new(VecModel::from(home_playlist_items));
            let home_liked_cards = self.build_track_cards(
                &st.liked_tracks[..st.liked_tracks.len().min(MAX_HOME_SHELF_ITEMS)],
                &st,
                home_target,
            );
            let playlists_ui: Vec<UiPlaylist> = st
                .playlists
                .iter()
                .map(|p| {
                    let (artwork, has_artwork) =
                        self.lookup_art(p.cover_url.as_deref(), &mut fetch_urls);
                    UiPlaylist {
                        id: SharedString::from(&p.id),
                        name: SharedString::from(&p.name),
                        track_count: p.track_count.unwrap_or(0) as i32,
                        track_count_text: SharedString::from(format!(
                            "{} bài hát",
                            p.track_count.unwrap_or(0)
                        )),
                        description: SharedString::from(p.description.as_deref().unwrap_or("")),
                        artwork,
                        has_artwork,
                    }
                })
                .collect();

            let (pl_page, pl_total_pages, pl_start, pl_end) =
                paginate_bounds(playlists_ui.len(), st.playlists_page, PLAYLISTS_PAGE_SIZE);
            st.playlists_page = pl_page;
            let playlists_page_ui = playlists_ui[pl_start..pl_end].to_vec();
            let playlists_meta = (playlists_ui.len() as i32, pl_page as i32, pl_total_pages as i32, pl_start as i32);

            let (l_page, l_total_pages, l_start, l_end) =
                paginate_bounds(st.liked_tracks.len(), st.likes_page, TRACKS_PAGE_SIZE);
            st.likes_page = l_page;
            let likes_slice = st.liked_tracks[l_start..l_end].to_vec();
            let likes_meta = (st.liked_tracks.len() as i32, l_page as i32, l_total_pages as i32);

            let (h_page, h_total_pages, h_start, h_end) =
                paginate_bounds(st.history_tracks.len(), st.history_page, TRACKS_PAGE_SIZE);
            st.history_page = h_page;
            let hist_slice = st.history_tracks[h_start..h_end].to_vec();
            let hist_meta = (st.history_tracks.len() as i32, h_page as i32, h_total_pages as i32);

            let (p_page, p_total_pages, p_start, p_end) = paginate_bounds(
                st.active_playlist_tracks.len(),
                st.playlist_detail_page,
                TRACKS_PAGE_SIZE,
            );
            st.playlist_detail_page = p_page;
            let pl_tracks_slice = st.active_playlist_tracks[p_start..p_end].to_vec();
            let pl_tracks_meta = (
                st.active_playlist_tracks.len() as i32,
                p_page as i32,
                p_total_pages as i32,
                p_start as i32,
            );

            let (o_page, o_total_pages, o_start, o_end) =
                paginate_bounds(st.offline_tracks.len(), st.offline_page, TRACKS_PAGE_SIZE);
            st.offline_page = o_page;
            let off_slice = st.offline_tracks[o_start..o_end].to_vec();
            let off_meta = (st.offline_tracks.len() as i32, o_page as i32, o_total_pages as i32);

            let (loc_page, loc_total_pages, loc_start, loc_end) =
                paginate_bounds(st.local_tracks.len(), st.local_page, TRACKS_PAGE_SIZE);
            st.local_page = loc_page;
            let loc_slice = st.local_tracks[loc_start..loc_end].to_vec();
            let loc_meta = (st.local_tracks.len() as i32, loc_page as i32, loc_total_pages as i32);

            let folders: Vec<SharedString> = st
                .local_index
                .folders
                .iter()
                .map(SharedString::from)
                .collect();
            let radio_title = st
                .queue
                .radio_seed_track
                .as_ref()
                .map(|t| t.title.clone())
                .unwrap_or_default();
            (
                qp_row1,
                qp_row2,
                home_recent_cards,
                home_p_cards,
                home_c_cards,
                home_albums_model,
                home_extra_model,
                home_moods_model,
                home_playlist_cards,
                home_liked_cards,
                likes_slice,
                likes_meta,
                hist_slice,
                hist_meta,
                pl_tracks_slice,
                pl_tracks_meta,
                off_slice,
                off_meta,
                loc_slice,
                loc_meta,
                folders,
                playlists_ui,
                playlists_page_ui,
                playlists_meta,
                format_bytes(st.offline_index.total_size_bytes),
                st.queue.upcoming_count() as i32,
                radio_title,
            )
        };

        ui.set_quick_picks_row1(qp_row1);
        ui.set_quick_picks_row2(qp_row2);
        ui.set_home_recent_cards(home_recent_cards);
        ui.set_home_primary_cards(home_p_cards);
        ui.set_home_community_cards(home_c_cards);
        ui.set_home_albums(home_albums_model);
        ui.set_home_extra_shelves(home_extra_model);
        ui.set_home_moods(home_moods_model);
        ui.set_home_playlist_cards(home_playlist_cards);
        ui.set_home_liked_cards(home_liked_cards);

        let (m, u) = self.build_track_model(&likes_slice, false);
        ui.set_liked_tracks(m);
        ui.set_likes_total_count(likes_meta.0);
        ui.set_likes_page(likes_meta.1);
        ui.set_likes_total_pages(likes_meta.2);
        if active_tab == "likes" {
            fetch_urls.extend(u);
        }

        let (m, u) = self.build_track_model(&hist_slice, false);
        ui.set_history_tracks(m);
        ui.set_history_total_count(hist_meta.0);
        ui.set_history_page(hist_meta.1);
        ui.set_history_total_pages(hist_meta.2);
        if active_tab == "history" {
            fetch_urls.extend(u);
        }

        let (m, u) = self.build_track_model(&pl_tracks_slice, false);
        ui.set_playlist_tracks(m);
        ui.set_playlist_tracks_total_count(pl_tracks_meta.0);
        ui.set_playlist_tracks_page(pl_tracks_meta.1);
        ui.set_playlist_tracks_total_pages(pl_tracks_meta.2);
        ui.set_playlist_tracks_index_offset(pl_tracks_meta.3);
        if active_tab == "playlists" && pl_detail_open {
            fetch_urls.extend(u);
        }

        let (m, u) = self.build_track_model(&off_slice, false);
        ui.set_offline_tracks(m);
        ui.set_offline_total_count(off_meta.0);
        ui.set_offline_page(off_meta.1);
        ui.set_offline_total_pages(off_meta.2);
        ui.set_offline_total_size(SharedString::from(offline_size));
        if active_tab == "offline" {
            fetch_urls.extend(u);
        }

        let (m, u) = self.build_track_model(&loc_slice, false);
        ui.set_local_tracks(m);
        ui.set_local_total_count(loc_meta.0);
        ui.set_local_page(loc_meta.1);
        ui.set_local_total_pages(loc_meta.2);
        if active_tab == "local" {
            fetch_urls.extend(u);
        }
        ui.set_local_folders(ModelRc::new(VecModel::from(folders)));

        ui.set_playlists(ModelRc::new(VecModel::from(playlists_ui)));
        ui.set_playlists_page_items(ModelRc::new(VecModel::from(playlists_page_ui)));
        ui.set_playlists_total_count(playlists_meta.0);
        ui.set_playlists_page(playlists_meta.1);
        ui.set_playlists_total_pages(playlists_meta.2);
        ui.set_playlists_index_offset(playlists_meta.3);

        ui.set_upcoming_count(upcoming);
        ui.set_radio_seed_title(SharedString::from(radio_title));
        self.sync_queue_ui();
        self.sync_active_playlist_header();
        self.request_unique_artwork(fetch_urls);
    }

    fn sync_search_results_page(&self) {
        let Some(ui) = self.ui() else { return };
        let (page, total_pages, total, slice) = {
            let mut st = self.state.borrow_mut();
            let total = st.search_candidates.len();
            let (page, total_pages, start, end) =
                paginate_bounds(total, st.search_page, TRACKS_PAGE_SIZE);
            st.search_page = page;
            (page, total_pages, total, st.search_candidates[start..end].to_vec())
        };
        let (model, fetch_urls) = self.build_search_model(&slice);
        ui.set_search_results(model);
        ui.set_search_results_total_count(total as i32);
        ui.set_search_results_page(page as i32);
        ui.set_search_results_total_pages(total_pages as i32);
        self.request_unique_artwork(fetch_urls);
    }

    fn sync_collection_tracks_page(&self) {
        let Some(ui) = self.ui() else { return };
        let (page, total_pages, total, start, slice) = {
            let mut st = self.state.borrow_mut();
            let (total, req_page) = (
                st.active_collection.as_ref().map(|c| c.tracks.len()).unwrap_or(0),
                st.collection_page,
            );
            let (page, total_pages, start, end) =
                paginate_bounds(total, req_page, TRACKS_PAGE_SIZE);
            st.collection_page = page;
            let slice = st
                .active_collection
                .as_ref()
                .map(|c| c.tracks[start..end].to_vec())
                .unwrap_or_default();
            (page, total_pages, total, start, slice)
        };
        let (model, fetch_urls) = self.build_search_model(&slice);
        ui.set_collection_detail_tracks(model);
        ui.set_collection_tracks_total_count(total as i32);
        ui.set_collection_tracks_page(page as i32);
        ui.set_collection_tracks_total_pages(total_pages as i32);
        ui.set_collection_tracks_index_offset(start as i32);
        self.request_unique_artwork(fetch_urls);
    }

    fn sync_active_playlist_header(&self) {
        let Some(ui) = self.ui() else { return };
        let mut fetch_urls = Vec::new();
        let (artwork, has_artwork, stats) = {
            let st = self.state.borrow();
            if st.active_playlist_id.is_empty() {
                (Image::default(), false, String::new())
            } else {
                let pl = st.playlists.iter().find(|p| p.id == st.active_playlist_id);
                let art_key = pl
                    .and_then(|p| p.cover_url.clone())
                    .filter(|s| !s.is_empty())
                    .or_else(|| st.active_playlist_tracks.first().and_then(|t| t.artwork_key()));
                let (artwork, has_artwork) =
                    self.lookup_art(art_key.as_deref(), &mut fetch_urls);
                let stats = if st.active_playlist_tracks.is_empty() {
                    "0 bài hát".to_string()
                } else {
                    let total_dur: u64 =
                        st.active_playlist_tracks.iter().map(|t| t.duration_sec).sum();
                    if total_dur > 0 {
                        format!(
                            "{} bài hát · {}",
                            st.active_playlist_tracks.len(),
                            format_duration_sec(total_dur)
                        )
                    } else {
                        format!("{} bài hát", st.active_playlist_tracks.len())
                    }
                };
                (artwork, has_artwork, stats)
            }
        };
        ui.set_active_playlist_artwork(artwork);
        ui.set_active_playlist_has_artwork(has_artwork);
        ui.set_active_playlist_stats(SharedString::from(stats));
        for url in fetch_urls {
            self.maybe_request_artwork(Some(url));
        }
    }

    fn open_playlist_by_id(&self, pl: &Playlist) {
        {
            let mut st = self.state.borrow_mut();
            st.active_playlist_id = pl.id.clone();
            st.active_playlist_tracks.clear();
            st.playlist_detail_page = 1;
        }
        if let Some(ui) = self.ui() {
            ui.set_active_tab(SharedString::from("playlists"));
            ui.set_active_playlist_id(SharedString::from(&pl.id));
            ui.set_active_playlist_name(SharedString::from(&pl.name));
            ui.set_active_playlist_desc(SharedString::from(
                pl.description.as_deref().unwrap_or(""),
            ));
            ui.set_playlist_detail_open(true);
            ui.set_playlist_tracks(ModelRc::default());
            ui.set_playlist_tracks_total_count(0);
            ui.set_playlist_tracks_page(1);
            ui.set_playlist_tracks_total_pages(1);
            ui.set_playlist_tracks_index_offset(0);
        }
        self.sync_active_playlist_header();
        let api = self.api.clone();
        let pid = pl.id.clone();
        self.rt.spawn(async move {
            let res = api.fetch_playlist_detail(&pid).await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| match res {
                    Ok(detail) => {
                        if ctx.state.borrow().active_playlist_id != pid {
                            return;
                        }
                        {
                            let mut st = ctx.state.borrow_mut();
                            st.active_playlist_tracks = detail
                                .tracks
                                .into_iter()
                                .map(PlayableTrack::from)
                                .collect();
                            if let Some(pl) = st.playlists.iter_mut().find(|p| p.id == pid) {
                                pl.track_count = Some(detail.track_count);
                                if detail.cover_url.is_some() {
                                    pl.cover_url = detail.cover_url;
                                }
                            }
                        }
                        ctx.sync_all_models();
                    }
                    Err(err) => ctx.set_error(err),
                });
            });
        });
    }

    fn sync_explore_ui(&self) {
        let Some(ui) = self.ui() else { return };
        let mut fetch_urls = Vec::new();
        let (moods_m, total_moods_count, filtered_m, shelves_m, sel_params, sel_title) = {
            let st = self.state.borrow();
            let total_moods_count = st.explore_moods.len() as i32;
            let moods_m = ModelRc::new(VecModel::from(
                st.explore_moods
                    .iter()
                    .take(MAX_EXPLORE_QUICK_MOODS)
                    .map(|m| to_ui_mood(m, m.params == st.selected_mood_params))
                    .collect::<Vec<_>>(),
            ));
            let filtered_m = ModelRc::new(VecModel::from(
                st.filtered_moods
                    .iter()
                    .map(|m| to_ui_mood(m, m.params == st.selected_mood_params))
                    .collect::<Vec<_>>(),
            ));
            let shelves_m = self.build_shelf_model(&st.explore_shelves, &mut fetch_urls);
            let sel_title = st
                .explore_moods
                .iter()
                .find(|m| m.params == st.selected_mood_params)
                .map(|m| m.title.clone())
                .unwrap_or_default();
            (moods_m, total_moods_count, filtered_m, shelves_m, st.selected_mood_params.clone(), sel_title)
        };
        ui.set_explore_moods(moods_m);
        ui.set_explore_total_moods_count(total_moods_count);
        ui.set_filtered_moods(filtered_m);
        ui.set_explore_shelves(shelves_m);
        ui.set_selected_mood_params(SharedString::from(sel_params));
        ui.set_selected_mood_title(SharedString::from(sel_title));
        self.request_unique_artwork(fetch_urls);
    }

    fn sync_onboarding_ui(&self) {
        let Some(ui) = self.ui() else { return };
        let mut fetch_urls = Vec::new();
        let (region, genres_m, genre_cnt, artists_m, artist_cnt) = {
            let st = self.state.borrow();
            let sel_g: HashSet<&str> = st
                .onboarding_selected_genres
                .iter()
                .map(|g| g.params.as_str())
                .collect();
            let genres_m = ModelRc::new(VecModel::from(
                st.onboarding_genres
                    .iter()
                    .map(|g| to_ui_mood(g, sel_g.contains(g.params.as_str())))
                    .collect::<Vec<_>>(),
            ));
            let sel_a: HashSet<&str> = st
                .onboarding_selected_artists
                .iter()
                .map(|a| a.id.as_str())
                .collect();
            let artists_m = ModelRc::new(VecModel::from(
                st.onboarding_artists
                    .iter()
                    .map(|a| {
                        let (artwork, has_artwork) =
                            self.lookup_art(a.thumbnail_url.as_deref(), &mut fetch_urls);
                        UiArtist {
                            id: SharedString::from(&a.id),
                            name: SharedString::from(&a.name),
                            subtitle: SharedString::from(a.subtitle.as_deref().unwrap_or("")),
                            artwork,
                            has_artwork,
                            selected: sel_a.contains(a.id.as_str()),
                        }
                    })
                    .collect::<Vec<_>>(),
            ));
            (
                st.onboarding_region.clone(),
                genres_m,
                st.onboarding_selected_genres.len() as i32,
                artists_m,
                st.onboarding_selected_artists.len() as i32,
            )
        };
        ui.set_onboarding_region(SharedString::from(region));
        ui.set_onboarding_genres(genres_m);
        ui.set_onboarding_selected_genre_count(genre_cnt);
        ui.set_onboarding_artists(artists_m);
        ui.set_onboarding_selected_artist_count(artist_cnt);
        self.request_unique_artwork(fetch_urls);
    }

    fn sync_queue_ui(&self) {
        let Some(ui) = self.ui() else { return };
        let mut fetch_urls = Vec::new();
        let (user_items, auto_items, upcoming, radio_title, fetching) = {
            let st = self.state.borrow();
            let q_len = st.queue.queue.len();
            let mut user_items = Vec::new();
            let mut auto_items = Vec::new();
            for (idx, track) in st.queue.queue.iter().enumerate().skip(1) {
                let ui_track = self.to_ui_track(track, &st, true, idx);
                if let Some(src) = track.artwork_key() {
                    if self.artwork.get_cached(&src).is_none() {
                        fetch_urls.push(src);
                    }
                }
                let is_suggested = st.queue.is_autoplay_item(idx, &track.id);
                let item = UiQueueItem {
                    queue_index: idx as i32,
                    track: ui_track,
                    can_move_up: idx > 1,
                    can_move_down: idx + 1 < q_len,
                    is_suggested,
                };
                if is_suggested {
                    auto_items.push(item);
                } else {
                    user_items.push(item);
                }
            }
            let radio_title = st
                .queue
                .radio_seed_track
                .as_ref()
                .map(|t| t.title.clone())
                .unwrap_or_default();
            (
                user_items,
                auto_items,
                st.queue.upcoming_count() as i32,
                radio_title,
                st.autoplay_in_flight,
            )
        };
        ui.set_user_upcoming_items(ModelRc::new(VecModel::from(user_items)));
        ui.set_auto_upcoming_items(ModelRc::new(VecModel::from(auto_items)));
        ui.set_upcoming_count(upcoming);
        ui.set_radio_seed_title(SharedString::from(radio_title));
        ui.set_autoplay_fetching(fetching);
        self.request_unique_artwork(fetch_urls);
    }

    fn refresh_artwork_for_source(&self, source: &str) {
        let Some(decoded) = self.artwork.get_cached(source) else {
            return;
        };
        let Some(ui) = self.ui() else { return };
        let img = to_slint_image(&decoded);

        let st = self.state.borrow();

        if st
            .queue
            .current_track
            .as_ref()
            .and_then(|t| t.artwork_key())
            .as_deref()
            == Some(source)
        {
            ui.set_current_track_artwork(img.clone());
            ui.set_current_track_has_artwork(true);
            apply_ambient_palette(&ui, decoded.ambient_palette);
        }
        if st
            .active_collection
            .as_ref()
            .and_then(|c| c.thumbnail_url.as_deref())
            == Some(source)
        {
            ui.set_collection_detail_artwork(img.clone());
            ui.set_collection_detail_has_artwork(true);
        }
        let active_pl_art = (!st.active_playlist_id.is_empty())
            .then(|| {
                st.playlists
                    .iter()
                    .find(|p| p.id == st.active_playlist_id)
                    .and_then(|p| p.cover_url.clone().filter(|s| !s.is_empty()))
                    .or_else(|| st.active_playlist_tracks.first().and_then(|t| t.artwork_key()))
            })
            .flatten();
        if active_pl_art.as_deref() == Some(source) {
            ui.set_active_playlist_artwork(img.clone());
            ui.set_active_playlist_has_artwork(true);
        }

        let patch_track_model = |model: ModelRc<UiTrack>, tracks: &[PlayableTrack]| {
            for (idx, track) in tracks.iter().enumerate() {
                if track.artwork_key().as_deref() == Some(source) {
                    if let Some(mut row) = model.row_data(idx) {
                        row.artwork = img.clone();
                        row.has_artwork = true;
                        model.set_row_data(idx, row);
                    }
                }
            }
        };

        let patch_card_model = |model: ModelRc<UiShelfItem>, tracks: &[PlayableTrack]| {
            for (idx, track) in tracks.iter().enumerate() {
                if track.artwork_key().as_deref() == Some(source) {
                    if let Some(mut row) = model.row_data(idx) {
                        row.artwork = img.clone();
                        row.has_artwork = true;
                        model.set_row_data(idx, row);
                    }
                }
            }
        };

        let patch_collection_model =
            |model: ModelRc<UiCollection>, cols: &[SearchCollectionCandidate]| {
                for (idx, col) in cols.iter().enumerate() {
                    if col.thumbnail_url.as_deref() == Some(source) {
                        if let Some(mut row) = model.row_data(idx) {
                            row.artwork = img.clone();
                            row.has_artwork = true;
                            model.set_row_data(idx, row);
                        }
                    }
                }
            };

        let patch_shelf_model = |model: ModelRc<UiExploreShelf>, shelves: &[ExploreShelf]| {
            for (sidx, shelf) in shelves.iter().enumerate() {
                let Some(shelf_row) = model.row_data(sidx) else {
                    continue;
                };
                for (iidx, entry) in shelf.items.iter().enumerate() {
                    let entry_url = match entry {
                        ExploreShelfItem::Track { track } => track.thumbnail_url.as_deref(),
                        ExploreShelfItem::Collection { collection } => {
                            collection.thumbnail_url.as_deref()
                        }
                    };
                    if entry_url == Some(source) {
                        if let Some(mut item_row) = shelf_row.items.row_data(iidx) {
                            item_row.artwork = img.clone();
                            item_row.has_artwork = true;
                            shelf_row.items.set_row_data(iidx, item_row);
                        }
                    }
                }
            }
        };

        let patch_candidate_model =
            |model: ModelRc<UiSearchCandidate>, cands: &[SearchCandidate]| {
                for (idx, cand) in cands.iter().enumerate() {
                    if cand.thumbnail_url.as_deref() == Some(source) {
                        if let Some(mut row) = model.row_data(idx) {
                            row.artwork = img.clone();
                            row.has_artwork = true;
                            model.set_row_data(idx, row);
                        }
                    }
                }
            };

        let patch_quick_picks = |model: ModelRc<UiQuickPick>, entries: &[QuickPickEntry]| {
            for (idx, entry) in entries.iter().enumerate() {
                let url = match entry {
                    QuickPickEntry::Likes => None,
                    QuickPickEntry::Playlist(pl) => pl.cover_url.as_deref(),
                    QuickPickEntry::Track(tr) => tr.artwork_key().as_deref().map(|_| ""),
                };
                let matches = match entry {
                    QuickPickEntry::Track(tr) => tr.artwork_key().as_deref() == Some(source),
                    _ => url == Some(source),
                };
                if matches {
                    if let Some(mut row) = model.row_data(idx) {
                        row.artwork = img.clone();
                        row.has_artwork = true;
                        model.set_row_data(idx, row);
                    }
                }
            }
        };

        let qp_split = st.quick_picks.len().min(4);
        patch_quick_picks(ui.get_quick_picks_row1(), &st.quick_picks[..qp_split]);
        patch_quick_picks(ui.get_quick_picks_row2(), &st.quick_picks[qp_split..]);

        patch_card_model(
            ui.get_home_recent_cards(),
            &st.history_tracks[..st.history_tracks.len().min(MAX_HOME_SHELF_ITEMS)],
        );
        patch_card_model(
            ui.get_home_primary_cards(),
            &st.home_primary[..st.home_primary.len().min(MAX_HOME_SHELF_ITEMS)],
        );
        patch_card_model(
            ui.get_home_community_cards(),
            &st.home_community[..st.home_community.len().min(MAX_HOME_SHELF_ITEMS)],
        );
        patch_card_model(
            ui.get_home_liked_cards(),
            &st.liked_tracks[..st.liked_tracks.len().min(MAX_HOME_SHELF_ITEMS)],
        );
        let pl_model = ui.get_playlists();
        for (idx, pl) in st.playlists.iter().enumerate() {
            if pl.cover_url.as_deref() == Some(source) {
                if let Some(mut row) = pl_model.row_data(idx) {
                    row.artwork = img.clone();
                    row.has_artwork = true;
                    pl_model.set_row_data(idx, row);
                }
            }
        }
        let (_, _, pl_start, pl_end) =
            paginate_bounds(st.playlists.len(), st.playlists_page, PLAYLISTS_PAGE_SIZE);
        let pl_page_model = ui.get_playlists_page_items();
        for (idx, pl) in st.playlists[pl_start..pl_end].iter().enumerate() {
            if pl.cover_url.as_deref() == Some(source) {
                if let Some(mut row) = pl_page_model.row_data(idx) {
                    row.artwork = img.clone();
                    row.has_artwork = true;
                    pl_page_model.set_row_data(idx, row);
                }
            }
        }
        let pl_card_model = ui.get_home_playlist_cards();
        for (idx, pl) in st.playlists.iter().take(MAX_HOME_SHELF_ITEMS).enumerate() {
            if pl.cover_url.as_deref() == Some(source) {
                if let Some(mut row) = pl_card_model.row_data(idx) {
                    row.artwork = img.clone();
                    row.has_artwork = true;
                    pl_card_model.set_row_data(idx, row);
                }
            }
        }
        patch_collection_model(ui.get_home_albums(), &st.home_albums);
        patch_shelf_model(ui.get_home_extra_shelves(), &st.home_extra_shelves);
        patch_shelf_model(ui.get_explore_shelves(), &st.explore_shelves);

        let artist_model = ui.get_onboarding_artists();
        for (idx, artist) in st.onboarding_artists.iter().enumerate() {
            if artist.thumbnail_url.as_deref() == Some(source) {
                if let Some(mut row) = artist_model.row_data(idx) {
                    row.artwork = img.clone();
                    row.has_artwork = true;
                    artist_model.set_row_data(idx, row);
                }
            }
        }

        let (_, _, l_start, l_end) =
            paginate_bounds(st.liked_tracks.len(), st.likes_page, TRACKS_PAGE_SIZE);
        patch_track_model(ui.get_liked_tracks(), &st.liked_tracks[l_start..l_end]);
        let (_, _, h_start, h_end) =
            paginate_bounds(st.history_tracks.len(), st.history_page, TRACKS_PAGE_SIZE);
        patch_track_model(ui.get_history_tracks(), &st.history_tracks[h_start..h_end]);
        let (_, _, p_start, p_end) = paginate_bounds(
            st.active_playlist_tracks.len(),
            st.playlist_detail_page,
            TRACKS_PAGE_SIZE,
        );
        patch_track_model(
            ui.get_playlist_tracks(),
            &st.active_playlist_tracks[p_start..p_end],
        );
        let (_, _, o_start, o_end) =
            paginate_bounds(st.offline_tracks.len(), st.offline_page, TRACKS_PAGE_SIZE);
        patch_track_model(ui.get_offline_tracks(), &st.offline_tracks[o_start..o_end]);
        let (_, _, loc_start, loc_end) =
            paginate_bounds(st.local_tracks.len(), st.local_page, TRACKS_PAGE_SIZE);
        patch_track_model(ui.get_local_tracks(), &st.local_tracks[loc_start..loc_end]);
        let patch_queue_items = |model: ModelRc<UiQueueItem>| {
            for idx in 0..model.row_count() {
                if let Some(mut row) = model.row_data(idx) {
                    if let Some(tr) = st.queue.queue.get(row.queue_index as usize) {
                        if tr.artwork_key().as_deref() == Some(source) {
                            row.track.artwork = img.clone();
                            row.track.has_artwork = true;
                            model.set_row_data(idx, row);
                        }
                    }
                }
            }
        };
        patch_queue_items(ui.get_user_upcoming_items());
        patch_queue_items(ui.get_auto_upcoming_items());

        let (_, _, s_start, s_end) =
            paginate_bounds(st.search_candidates.len(), st.search_page, TRACKS_PAGE_SIZE);
        patch_candidate_model(
            ui.get_search_results(),
            &st.search_candidates[s_start..s_end],
        );
        patch_collection_model(ui.get_search_collections(), &st.search_collections);
        if let Some(col) = st.active_collection.as_ref() {
            let (_, _, c_start, c_end) =
                paginate_bounds(col.tracks.len(), st.collection_page, TRACKS_PAGE_SIZE);
            patch_candidate_model(ui.get_collection_detail_tracks(), &col.tracks[c_start..c_end]);
        }
    }

    fn sync_now_playing_ui(&self) {
        let Some(ui) = self.ui() else { return };
        let (
            curr,
            is_playing,
            is_buffering,
            is_liked,
            is_offline,
            dl_pct,
            is_shuffled,
            repeat_mode,
            autoplay,
            upcoming,
            vol,
            muted,
            dur_sec,
            elapsed_sec,
            radio_title,
        ) = {
            let st = self.state.borrow();
            let liked = st
                .queue
                .current_track
                .as_ref()
                .map(|t| st.queue.liked_ids.contains(&t.id))
                .unwrap_or(false);
            let offline = st
                .queue
                .current_track
                .as_ref()
                .map(|t| !t.is_local() && lookup_track_path(&st.offline_index, &t.id).is_some())
                .unwrap_or(false);
            let dl = st
                .queue
                .current_track
                .as_ref()
                .and_then(|t| st.active_downloads.get(&t.id).copied());
            let radio_title = st
                .queue
                .radio_seed_track
                .as_ref()
                .map(|t| t.title.clone())
                .unwrap_or_default();
            (
                st.queue.current_track.clone(),
                st.is_playing,
                st.is_buffering,
                liked,
                offline,
                dl,
                st.queue.is_shuffled,
                st.queue.repeat_mode.label().to_string(),
                st.queue.autoplay_enabled,
                st.queue.upcoming_count() as i32,
                st.config.volume,
                st.is_muted,
                st.current_duration_sec,
                st.current_elapsed_sec,
                radio_title,
            )
        };

        ui.set_is_playing(is_playing);
        ui.set_is_buffering(is_buffering);
        ui.set_is_shuffled(is_shuffled);
        ui.set_repeat_mode(SharedString::from(repeat_mode));
        ui.set_autoplay_enabled(autoplay);
        ui.set_upcoming_count(upcoming);
        ui.set_volume(vol);
        ui.set_is_muted(muted);
        ui.set_radio_seed_title(SharedString::from(radio_title));

        if let Some(track) = curr {
            ui.set_has_current_track(true);
            ui.set_current_track_title(SharedString::from(&track.title));
            ui.set_current_track_artist(SharedString::from(&track.artist));
            ui.set_current_track_liked(is_liked);
            ui.set_current_track_local(track.is_local());
            ui.set_current_track_offline(is_offline);
            ui.set_current_track_downloading(dl_pct.is_some());
            ui.set_current_track_download_progress(dl_pct.unwrap_or(0) as i32);
            let effective_dur = if dur_sec > 0.0 { dur_sec.round() as u64 } else { track.duration_sec };
            let elapsed_u64 = elapsed_sec.max(0.0) as u64;
            ui.set_duration_text(SharedString::from(format_duration_sec(effective_dur)));
            ui.set_remaining_text(SharedString::from(format_remaining_sec(
                elapsed_u64,
                effective_dur,
            )));

            if let Some(src) = track.artwork_key() {
                if let Some(decoded) = self.artwork.get_cached(&src) {
                    ui.set_current_track_artwork(to_slint_image(&decoded));
                    ui.set_current_track_has_artwork(true);
                    apply_ambient_palette(&ui, decoded.ambient_palette);
                } else {
                    ui.set_current_track_has_artwork(false);
                    apply_ambient_palette(&ui, derive_ambient_palette(&track.id));
                    self.maybe_request_artwork(Some(src.clone()));
                }
                self.maybe_request_hero_artwork(Some(src));
            } else {
                ui.set_current_track_has_artwork(false);
                apply_ambient_palette(&ui, derive_ambient_palette(&track.id));
                self.maybe_request_hero_artwork(None);
            }

            if let Some(tray) = self.tray.as_ref() {
                tray.update_display(Some(&track.title), Some(&track.artist), is_playing);
            }
            if let Some(media) = self.media.borrow_mut().as_mut() {
                media.update_metadata(&track.title, &track.artist, effective_dur);
                media.set_playback(true, is_playing);
            }
        } else {
            ui.set_has_current_track(false);
            ui.set_current_track_title(SharedString::from("Chưa phát bài hát nào"));
            ui.set_current_track_artist(SharedString::from("Chọn một bài hát để bắt đầu"));
            ui.set_current_track_has_artwork(false);
            self.maybe_request_hero_artwork(None);
            ui.set_current_track_liked(false);
            ui.set_current_track_local(false);
            ui.set_current_track_offline(false);
            ui.set_current_track_downloading(false);
            ui.set_elapsed_text(SharedString::from("0:00"));
            ui.set_duration_text(SharedString::from("0:00"));
            ui.set_remaining_text(SharedString::from("-0:00"));
            ui.set_progress(0.0);
            if let Some(tray) = self.tray.as_ref() {
                tray.update_display(None, None, false);
            }
            if let Some(media) = self.media.borrow_mut().as_mut() {
                media.set_playback(false, false);
            }
        }
    }

    fn start_playing_track(&self, track: PlayableTrack) {
        self.clear_error();
        self.set_status("");
        let (seq, offline_path) = {
            let mut st = self.state.borrow_mut();
            st.active_play_seq = st.active_play_seq.wrapping_add(1);
            st.is_buffering = true;
            st.is_playing = false;
            st.current_duration_sec = track.duration_sec as f64;
            st.current_elapsed_sec = 0.0;
            st.last_elapsed_u64 = u64::MAX;
            st.last_duration_u64 = u64::MAX;
            let offline_path = if !track.is_local() {
                lookup_track_path(&st.offline_index, &track.id)
            } else {
                None
            };
            (st.active_play_seq, offline_path)
        };

        if let Some(ui) = self.ui() {
            ui.set_elapsed_text(SharedString::from("0:00"));
            ui.set_remaining_text(SharedString::from(format_remaining_sec(
                0,
                track.duration_sec,
            )));
            ui.set_progress(0.0);
            ui.set_waveform_bars(build_waveform_model(&track.id));
            if track.is_local() {
                ui.set_lyrics_open(false);
            } else if (ui.get_now_playing_open() && ui.get_np_active_panel().as_str() == "lyrics")
                || ui.get_lyrics_open()
            {
                self.load_lyrics_for_track(&track.id, &track.title, &track.artist, false);
            }
        }

        if let Some(path) = track.local_path.clone().or(offline_path) {
            self.audio.play_local(seq, path, track.duration_sec);
        } else {
            let url = self.api.stream_url(&track.id);
            let (auth_token, _) = self.api.tokens();
            let youtube_source_id = if track.source_type == "youtube" {
                track.source_id.clone()
            } else {
                None
            };
            let prefer_direct_youtube = track.source_type == "youtube" && !track.is_cached;
            self.audio.play_stream(
                seq,
                url,
                auth_token,
                track.duration_sec,
                track.mime_type.clone(),
                youtube_source_id,
                prefer_direct_youtube,
            );
        }

        self.sync_now_playing_ui();
        self.sync_all_models();
        self.maybe_refill_autoplay();
    }

    fn resolve_and_play_candidate(&self, candidate: SearchCandidate) {
        self.clear_error();
        self.set_status("Đang chuẩn bị bài hát...");
        let api = self.api.clone();
        self.rt.spawn(async move {
            let res = api.resolve_youtube(&candidate).await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| match res {
                    Ok(track) => {
                        let playable = PlayableTrack::from(track);
                        ctx.state.borrow_mut().queue.play_now(playable.clone(), None);
                        ctx.start_playing_track(playable);
                    }
                    Err(err) => {
                        ctx.set_status("");
                        ctx.set_error(err);
                    }
                });
            });
        });
    }

    fn resolve_and_enqueue_candidate(&self, candidate: SearchCandidate) {
        self.clear_error();
        let api = self.api.clone();
        self.rt.spawn(async move {
            let res = api.resolve_youtube(&candidate).await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| match res {
                    Ok(track) => {
                        let playable = PlayableTrack::from(track);
                        let was_empty = ctx.state.borrow().queue.current_track.is_none();
                        ctx.state.borrow_mut().queue.enqueue(playable.clone());
                        if was_empty {
                            ctx.start_playing_track(playable);
                        } else {
                            ctx.set_status(format!("Đã thêm vào hàng đợi: {}", playable.title));
                            ctx.sync_all_models();
                            ctx.sync_now_playing_ui();
                        }
                    }
                    Err(err) => ctx.set_error(err),
                });
            });
        });
    }

    fn resolve_and_start_radio(&self, candidate: SearchCandidate) {
        self.clear_error();
        self.set_status("Đang tạo Radio...");
        let api = self.api.clone();
        self.rt.spawn(async move {
            let res = api.resolve_youtube(&candidate).await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| match res {
                    Ok(track) => {
                        ctx.start_radio_for_track(PlayableTrack::from(track));
                    }
                    Err(err) => {
                        ctx.set_status("");
                        ctx.set_error(err);
                    }
                });
            });
        });
    }

    fn start_radio_for_track(&self, track: PlayableTrack) {
        if track.is_local() {
            return;
        }
        let started = self.state.borrow_mut().queue.start_radio(track.clone());
        if started {
            self.set_status(format!("Đã bắt đầu Radio theo {}", track.title));
            self.start_playing_track(track);
        }
    }

    fn maybe_prefetch_next_track(&self) {
        let next_id = {
            let mut st = self.state.borrow_mut();
            if st.offline_mode {
                return;
            }
            let candidate_id = {
                let Some(next) = st.queue.queue.get(1) else {
                    return;
                };
                if next.source_type != "youtube"
                    || next.is_cached
                    || lookup_track_path(&st.offline_index, &next.id).is_some()
                    || st.prefetched_track_ids.contains(&next.id)
                {
                    return;
                }
                next.id.clone()
            };
            if st.prefetched_track_ids.len() >= 40 {
                st.prefetched_track_ids.clear();
            }
            st.prefetched_track_ids.insert(candidate_id.clone());
            candidate_id
        };
        let api = self.api.clone();
        self.rt.spawn(async move {
            let _ = api.prefetch_track(&next_id).await;
        });
    }

    fn maybe_refill_autoplay(&self) {
        let (seeds, exclude, mode, radio, limit) = {
            let mut st = self.state.borrow_mut();
            if st.autoplay_in_flight || !st.queue.should_refill_autoplay(st.offline_mode) {
                return;
            }
            let (seeds, mode, radio, limit) = if let Some(seed) = st.queue.radio_seed_track.as_ref() {
                (vec![seed.id.clone()], "discover".to_string(), true, st.queue.autoplay_needed().min(8).max(1))
            } else if let Some(curr) = st.queue.current_track.as_ref() {
                (vec![curr.id.clone()], st.queue.discovery_mode.clone(), false, st.queue.autoplay_needed().min(8).max(1))
            } else {
                return;
            };
            let mut exclude: Vec<String> = st.queue.queue.iter().map(|t| t.id.clone()).collect();
            for id in st.queue.recently_played_ids.iter().take(20) {
                if !exclude.contains(id) {
                    exclude.push(id.clone());
                }
            }
            st.autoplay_in_flight = true;
            (seeds, exclude, mode, radio, limit)
        };
        if let Some(ui) = self.ui() {
            ui.set_autoplay_fetching(true);
        }
        let api = self.api.clone();
        self.rt.spawn(async move {
            let res = api
                .fetch_recommendations(&seeds, &exclude, limit, Some(&mode), radio)
                .await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| {
                    let mut st = ctx.state.borrow_mut();
                    st.autoplay_in_flight = false;
                    if let Ok(payload) = res {
                        let reasons: HashMap<String, String> = payload
                            .reason_by_track_id
                            .into_iter()
                            .map(|(k, v)| (k, v.label))
                            .collect();
                        let next_tracks: Vec<PlayableTrack> =
                            payload.tracks.into_iter().map(PlayableTrack::from).collect();
                        st.queue.append_autoplay_tracks(next_tracks, reasons);
                    }
                    drop(st);
                    ctx.sync_queue_ui();
                    ctx.sync_now_playing_ui();
                    ctx.maybe_prefetch_next_track();
                });
            });
        });
    }

    fn apply_lyrics(&self, lyrics: TrackLyrics) {
        let Some(ui) = self.ui() else { return };
        let lines = if !lyrics.lines.is_empty() {
            lyrics.lines.clone()
        } else if let Some(raw) = lyrics.synced_lyrics.as_deref() {
            parse_lrc(raw)
        } else {
            Vec::new()
        };
        let offset = lyrics.offset_sec;
        let status = lyrics.status.clone();
        let source = lyrics.source.clone();
        let plain = lyrics.plain_lyrics.clone().unwrap_or_default();
        let active_idx = {
            let mut st = self.state.borrow_mut();
            let eff = playback_time_to_lyric_time(
                st.current_elapsed_sec,
                &lyrics.non_music_segments,
                offset,
            );
            let idx = if status == "synced" {
                find_active_lyric_index(&lines, eff)
            } else {
                -1
            };
            st.lyrics_track_id = lyrics.track_id.clone();
            st.lyrics_data = Some(lyrics);
            st.lyrics_lines = lines.clone();
            st.active_lyric_index = idx;
            idx
        };

        let ui_lines: Vec<UiLyricLine> = lines
            .iter()
            .enumerate()
            .map(|(i, l)| UiLyricLine {
                index: i as i32,
                time_text: SharedString::from(format_duration_sec(l.time_sec.max(0.0) as u64)),
                text: SharedString::from(&l.text),
                is_active: i as isize == active_idx,
            })
            .collect();
        ui.set_lyrics_loading(false);
        ui.set_lyrics_status(SharedString::from(status));
        ui.set_lyrics_source(SharedString::from(source));
        ui.set_lyrics_plain_text(SharedString::from(plain));
        ui.set_lyrics_offset_text(SharedString::from(format_offset_label(offset)));
        ui.set_lyric_lines(ModelRc::new(VecModel::from(ui_lines)));
        ui.set_active_lyric_index(active_idx as i32);
        if active_idx >= 0 && (ui.get_now_playing_open() || ui.get_lyrics_open()) {
            ui.invoke_scroll_to_active_lyric(active_idx as i32);
        }
    }

    fn load_lyrics_for_track(&self, track_id: &str, _title: &str, _artist: &str, refresh: bool) {
        if self.state.borrow().offline_mode {
            return;
        }
        if !refresh && self.state.borrow().lyrics_track_id == track_id && self.state.borrow().lyrics_data.is_some() {
            return;
        }
        if let Some(ui) = self.ui() {
            ui.set_lyrics_loading(true);
            ui.set_lyrics_status(SharedString::default());
            ui.set_lyrics_search_query(SharedString::default());
            ui.set_lyric_candidates(ModelRc::default());
        }
        let api = self.api.clone();
        let tid = track_id.to_string();
        self.rt.spawn(async move {
            let res = api.fetch_lyrics(&tid, refresh).await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| {
                    let is_still_curr = ctx
                        .state
                        .borrow()
                        .queue
                        .current_track
                        .as_ref()
                        .map(|t| t.id == tid)
                        .unwrap_or(false);
                    if !is_still_curr {
                        return;
                    }
                    match res {
                        Ok(lyr) => ctx.apply_lyrics(lyr),
                        Err(_) => {
                            if let Some(ui) = ctx.ui() {
                                ui.set_lyrics_loading(false);
                                ui.set_lyrics_status(SharedString::from("not_found"));
                            }
                        }
                    }
                });
            });
        });
    }

    fn update_active_lyric_highlight(&self, elapsed_sec: f64) {
        let Some(ui) = self.ui() else { return };
        if !ui.get_now_playing_open() && !ui.get_lyrics_open() {
            return;
        }
        let change = {
            let mut st = self.state.borrow_mut();
            let Some(data) = st.lyrics_data.as_ref() else {
                return;
            };
            if data.status != "synced" || st.lyrics_lines.is_empty() {
                return;
            }
            let lyric_t = playback_time_to_lyric_time(
                elapsed_sec,
                &data.non_music_segments,
                data.offset_sec,
            );
            let next_idx = find_active_lyric_index(&st.lyrics_lines, lyric_t);
            if next_idx == st.active_lyric_index {
                return;
            }
            let prev_idx = st.active_lyric_index;
            st.active_lyric_index = next_idx;
            (prev_idx, next_idx)
        };
        let model = ui.get_lyric_lines();
        if change.0 >= 0 {
            if let Some(mut row) = model.row_data(change.0 as usize) {
                row.is_active = false;
                model.set_row_data(change.0 as usize, row);
            }
        }
        if change.1 >= 0 {
            if let Some(mut row) = model.row_data(change.1 as usize) {
                row.is_active = true;
                model.set_row_data(change.1 as usize, row);
            }
        }
        ui.set_active_lyric_index(change.1 as i32);
        if change.1 >= 0 {
            ui.invoke_scroll_to_active_lyric(change.1 as i32);
        }
    }

    fn start_offline_download(&self, track: PlayableTrack) {
        if track.is_local() || self.state.borrow().offline_mode {
            return;
        }
        {
            let mut st = self.state.borrow_mut();
            if lookup_track_path(&st.offline_index, &track.id).is_some()
                || st.active_downloads.contains_key(&track.id)
            {
                return;
            }
            st.active_downloads.insert(track.id.clone(), 0);
        }
        self.set_status(format!("Đang tải bài hát: {}...", track.title));
        self.sync_all_models();
        self.sync_now_playing_ui();

        let url = self.api.stream_url(&track.id);
        let (auth_token, _) = self.api.tokens();
        let client = self.api.http();
        let cache_dir = offline_cache_dir_path(&self.data_dir);
        let index_path = offline_index_file_path(&self.data_dir);
        let tid = track.id.clone();

        let req = OfflineDownloadRequest {
            track_id: track.id.clone(),
            source_type: track.source_type.clone(),
            source_id: track.source_id.clone(),
            title: track.title.clone(),
            artist: track.artist.clone(),
            duration_sec: track.duration_sec,
            thumbnail_url: track.thumbnail_url.clone(),
            mime_type: track.mime_type.clone(),
            url,
            auth_token,
        };

        let is_uncached_yt = track.source_type == "youtube" && !track.is_cached;
        let yt_source_id = if track.source_type == "youtube" {
            track.source_id.clone()
        } else {
            None
        };

        self.rt.spawn(async move {
            let make_progress_cb = |id_for_cb: String| {
                let last_pct = std::sync::Arc::new(std::sync::atomic::AtomicU8::new(255));
                move |prog: crate::offline_cache::OfflineDownloadProgress| {
                    let pct = prog.progress;
                    let bucket = if pct >= 100 { 100 } else { (pct / 5) * 5 };
                    if last_pct.swap(bucket, std::sync::atomic::Ordering::Relaxed) == bucket {
                        return;
                    }
                    let id = id_for_cb.clone();
                    let _ = slint::invoke_from_event_loop(move || {
                        with_app(|ctx| {
                            ctx.state.borrow_mut().active_downloads.insert(id, pct);
                            ctx.sync_now_playing_ui();
                            ctx.sync_all_models();
                        });
                    });
                }
            };

            let try_direct_download = |vid: String| {
                let client = client.clone();
                let cache_dir = cache_dir.clone();
                let base_req = req.clone();
                let tid_direct = tid.clone();
                async move {
                    let resolved = youtube_direct::resolve_direct_audio(&client, &vid).await?;
                    let mut direct_req = base_req;
                    direct_req.url = resolved.url;
                    direct_req.auth_token = None;
                    direct_req.mime_type = Some(resolved.mime_type);
                    let dl = download_audio_file_with_client(
                        &client,
                        &cache_dir,
                        &direct_req,
                        Some(resolved.user_agent),
                        make_progress_cb(tid_direct),
                    )
                    .await;
                    if dl.is_err() {
                        youtube_direct::invalidate_cached_direct_audio(&vid);
                    }
                    dl
                }
            };

            let mut direct_attempted = false;
            let mut res: Option<Result<crate::offline_cache::OfflineTrackRecord, String>> = None;

            if is_uncached_yt {
                if let Some(vid) = yt_source_id.clone() {
                    direct_attempted = true;
                    if let Ok(record) = try_direct_download(vid).await {
                        res = Some(Ok(record));
                    }
                }
            }

            let res = match res {
                Some(r) => r,
                None => {
                    let mut server_res = download_audio_file_with_client(
                        &client,
                        &cache_dir,
                        &req,
                        Some(STREAM_USER_AGENT),
                        make_progress_cb(tid.clone()),
                    )
                    .await;

                    // Symphonia has no Opus/WebM decoder and direct YouTube stream may return 503;
                    // retry once asking server for Apple-safe M4A unless auth failed.
                    let should_retry_m4a = match server_res {
                        Ok(ref rec) => rec
                            .mime_type
                            .as_deref()
                            .is_some_and(is_unsupported_direct_mime),
                        Err(ref err) => !err.contains("Phiên đăng nhập") && !err.contains("401"),
                    };
                    if should_retry_m4a {
                        if let Ok(ref rec) = server_res {
                            let _ = std::fs::remove_file(&rec.file_path);
                        }
                        server_res = download_audio_file_with_client(
                            &client,
                            &cache_dir,
                            &req,
                            Some(FALLBACK_M4A_USER_AGENT),
                            make_progress_cb(tid.clone()),
                        )
                        .await;
                    }

                    if !direct_attempted {
                        if let Err(ref err) = server_res {
                            if !err.contains("Phiên đăng nhập") && !err.contains("401") {
                                if let Some(vid) = yt_source_id {
                                    if let Ok(record) = try_direct_download(vid).await {
                                        server_res = Ok(record);
                                    }
                                }
                            }
                        }
                    }

                    server_res
                }
            };

            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| {
                    ctx.state.borrow_mut().active_downloads.remove(&tid);
                    match res {
                        Ok(record) => {
                            let mut st = ctx.state.borrow_mut();
                            record_downloaded_track(&mut st.offline_index, record);
                            let _ = save_manifest(&index_path, &st.offline_index);
                            st.offline_tracks = st
                                .offline_index
                                .tracks
                                .iter()
                                .cloned()
                                .map(PlayableTrack::from)
                                .collect();
                            drop(st);
                            ctx.set_status("Đã tải về máy thành công!");
                        }
                        Err(err) => {
                            ctx.set_status("");
                            ctx.set_error(err);
                        }
                    }
                    ctx.sync_now_playing_ui();
                    ctx.sync_all_models();
                });
            });
        });
    }

    fn handle_audio_event(&self, event: AudioEvent) {
        match event {
            AudioEvent::Buffering { seq } => {
                let mut st = self.state.borrow_mut();
                if st.active_play_seq != seq {
                    return;
                }
                st.is_buffering = true;
                drop(st);
                self.sync_now_playing_ui();
            }
            AudioEvent::Started { seq, duration_sec } => {
                let track_to_record = {
                    let mut st = self.state.borrow_mut();
                    if st.active_play_seq != seq {
                        return;
                    }
                    st.is_buffering = false;
                    st.is_playing = true;
                    if duration_sec > 0.0 {
                        st.current_duration_sec = duration_sec;
                    }
                    if st.recorded_history_seq != Some(seq) && !st.offline_mode {
                        st.recorded_history_seq = Some(seq);
                        st.queue
                            .current_track
                            .as_ref()
                            .filter(|t| !t.is_local())
                            .map(|t| t.id.clone())
                    } else {
                        None
                    }
                };
                if let Some(track_id) = track_to_record {
                    let api = self.api.clone();
                    self.rt.spawn(async move {
                        let _ = api.record_history(&track_id).await;
                    });
                }
                self.sync_now_playing_ui();
                self.maybe_prefetch_next_track();
            }
            AudioEvent::Paused { seq } => {
                let mut st = self.state.borrow_mut();
                if st.active_play_seq != seq {
                    return;
                }
                st.is_playing = false;
                st.is_buffering = false;
                drop(st);
                self.sync_now_playing_ui();
            }
            AudioEvent::Resumed { seq } => {
                let mut st = self.state.borrow_mut();
                if st.active_play_seq != seq {
                    return;
                }
                st.is_playing = true;
                st.is_buffering = false;
                drop(st);
                self.sync_now_playing_ui();
            }
            AudioEvent::Progress {
                seq,
                elapsed_sec,
                duration_sec,
            } => {
                let cache_track_id = {
                    let mut st = self.state.borrow_mut();
                    if st.active_play_seq != seq {
                        return;
                    }
                    st.current_elapsed_sec = elapsed_sec;
                    if duration_sec > 0.0 {
                        st.current_duration_sec = duration_sec;
                    }
                    let mut to_cache = None;
                    if !st.offline_mode {
                        let candidate_id = st.queue.current_track.as_ref().and_then(|curr| {
                            if curr.source_type == "youtube"
                                && !curr.is_cached
                                && !st.cache_triggered_ids.contains(&curr.id)
                            {
                                let eff_dur = if st.current_duration_sec > 0.0 {
                                    st.current_duration_sec.round() as u64
                                } else {
                                    curr.duration_sec
                                };
                                let threshold = compute_cache_threshold_sec(eff_dur);
                                if threshold > 0.0 && elapsed_sec >= threshold {
                                    return Some(curr.id.clone());
                                }
                            }
                            None
                        });
                        if let Some(id) = candidate_id {
                            st.cache_triggered_ids.insert(id.clone());
                            to_cache = Some(id);
                        }
                    }
                    to_cache
                };

                if let Some(track_id) = cache_track_id {
                    let api = self.api.clone();
                    let notify = Arc::clone(&self.cache_relay_notify);
                    self.rt.spawn(async move {
                        if let Ok(res) = api.trigger_cache(&track_id).await {
                            if !res.accepted {
                                notify.notify_one();
                            }
                        }
                    });
                }

                if let Some(ui) = self.ui() {
                    let (eff, should_update_text, next_eq_step) = {
                        let mut st = self.state.borrow_mut();
                        let eff = st.current_duration_sec;
                        let elapsed_u64 = elapsed_sec.max(0.0) as u64;
                        let dur_u64 = eff.round().max(0.0) as u64;
                        let text_dirty = elapsed_u64 != st.last_elapsed_u64 || dur_u64 != st.last_duration_u64;
                        if text_dirty {
                            st.last_elapsed_u64 = elapsed_u64;
                            st.last_duration_u64 = dur_u64;
                        }
                        let step = if st.is_playing {
                            st.eq_step = st.eq_step.wrapping_add(1);
                            Some(st.eq_step)
                        } else {
                            None
                        };
                        (eff, (text_dirty, elapsed_u64, dur_u64), step)
                    };
                    let ratio = if eff > 0.0 {
                        (elapsed_sec / eff).clamp(0.0, 1.0) as f32
                    } else {
                        0.0
                    };
                    ui.set_progress(ratio);
                    if let Some(step) = next_eq_step {
                        ui.set_eq_step(step);
                    }
                    if should_update_text.0 {
                        let elapsed_u64 = should_update_text.1;
                        let dur_u64 = should_update_text.2;
                        ui.set_elapsed_text(SharedString::from(format_duration_sec(elapsed_u64)));
                        if eff > 0.0 {
                            ui.set_duration_text(SharedString::from(format_duration_sec(dur_u64)));
                        }
                        ui.set_remaining_text(SharedString::from(format_remaining_sec(
                            elapsed_u64,
                            dur_u64,
                        )));
                    }
                }
                self.update_active_lyric_highlight(elapsed_sec);
            }
            AudioEvent::Ended { seq } => {
                let (ended_by_sleep_timer, next) = {
                    let mut st = self.state.borrow_mut();
                    if st.active_play_seq != seq {
                        return;
                    }
                    st.is_playing = false;
                    st.is_buffering = false;
                    if st.sleep_timer.consume_end_of_track() {
                        (true, None)
                    } else {
                        (false, st.queue.next_track(true))
                    }
                };
                if ended_by_sleep_timer {
                    self.sync_sleep_timer_ui();
                    self.sync_now_playing_ui();
                    self.set_status("Đã hết bài hiện tại · Đã tạm dừng nhạc");
                    return;
                }
                if let Some(track) = next {
                    self.start_playing_track(track);
                } else {
                    self.sync_now_playing_ui();
                }
            }
            AudioEvent::Error { seq, message } => {
                let mut st = self.state.borrow_mut();
                if st.active_play_seq != seq {
                    return;
                }
                st.is_playing = false;
                st.is_buffering = false;
                drop(st);
                self.set_error(message);
                self.sync_now_playing_ui();
            }
        }
    }

    fn load_disk_libraries(&self) {
        let index_path = index_file_path(&self.data_dir);
        let offline_path = offline_index_file_path(&self.data_dir);
        let local_index = load_index(&index_path);
        let mut offline_index = load_manifest(&offline_path);
        if reconcile_manifest(&mut offline_index) {
            let _ = save_manifest(&offline_path, &offline_index);
        }
        let mut st = self.state.borrow_mut();
        st.local_tracks = local_index
            .tracks
            .iter()
            .cloned()
            .map(PlayableTrack::from)
            .collect();
        st.local_index = local_index;
        st.offline_tracks = offline_index
            .tracks
            .iter()
            .cloned()
            .map(PlayableTrack::from)
            .collect();
        st.offline_index = offline_index;
        drop(st);
        self.sync_all_models();
    }

    fn ensure_cache_relay_started(&self) {
        if self.cache_relay_started.swap(true, Ordering::SeqCst) {
            self.cache_relay_notify.notify_one();
            return;
        }
        let api = self.api.clone();
        let http = api.http();
        let notify = Arc::clone(&self.cache_relay_notify);
        let offline_flag = Arc::clone(&self.offline_flag);
        self.rt.spawn(async move {
            const MAX_RELAY_BYTES: usize = 50 * 1024 * 1024;
            const FAILURE_COOLDOWN: std::time::Duration = std::time::Duration::from_secs(15 * 60);
            let mut failed_at: HashMap<String, std::time::Instant> = HashMap::new();

            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            loop {
                if api.tokens().0.is_some() && !offline_flag.load(Ordering::Relaxed) {
                    failed_at.retain(|_, at| at.elapsed() < FAILURE_COOLDOWN);
                    if let Ok(queue) = api.fetch_cache_queue(5).await {
                        for item in queue {
                            if api.tokens().0.is_none() || offline_flag.load(Ordering::Relaxed) {
                                break;
                            }
                            if item.id.trim().is_empty()
                                || item.source_id.trim().is_empty()
                                || failed_at.contains_key(&item.id)
                            {
                                continue;
                            }
                            match youtube_direct::download_direct_audio_bytes(
                                &http,
                                &item.source_id,
                                MAX_RELAY_BYTES,
                            )
                            .await
                            {
                                Ok(bytes) => {
                                    if api.upload_track_cache(&item.id, bytes).await.is_ok() {
                                        let cached_id = item.id.clone();
                                        let _ = slint::invoke_from_event_loop(move || {
                                            with_app(|ctx| {
                                                let mut st = ctx.state.borrow_mut();
                                                if let Some(curr) = st.queue.current_track.as_mut() {
                                                    if curr.id == cached_id {
                                                        curr.is_cached = true;
                                                    }
                                                }
                                                for queued in st.queue.queue.iter_mut() {
                                                    if queued.id == cached_id {
                                                        queued.is_cached = true;
                                                    }
                                                }
                                            });
                                        });
                                    } else {
                                        failed_at.insert(item.id, std::time::Instant::now());
                                    }
                                }
                                Err(_) => {
                                    failed_at.insert(item.id, std::time::Instant::now());
                                }
                            }
                            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                        }
                    }
                }

                tokio::select! {
                    _ = tokio::time::sleep(std::time::Duration::from_secs(60)) => {}
                    _ = notify.notified() => {}
                }
            }
        });
    }

    fn load_remote_data(&self, refresh_home: bool) {
        self.ensure_cache_relay_started();
        if let Some(ui) = self.ui() {
            ui.set_loading_content(true);
            ui.set_home_greeting(SharedString::from(home_greeting()));
        }
        let api = self.api.clone();
        self.rt.spawn(async move {
            let (home_res, albums_res, likes_res, hist_res, pl_res, prefs_res) = tokio::join!(
                api.fetch_home_feed(refresh_home),
                api.fetch_home_albums(),
                api.fetch_likes(),
                api.fetch_history(),
                api.fetch_playlists(),
                api.fetch_preferences(),
            );
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| {
                    if let Some(ui) = ctx.ui() {
                        ui.set_loading_content(false);
                    }
                    let mut should_open_onboarding = false;
                    {
                        let mut st = ctx.state.borrow_mut();
                        let prefs_ok = prefs_res.is_ok();
                        let likes_ok = likes_res.is_ok();
                        let hist_ok = hist_res.is_ok();
                        let pls_ok = pl_res.is_ok();
                        if let Ok(prefs) = prefs_res {
                            st.queue.discovery_mode = prefs.discovery_mode.clone();
                            st.preferences = prefs;
                        }
                        match home_res {
                            Ok(feed) => {
                                if let Some(ui) = ctx.ui() {
                                    if !feed.primary_shelf.title.is_empty() {
                                        ui.set_home_primary_title(SharedString::from(
                                            &feed.primary_shelf.title,
                                        ));
                                    }
                                    ui.set_home_primary_subtitle(SharedString::from(
                                        sanitize_shelf_subtitle(
                                            feed.primary_shelf.subtitle.as_deref(),
                                        ),
                                    ));
                                    if let Some(comm) = feed.community_shelf.as_ref() {
                                        if !comm.title.is_empty() {
                                            ui.set_home_community_title(SharedString::from(
                                                &comm.title,
                                            ));
                                        }
                                    }
                                    ui.set_home_community_subtitle(SharedString::from(
                                        sanitize_shelf_subtitle(
                                            feed.community_shelf
                                                .as_ref()
                                                .and_then(|c| c.subtitle.as_deref()),
                                        ),
                                    ));
                                }
                                st.home_primary = feed
                                    .primary_shelf
                                    .tracks
                                    .into_iter()
                                    .map(PlayableTrack::from)
                                    .collect();
                                st.home_community = feed
                                    .community_shelf
                                    .map(|c| {
                                        c.tracks.into_iter().map(PlayableTrack::from).collect()
                                    })
                                    .unwrap_or_default();
                                let mut extra = feed.genre_shelves;
                                if let Some(reg) = feed.regional_shelf {
                                    extra.push(reg);
                                }
                                st.home_extra_shelves = extra;
                                st.home_moods = feed.moods;
                            }
                            Err(err) => ctx.set_error(err),
                        }
                        if let Ok(alb) = albums_res {
                            st.home_albums = alb.albums;
                        }
                        if let Ok(likes) = likes_res {
                            st.queue.liked_ids = likes.liked_track_ids.into_iter().collect();
                            st.liked_tracks =
                                likes.tracks.into_iter().map(PlayableTrack::from).collect();
                        }
                        if let Ok(hist) = hist_res {
                            st.history_tracks =
                                hist.tracks.into_iter().map(PlayableTrack::from).collect();
                        }
                        if let Ok(pls) = pl_res {
                            st.playlists = pls;
                        }
                        if !st.onboarding_checked
                            && st.authenticated
                            && !st.offline_mode
                            && prefs_ok
                            && likes_ok
                            && hist_ok
                            && pls_ok
                            && st.preferences.onboarding_status == "pending"
                            && st.history_tracks.is_empty()
                            && st.liked_tracks.is_empty()
                            && st.playlists.is_empty()
                        {
                            st.onboarding_checked = true;
                            should_open_onboarding = true;
                        }
                    }
                    ctx.sync_preferences_ui();
                    ctx.sync_all_models();
                    ctx.sync_now_playing_ui();
                    ctx.maybe_prefetch_next_track();
                    if should_open_onboarding {
                        ctx.open_onboarding(false);
                    }
                });
            });
        });
    }

    fn load_explore(&self, region: &str, force: bool) {
        if self.state.borrow().offline_mode {
            return;
        }
        if !force {
            let cached = self.state.borrow().explore_cache.get(region).cloned();
            if let Some(ov) = cached {
                let mut st = self.state.borrow_mut();
                st.explore_moods = ov.moods.clone();
                st.filtered_moods = ov.moods;
                st.selected_mood_params.clear();
                st.explore_shelves = ov.shelves;
                drop(st);
                self.sync_explore_ui();
                return;
            }
        }
        if let Some(ui) = self.ui() {
            ui.set_loading_content(true);
        }
        let api = self.api.clone();
        let reg = region.to_string();
        self.rt.spawn(async move {
            let res = api.fetch_explore_overview(&reg).await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| {
                    if let Some(ui) = ctx.ui() {
                        ui.set_loading_content(false);
                    }
                    match res {
                        Ok(ov) => {
                            let mut st = ctx.state.borrow_mut();
                            st.explore_cache.insert(reg, ov.clone());
                            st.explore_moods = ov.moods.clone();
                            st.filtered_moods = ov.moods;
                            st.selected_mood_params.clear();
                            st.explore_shelves = ov.shelves;
                            drop(st);
                            ctx.sync_explore_ui();
                        }
                        Err(err) => ctx.set_error(err),
                    }
                });
            });
        });
    }

    fn select_explore_mood(&self, params: &str) {
        if params.is_empty() {
            let region = self.state.borrow().preferences.explore_region.clone();
            self.state.borrow_mut().selected_mood_params.clear();
            self.load_explore(&region, false);
            return;
        }
        let region = self.state.borrow().preferences.explore_region.clone();
        let cache_key = format!("{region}:{params}");
        let cached = self
            .state
            .borrow()
            .explore_mood_cache
            .get(&cache_key)
            .cloned();
        if let Some(cached) = cached {
            let mut st = self.state.borrow_mut();
            st.selected_mood_params = params.to_string();
            st.explore_shelves = cached;
            drop(st);
            self.sync_explore_ui();
            return;
        }
        {
            let mut st = self.state.borrow_mut();
            st.selected_mood_params = params.to_string();
            st.explore_shelves.clear();
        }
        self.sync_explore_ui();
        let api = self.api.clone();
        let p = params.to_string();
        self.rt.spawn(async move {
            let res = api.fetch_explore_mood(&p, &region).await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| match res {
                    Ok(mood) => {
                        let mut st = ctx.state.borrow_mut();
                        st.explore_mood_cache.insert(cache_key, mood.shelves.clone());
                        if st.selected_mood_params == p {
                            st.explore_shelves = mood.shelves;
                        }
                        drop(st);
                        ctx.sync_explore_ui();
                    }
                    Err(err) => ctx.set_error(err),
                });
            });
        });
    }

    fn open_collection_detail(&self, kind: &str, id: &str, title_hint: &str) {
        let Some(ui) = self.ui() else { return };
        let curr_tab = ui.get_active_tab().to_string();
        if curr_tab != "collection" {
            self.state.borrow_mut().collection_return_tab = curr_tab;
        }
        ui.set_active_tab(SharedString::from("collection"));
        ui.set_collection_detail_kind(SharedString::from(kind));
        ui.set_collection_detail_id(SharedString::from(id));
        ui.set_collection_detail_title(SharedString::from(title_hint));
        ui.set_collection_detail_subtitle(SharedString::default());
        ui.set_collection_detail_year(SharedString::default());
        ui.set_collection_detail_count(SharedString::default());
        ui.set_collection_detail_has_artwork(false);
        ui.set_collection_detail_tracks(ModelRc::default());
        ui.set_collection_tracks_total_count(0);
        ui.set_collection_tracks_page(1);
        ui.set_collection_tracks_total_pages(1);
        ui.set_collection_tracks_index_offset(0);
        ui.set_collection_detail_loading(true);
        {
            let mut st = self.state.borrow_mut();
            st.active_collection = None;
            st.collection_page = 1;
        }

        let api = self.api.clone();
        let k = kind.to_string();
        let cid = id.to_string();
        self.rt.spawn(async move {
            let res = api.fetch_collection_detail(&k, &cid).await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| {
                    let Some(ui) = ctx.ui() else { return };
                    ui.set_collection_detail_loading(false);
                    match res {
                        Ok(detail) => {
                            let mut fetch_urls = Vec::new();
                            let (art, has_art) =
                                ctx.lookup_art(detail.thumbnail_url.as_deref(), &mut fetch_urls);
                            ui.set_collection_detail_kind(SharedString::from(&detail.kind));
                            ui.set_collection_detail_id(SharedString::from(&detail.id));
                            ui.set_collection_detail_title(SharedString::from(&detail.title));
                            ui.set_collection_detail_subtitle(SharedString::from(
                                detail
                                    .subtitle
                                    .as_deref()
                                    .or(detail.description.as_deref())
                                    .unwrap_or(""),
                            ));
                            ui.set_collection_detail_year(SharedString::from(
                                detail.year.as_deref().unwrap_or(""),
                            ));
                            ui.set_collection_detail_count(SharedString::from(format!(
                                "{} bài hát",
                                detail.track_count
                            )));
                            ui.set_collection_detail_artwork(art);
                            ui.set_collection_detail_has_artwork(has_art);
                            ctx.state.borrow_mut().active_collection = Some(detail);
                            ctx.sync_collection_tracks_page();
                            ctx.request_unique_artwork(fetch_urls);
                        }
                        Err(err) => ctx.set_error(err),
                    }
                });
            });
        });
    }

    fn open_onboarding(&self, edit_mode: bool) {
        let Some(ui) = self.ui() else { return };
        let (region, sel_genres, sel_artists) = {
            let st = self.state.borrow();
            (
                st.preferences.explore_region.clone(),
                st.preferences.taste_genres.clone(),
                st.preferences.taste_artists.clone(),
            )
        };
        {
            let mut st = self.state.borrow_mut();
            st.onboarding_region = region.clone();
            st.onboarding_selected_genres = sel_genres;
            st.onboarding_selected_artists = sel_artists;
            st.onboarding_genres.clear();
            st.onboarding_artists.clear();
        }
        ui.set_onboarding_edit_mode(edit_mode);
        ui.set_onboarding_step(1);
        ui.set_onboarding_artist_query(SharedString::default());
        ui.set_onboarding_open(true);
        self.sync_onboarding_ui();
        self.fetch_onboarding_suggestions(&region, &[]);
    }

    fn fetch_onboarding_suggestions(&self, region: &str, genre_params: &[String]) {
        if let Some(ui) = self.ui() {
            ui.set_onboarding_busy(true);
        }
        let api = self.api.clone();
        let reg = region.to_string();
        let gp = genre_params.to_vec();
        self.rt.spawn(async move {
            let res = api.fetch_onboarding_suggestions(&reg, &gp).await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| {
                    if let Some(ui) = ctx.ui() {
                        ui.set_onboarding_busy(false);
                    }
                    match res {
                        Ok(data) => {
                            let mut st = ctx.state.borrow_mut();
                            if !data.genres.is_empty() {
                                st.onboarding_genres = data.genres;
                            }
                            st.onboarding_artists = data.artists;
                            drop(st);
                            ctx.sync_onboarding_ui();
                        }
                        Err(err) => ctx.set_error(err),
                    }
                });
            });
        });
    }

    fn section_tracks(&self, section: &str) -> Vec<PlayableTrack> {
        let st = self.state.borrow();
        match section {
            "home-primary" => st.home_primary.clone(),
            "home-community" => st.home_community.clone(),
            "likes" => st.liked_tracks.clone(),
            "history" => st.history_tracks.clone(),
            "playlist" => st.active_playlist_tracks.clone(),
            "offline" => st.offline_tracks.clone(),
            "local" => st.local_tracks.clone(),
            _ => Vec::new(),
        }
    }

    fn toggle_like_track(&self, track: PlayableTrack) {
        if track.is_local() || self.state.borrow().offline_mode {
            return;
        }
        let currently_liked = {
            let mut st = self.state.borrow_mut();
            let was_liked = st.queue.liked_ids.contains(&track.id);
            if was_liked {
                st.queue.liked_ids.remove(&track.id);
                st.liked_tracks.retain(|t| t.id != track.id);
            } else {
                st.queue.liked_ids.insert(track.id.clone());
                st.liked_tracks.insert(0, track.clone());
            }
            was_liked
        };
        self.sync_all_models();
        self.sync_now_playing_ui();

        let api = self.api.clone();
        let tid = track.id.clone();
        self.rt.spawn(async move {
            let res = if currently_liked {
                api.unlike_track(&tid).await
            } else {
                api.like_track(&tid).await
            };
            if let Err(err) = res {
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| ctx.set_error(err));
                });
            }
        });
    }

    fn dislike_track(&self, track: PlayableTrack) {
        if track.is_local() || self.state.borrow().offline_mode {
            return;
        }
        let advance = {
            let mut st = self.state.borrow_mut();
            st.home_primary.retain(|t| t.id != track.id);
            st.home_community.retain(|t| t.id != track.id);
            let is_curr = st
                .queue
                .current_track
                .as_ref()
                .map(|c| c.id == track.id)
                .unwrap_or(false);
            if !is_curr {
                st.queue.queue.retain(|t| t.id != track.id);
                st.queue.manual_queue_ids.remove(&track.id);
                false
            } else {
                true
            }
        };
        self.set_status(format!("Sẽ đề xuất ít hơn: {}", track.title));
        self.sync_all_models();
        let api = self.api.clone();
        let tid = track.id.clone();
        self.rt.spawn(async move {
            let _ = api.send_track_feedback(&tid, "not_interested").await;
        });
        if advance {
            self.play_next();
        }
    }

    fn run_search(&self) {
        let Some(ui) = self.ui() else { return };
        if self.state.borrow().offline_mode {
            return;
        }
        let query = ui.get_search_query().to_string();
        let trimmed = query.trim().to_string();
        if trimmed.is_empty() {
            return;
        }
        let (source, filter_type) = {
            let mut st = self.state.borrow_mut();
            st.last_searched_query = trimmed.clone();
            // Optimistically record recent search locally & sync to server
            let mut recents = st.preferences.recent_searches.clone();
            recents.retain(|q| !q.eq_ignore_ascii_case(&trimmed));
            recents.insert(0, trimmed.clone());
            recents.truncate(MAX_RECENT_SEARCHES);
            st.preferences.recent_searches = recents.clone();
            (st.search_source.clone(), st.search_filter_type.clone())
        };
        let recents_patch = self.state.borrow().preferences.recent_searches.clone();
        let api_pref = self.api.clone();
        self.rt.spawn(async move {
            let _ = api_pref
                .update_preferences(json!({ "recentSearches": recents_patch }))
                .await;
        });
        self.sync_preferences_ui();
        ui.set_search_suggestions(ModelRc::default());
        self.clear_error();
        ui.set_searching(true);

        let api = self.api.clone();
        self.rt.spawn(async move {
            let res = api.search(&trimmed, &source, &filter_type).await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| {
                    let Some(ui) = ctx.ui() else { return };
                    ui.set_searching(false);
                    match res {
                        Ok(payload) => {
                            let mut fetch_urls = Vec::new();
                            let cols_model =
                                ctx.build_collection_model(&payload.collections, &mut fetch_urls);
                            {
                                let mut st = ctx.state.borrow_mut();
                                st.search_candidates = payload.candidates;
                                st.search_collections = payload.collections;
                                st.search_page = 1;
                            }
                            ui.set_search_collections(cols_model);
                            ctx.sync_search_results_page();
                            ctx.request_unique_artwork(fetch_urls);
                        }
                        Err(err) => ctx.set_error(err),
                    }
                });
            });
        });
    }

    fn toggle_play_pause(&self) {
        let (has_track, is_playing) = {
            let st = self.state.borrow();
            (st.queue.current_track.is_some(), st.is_playing)
        };
        if !has_track {
            return;
        }
        if is_playing {
            self.audio.pause();
        } else {
            self.audio.resume();
        }
    }

    fn play_next(&self) {
        let next = self.state.borrow_mut().queue.next_track(false);
        if let Some(track) = next {
            self.start_playing_track(track);
        }
    }

    fn play_prev(&self) {
        let prev = self.state.borrow_mut().queue.prev_track();
        if let Some(track) = prev {
            self.start_playing_track(track);
        }
    }

    fn show_window(&self) {
        if let Some(ui) = self.ui() {
            let _ = ui.show();
            ui.window().set_minimized(false);
            #[cfg(windows)]
            {
                use raw_window_handle::{HasWindowHandle, RawWindowHandle};
                const SW_SHOW: i32 = 5;
                const SW_RESTORE: i32 = 9;
                #[link(name = "user32")]
                extern "system" {
                    fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
                    fn IsIconic(hwnd: isize) -> i32;
                    fn SetForegroundWindow(hwnd: isize) -> i32;
                }
                if let Ok(handle) = ui.window().window_handle().window_handle() {
                    if let RawWindowHandle::Win32(h) = handle.as_raw() {
                        let hwnd = h.hwnd.get();
                        unsafe {
                            ShowWindow(hwnd, SW_SHOW);
                            if IsIconic(hwnd) != 0 {
                                ShowWindow(hwnd, SW_RESTORE);
                            }
                            SetForegroundWindow(hwnd);
                        }
                    }
                }
            }
        }
    }

    fn shutdown(&self) {
        self.audio.shutdown();
        self.persist_config();
        let _ = slint::quit_event_loop();
    }
}

fn wire_callbacks(app: &AppWindow, ctx: &Rc<AppContext>) {
    app.window()
        .on_close_requested(|| slint::CloseRequestResponse::HideWindow);

    app.on_dismiss_error({
        let c = Rc::clone(ctx);
        move || c.clear_error()
    });

    // --- Auth & Session ---
    app.on_login_submitted({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            let email = ui.get_login_email().to_string();
            let password = ui.get_login_password().to_string();
            let api_url = normalize_api_url(&ui.get_api_url().to_string());
            if email.trim().is_empty() || password.is_empty() {
                c.set_error("Vui lòng nhập đầy đủ email và mật khẩu.");
                return;
            }
            c.clear_error();
            ui.set_auth_busy(true);
            c.api.set_base_url(&api_url);
            {
                let mut st = c.state.borrow_mut();
                st.config.api_base_url = api_url.clone();
                st.config.last_email = email.trim().to_string();
            }
            c.persist_config();
            ui.set_settings_api_url(SharedString::from(api_url));

            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api.login(&email, &password).await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        let Some(ui) = ctx.ui() else { return };
                        ui.set_auth_busy(false);
                        match res {
                            Ok(auth) => {
                                {
                                    let mut st = ctx.state.borrow_mut();
                                    st.config.auth_token = auth.token.clone();
                                    st.config.stream_token = auth.stream_token.clone();
                                    st.authenticated = true;
                                    st.offline_mode = false;
                                    st.onboarding_checked = false;
                                }
                                ctx.offline_flag.store(false, Ordering::Relaxed);
                                ctx.persist_config();
                                ui.set_authenticated(true);
                                ui.set_offline_mode(false);
                                ui.set_user_display_name(SharedString::from(&auth.user.display_name));
                                ui.set_user_email(SharedString::from(&auth.user.email));
                                ui.set_user_initial(SharedString::from(user_initial_for(&auth.user.display_name)));
                                ui.set_login_password(SharedString::default());
                                ui.set_active_tab(SharedString::from("home"));
                                ctx.load_remote_data(false);
                            }
                            Err(err) => ctx.set_error(err),
                        }
                    });
                });
            });
        }
    });

    app.on_register_submitted({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            let email = ui.get_login_email().to_string();
            let password = ui.get_login_password().to_string();
            let display_name = ui.get_login_display_name().to_string();
            let invite_code = ui.get_login_invite_code().to_string();
            let api_url = normalize_api_url(&ui.get_api_url().to_string());
            if email.trim().is_empty() || password.len() < 6 || display_name.trim().is_empty() {
                c.set_error("Vui lòng nhập tên hiển thị, email và mật khẩu (>= 6 ký tự).");
                return;
            }
            c.clear_error();
            ui.set_auth_busy(true);
            c.api.set_base_url(&api_url);
            c.state.borrow_mut().config.api_base_url = api_url.clone();
            c.persist_config();
            ui.set_settings_api_url(SharedString::from(api_url));

            let api = c.api.clone();
            c.rt.spawn(async move {
                let invite = (!invite_code.trim().is_empty()).then_some(invite_code.as_str());
                let res = api.register(&email, &password, &display_name, invite).await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        let Some(ui) = ctx.ui() else { return };
                        ui.set_auth_busy(false);
                        match res {
                            Ok(auth) => {
                                {
                                    let mut st = ctx.state.borrow_mut();
                                    st.config.auth_token = auth.token.clone();
                                    st.config.stream_token = auth.stream_token.clone();
                                    st.authenticated = true;
                                    st.offline_mode = false;
                                    st.onboarding_checked = false;
                                }
                                ctx.offline_flag.store(false, Ordering::Relaxed);
                                ctx.persist_config();
                                ui.set_authenticated(true);
                                ui.set_offline_mode(false);
                                ui.set_user_display_name(SharedString::from(&auth.user.display_name));
                                ui.set_user_email(SharedString::from(&auth.user.email));
                                ui.set_user_initial(SharedString::from(user_initial_for(&auth.user.display_name)));
                                ui.set_login_password(SharedString::default());
                                ui.set_active_tab(SharedString::from("home"));
                                ctx.load_remote_data(false);
                            }
                            Err(err) => ctx.set_error(err),
                        }
                    });
                });
            });
        }
    });

    app.on_offline_mode_requested({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            c.clear_error();
            c.state.borrow_mut().offline_mode = true;
            c.offline_flag.store(true, Ordering::Relaxed);
            ui.set_offline_mode(true);
            ui.set_active_tab(SharedString::from("offline"));
            c.load_disk_libraries();
        }
    });

    app.on_retry_online_requested({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            c.clear_error();
            c.state.borrow_mut().offline_mode = false;
            c.offline_flag.store(false, Ordering::Relaxed);
            ui.set_offline_mode(false);
            if c.state.borrow().authenticated {
                ui.set_active_tab(SharedString::from("home"));
                c.load_remote_data(false);
            }
        }
    });

    app.on_logout_requested({
        let c = Rc::clone(ctx);
        move || {
            c.audio.stop();
            {
                let mut st = c.state.borrow_mut();
                st.config.auth_token = None;
                st.config.stream_token = None;
                st.authenticated = false;
                st.offline_mode = false;
                c.offline_flag.store(false, Ordering::Relaxed);
                st.onboarding_checked = false;
                st.preferences = UserPreferences::default();
                st.home_primary.clear();
                st.home_community.clear();
                st.home_albums.clear();
                st.home_extra_shelves.clear();
                st.home_moods.clear();
                st.explore_cache.clear();
                st.explore_mood_cache.clear();
                st.explore_moods.clear();
                st.explore_shelves.clear();
                st.liked_tracks.clear();
                st.history_tracks.clear();
                st.playlists.clear();
                st.active_playlist_id.clear();
                st.active_playlist_tracks.clear();
                st.search_candidates.clear();
                st.search_collections.clear();
                st.queue = QueueState::default();
                st.sleep_timer.cancel();
                st.sleep_fade_gain = 1.0;
                st.lyrics_data = None;
                st.lyrics_lines.clear();
                st.prefetched_track_ids.clear();
                st.is_playing = false;
                st.is_buffering = false;
            }
            c.sleep_tick_timer.stop();
            c.persist_config();
            let api = c.api.clone();
            c.rt.spawn(async move {
                let _ = api.logout().await;
            });
            if let Some(ui) = c.ui() {
                ui.set_authenticated(false);
                ui.set_offline_mode(false);
                ui.set_now_playing_open(false);
                ui.set_sleep_timer_open(false);
                ui.set_sleep_timer_mode(SharedString::from("off"));
                ui.set_sleep_timer_label(SharedString::default());
                ui.set_sleep_timer_progress(0.0);
                ui.set_onboarding_open(false);
                ui.set_playlist_detail_open(false);
                ui.set_search_results(ModelRc::default());
                ui.set_search_collections(ModelRc::default());
            }
            c.sync_preferences_ui();
            c.sync_all_models();
            c.sync_now_playing_ui();
        }
    });

    app.on_save_api_url({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            let url = normalize_api_url(&ui.get_settings_api_url().to_string());
            c.api.set_base_url(&url);
            c.state.borrow_mut().config.api_base_url = url.clone();
            c.persist_config();
            ui.set_api_url(SharedString::from(&url));
            ui.set_settings_api_url(SharedString::from(&url));
            c.set_status("Đã lưu cài đặt.");
        }
    });

    app.on_tab_changed({
        let c = Rc::clone(ctx);
        move |tab| {
            let Some(ui) = c.ui() else { return };
            ui.set_active_tab(tab.clone());
            match tab.as_str() {
                "explore" => {
                    let region = c.state.borrow().preferences.explore_region.clone();
                    c.load_explore(&region, false);
                }
                "playlists" => {
                    ui.set_playlist_detail_open(false);
                    c.sync_all_models();
                }
                "home" | "likes" | "history" => c.sync_all_models(),
                "offline" | "local" => c.load_disk_libraries(),
                _ => {}
            }
        }
    });
    app.on_page_changed({
        let c = Rc::clone(ctx);
        move |section, page| {
            let p = page.max(1) as usize;
            {
                let mut st = c.state.borrow_mut();
                match section.as_str() {
                    "likes" => st.likes_page = p,
                    "history" => st.history_page = p,
                    "playlists" => st.playlists_page = p,
                    "playlist" => st.playlist_detail_page = p,
                    "offline" => st.offline_page = p,
                    "local" => st.local_page = p,
                    "search" => st.search_page = p,
                    "collection" => st.collection_page = p,
                    _ => return,
                }
            }
            match section.as_str() {
                "search" => c.sync_search_results_page(),
                "collection" => c.sync_collection_tracks_page(),
                _ => c.sync_all_models(),
            }
            if let Some(ui) = c.ui() {
                let next = ui.get_scroll_reset_nonce().wrapping_add(1);
                ui.set_scroll_reset_nonce(next);
            }
        }
    });

    app.on_refresh_home({
        let c = Rc::clone(ctx);
        move || {
            if !c.state.borrow().offline_mode {
                c.load_remote_data(true);
            }
        }
    });
    app.on_refresh_explore({
        let c = Rc::clone(ctx);
        move || {
            if !c.state.borrow().offline_mode {
                let region = c.state.borrow().preferences.explore_region.clone();
                c.load_explore(&region, true);
            }
        }
    });
    app.on_refresh_likes({
        let c = Rc::clone(ctx);
        move || {
            if c.state.borrow().offline_mode {
                return;
            }
            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api.fetch_likes().await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| match res {
                        Ok(likes) => {
                            {
                                let mut st = ctx.state.borrow_mut();
                                st.queue.liked_ids = likes.liked_track_ids.into_iter().collect();
                                st.liked_tracks =
                                    likes.tracks.into_iter().map(PlayableTrack::from).collect();
                            }
                            ctx.sync_all_models();
                            ctx.sync_now_playing_ui();
                        }
                        Err(err) => ctx.set_error(err),
                    });
                });
            });
        }
    });
    app.on_refresh_history({
        let c = Rc::clone(ctx);
        move || {
            if c.state.borrow().offline_mode {
                return;
            }
            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api.fetch_history().await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| match res {
                        Ok(hist) => {
                            ctx.state.borrow_mut().history_tracks =
                                hist.tracks.into_iter().map(PlayableTrack::from).collect();
                            ctx.sync_all_models();
                        }
                        Err(err) => ctx.set_error(err),
                    });
                });
            });
        }
    });
    app.on_refresh_playlists({
        let c = Rc::clone(ctx);
        move || {
            if c.state.borrow().offline_mode {
                return;
            }
            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api.fetch_playlists().await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| match res {
                        Ok(pls) => {
                            ctx.state.borrow_mut().playlists = pls;
                            ctx.sync_all_models();
                        }
                        Err(err) => ctx.set_error(err),
                    });
                });
            });
        }
    });

    // --- Home quick picks & shelf cards ---
    app.on_quick_pick_clicked({
        let c = Rc::clone(ctx);
        move |row, col| {
            let flat_idx = (row.max(0) as usize) * 4 + (col.max(0) as usize);
            let entry = c.state.borrow().quick_picks.get(flat_idx).cloned();
            let Some(entry) = entry else { return };
            match entry {
                QuickPickEntry::Likes => {
                    if let Some(ui) = c.ui() {
                        ui.set_active_tab(SharedString::from("likes"));
                    }
                    c.sync_all_models();
                }
                QuickPickEntry::Playlist(pl) => {
                    let exists = c.state.borrow().playlists.iter().any(|p| p.id == pl.id);
                    if exists {
                        c.open_playlist_by_id(&pl);
                    }
                }
                QuickPickEntry::Track(tr) => {
                    let list = c.section_tracks("history");
                    let start = list.iter().position(|t| t.id == tr.id).unwrap_or(0);
                    let selected = if !list.is_empty() {
                        c.state.borrow_mut().queue.play_capped_context(
                            &list,
                            start,
                            queue::AUTOPLAY_MAX_UPCOMING,
                            false,
                            None,
                        )
                    } else {
                        Some(c.state.borrow_mut().queue.play_now(tr, None))
                    };
                    if let Some(track) = selected {
                        c.start_playing_track(track);
                    }
                }
            }
        }
    });
    app.on_quick_pick_play_clicked({
        let c = Rc::clone(ctx);
        move |row, col| {
            let flat_idx = (row.max(0) as usize) * 4 + (col.max(0) as usize);
            let entry = c.state.borrow().quick_picks.get(flat_idx).cloned();
            let Some(entry) = entry else { return };
            match entry {
                QuickPickEntry::Likes => {
                    let list = c.section_tracks("likes");
                    let selected = c.state.borrow_mut().queue.play_capped_context(
                        &list,
                        0,
                        queue::AUTOPLAY_MAX_UPCOMING,
                        false,
                        None,
                    );
                    if let Some(track) = selected {
                        c.start_playing_track(track);
                    }
                }
                QuickPickEntry::Playlist(pl) => {
                    let api = c.api.clone();
                    let pid = pl.id.clone();
                    c.rt.spawn(async move {
                        let res = api.fetch_playlist_detail(&pid).await;
                        let _ = slint::invoke_from_event_loop(move || {
                            with_app(|ctx| match res {
                                Ok(detail) => {
                                    let list: Vec<PlayableTrack> = detail
                                        .tracks
                                        .into_iter()
                                        .map(PlayableTrack::from)
                                        .collect();
                                    let selected = ctx.state.borrow_mut().queue.play_capped_context(
                                        &list,
                                        0,
                                        queue::AUTOPLAY_MAX_UPCOMING,
                                        false,
                                        None,
                                    );
                                    if let Some(track) = selected {
                                        ctx.start_playing_track(track);
                                    }
                                }
                                Err(err) => ctx.set_error(err),
                            });
                        });
                    });
                }
                QuickPickEntry::Track(tr) => {
                    let list = c.section_tracks("history");
                    let start = list.iter().position(|t| t.id == tr.id).unwrap_or(0);
                    let selected = if !list.is_empty() {
                        c.state.borrow_mut().queue.play_capped_context(
                            &list,
                            start,
                            queue::AUTOPLAY_MAX_UPCOMING,
                            false,
                            None,
                        )
                    } else {
                        Some(c.state.borrow_mut().queue.play_now(tr, None))
                    };
                    if let Some(track) = selected {
                        c.start_playing_track(track);
                    }
                }
            }
        }
    });
    app.on_home_recent_card_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let list = c.section_tracks("history");
            let selected = c.state.borrow_mut().queue.play_capped_context(
                &list,
                idx.max(0) as usize,
                queue::AUTOPLAY_MAX_UPCOMING,
                false,
                None,
            );
            if let Some(track) = selected {
                c.start_playing_track(track);
            }
        }
    });
    app.on_home_recent_radio_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let track = c.state.borrow().history_tracks.get(idx.max(0) as usize).cloned();
            if let Some(track) = track {
                c.start_radio_for_track(track);
            }
        }
    });
    app.on_home_primary_card_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let list = c.section_tracks("home-primary");
            let selected = c.state.borrow_mut().queue.play_capped_context(
                &list,
                idx.max(0) as usize,
                queue::AUTOPLAY_MAX_UPCOMING,
                true,
                Some("Khám phá mới cho bạn"),
            );
            if let Some(track) = selected {
                c.start_playing_track(track);
            }
        }
    });
    app.on_home_primary_radio_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let track = c.state.borrow().home_primary.get(idx.max(0) as usize).cloned();
            if let Some(track) = track {
                c.start_radio_for_track(track);
            }
        }
    });
    app.on_home_primary_dislike_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let track = c.state.borrow().home_primary.get(idx.max(0) as usize).cloned();
            if let Some(track) = track {
                c.dislike_track(track);
            }
        }
    });
    app.on_home_community_card_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let list = c.section_tracks("home-community");
            let selected = c.state.borrow_mut().queue.play_capped_context(
                &list,
                idx.max(0) as usize,
                queue::AUTOPLAY_MAX_UPCOMING,
                false,
                None,
            );
            if let Some(track) = selected {
                c.start_playing_track(track);
            }
        }
    });
    app.on_home_community_radio_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let track = c.state.borrow().home_community.get(idx.max(0) as usize).cloned();
            if let Some(track) = track {
                c.start_radio_for_track(track);
            }
        }
    });
    app.on_home_playlist_card_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let pl = c.state.borrow().playlists.get(idx.max(0) as usize).cloned();
            let Some(pl) = pl else { return };
            c.open_playlist_by_id(&pl);
        }
    });
    app.on_home_liked_card_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let list = c.section_tracks("likes");
            let selected = c.state.borrow_mut().queue.play_capped_context(
                &list,
                idx.max(0) as usize,
                queue::AUTOPLAY_MAX_UPCOMING,
                false,
                None,
            );
            if let Some(track) = selected {
                c.start_playing_track(track);
            }
        }
    });
    app.on_home_liked_radio_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let track = c.state.borrow().liked_tracks.get(idx.max(0) as usize).cloned();
            if let Some(track) = track {
                c.start_radio_for_track(track);
            }
        }
    });
    app.on_home_album_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let alb = c.state.borrow().home_albums.get(idx.max(0) as usize).cloned();
            if let Some(a) = alb {
                c.open_collection_detail(&a.kind, &a.id, &a.title);
            }
        }
    });
    app.on_home_extra_item_clicked({
        let c = Rc::clone(ctx);
        move |sidx, iidx| {
            let item = c
                .state
                .borrow()
                .home_extra_shelves
                .get(sidx.max(0) as usize)
                .and_then(|s| s.items.get(iidx.max(0) as usize))
                .cloned();
            match item {
                Some(ExploreShelfItem::Track { track }) => c.resolve_and_play_candidate(track),
                Some(ExploreShelfItem::Collection { collection }) => {
                    c.open_collection_detail(&collection.kind, &collection.id, &collection.title);
                }
                None => {}
            }
        }
    });
    app.on_home_mood_clicked({
        let c = Rc::clone(ctx);
        move |params| {
            if let Some(ui) = c.ui() {
                ui.set_active_tab(SharedString::from("explore"));
            }
            let region = c.state.borrow().preferences.explore_region.clone();
            c.load_explore(&region, false);
            c.select_explore_mood(params.as_str());
        }
    });

    // --- Explore & Collection Detail ---
    app.on_region_changed({
        let c = Rc::clone(ctx);
        move |region| {
            let reg = region.to_string();
            c.state.borrow_mut().preferences.explore_region = reg.clone();
            c.sync_preferences_ui();
            c.load_explore(&reg, false);
            let api = c.api.clone();
            c.rt.spawn(async move {
                let _ = api.update_preferences(json!({ "exploreRegion": reg })).await;
            });
        }
    });
    app.on_mood_selected({
        let c = Rc::clone(ctx);
        move |params| c.select_explore_mood(params.as_str())
    });
    app.on_all_moods_filter_changed({
        let c = Rc::clone(ctx);
        move |filter| {
            let q = filter.trim().to_lowercase();
            let mut st = c.state.borrow_mut();
            st.filtered_moods = if q.is_empty() {
                st.explore_moods.clone()
            } else {
                st.explore_moods
                    .iter()
                    .filter(|m| m.title.to_lowercase().contains(&q))
                    .cloned()
                    .collect()
            };
            drop(st);
            c.sync_explore_ui();
        }
    });
    app.on_explore_item_clicked({
        let c = Rc::clone(ctx);
        move |sidx, iidx| {
            let item = c
                .state
                .borrow()
                .explore_shelves
                .get(sidx.max(0) as usize)
                .and_then(|s| s.items.get(iidx.max(0) as usize))
                .cloned();
            match item {
                Some(ExploreShelfItem::Track { track }) => c.resolve_and_play_candidate(track),
                Some(ExploreShelfItem::Collection { collection }) => {
                    c.open_collection_detail(&collection.kind, &collection.id, &collection.title);
                }
                None => {}
            }
        }
    });
    app.on_explore_item_radio_clicked({
        let c = Rc::clone(ctx);
        move |sidx, iidx| {
            let item = c
                .state
                .borrow()
                .explore_shelves
                .get(sidx.max(0) as usize)
                .and_then(|s| s.items.get(iidx.max(0) as usize))
                .cloned();
            if let Some(ExploreShelfItem::Track { track }) = item {
                c.resolve_and_start_radio(track);
            }
        }
    });
    app.on_collection_back({
        let c = Rc::clone(ctx);
        move || {
            let back = c.state.borrow().collection_return_tab.clone();
            if let Some(ui) = c.ui() {
                ui.set_active_tab(SharedString::from(if back.is_empty() { "explore" } else { &back }));
            }
        }
    });
    app.on_collection_play_all({
        let c = Rc::clone(ctx);
        move |shuffle| {
            let mut tracks = c
                .state
                .borrow()
                .active_collection
                .as_ref()
                .map(|col| col.tracks.clone())
                .unwrap_or_default();
            if tracks.is_empty() {
                return;
            }
            if shuffle && tracks.len() > 1 {
                let mut seed = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_nanos() as u64)
                    .unwrap_or(0x517c_c1b7_2722_0a95);
                for i in (1..tracks.len()).rev() {
                    seed = seed
                        .wrapping_mul(6364136223846793005)
                        .wrapping_add(1442695040888963407);
                    let j = (seed as usize) % (i + 1);
                    tracks.swap(i, j);
                }
            }
            let seq = {
                let mut st = c.state.borrow_mut();
                st.collection_play_seq = st.collection_play_seq.wrapping_add(1);
                st.collection_play_seq
            };
            let first = tracks.remove(0);
            let rest: Vec<SearchCandidate> = tracks.into_iter().take(15).collect();
            c.set_status("Đang chuẩn bị phát bộ sưu tập...");
            let api = c.api.clone();
            c.rt.spawn(async move {
                match api.resolve_youtube(&first).await {
                    Ok(first_track) => {
                        let first_playable = PlayableTrack::from(first_track);
                        let _ = slint::invoke_from_event_loop(move || {
                            with_app(|ctx| {
                                if ctx.state.borrow().collection_play_seq != seq {
                                    return;
                                }
                                ctx.state
                                    .borrow_mut()
                                    .queue
                                    .play_now(first_playable.clone(), None);
                                ctx.start_playing_track(first_playable);
                            });
                        });
                        for cand in rest {
                            if let Ok(t) = api.resolve_youtube(&cand).await {
                                let playable = PlayableTrack::from(t);
                                let _ = slint::invoke_from_event_loop(move || {
                                    with_app(|ctx| {
                                        if ctx.state.borrow().collection_play_seq == seq {
                                            ctx.state.borrow_mut().queue.enqueue(playable);
                                            ctx.sync_all_models();
                                        }
                                    });
                                });
                            }
                        }
                    }
                    Err(err) => {
                        let _ = slint::invoke_from_event_loop(move || {
                            with_app(|ctx| {
                                ctx.set_status("");
                                ctx.set_error(err);
                            });
                        });
                    }
                }
            });
        }
    });
    app.on_collection_save({
        let c = Rc::clone(ctx);
        move || {
            let Some(col) = c.state.borrow().active_collection.clone() else { return };
            if let Some(ui) = c.ui() {
                ui.set_collection_saving(true);
            }
            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api.import_collection(&col.kind, &col.id, None).await;
                let pls_res = if res.is_ok() { api.fetch_playlists().await.ok() } else { None };
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        if let Some(ui) = ctx.ui() {
                            ui.set_collection_saving(false);
                        }
                        match res {
                            Ok(imported) => {
                                if let Some(pls) = pls_res {
                                    ctx.state.borrow_mut().playlists = pls;
                                }
                                ctx.set_status(format!(
                                    "Đã lưu '{}' ({} bài) vào Thư viện.",
                                    imported.playlist.name, imported.imported_count
                                ));
                                ctx.sync_all_models();
                            }
                            Err(err) => ctx.set_error(err),
                        }
                    });
                });
            });
        }
    });
    app.on_collection_track_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let cand = {
                let st = c.state.borrow();
                st.active_collection.as_ref().and_then(|col| {
                    let start =
                        paginate_bounds(col.tracks.len(), st.collection_page, TRACKS_PAGE_SIZE).2;
                    col.tracks.get(start + idx.max(0) as usize).cloned()
                })
            };
            if let Some(candidate) = cand {
                c.resolve_and_play_candidate(candidate);
            }
        }
    });
    app.on_collection_track_enqueue({
        let c = Rc::clone(ctx);
        move |idx| {
            let cand = {
                let st = c.state.borrow();
                st.active_collection.as_ref().and_then(|col| {
                    let start =
                        paginate_bounds(col.tracks.len(), st.collection_page, TRACKS_PAGE_SIZE).2;
                    col.tracks.get(start + idx.max(0) as usize).cloned()
                })
            };
            if let Some(candidate) = cand {
                c.resolve_and_enqueue_candidate(candidate);
            }
        }
    });
    app.on_collection_track_radio({
        let c = Rc::clone(ctx);
        move |idx| {
            let cand = {
                let st = c.state.borrow();
                st.active_collection.as_ref().and_then(|col| {
                    let start =
                        paginate_bounds(col.tracks.len(), st.collection_page, TRACKS_PAGE_SIZE).2;
                    col.tracks.get(start + idx.max(0) as usize).cloned()
                })
            };
            if let Some(candidate) = cand {
                c.resolve_and_start_radio(candidate);
            }
        }
    });

    // --- Search ---
    app.on_search_query_edited({
        let c = Rc::clone(ctx);
        move |text| {
            let q = text.trim().to_string();
            let Some(ui) = c.ui() else { return };
            if q.len() < 2 || q.starts_with("http://") || q.starts_with("https://") || c.state.borrow().offline_mode {
                ui.set_search_suggestions(ModelRc::default());
                return;
            }
            let (seq, source) = {
                let mut st = c.state.borrow_mut();
                st.search_suggest_seq = st.search_suggest_seq.wrapping_add(1);
                (st.search_suggest_seq, st.search_source.clone())
            };
            let api = c.api.clone();
            c.rt.spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(220)).await;
                let res = api.fetch_search_suggestions(&q, &source).await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        if ctx.state.borrow().search_suggest_seq != seq {
                            return;
                        }
                        if let (Some(ui), Ok(list)) = (ctx.ui(), res) {
                            let items: Vec<SharedString> = list
                                .into_iter()
                                .filter(|s| !s.contains('\u{FFFD}'))
                                .map(SharedString::from)
                                .collect();
                            ui.set_search_suggestions(ModelRc::new(VecModel::from(items)));
                        }
                    });
                });
            });
        }
    });
    app.on_search_source_changed({
        let c = Rc::clone(ctx);
        move |src| {
            let source = src.to_string();
            let has_prev = {
                let mut st = c.state.borrow_mut();
                st.search_source = source.clone();
                !st.last_searched_query.is_empty()
            };
            if let Some(ui) = c.ui() {
                ui.set_search_source(SharedString::from(source));
            }
            if has_prev {
                c.run_search();
            }
        }
    });
    app.on_search_filter_changed({
        let c = Rc::clone(ctx);
        move |ft| {
            let ftype = ft.to_string();
            let has_prev = {
                let mut st = c.state.borrow_mut();
                st.search_filter_type = ftype.clone();
                !st.last_searched_query.is_empty()
            };
            if let Some(ui) = c.ui() {
                ui.set_search_filter_type(SharedString::from(ftype));
            }
            if has_prev {
                c.run_search();
            }
        }
    });
    app.on_search_suggestion_clicked({
        let c = Rc::clone(ctx);
        move |sug| {
            if let Some(ui) = c.ui() {
                ui.set_search_query(sug);
            }
            c.run_search();
        }
    });
    app.on_remove_recent_search({
        let c = Rc::clone(ctx);
        move |query| {
            let target = query.trim().to_string();
            let updated = {
                let mut st = c.state.borrow_mut();
                st.preferences
                    .recent_searches
                    .retain(|item| !item.eq_ignore_ascii_case(&target));
                st.preferences.recent_searches.clone()
            };
            c.sync_preferences_ui();
            let api = c.api.clone();
            c.rt.spawn(async move {
                let _ = api
                    .update_preferences(json!({ "recentSearches": updated }))
                    .await;
            });
        }
    });
    app.on_clear_recent_searches({
        let c = Rc::clone(ctx);
        move || {
            c.state.borrow_mut().preferences.recent_searches.clear();
            c.sync_preferences_ui();
            let api = c.api.clone();
            c.rt.spawn(async move {
                let _ = api.update_preferences(json!({ "recentSearches": [] })).await;
            });
        }
    });
    app.on_search_submitted({
        let c = Rc::clone(ctx);
        move || c.run_search()
    });
    app.on_search_candidate_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let cand = {
                let st = c.state.borrow();
                let start =
                    paginate_bounds(st.search_candidates.len(), st.search_page, TRACKS_PAGE_SIZE).2;
                st.search_candidates.get(start + idx.max(0) as usize).cloned()
            };
            if let Some(candidate) = cand {
                c.resolve_and_play_candidate(candidate);
            }
        }
    });
    app.on_search_candidate_radio({
        let c = Rc::clone(ctx);
        move |idx| {
            let cand = {
                let st = c.state.borrow();
                let start =
                    paginate_bounds(st.search_candidates.len(), st.search_page, TRACKS_PAGE_SIZE).2;
                st.search_candidates.get(start + idx.max(0) as usize).cloned()
            };
            if let Some(candidate) = cand {
                c.resolve_and_start_radio(candidate);
            }
        }
    });
    app.on_search_candidate_enqueue({
        let c = Rc::clone(ctx);
        move |idx| {
            let cand = {
                let st = c.state.borrow();
                let start =
                    paginate_bounds(st.search_candidates.len(), st.search_page, TRACKS_PAGE_SIZE).2;
                st.search_candidates.get(start + idx.max(0) as usize).cloned()
            };
            if let Some(candidate) = cand {
                c.resolve_and_enqueue_candidate(candidate);
            }
        }
    });
    app.on_search_collection_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let col = c.state.borrow().search_collections.get(idx.max(0) as usize).cloned();
            if let Some(item) = col {
                c.open_collection_detail(&item.kind, &item.id, &item.title);
            }
        }
    });

    // --- Library & Playlist CRUD & Import ---
    app.on_play_track_in_section({
        let c = Rc::clone(ctx);
        move |section, idx| {
            let list = c.section_tracks(section.as_str());
            let global_idx = c.section_page_start(section.as_str()) + idx.max(0) as usize;
            let selected = c.state.borrow_mut().queue.play_from_list(&list, global_idx);
            if let Some(track) = selected {
                c.start_playing_track(track);
            }
        }
    });
    app.on_play_all_in_section({
        let c = Rc::clone(ctx);
        move |section| {
            let list = c.section_tracks(section.as_str());
            let selected = c.state.borrow_mut().queue.play_from_list(&list, 0);
            if let Some(track) = selected {
                c.start_playing_track(track);
            }
        }
    });
    app.on_toggle_like_in_section({
        let c = Rc::clone(ctx);
        move |section, idx| {
            let global_idx = c.section_page_start(section.as_str()) + idx.max(0) as usize;
            if let Some(track) = c.section_tracks(section.as_str()).get(global_idx).cloned() {
                c.toggle_like_track(track);
            }
        }
    });
    app.on_enqueue_track_in_section({
        let c = Rc::clone(ctx);
        move |section, idx| {
            let global_idx = c.section_page_start(section.as_str()) + idx.max(0) as usize;
            if let Some(track) = c.section_tracks(section.as_str()).get(global_idx).cloned() {
                let was_empty = c.state.borrow().queue.current_track.is_none();
                c.state.borrow_mut().queue.enqueue(track.clone());
                if was_empty {
                    c.start_playing_track(track);
                } else {
                    c.sync_all_models();
                    c.sync_now_playing_ui();
                }
            }
        }
    });
    app.on_download_track_in_section({
        let c = Rc::clone(ctx);
        move |section, idx| {
            let global_idx = c.section_page_start(section.as_str()) + idx.max(0) as usize;
            if let Some(track) = c.section_tracks(section.as_str()).get(global_idx).cloned() {
                c.start_offline_download(track);
            }
        }
    });
    app.on_open_playlist_picker_in_section({
        let c = Rc::clone(ctx);
        move |section, idx| {
            let global_idx = c.section_page_start(section.as_str()) + idx.max(0) as usize;
            let Some(track) = c.section_tracks(section.as_str()).get(global_idx).cloned() else {
                return;
            };
            if track.is_local() {
                return;
            }
            if let Some(ui) = c.ui() {
                ui.set_playlist_modal_mode(SharedString::from("pick"));
                ui.set_playlist_modal_target_title(SharedString::from(&track.title));
                ui.set_playlist_modal_open(true);
            }
            c.state.borrow_mut().playlist_picker_track = Some(track);
        }
    });
    app.on_radio_track_in_section({
        let c = Rc::clone(ctx);
        move |section, idx| {
            let global_idx = c.section_page_start(section.as_str()) + idx.max(0) as usize;
            if let Some(track) = c.section_tracks(section.as_str()).get(global_idx).cloned() {
                c.start_radio_for_track(track);
            }
        }
    });
    app.on_open_playlist({
        let c = Rc::clone(ctx);
        move |idx| {
            let Some(pl) = c.state.borrow().playlists.get(idx.max(0) as usize).cloned() else {
                return;
            };
            c.open_playlist_by_id(&pl);
        }
    });
    app.on_play_playlist_shuffled({
        let c = Rc::clone(ctx);
        move || {
            let mut list = c.state.borrow().active_playlist_tracks.clone();
            if list.is_empty() {
                return;
            }
            if list.len() > 1 {
                let mut seed = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_nanos() as u64)
                    .unwrap_or(0x517c_c1b7_2722_0a95);
                for i in (1..list.len()).rev() {
                    seed = seed
                        .wrapping_mul(6364136223846793005)
                        .wrapping_add(1442695040888963407);
                    let j = (seed as usize) % (i + 1);
                    list.swap(i, j);
                }
            }
            let selected = {
                let mut st = c.state.borrow_mut();
                st.queue.is_shuffled = true;
                st.queue.play_from_list(&list, 0)
            };
            if let Some(track) = selected {
                c.start_playing_track(track);
            }
        }
    });
    app.on_close_playlist_detail({
        let c = Rc::clone(ctx);
        move || {
            if let Some(ui) = c.ui() {
                ui.set_playlist_detail_open(false);
            }
        }
    });
    app.on_open_playlist_create({
        let c = Rc::clone(ctx);
        move || {
            if let Some(ui) = c.ui() {
                ui.set_playlist_modal_mode(SharedString::from("create"));
                ui.set_playlist_modal_name(SharedString::default());
                ui.set_playlist_modal_desc(SharedString::default());
                ui.set_playlist_modal_open(true);
            }
        }
    });
    app.on_open_playlist_edit({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            ui.set_playlist_modal_mode(SharedString::from("edit"));
            ui.set_playlist_modal_name(ui.get_active_playlist_name());
            ui.set_playlist_modal_desc(ui.get_active_playlist_desc());
            ui.set_playlist_modal_open(true);
        }
    });
    app.on_open_playlist_import({
        let c = Rc::clone(ctx);
        move || {
            if let Some(ui) = c.ui() {
                ui.set_playlist_modal_mode(SharedString::from("import"));
                ui.set_playlist_modal_url(SharedString::default());
                ui.set_playlist_modal_name(SharedString::default());
                ui.set_playlist_modal_open(true);
            }
        }
    });
    app.on_playlist_modal_create_submit({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            let name = ui.get_playlist_modal_name().to_string();
            let desc = ui.get_playlist_modal_desc().to_string();
            if name.trim().is_empty() {
                c.set_error("Vui lòng nhập tên playlist.");
                return;
            }
            ui.set_playlist_modal_busy(true);
            let api = c.api.clone();
            c.rt.spawn(async move {
                let d = (!desc.trim().is_empty()).then_some(desc.as_str());
                let res = api.create_playlist(&name, d).await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        let Some(ui) = ctx.ui() else { return };
                        ui.set_playlist_modal_busy(false);
                        match res {
                            Ok(pl) => {
                                ctx.state.borrow_mut().playlists.insert(0, pl);
                                ui.set_playlist_modal_open(false);
                                ctx.sync_all_models();
                                ctx.set_status("Đã tạo playlist mới.");
                            }
                            Err(err) => ctx.set_error(err),
                        }
                    });
                });
            });
        }
    });
    app.on_playlist_modal_edit_submit({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            let pid = c.state.borrow().active_playlist_id.clone();
            let name = ui.get_playlist_modal_name().to_string();
            let desc = ui.get_playlist_modal_desc().to_string();
            if pid.is_empty() || name.trim().is_empty() {
                c.set_error("Tên playlist không được để trống.");
                return;
            }
            ui.set_playlist_modal_busy(true);
            let api = c.api.clone();
            c.rt.spawn(async move {
                let d = (!desc.trim().is_empty()).then_some(desc.as_str());
                let res = api.update_playlist(&pid, &name, d).await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        let Some(ui) = ctx.ui() else { return };
                        ui.set_playlist_modal_busy(false);
                        match res {
                            Ok(updated) => {
                                if let Some(slot) = ctx
                                    .state
                                    .borrow_mut()
                                    .playlists
                                    .iter_mut()
                                    .find(|p| p.id == updated.id)
                                {
                                    slot.name = updated.name.clone();
                                    slot.description = updated.description.clone();
                                }
                                ui.set_active_playlist_name(SharedString::from(&updated.name));
                                ui.set_active_playlist_desc(SharedString::from(
                                    updated.description.as_deref().unwrap_or(""),
                                ));
                                ui.set_playlist_modal_open(false);
                                ctx.sync_all_models();
                            }
                            Err(err) => ctx.set_error(err),
                        }
                    });
                });
            });
        }
    });
    app.on_playlist_modal_import_submit({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            let url = ui.get_playlist_modal_url().to_string();
            let name = ui.get_playlist_modal_name().to_string();
            if url.trim().is_empty() {
                c.set_error("Vui lòng dán đường dẫn playlist YouTube.");
                return;
            }
            ui.set_playlist_modal_busy(true);
            let api = c.api.clone();
            c.rt.spawn(async move {
                let n = (!name.trim().is_empty()).then_some(name.as_str());
                let res = api.import_youtube_playlist(&url, n).await;
                let pls = if res.is_ok() { api.fetch_playlists().await.ok() } else { None };
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        let Some(ui) = ctx.ui() else { return };
                        ui.set_playlist_modal_busy(false);
                        match res {
                            Ok(imported) => {
                                if let Some(list) = pls {
                                    ctx.state.borrow_mut().playlists = list;
                                }
                                ui.set_playlist_modal_open(false);
                                ctx.set_status(format!(
                                    "Đã nhập '{}' ({} bài).",
                                    imported.playlist.name, imported.imported_count
                                ));
                                ctx.sync_all_models();
                            }
                            Err(err) => ctx.set_error(err),
                        }
                    });
                });
            });
        }
    });
    app.on_playlist_modal_pick({
        let c = Rc::clone(ctx);
        move |idx| {
            let (pl, track) = {
                let st = c.state.borrow();
                (
                    st.playlists.get(idx.max(0) as usize).cloned(),
                    st.playlist_picker_track.clone(),
                )
            };
            let (Some(playlist), Some(t)) = (pl, track) else { return };
            if let Some(ui) = c.ui() {
                ui.set_playlist_modal_open(false);
            }
            let api = c.api.clone();
            let pid = playlist.id.clone();
            let pname = playlist.name.clone();
            let tid = t.id.clone();
            c.rt.spawn(async move {
                let res = api.add_playlist_track(&pid, &tid).await;
                let pls = if res.is_ok() { api.fetch_playlists().await.ok() } else { None };
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| match res {
                        Ok(_) => {
                            if let Some(list) = pls {
                                ctx.state.borrow_mut().playlists = list;
                            }
                            ctx.set_status(format!("Đã thêm vào '{pname}'."));
                            ctx.sync_all_models();
                        }
                        Err(err) => ctx.set_error(err),
                    });
                });
            });
        }
    });
    app.on_delete_active_playlist({
        let c = Rc::clone(ctx);
        move || {
            let pid = c.state.borrow().active_playlist_id.clone();
            if pid.is_empty() {
                return;
            }
            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api.delete_playlist(&pid).await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| match res {
                        Ok(_) => {
                            let mut st = ctx.state.borrow_mut();
                            st.playlists.retain(|p| p.id != pid);
                            st.active_playlist_id.clear();
                            st.active_playlist_tracks.clear();
                            drop(st);
                            if let Some(ui) = ctx.ui() {
                                ui.set_playlist_detail_open(false);
                            }
                            ctx.set_status("Đã xóa playlist.");
                            ctx.sync_all_models();
                        }
                        Err(err) => ctx.set_error(err),
                    });
                });
            });
        }
    });
    app.on_remove_track_from_playlist({
        let c = Rc::clone(ctx);
        move |idx| {
            let global_idx = c.section_page_start("playlist") + idx.max(0) as usize;
            let (pid, tid) = {
                let st = c.state.borrow();
                (
                    st.active_playlist_id.clone(),
                    st.active_playlist_tracks
                        .get(global_idx)
                        .map(|t| t.id.clone()),
                )
            };
            let Some(track_id) = tid else { return };
            if pid.is_empty() {
                return;
            }
            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api.remove_playlist_track(&pid, &track_id).await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| match res {
                        Ok(detail) => {
                            let mut st = ctx.state.borrow_mut();
                            st.active_playlist_tracks = detail
                                .tracks
                                .into_iter()
                                .map(PlayableTrack::from)
                                .collect();
                            if let Some(pl) = st.playlists.iter_mut().find(|p| p.id == pid) {
                                pl.track_count = Some(detail.track_count);
                            }
                            drop(st);
                            ctx.sync_all_models();
                        }
                        Err(err) => ctx.set_error(err),
                    });
                });
            });
        }
    });

    // --- Offline & Local Library ---
    app.on_delete_offline_track({
        let c = Rc::clone(ctx);
        move |idx| {
            let global_idx = c.section_page_start("offline") + idx.max(0) as usize;
            let track_id = c
                .state
                .borrow()
                .offline_tracks
                .get(global_idx)
                .map(|t| t.id.clone());
            let Some(tid) = track_id else { return };
            let offline_path = offline_index_file_path(&c.data_dir);
            {
                let mut st = c.state.borrow_mut();
                delete_track_and_file(&mut st.offline_index, &tid);
                let _ = save_manifest(&offline_path, &st.offline_index);
                st.offline_tracks = st
                    .offline_index
                    .tracks
                    .iter()
                    .cloned()
                    .map(PlayableTrack::from)
                    .collect();
            }
            c.sync_now_playing_ui();
            c.sync_all_models();
        }
    });
    app.on_clear_offline_cache({
        let c = Rc::clone(ctx);
        move || {
            let cache_dir = offline_cache_dir_path(&c.data_dir);
            let index_path = offline_index_file_path(&c.data_dir);
            let mut st = c.state.borrow_mut();
            match clear_cache(&cache_dir, &mut st.offline_index) {
                Ok(freed) => {
                    let _ = save_manifest(&index_path, &st.offline_index);
                    st.offline_tracks.clear();
                    drop(st);
                    let _ = freed;
                    c.set_status("Đã xóa toàn bộ bài hát đã tải về.");
                    c.sync_now_playing_ui();
                    c.sync_all_models();
                }
                Err(err) => {
                    drop(st);
                    c.set_error(err);
                }
            }
        }
    });
    app.on_add_local_folder({
        let c = Rc::clone(ctx);
        move || {
            let Some(folder) = rfd::FileDialog::new()
                .set_title("Chọn thư mục nhạc trên máy")
                .pick_folder()
            else {
                return;
            };
            let normalized = normalize_folder_path(&folder);
            if let Some(ui) = c.ui() {
                ui.set_scanning_local(true);
            }
            let data_dir = c.data_dir.clone();
            c.rt.spawn_blocking(move || {
                let index_path = index_file_path(&data_dir);
                let covers_dir = covers_dir_path(&data_dir);
                let mut index = load_index(&index_path);
                add_folder_to_index(&mut index, &normalized);
                let res = scan_directory_into_index(&mut index, Path::new(&normalized), &covers_dir)
                    .and_then(|_| save_index(&index_path, &index).map(|_| index));
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        if let Some(ui) = ctx.ui() {
                            ui.set_scanning_local(false);
                        }
                        match res {
                            Ok(idx) => {
                                let mut st = ctx.state.borrow_mut();
                                st.local_tracks = idx
                                    .tracks
                                    .iter()
                                    .cloned()
                                    .map(PlayableTrack::from)
                                    .collect();
                                st.local_index = idx;
                                drop(st);
                                ctx.sync_all_models();
                            }
                            Err(err) => ctx.set_error(err),
                        }
                    });
                });
            });
        }
    });
    app.on_rescan_local_library({
        let c = Rc::clone(ctx);
        move || {
            if let Some(ui) = c.ui() {
                ui.set_scanning_local(true);
            }
            let data_dir = c.data_dir.clone();
            c.rt.spawn_blocking(move || {
                let index_path = index_file_path(&data_dir);
                let covers_dir = covers_dir_path(&data_dir);
                let mut index = load_index(&index_path);
                let res = rescan_all_folders(&mut index, &covers_dir)
                    .and_then(|_| save_index(&index_path, &index).map(|_| index));
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        if let Some(ui) = ctx.ui() {
                            ui.set_scanning_local(false);
                        }
                        match res {
                            Ok(idx) => {
                                let mut st = ctx.state.borrow_mut();
                                st.local_tracks = idx
                                    .tracks
                                    .iter()
                                    .cloned()
                                    .map(PlayableTrack::from)
                                    .collect();
                                st.local_index = idx;
                                drop(st);
                                ctx.sync_all_models();
                            }
                            Err(err) => ctx.set_error(err),
                        }
                    });
                });
            });
        }
    });
    app.on_remove_local_folder({
        let c = Rc::clone(ctx);
        move |idx| {
            let folder = c
                .state
                .borrow()
                .local_index
                .folders
                .get(idx.max(0) as usize)
                .cloned();
            let Some(folder_path) = folder else { return };
            let index_path = index_file_path(&c.data_dir);
            let covers_dir = covers_dir_path(&c.data_dir);
            {
                let mut st = c.state.borrow_mut();
                remove_folder_from_index(&mut st.local_index, &folder_path, &covers_dir);
                let _ = save_index(&index_path, &st.local_index);
                st.local_tracks = st
                    .local_index
                    .tracks
                    .iter()
                    .cloned()
                    .map(PlayableTrack::from)
                    .collect();
            }
            c.sync_all_models();
        }
    });

    // --- Transport, Queue, Radio, Feedback ---
    app.on_toggle_play_pause({
        let c = Rc::clone(ctx);
        move || c.toggle_play_pause()
    });
    app.on_next_track({
        let c = Rc::clone(ctx);
        move || c.play_next()
    });
    app.on_prev_track({
        let c = Rc::clone(ctx);
        move || c.play_prev()
    });
    app.on_toggle_shuffle({
        let c = Rc::clone(ctx);
        move || {
            c.state.borrow_mut().queue.toggle_shuffle();
            c.sync_all_models();
            c.sync_now_playing_ui();
        }
    });
    app.on_cycle_repeat({
        let c = Rc::clone(ctx);
        move || {
            c.state.borrow_mut().queue.cycle_repeat();
            c.sync_now_playing_ui();
        }
    });
    app.on_toggle_autoplay({
        let c = Rc::clone(ctx);
        move || {
            let next = {
                let mut st = c.state.borrow_mut();
                let next = !st.queue.autoplay_enabled;
                st.queue.autoplay_enabled = next;
                st.config.autoplay_enabled = next;
                next
            };
            c.persist_config();
            c.sync_now_playing_ui();
            if next {
                c.maybe_refill_autoplay();
            }
        }
    });
    app.on_toggle_current_like({
        let c = Rc::clone(ctx);
        move || {
            let curr = c.state.borrow().queue.current_track.clone();
            if let Some(track) = curr {
                c.toggle_like_track(track);
            }
        }
    });
    app.on_download_current_track({
        let c = Rc::clone(ctx);
        move || {
            let curr = c.state.borrow().queue.current_track.clone();
            if let Some(track) = curr {
                c.start_offline_download(track);
            }
        }
    });
    app.on_open_playlist_picker_current({
        let c = Rc::clone(ctx);
        move || {
            let Some(track) = c.state.borrow().queue.current_track.clone() else { return };
            if track.is_local() {
                return;
            }
            if let Some(ui) = c.ui() {
                ui.set_playlist_modal_mode(SharedString::from("pick"));
                ui.set_playlist_modal_target_title(SharedString::from(&track.title));
                ui.set_playlist_modal_open(true);
            }
            c.state.borrow_mut().playlist_picker_track = Some(track);
        }
    });
    app.on_start_radio_current({
        let c = Rc::clone(ctx);
        move || {
            let curr = c.state.borrow().queue.current_track.clone();
            if let Some(track) = curr {
                c.start_radio_for_track(track);
            }
        }
    });
    app.on_dislike_current({
        let c = Rc::clone(ctx);
        move || {
            let curr = c.state.borrow().queue.current_track.clone();
            if let Some(track) = curr {
                c.dislike_track(track);
            }
        }
    });
    app.on_seek_requested({
        let c = Rc::clone(ctx);
        move |ratio| {
            let dur = c.state.borrow().current_duration_sec;
            if dur > 0.0 {
                let target = (ratio.clamp(0.0, 1.0) as f64) * dur;
                c.audio.seek(target);
            }
        }
    });
    app.on_volume_changed({
        let c = Rc::clone(ctx);
        move |vol| {
            let clamped = vol.clamp(0.0, 1.0);
            {
                let mut st = c.state.borrow_mut();
                st.config.volume = clamped;
                if clamped > 0.0 {
                    st.is_muted = false;
                }
            }
            c.apply_effective_volume();
            c.persist_config();
            c.sync_now_playing_ui();
        }
    });
    app.on_mute_toggled({
        let c = Rc::clone(ctx);
        move || {
            {
                let mut st = c.state.borrow_mut();
                st.is_muted = !st.is_muted;
            }
            c.apply_effective_volume();
            c.sync_now_playing_ui();
        }
    });
    app.on_sleep_timer_set_minutes({
        let c = Rc::clone(ctx);
        move |mins| {
            let requested = mins.max(0) as u32;
            let applied = {
                let mut st = c.state.borrow_mut();
                let res = st
                    .sleep_timer
                    .set_countdown_minutes(requested, std::time::Instant::now());
                st.sleep_fade_gain = 1.0;
                res
            };
            if let Some(ui) = c.ui() {
                ui.set_sleep_timer_open(false);
            }
            c.apply_effective_volume();
            c.sync_sleep_timer_ui();
            if let Some(m) = applied {
                c.set_status(format!("Đã đặt hẹn giờ ngủ: {m} phút"));
            }
        }
    });
    app.on_sleep_timer_extend({
        let c = Rc::clone(ctx);
        move |mins| {
            let add = mins.max(0) as u32;
            let extended = {
                let mut st = c.state.borrow_mut();
                let ok = st
                    .sleep_timer
                    .extend_minutes(add, std::time::Instant::now());
                if ok {
                    st.sleep_fade_gain = 1.0;
                }
                ok
            };
            if extended {
                c.apply_effective_volume();
                c.sync_sleep_timer_ui();
                c.set_status(format!("Đã cộng thêm {add} phút"));
            }
        }
    });
    app.on_sleep_timer_set_end_of_track({
        let c = Rc::clone(ctx);
        move || {
            let has_track = {
                let mut st = c.state.borrow_mut();
                if st.queue.current_track.is_none() {
                    false
                } else {
                    st.sleep_timer.set_end_of_track();
                    st.sleep_fade_gain = 1.0;
                    true
                }
            };
            if has_track {
                if let Some(ui) = c.ui() {
                    ui.set_sleep_timer_open(false);
                }
                c.apply_effective_volume();
                c.sync_sleep_timer_ui();
                c.set_status("Nhạc sẽ dừng sau khi hết bài hiện tại");
            }
        }
    });
    app.on_sleep_timer_cancel({
        let c = Rc::clone(ctx);
        move || {
            {
                let mut st = c.state.borrow_mut();
                st.sleep_timer.cancel();
                st.sleep_fade_gain = 1.0;
            }
            c.apply_effective_volume();
            c.sync_sleep_timer_ui();
            c.set_status("Đã tắt hẹn giờ ngủ");
        }
    });
    app.on_discovery_mode_changed({
        let c = Rc::clone(ctx);
        move |mode| {
            let m = mode.to_string();
            {
                let mut st = c.state.borrow_mut();
                st.queue.discovery_mode = m.clone();
                st.preferences.discovery_mode = m.clone();
                st.queue.clear_autoplay_suggestions();
            }
            c.sync_preferences_ui();
            c.sync_queue_ui();
            let api = c.api.clone();
            c.rt.spawn(async move {
                let _ = api.update_preferences(json!({ "discoveryMode": m })).await;
            });
            c.maybe_refill_autoplay();
        }
    });
    app.on_clear_radio_seed({
        let c = Rc::clone(ctx);
        move || {
            {
                let mut st = c.state.borrow_mut();
                st.queue.clear_radio_seed();
                st.queue.clear_autoplay_suggestions();
            }
            c.sync_queue_ui();
            c.sync_now_playing_ui();
            c.maybe_refill_autoplay();
        }
    });
    app.on_queue_item_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let selected = c
                .state
                .borrow_mut()
                .queue
                .play_queue_index(idx.max(0) as usize);
            if let Some(track) = selected {
                c.start_playing_track(track);
            }
        }
    });
    app.on_queue_item_removed({
        let c = Rc::clone(ctx);
        move |idx| {
            c.state.borrow_mut().queue.remove_from_queue(idx.max(0) as usize);
            c.sync_queue_ui();
            c.sync_now_playing_ui();
        }
    });
    app.on_queue_move_up({
        let c = Rc::clone(ctx);
        move |idx| {
            let i = idx.max(0) as usize;
            if i > 1 && c.state.borrow_mut().queue.reorder_queue(i, i - 1) {
                c.sync_queue_ui();
            }
        }
    });
    app.on_queue_move_down({
        let c = Rc::clone(ctx);
        move |idx| {
            let i = idx.max(0) as usize;
            if c.state.borrow_mut().queue.reorder_queue(i, i + 1) {
                c.sync_queue_ui();
            }
        }
    });
    app.on_queue_clear_upcoming({
        let c = Rc::clone(ctx);
        move || {
            c.state.borrow_mut().queue.clear_upcoming();
            c.sync_queue_ui();
            c.sync_now_playing_ui();
        }
    });
    app.on_queue_refresh_autoplay({
        let c = Rc::clone(ctx);
        move || {
            c.state.borrow_mut().queue.clear_autoplay_suggestions();
            c.sync_queue_ui();
            c.maybe_refill_autoplay();
        }
    });
    app.on_queue_item_radio({
        let c = Rc::clone(ctx);
        move |idx| {
            let track = c.state.borrow().queue.queue.get(idx.max(0) as usize).cloned();
            if let Some(track) = track {
                c.start_radio_for_track(track);
            }
        }
    });
    app.on_queue_item_dislike({
        let c = Rc::clone(ctx);
        move |idx| {
            let i = idx.max(0) as usize;
            let track = c.state.borrow_mut().queue.remove_from_queue(i);
            if let Some(track) = track {
                c.dislike_track(track);
                c.sync_queue_ui();
                c.maybe_refill_autoplay();
            }
        }
    });
    app.on_queue_item_download({
        let c = Rc::clone(ctx);
        move |idx| {
            let track = c.state.borrow().queue.queue.get(idx.max(0) as usize).cloned();
            if let Some(track) = track {
                c.start_offline_download(track);
            }
        }
    });

    // --- Dock Lyrics Modal & Full-Screen Now Playing ---
    app.on_lyrics_drawer_toggled({
        let c = Rc::clone(ctx);
        move |open| {
            if !open {
                return;
            }
            let (curr, has_data, elapsed) = {
                let st = c.state.borrow();
                (
                    st.queue.current_track.clone(),
                    st.lyrics_data.is_some()
                        && st
                            .queue
                            .current_track
                            .as_ref()
                            .map(|t| t.id == st.lyrics_track_id)
                            .unwrap_or(false),
                    st.current_elapsed_sec,
                )
            };
            let Some(track) = curr else { return };
            if track.is_local() {
                if let Some(ui) = c.ui() {
                    ui.set_lyrics_open(false);
                }
                return;
            }
            c.load_lyrics_for_track(&track.id, &track.title, &track.artist, false);
            if has_data {
                c.update_active_lyric_highlight(elapsed);
                let active_idx = c.state.borrow().active_lyric_index;
                if active_idx >= 0 {
                    if let Some(ui) = c.ui() {
                        ui.invoke_scroll_to_active_lyric(active_idx as i32);
                    }
                }
            }
        }
    });
    app.on_open_now_playing({
        let c = Rc::clone(ctx);
        move |panel| {
            let Some(ui) = c.ui() else { return };
            let curr = c.state.borrow().queue.current_track.clone();
            let Some(track) = curr else { return };
            let effective_panel = if track.is_local() && panel.as_str() == "lyrics" {
                "queue"
            } else {
                panel.as_str()
            };
            ui.set_lyrics_open(false);
            ui.set_queue_open(false);
            ui.set_np_active_panel(SharedString::from(effective_panel));
            ui.set_waveform_bars(build_waveform_model(&track.id));
            ui.set_now_playing_open(true);
            c.maybe_request_hero_artwork(track.artwork_key());
            if !track.is_local() && effective_panel == "lyrics" {
                c.load_lyrics_for_track(&track.id, &track.title, &track.artist, false);
                let (has_data, elapsed) = {
                    let st = c.state.borrow();
                    (st.lyrics_data.is_some() && st.lyrics_track_id == track.id, st.current_elapsed_sec)
                };
                if has_data {
                    c.update_active_lyric_highlight(elapsed);
                    let active_idx = c.state.borrow().active_lyric_index;
                    if active_idx >= 0 {
                        ui.invoke_scroll_to_active_lyric(active_idx as i32);
                    }
                }
            }
        }
    });
    app.on_np_panel_selected({
        let c = Rc::clone(ctx);
        move |panel| {
            if panel.as_str() == "lyrics" {
                let curr = c.state.borrow().queue.current_track.clone();
                if let Some(track) = curr.filter(|t| !t.is_local()) {
                    c.load_lyrics_for_track(&track.id, &track.title, &track.artist, false);
                    let (has_data, elapsed) = {
                        let st = c.state.borrow();
                        (st.lyrics_data.is_some() && st.lyrics_track_id == track.id, st.current_elapsed_sec)
                    };
                    if has_data {
                        c.update_active_lyric_highlight(elapsed);
                        let active_idx = c.state.borrow().active_lyric_index;
                        if active_idx >= 0 {
                            if let Some(ui) = c.ui() {
                                ui.invoke_scroll_to_active_lyric(active_idx as i32);
                            }
                        }
                    }
                }
            }
        }
    });
    app.on_refresh_lyrics({
        let c = Rc::clone(ctx);
        move || {
            let curr = c.state.borrow().queue.current_track.clone();
            if let Some(track) = curr.filter(|t| !t.is_local()) {
                c.load_lyrics_for_track(&track.id, &track.title, &track.artist, true);
            }
        }
    });
    app.on_lyric_line_clicked({
        let c = Rc::clone(ctx);
        move |idx| {
            let target = {
                let st = c.state.borrow();
                let line = st.lyrics_lines.get(idx.max(0) as usize);
                let data = st.lyrics_data.as_ref();
                match (line, data) {
                    (Some(l), Some(d)) => Some(lyric_time_to_playback_time(
                        l.time_sec,
                        &d.non_music_segments,
                        d.offset_sec,
                    )),
                    _ => None,
                }
            };
            if let Some(sec) = target {
                c.audio.seek(sec);
            }
        }
    });
    app.on_sync_lyric_line({
        let c = Rc::clone(ctx);
        move |idx| {
            let (tid, next_offset, elapsed) = {
                let mut st = c.state.borrow_mut();
                let elapsed = st.current_elapsed_sec;
                let Some(line_time_sec) = st
                    .lyrics_lines
                    .get(idx.max(0) as usize)
                    .map(|l| l.time_sec)
                else {
                    return;
                };
                let Some(d) = st.lyrics_data.as_mut() else { return };
                let next = compute_sync_offset_for_line(
                    elapsed,
                    line_time_sec,
                    &d.non_music_segments,
                );
                d.offset_sec = next;
                (d.track_id.clone(), next, elapsed)
            };
            if let Some(ui) = c.ui() {
                ui.set_lyrics_offset_text(SharedString::from(format_offset_label(next_offset)));
            }
            c.update_active_lyric_highlight(elapsed);
            let fresh_active_idx = c.state.borrow().active_lyric_index;
            if fresh_active_idx >= 0 {
                if let Some(ui) = c.ui() {
                    ui.invoke_scroll_to_active_lyric(fresh_active_idx as i32);
                }
            }
            let api = c.api.clone();
            c.rt.spawn(async move {
                let _ = api.update_lyrics_offset(&tid, next_offset).await;
            });
        }
    });
    app.on_adjust_lyrics_offset({
        let c = Rc::clone(ctx);
        move |delta| {
            let (tid, next_offset) = {
                let mut st = c.state.borrow_mut();
                let Some(d) = st.lyrics_data.as_mut() else { return };
                let next = clamp_offset_sec(d.offset_sec + delta as f64);
                d.offset_sec = next;
                (d.track_id.clone(), next)
            };
            if let Some(ui) = c.ui() {
                ui.set_lyrics_offset_text(SharedString::from(format_offset_label(next_offset)));
            }
            let elapsed = c.state.borrow().current_elapsed_sec;
            c.update_active_lyric_highlight(elapsed);
            let api = c.api.clone();
            c.rt.spawn(async move {
                let _ = api.update_lyrics_offset(&tid, next_offset).await;
            });
        }
    });
    app.on_reset_lyrics_offset({
        let c = Rc::clone(ctx);
        move || {
            let tid = {
                let mut st = c.state.borrow_mut();
                let Some(d) = st.lyrics_data.as_mut() else { return };
                d.offset_sec = 0.0;
                d.track_id.clone()
            };
            if let Some(ui) = c.ui() {
                ui.set_lyrics_offset_text(SharedString::from("0.0s"));
            }
            let elapsed = c.state.borrow().current_elapsed_sec;
            c.update_active_lyric_highlight(elapsed);
            let api = c.api.clone();
            c.rt.spawn(async move {
                let _ = api.update_lyrics_offset(&tid, 0.0).await;
            });
        }
    });
    app.on_lyrics_search_submitted({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            let query = ui.get_lyrics_search_query().to_string();
            let tid = c
                .state
                .borrow()
                .queue
                .current_track
                .as_ref()
                .filter(|t| !t.is_local())
                .map(|t| t.id.clone());
            let Some(track_id) = tid else { return };
            if query.trim().is_empty() {
                return;
            }
            ui.set_lyrics_searching(true);
            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api.search_lyrics(&track_id, &query).await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        let Some(ui) = ctx.ui() else { return };
                        ui.set_lyrics_searching(false);
                        match res {
                            Ok(cands) => {
                                let ui_cands: Vec<UiLyricCandidate> = cands
                                    .iter()
                                    .map(|c| UiLyricCandidate {
                                        id: c.id as i32,
                                        track_name: SharedString::from(&c.track_name),
                                        artist_name: SharedString::from(&c.artist_name),
                                        album_name: SharedString::from(c.album_name.as_deref().unwrap_or("")),
                                        duration_text: SharedString::from(format_duration_sec(c.duration_sec.max(0.0) as u64)),
                                        status: SharedString::from(&c.status),
                                    })
                                    .collect();
                                ctx.state.borrow_mut().lyric_candidates = cands;
                                ui.set_lyric_candidates(ModelRc::new(VecModel::from(ui_cands)));
                            }
                            Err(err) => ctx.set_error(err),
                        }
                    });
                });
            });
        }
    });
    app.on_lyric_candidate_selected({
        let c = Rc::clone(ctx);
        move |idx| {
            let (tid, cand) = {
                let st = c.state.borrow();
                (
                    st.queue.current_track.as_ref().map(|t| t.id.clone()),
                    st.lyric_candidates.get(idx.max(0) as usize).cloned(),
                )
            };
            let (Some(track_id), Some(c_item)) = (tid, cand) else { return };
            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api
                    .select_lyrics(
                        &track_id,
                        &c_item.status,
                        c_item.synced_lyrics.as_deref(),
                        c_item.plain_lyrics.as_deref(),
                    )
                    .await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| match res {
                        Ok(lyr) => {
                            if let Some(ui) = ctx.ui() {
                                ui.set_lyrics_search_open(false);
                                ui.set_lyrics_search_query(SharedString::default());
                            }
                            ctx.apply_lyrics(lyr);
                        }
                        Err(err) => ctx.set_error(err),
                    });
                });
            });
        }
    });

    // --- Onboarding / Edit Taste Wizard ---
    app.on_open_edit_taste({
        let c = Rc::clone(ctx);
        move || c.open_onboarding(true)
    });
    app.on_onboarding_region_changed({
        let c = Rc::clone(ctx);
        move |reg| {
            let r = reg.to_string();
            c.state.borrow_mut().onboarding_region = r.clone();
            c.sync_onboarding_ui();
            c.fetch_onboarding_suggestions(&r, &[]);
        }
    });
    app.on_onboarding_toggle_genre({
        let c = Rc::clone(ctx);
        move |params| {
            let p = params.to_string();
            let mut st = c.state.borrow_mut();
            if let Some(pos) = st.onboarding_selected_genres.iter().position(|g| g.params == p) {
                st.onboarding_selected_genres.remove(pos);
            } else if st.onboarding_selected_genres.len() < MAX_TASTE_GENRES {
                if let Some(item) = st.onboarding_genres.iter().find(|g| g.params == p).cloned() {
                    st.onboarding_selected_genres.push(TasteGenre {
                        id: item.id,
                        title: item.title,
                        params: item.params,
                    });
                }
            }
            drop(st);
            c.sync_onboarding_ui();
        }
    });
    app.on_onboarding_next_step({
        let c = Rc::clone(ctx);
        move || {
            let (region, params) = {
                let st = c.state.borrow();
                (
                    st.onboarding_region.clone(),
                    st.onboarding_selected_genres
                        .iter()
                        .take(2)
                        .map(|g| g.params.clone())
                        .collect::<Vec<_>>(),
                )
            };
            if let Some(ui) = c.ui() {
                ui.set_onboarding_step(2);
            }
            c.fetch_onboarding_suggestions(&region, &params);
        }
    });
    app.on_onboarding_prev_step({
        let c = Rc::clone(ctx);
        move || {
            if let Some(ui) = c.ui() {
                ui.set_onboarding_step(1);
            }
        }
    });
    app.on_onboarding_artist_search({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            let q = ui.get_onboarding_artist_query().to_string();
            if q.trim().is_empty() {
                return;
            }
            let region = c.state.borrow().onboarding_region.clone();
            ui.set_onboarding_busy(true);
            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api.search_onboarding_artists(&q, &region).await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        if let Some(ui) = ctx.ui() {
                            ui.set_onboarding_busy(false);
                        }
                        if let Ok(data) = res {
                            ctx.state.borrow_mut().onboarding_artists = data.artists;
                            ctx.sync_onboarding_ui();
                        }
                    });
                });
            });
        }
    });
    app.on_onboarding_toggle_artist({
        let c = Rc::clone(ctx);
        move |artist_id| {
            let id = artist_id.to_string();
            let mut st = c.state.borrow_mut();
            if let Some(pos) = st.onboarding_selected_artists.iter().position(|a| a.id == id) {
                st.onboarding_selected_artists.remove(pos);
            } else if st.onboarding_selected_artists.len() < MAX_TASTE_ARTISTS {
                if let Some(cand) = st.onboarding_artists.iter().find(|a| a.id == id).cloned() {
                    st.onboarding_selected_artists.push(TasteArtist {
                        id: cand.id,
                        name: cand.name,
                        thumbnail_url: cand.thumbnail_url,
                    });
                }
            }
            drop(st);
            c.sync_onboarding_ui();
        }
    });
    app.on_onboarding_skip({
        let c = Rc::clone(ctx);
        move || {
            if let Some(ui) = c.ui() {
                ui.set_onboarding_busy(true);
            }
            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api.skip_onboarding().await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        if let Some(ui) = ctx.ui() {
                            ui.set_onboarding_busy(false);
                            ui.set_onboarding_open(false);
                        }
                        if let Ok(prefs) = res {
                            ctx.state.borrow_mut().preferences = prefs;
                        }
                        ctx.sync_preferences_ui();
                        ctx.load_remote_data(true);
                    });
                });
            });
        }
    });
    app.on_onboarding_complete({
        let c = Rc::clone(ctx);
        move || {
            let (region, artists, genres) = {
                let st = c.state.borrow();
                (
                    st.onboarding_region.clone(),
                    st.onboarding_selected_artists.clone(),
                    st.onboarding_selected_genres.clone(),
                )
            };
            if artists.is_empty() && genres.is_empty() {
                c.set_error("Vui lòng chọn ít nhất 1 nghệ sĩ hoặc 1 thể loại.");
                return;
            }
            if let Some(ui) = c.ui() {
                ui.set_onboarding_busy(true);
            }
            let api = c.api.clone();
            c.rt.spawn(async move {
                let res = api.complete_onboarding(&region, &artists, &genres).await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        if let Some(ui) = ctx.ui() {
                            ui.set_onboarding_busy(false);
                        }
                        match res {
                            Ok(prefs) => {
                                {
                                    let mut st = ctx.state.borrow_mut();
                                    st.preferences = prefs;
                                    st.explore_cache.clear();
                                    st.explore_mood_cache.clear();
                                }
                                if let Some(ui) = ctx.ui() {
                                    ui.set_onboarding_open(false);
                                    ui.set_skipped_banner_dismissed(false);
                                }
                                ctx.set_status(format!(
                                    "Đã cập nhật gu âm nhạc ({}).",
                                    region_label(&region)
                                ));
                                ctx.sync_preferences_ui();
                                ctx.load_remote_data(true);
                            }
                            Err(err) => ctx.set_error(err),
                        }
                    });
                });
            });
        }
    });

    // --- Native Auto-Updater (Stage 3) ---
    app.on_check_for_updates({
        let c = Rc::clone(ctx);
        move || {
            let Some(ui) = c.ui() else { return };
            ui.set_update_status(SharedString::from("checking"));
            ui.set_update_message(SharedString::default());
            let http = c.api.http();
            c.rt.spawn(async move {
                let res = updater::check_for_update(&http).await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        let Some(ui) = ctx.ui() else { return };
                        match res {
                            Ok(Some(upd)) => {
                                ui.set_update_status(SharedString::from("available"));
                                ui.set_update_latest_version(SharedString::from(&upd.version));
                                let msg = if upd.release_notes.is_empty() {
                                    format!("Đã có phiên bản mới v{}.", upd.version)
                                } else {
                                    let snippet: String = upd.release_notes.chars().take(240).collect();
                                    format!("Có bản mới v{}: {snippet}", upd.version)
                                };
                                ui.set_update_message(SharedString::from(msg));
                                ctx.state.borrow_mut().available_update = Some(upd);
                            }
                            Ok(None) => {
                                ui.set_update_status(SharedString::from("up_to_date"));
                                ui.set_update_message(SharedString::from(
                                    "Bạn đang dùng phiên bản mới nhất.",
                                ));
                            }
                            Err(err) => {
                                ui.set_update_status(SharedString::from("error"));
                                ui.set_update_message(SharedString::from(err));
                            }
                        }
                    });
                });
            });
        }
    });
    app.on_download_update({
        let c = Rc::clone(ctx);
        move || {
            let Some(upd) = c.state.borrow().available_update.clone() else { return };
            if let Some(ui) = c.ui() {
                ui.set_update_status(SharedString::from("downloading"));
                ui.set_update_progress(0);
            }
            let http = c.api.http();
            let dir = c.data_dir.clone();
            c.rt.spawn(async move {
                let res = updater::download_update(&http, &dir, &upd, |pct| {
                    let _ = slint::invoke_from_event_loop(move || {
                        with_app(|ctx| {
                            if let Some(ui) = ctx.ui() {
                                ui.set_update_progress(pct as i32);
                            }
                        });
                    });
                })
                .await;
                let _ = slint::invoke_from_event_loop(move || {
                    with_app(|ctx| {
                        let Some(ui) = ctx.ui() else { return };
                        match res {
                            Ok(path) => {
                                ctx.state.borrow_mut().downloaded_update_path = Some(path);
                                ui.set_update_status(SharedString::from("ready"));
                                ui.set_update_message(SharedString::from(
                                    "Tải xong! Bấm 'Cài đặt & khởi động lại' để áp dụng bản cập nhật.",
                                ));
                            }
                            Err(err) => {
                                ui.set_update_status(SharedString::from("error"));
                                ui.set_update_message(SharedString::from(err));
                            }
                        }
                    });
                });
            });
        }
    });
    app.on_install_update({
        let c = Rc::clone(ctx);
        move || {
            let Some(path) = c.state.borrow().downloaded_update_path.clone() else { return };
            match updater::launch_windows_self_replace(&c.data_dir, &path) {
                Ok(()) => c.shutdown(),
                Err(err) => {
                    if let Some(ui) = c.ui() {
                        ui.set_update_status(SharedString::from("error"));
                        ui.set_update_message(SharedString::from(err));
                    }
                }
            }
        }
    });
}

fn select_backend() {
    if std::env::var_os("SLINT_BACKEND").is_some() {
        return;
    }
    let _ = slint::BackendSelector::new()
        .backend_name("winit".into())
        .renderer_name("software".into())
        .select();
}

fn install_panic_logger(data_dir: PathBuf) {
    std::panic::set_hook(Box::new(move |info| {
        let _ = std::fs::create_dir_all(&data_dir);
        let log_path = data_dir.join("crash.log");
        let ts = utils::now_iso_timestamp();
        let line = format!("[{ts}] PANIC: {info}\n");
        use std::io::Write;
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
        {
            let _ = file.write_all(line.as_bytes());
        }
        eprintln!("{line}");
    }));
}

fn main() -> Result<(), slint::PlatformError> {
    let data_dir = app_data_dir();
    install_panic_logger(data_dir.clone());

    let Some(_instance_guard) = single_instance::acquire(&data_dir, || {
        let _ = slint::invoke_from_event_loop(|| {
            with_app(|ctx| ctx.show_window());
        });
    }) else {
        return Ok(());
    };

    select_backend();

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .expect("Failed to create Tokio runtime");

    let cfg = load_config(&data_dir);
    let initial_volume = cfg.volume;
    let initial_autoplay = cfg.autoplay_enabled;
    let initial_email = cfg.last_email.clone();
    let initial_api_url = cfg.api_base_url.clone();
    let has_saved_token = cfg.auth_token.as_deref().map(|s| !s.is_empty()).unwrap_or(false);

    let api = ApiClient::new(
        cfg.api_base_url.clone(),
        cfg.auth_token.clone(),
        cfg.stream_token.clone(),
    );
    let artwork = ArtworkLoader::new(&data_dir);

    let audio = AudioEngine::spawn(
        runtime.handle().clone(),
        initial_volume,
        Arc::new(|event| {
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| ctx.handle_audio_event(event));
            });
        }),
    );

    let tray = TrayController::new(|action| {
        let _ = slint::invoke_from_event_loop(move || {
            with_app(|ctx| match action {
                TrayAction::Show => ctx.show_window(),
                TrayAction::TogglePlay => ctx.toggle_play_pause(),
                TrayAction::Next => ctx.play_next(),
                TrayAction::Prev => ctx.play_prev(),
                TrayAction::Quit => ctx.shutdown(),
            });
        });
    })
    .ok();

    let app = AppWindow::new()?;
    app.set_api_url(SharedString::from(&initial_api_url));
    app.set_settings_api_url(SharedString::from(initial_api_url));
    app.set_login_email(SharedString::from(initial_email));
    app.set_volume(initial_volume);
    app.set_autoplay_enabled(initial_autoplay);
    app.set_app_version(SharedString::from(updater::CURRENT_VERSION));
    app.set_home_greeting(SharedString::from(home_greeting()));

    let mut queue = QueueState::default();
    queue.autoplay_enabled = initial_autoplay;

    let ctx = Rc::new(AppContext {
        window: app.as_weak(),
        rt: runtime.handle().clone(),
        data_dir,
        api,
        audio,
        artwork,
        tray,
        media: RefCell::new(None),
        sleep_tick_timer: Timer::default(),
        cache_relay_notify: Arc::new(tokio::sync::Notify::new()),
        cache_relay_started: Arc::new(AtomicBool::new(false)),
        offline_flag: Arc::new(AtomicBool::new(false)),
        state: RefCell::new(AppData {
            config: cfg,
            offline_mode: false,
            authenticated: false,
            preferences: UserPreferences::default(),
            onboarding_checked: false,
            onboarding_region: "VN".to_string(),
            onboarding_genres: Vec::new(),
            onboarding_selected_genres: Vec::new(),
            onboarding_artists: Vec::new(),
            onboarding_selected_artists: Vec::new(),
            quick_picks: Vec::new(),
            home_primary: Vec::new(),
            home_community: Vec::new(),
            home_albums: Vec::new(),
            home_extra_shelves: Vec::new(),
            home_moods: Vec::new(),
            explore_cache: HashMap::new(),
            explore_mood_cache: HashMap::new(),
            explore_moods: Vec::new(),
            filtered_moods: Vec::new(),
            selected_mood_params: String::new(),
            explore_shelves: Vec::new(),
            collection_return_tab: "explore".to_string(),
            active_collection: None,
            collection_play_seq: 0,
            search_candidates: Vec::new(),
            search_collections: Vec::new(),
            search_source: "ytmusic".to_string(),
            search_filter_type: "song".to_string(),
            search_suggest_seq: 0,
            last_searched_query: String::new(),
            liked_tracks: Vec::new(),
            history_tracks: Vec::new(),
            playlists: Vec::new(),
            active_playlist_id: String::new(),
            active_playlist_tracks: Vec::new(),
            playlist_picker_track: None,
            offline_index: OfflineCacheIndex::default(),
            offline_tracks: Vec::new(),
            active_downloads: HashMap::new(),
            local_index: LocalLibraryIndex::default(),
            local_tracks: Vec::new(),
            likes_page: 1,
            history_page: 1,
            playlists_page: 1,
            playlist_detail_page: 1,
            offline_page: 1,
            local_page: 1,
            search_page: 1,
            collection_page: 1,
            queue,
            sleep_timer: SleepTimerState::default(),
            sleep_fade_gain: 1.0,
            is_playing: false,
            is_buffering: false,
            is_muted: false,
            current_duration_sec: 0.0,
            current_elapsed_sec: 0.0,
            active_play_seq: 0,
            recorded_history_seq: None,
            cache_triggered_ids: HashSet::new(),
            prefetched_track_ids: HashSet::new(),
            autoplay_in_flight: false,
            requested_artwork: HashSet::new(),
            hero_artwork_source: String::new(),
            last_elapsed_u64: u64::MAX,
            last_duration_u64: u64::MAX,
            eq_step: 0,
            lyrics_track_id: String::new(),
            lyrics_data: None,
            lyrics_lines: Vec::new(),
            active_lyric_index: -1,
            lyric_candidates: Vec::new(),
            available_update: None,
            downloaded_update_path: None,
        }),
    });

    APP_CTX.with(|slot| {
        *slot.borrow_mut() = Some(Rc::clone(&ctx));
    });

    wire_callbacks(&app, &ctx);
    ctx.load_disk_libraries();
    app.show()?;

    // Initialize Windows SMTC after the window is shown so its HWND is valid.
    let handle = app.window().window_handle();
    let media = MediaController::try_new(&handle, |action| {
        let _ = slint::invoke_from_event_loop(move || {
            with_app(|ctx| match action {
                MediaAction::Play => ctx.audio.resume(),
                MediaAction::Pause => ctx.audio.pause(),
                MediaAction::Toggle => ctx.toggle_play_pause(),
                MediaAction::Next => ctx.play_next(),
                MediaAction::Previous => ctx.play_prev(),
                MediaAction::Stop => ctx.audio.stop(),
            });
        });
    });
    *ctx.media.borrow_mut() = media;

    if has_saved_token {
        app.set_auth_busy(true);
        let api_clone = ctx.api.clone();
        ctx.rt.spawn(async move {
            let res = api_clone.fetch_me().await;
            let _ = slint::invoke_from_event_loop(move || {
                with_app(|ctx| {
                    let Some(ui) = ctx.ui() else { return };
                    ui.set_auth_busy(false);
                    match res {
                        Ok(auth) => {
                            {
                                let mut st = ctx.state.borrow_mut();
                                if let Some(t) = auth.token.clone() {
                                    st.config.auth_token = Some(t);
                                }
                                if let Some(s) = auth.stream_token.clone() {
                                    st.config.stream_token = Some(s);
                                }
                                st.authenticated = true;
                            }
                            ctx.persist_config();
                            ui.set_authenticated(true);
                            ui.set_user_display_name(SharedString::from(&auth.user.display_name));
                            ui.set_user_email(SharedString::from(&auth.user.email));
                            ui.set_user_initial(SharedString::from(user_initial_for(&auth.user.display_name)));
                            ctx.load_remote_data(false);
                        }
                        Err(err) => {
                            #[cfg(debug_assertions)]
                            eprintln!("[auth] restore session failed: {err}");
                            #[cfg(not(debug_assertions))]
                            let _ = err;
                            ctx.set_error("Không thể khôi phục phiên đăng nhập. Vui lòng đăng nhập lại.");
                        }
                    }
                });
            });
        });
    }

    slint::run_event_loop_until_quit()?;

    APP_CTX.with(|slot| {
        *slot.borrow_mut() = None;
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_track(id: &str) -> PlayableTrack {
        PlayableTrack {
            id: id.to_string(),
            source_type: "youtube".to_string(),
            source_id: Some(id.to_string()),
            title: format!("Song {id}"),
            artist: "Artist".to_string(),
            duration_sec: 180,
            thumbnail_url: None,
            local_path: None,
            cover_path: None,
            is_cached: false,
            mime_type: None,
        }
    }

    #[test]
    fn refcell_queue_borrow_is_released_before_nested_borrow() {
        let cell = RefCell::new(QueueState::default());
        let list = vec![sample_track("t1"), sample_track("t2")];

        // Mirrors the fixed callback pattern: bind Option before `if let`.
        let selected = cell.borrow_mut().play_from_list(&list, 0);
        if let Some(track) = selected {
            assert_eq!(track.id, "t1");
            // Nested borrow_mut inside `if let` body must not panic.
            let next_sel = cell.borrow_mut().play_queue_index(1);
            assert_eq!(next_sel.unwrap().id, "t2");
        }
    }

    #[test]
    fn format_remaining_sec_works() {
        assert_eq!(format_remaining_sec(0, 0), "-0:00");
        assert_eq!(format_remaining_sec(122, 216), "-1:34");
        assert_eq!(format_remaining_sec(216, 216), "-0:00");
        assert_eq!(format_remaining_sec(250, 216), "-0:00");
        assert_eq!(format_remaining_sec(0, 188), "-3:08");
    }

    #[test]
    fn sanitize_shelf_subtitle_hides_taste_match_copy() {
        assert_eq!(
            sanitize_shelf_subtitle(Some("Bài chưa nghe hợp gu với \"Nơi Này Có Anh\"")),
            ""
        );
        assert_eq!(
            sanitize_shelf_subtitle(Some("Cùng gu với Sơn Tùng M-TP")),
            ""
        );
        assert_eq!(
            sanitize_shelf_subtitle(Some("  Quen thuộc · Hợp gu với Vũ.  ")),
            ""
        );
        assert_eq!(
            sanitize_shelf_subtitle(Some("  Được nghe nhiều trong 30 ngày qua  ")),
            "Được nghe nhiều trong 30 ngày qua"
        );
        assert_eq!(sanitize_shelf_subtitle(None), "");
    }

    #[test]
    fn paginate_bounds_clamps_and_slices_correctly() {
        assert_eq!(paginate_bounds(0, 1, 20), (1, 1, 0, 0));
        assert_eq!(paginate_bounds(0, 5, 20), (1, 1, 0, 0));
        assert_eq!(paginate_bounds(45, 0, 20), (1, 3, 0, 20));
        assert_eq!(paginate_bounds(45, 2, 20), (2, 3, 20, 40));
        assert_eq!(paginate_bounds(45, 9, 20), (3, 3, 40, 45));
        assert_eq!(paginate_bounds(12, 1, 12), (1, 1, 0, 12));
        assert_eq!(paginate_bounds(13, 2, 12), (2, 2, 12, 13));
        assert_eq!(paginate_bounds(5, 1, 0), (1, 5, 0, 1));
    }
}

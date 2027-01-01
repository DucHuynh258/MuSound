use crate::utils::fnv1a_128_hex;
use image::imageops::FilterType;
use slint::{Rgba8Pixel, SharedPixelBuffer};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::sync::Semaphore;

const MAX_MEMORY_ENTRIES: usize = 140;
const THUMB_SIZE: u32 = 180;
const HERO_SIZE: u32 = 512;
const MAX_CONCURRENT_FETCHES: usize = 6;
const GOOGLE_TARGET_SIZE: u32 = 512;
const GOOGLE_HERO_TARGET_SIZE: u32 = 800;

#[derive(Debug, Clone)]
pub struct DecodedArtwork {
    pub pixels: SharedPixelBuffer<Rgba8Pixel>,
    pub ambient_palette: [(u8, u8, u8); 3],
}

struct LruCache {
    map: HashMap<String, DecodedArtwork>,
    order: VecDeque<String>,
}

impl LruCache {
    fn new() -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
        }
    }

    fn get(&mut self, key: &str) -> Option<DecodedArtwork> {
        let val = self.map.get(key)?.clone();
        self.touch(key);
        Some(val)
    }

    fn insert(&mut self, key: String, val: DecodedArtwork) {
        if self.map.contains_key(&key) {
            self.map.insert(key.clone(), val);
            self.touch(&key);
            return;
        }
        while self.map.len() >= MAX_MEMORY_ENTRIES {
            if let Some(oldest) = self.order.pop_front() {
                self.map.remove(&oldest);
            } else {
                break;
            }
        }
        self.order.push_back(key.clone());
        self.map.insert(key, val);
    }

    fn touch(&mut self, key: &str) {
        if let Some(pos) = self.order.iter().position(|k| k == key) {
            self.order.remove(pos);
        }
        self.order.push_back(key.to_string());
    }
}

#[derive(Clone)]
pub struct ArtworkLoader {
    http: reqwest::Client,
    cache_dir: PathBuf,
    lru: Arc<Mutex<LruCache>>,
    in_flight: Arc<Mutex<HashSet<String>>>,
    semaphore: Arc<Semaphore>,
}

impl ArtworkLoader {
    pub fn new(app_data_dir: &Path) -> Self {
        let cache_dir = app_data_dir.join("artwork-cache");
        let _ = fs::create_dir_all(&cache_dir);
        let http = reqwest::Client::builder()
            .pool_max_idle_per_host(4)
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .expect("Failed to initialize artwork HTTP client");

        Self {
            http,
            cache_dir,
            lru: Arc::new(Mutex::new(LruCache::new())),
            in_flight: Arc::new(Mutex::new(HashSet::new())),
            semaphore: Arc::new(Semaphore::new(MAX_CONCURRENT_FETCHES)),
        }
    }

    pub fn get_cached(&self, source: &str) -> Option<DecodedArtwork> {
        self.lru.lock().ok()?.get(source)
    }

    pub fn request<F>(&self, rt: &tokio::runtime::Handle, source: String, on_done: F)
    where
        F: FnOnce(String, Option<DecodedArtwork>) + Send + 'static,
    {
        if source.trim().is_empty() {
            return;
        }
        if let Some(hit) = self.get_cached(&source) {
            on_done(source, Some(hit));
            return;
        }
        {
            let Ok(mut pending) = self.in_flight.lock() else {
                on_done(source, None);
                return;
            };
            if !pending.insert(source.clone()) {
                return;
            }
        }

        let loader = self.clone();
        rt.spawn(async move {
            let _permit = loader.semaphore.acquire().await.ok();
            let decoded = loader.load_or_fetch(&source).await;
            if let Ok(mut pending) = loader.in_flight.lock() {
                pending.remove(&source);
            }
            if let Some(art) = decoded.as_ref() {
                if let Ok(mut lru) = loader.lru.lock() {
                    lru.insert(source.clone(), art.clone());
                }
            }
            on_done(source, decoded);
        });
    }

    /// Fetches and decodes a single high-resolution hero image for the fullscreen player.
    /// Does not touch the thumbnail LRU or disk cache.
    pub fn request_hero<F>(&self, rt: &tokio::runtime::Handle, source: String, on_done: F)
    where
        F: FnOnce(String, Option<DecodedArtwork>) + Send + 'static,
    {
        if source.trim().is_empty() {
            on_done(source, None);
            return;
        }
        let loader = self.clone();
        rt.spawn(async move {
            let _permit = loader.semaphore.acquire().await.ok();
            let decoded = loader.fetch_decoded(&source, HERO_SIZE, true).await;
            on_done(source, decoded);
        });
    }

    fn disk_cache_path(&self, source: &str) -> PathBuf {
        self.cache_dir
            .join(format!("{}.rgba", fnv1a_128_hex(source)))
    }

    async fn load_or_fetch(&self, source: &str) -> Option<DecodedArtwork> {
        let disk_path = self.disk_cache_path(source);
        let expected_bytes = (THUMB_SIZE * THUMB_SIZE * 4) as usize;
        if let Ok(bytes) = fs::read(&disk_path) {
            if bytes.len() == expected_bytes {
                let ambient_palette = sample_ambient_palette(&bytes);
                let pixels =
                    SharedPixelBuffer::<Rgba8Pixel>::clone_from_slice(&bytes, THUMB_SIZE, THUMB_SIZE);
                return Some(DecodedArtwork {
                    pixels,
                    ambient_palette,
                });
            }
        }

        let decoded_art = self.fetch_decoded(source, THUMB_SIZE, false).await?;
        let _ = fs::write(&disk_path, decoded_art.pixels.as_bytes());
        Some(decoded_art)
    }

    async fn fetch_decoded(
        &self,
        source: &str,
        target_size: u32,
        hero: bool,
    ) -> Option<DecodedArtwork> {
        if source.starts_with("http://") || source.starts_with("https://") {
            let candidates = if hero {
                artwork_hero_fetch_candidates(source)
            } else {
                artwork_fetch_candidates(source)
            };
            for (idx, candidate) in candidates.iter().enumerate() {
                let Ok(resp) = self.http.get(candidate).send().await else {
                    continue;
                };
                if !resp.status().is_success() {
                    continue;
                }
                let Ok(raw_bytes) = resp.bytes().await else {
                    continue;
                };
                let is_last = idx + 1 == candidates.len();
                let reject_placeholder = !is_last && is_youtube_thumb_url(candidate);
                let parsed = tokio::task::spawn_blocking(move || {
                    decode_and_resize(&raw_bytes, target_size, reject_placeholder)
                })
                .await
                .ok()
                .flatten();
                if let Some(art) = parsed {
                    return Some(art);
                }
            }
            None
        } else {
            let raw_bytes = fs::read(source).ok()?;
            tokio::task::spawn_blocking(move || decode_and_resize(&raw_bytes, target_size, false))
                .await
                .ok()
                .flatten()
        }
    }
}

fn extract_host(url: &str) -> Option<String> {
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host_port = authority.rsplit('@').next()?;
    let host = host_port.split(':').next()?;
    (!host.is_empty()).then(|| host.to_ascii_lowercase())
}

fn host_matches(host: &str, domains: &[&str]) -> bool {
    domains.iter().any(|&d| {
        host == d || (host.len() > d.len() && host.ends_with(d) && host.as_bytes()[host.len() - d.len() - 1] == b'.')
    })
}

fn is_google_thumb_host(host: &str) -> bool {
    host_matches(
        host,
        &[
            "lh3.googleusercontent.com",
            "yt3.ggpht.com",
            "yt3.googleusercontent.com",
        ],
    )
}

fn is_youtube_thumb_host(host: &str) -> bool {
    host_matches(
        host,
        &["i.ytimg.com", "i9.ytimg.com", "img.youtube.com"],
    )
}

fn is_youtube_thumb_url(url: &str) -> bool {
    extract_host(url)
        .map(|h| is_youtube_thumb_host(&h))
        .unwrap_or(false)
}

fn push_unique(list: &mut Vec<String>, candidate: String) {
    if !candidate.is_empty() && !list.contains(&candidate) {
        list.push(candidate);
    }
}

fn find_google_wh_span(url: &str) -> Option<(usize, usize, u32)> {
    let mut offset = 0;
    while let Some(rel) = url[offset..].find("=w") {
        let start = offset + rel;
        let after_w = &url[start + 2..];
        let w_len = after_w.bytes().take_while(|b| b.is_ascii_digit()).count();
        if w_len > 0 && after_w[w_len..].starts_with("-h") {
            let after_h = &after_w[w_len + 2..];
            let h_len = after_h.bytes().take_while(|b| b.is_ascii_digit()).count();
            if h_len > 0 {
                let width = after_w[..w_len].parse::<u32>().ok()?;
                let tail_start = start + 2 + w_len + 2 + h_len;
                let extra = url[tail_start..]
                    .find('&')
                    .unwrap_or(url.len() - tail_start);
                return Some((start, tail_start + extra, width));
            }
        }
        offset = start + 2;
    }
    None
}

fn find_google_s_span(url: &str) -> Option<(usize, usize, u32)> {
    let mut offset = 0;
    while let Some(rel) = url[offset..].find("=s") {
        let start = offset + rel;
        let after_s = &url[start + 2..];
        let s_len = after_s.bytes().take_while(|b| b.is_ascii_digit()).count();
        if s_len > 0 {
            let size = after_s[..s_len].parse::<u32>().ok()?;
            let tail_start = start + 2 + s_len;
            let extra = url[tail_start..]
                .find('&')
                .unwrap_or(url.len() - tail_start);
            return Some((start, tail_start + extra, size));
        }
        offset = start + 2;
    }
    None
}

fn extract_youtube_thumb_info(url: &str) -> Option<(&str, &str)> {
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))?;
    let path_start = rest.find('/')?;
    let after_host = &rest[path_start..];
    let path = after_host.split(['?', '#']).next()?;
    let after_vi = path
        .strip_prefix("/vi_webp/")
        .or_else(|| path.strip_prefix("/vi/"))
        .or_else(|| {
            path.find("/vi_webp/")
                .map(|i| &path[i + 9..])
                .or_else(|| path.find("/vi/").map(|i| &path[i + 4..]))
        })?;
    let (video_id, file_name) = after_vi.split_once('/')?;
    let valid_id = video_id.len() >= 6
        && video_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if !valid_id || file_name.is_empty() {
        return None;
    }
    Some((video_id, file_name.split('/').next().unwrap_or(file_name)))
}

/// Returns artwork fetch URLs prioritized from higher resolution down to the original source.
pub fn artwork_fetch_candidates(source: &str) -> Vec<String> {
    build_artwork_candidates(source, GOOGLE_TARGET_SIZE, false)
}

/// Returns high-resolution artwork fetch URLs for the fullscreen player hero cover.
pub fn artwork_hero_fetch_candidates(source: &str) -> Vec<String> {
    build_artwork_candidates(source, GOOGLE_HERO_TARGET_SIZE, true)
}

fn build_artwork_candidates(source: &str, google_target_size: u32, high_res: bool) -> Vec<String> {
    let original = source.trim();
    if original.is_empty() {
        return Vec::new();
    }
    if !(original.starts_with("http://") || original.starts_with("https://")) {
        return vec![source.to_string()];
    }

    let mut candidates = Vec::new();
    if let Some(host) = extract_host(original) {
        if is_google_thumb_host(&host) {
            if let Some((start, end, current_width)) = find_google_wh_span(original) {
                if current_width < google_target_size {
                    let upgraded = format!(
                        "{}=w{google_target_size}-h{google_target_size}-l90-rj{}",
                        &original[..start],
                        &original[end..]
                    );
                    push_unique(&mut candidates, upgraded);
                }
            } else if let Some((start, end, current_size)) = find_google_s_span(original) {
                if current_size < google_target_size {
                    let upgraded = format!(
                        "{}=s{google_target_size}{}",
                        &original[..start],
                        &original[end..]
                    );
                    push_unique(&mut candidates, upgraded);
                }
            }
        } else if is_youtube_thumb_host(&host) {
            if let Some((video_id, file_name)) = extract_youtube_thumb_info(original) {
                let lower = file_name.to_ascii_lowercase();
                if high_res {
                    push_unique(
                        &mut candidates,
                        format!("https://i.ytimg.com/vi/{video_id}/maxresdefault.jpg"),
                    );
                    push_unique(
                        &mut candidates,
                        format!("https://i.ytimg.com/vi/{video_id}/sddefault.jpg"),
                    );
                    push_unique(
                        &mut candidates,
                        format!("https://i.ytimg.com/vi/{video_id}/hq720.jpg"),
                    );
                    push_unique(
                        &mut candidates,
                        format!("https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"),
                    );
                } else if lower.starts_with("default.") || lower.starts_with("mqdefault.") {
                    push_unique(
                        &mut candidates,
                        format!("https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"),
                    );
                }
            }
        }
    }

    push_unique(&mut candidates, original.to_string());
    candidates
}

fn decode_and_resize(
    raw: &[u8],
    target_size: u32,
    reject_placeholder: bool,
) -> Option<DecodedArtwork> {
    let img = image::load_from_memory(raw).ok()?;
    if reject_placeholder && img.width() > 0 && img.width() <= 120 && img.height() > 0 && img.height() <= 90 {
        return None;
    }
    let resized = img.resize_to_fill(target_size, target_size, FilterType::CatmullRom);
    let rgba = resized.to_rgba8().into_raw();
    let ambient_palette = sample_ambient_palette(&rgba);
    let pixels =
        SharedPixelBuffer::<Rgba8Pixel>::clone_from_slice(&rgba, target_size, target_size);
    Some(DecodedArtwork {
        pixels,
        ambient_palette,
    })
}

fn sample_band_rgb(band: &[u8], scale: f32, min_c: u8, max_c: u8, fallback: (u8, u8, u8)) -> (u8, u8, u8) {
    let mut r_sum = 0.0f64;
    let mut g_sum = 0.0f64;
    let mut b_sum = 0.0f64;
    let mut weight_sum = 0.0f64;

    for px in band.chunks_exact(4).step_by(6) {
        let (r, g, b, a) = (px[0], px[1], px[2], px[3]);
        if a < 128 {
            continue;
        }
        let max_v = r.max(g).max(b) as f64;
        let min_v = r.min(g).min(b) as f64;
        let sat = max_v - min_v;
        let w = 1.0 + (sat / 18.0);
        r_sum += r as f64 * w;
        g_sum += g as f64 * w;
        b_sum += b as f64 * w;
        weight_sum += w;
    }

    if weight_sum <= 0.0 {
        return fallback;
    }

    let r = (r_sum / weight_sum) as f32;
    let g = (g_sum / weight_sum) as f32;
    let b = (b_sum / weight_sum) as f32;
    let luma = 0.299 * r + 0.587 * g + 0.114 * b;
    let boost = |c: f32| {
        let sat_boosted = (luma + (c - luma) * 1.35).clamp(0.0, 255.0);
        (sat_boosted * scale).round().clamp(min_c as f32, max_c as f32) as u8
    };
    (boost(r), boost(g), boost(b))
}

/// Samples a smooth 3-stop contrast-safe darkened ambient gradient palette (top, mid, bottom).
pub fn sample_ambient_palette(rgba: &[u8]) -> [(u8, u8, u8); 3] {
    let total_pixels = rgba.len() / 4;
    if total_pixels < 3 {
        return derive_ambient_palette("default");
    }
    let band_bytes = (total_pixels / 3) * 4;
    let top = &rgba[..band_bytes];
    let mid = &rgba[band_bytes..(band_bytes * 2)];
    let bot = &rgba[(band_bytes * 2)..];
    [
        sample_band_rgb(top, 0.44, 16, 118, (56, 26, 40)),
        sample_band_rgb(mid, 0.34, 14, 92, (36, 22, 30)),
        sample_band_rgb(bot, 0.22, 10, 58, (18, 18, 22)),
    ]
}

/// Deterministic fallback 3-stop ambient gradient palette matching a track id seed.
pub fn derive_ambient_palette(seed: &str) -> [(u8, u8, u8); 3] {
    let (r, g, b) = derive_ambient_rgb(seed);
    let step = |v: u8, mul: f32, min_c: u8, max_c: u8| {
        (v as f32 * mul).round().clamp(min_c as f32, max_c as f32) as u8
    };
    [
        (step(r, 1.0, 16, 118), step(g, 1.0, 16, 118), step(b, 1.0, 16, 118)),
        (step(r, 0.70, 14, 92), step(g, 0.72, 14, 92), step(b, 0.78, 14, 92)),
        (step(r, 0.40, 10, 58), step(g, 0.44, 10, 58), step(b, 0.50, 10, 58)),
    ]
}

/// Samples a pleasant darkened ambient RGB color from decoded RGBA artwork pixels.
pub fn sample_ambient_rgb(rgba: &[u8]) -> (u8, u8, u8) {
    let mut r_sum = 0u64;
    let mut g_sum = 0u64;
    let mut b_sum = 0u64;
    let mut weight_sum = 0u64;

    for px in rgba.chunks_exact(4).step_by(12) {
        let (r, g, b, a) = (px[0], px[1], px[2], px[3]);
        if a < 128 {
            continue;
        }
        let max_c = r.max(g).max(b) as u64;
        let min_c = r.min(g).min(b) as u64;
        let sat = max_c.saturating_sub(min_c);
        // Weight vibrant mid-tone pixels higher so ambient tint isn't muddy grey.
        let w = 1 + (sat / 16);
        r_sum += r as u64 * w;
        g_sum += g as u64 * w;
        b_sum += b as u64 * w;
        weight_sum += w;
    }

    if weight_sum == 0 {
        return (56, 26, 40);
    }

    let scale = |sum: u64| ((sum / weight_sum) as f32 * 0.42).clamp(18.0, 128.0) as u8;
    (scale(r_sum), scale(g_sum), scale(b_sum))
}

/// Deterministic fallback ambient RGB palette matching `apps/web/src/lib/artworkColor.ts`.
pub fn derive_ambient_rgb(seed: &str) -> (u8, u8, u8) {
    let mut hash: u32 = 2_166_136_261;
    for byte in seed.bytes() {
        hash ^= byte as u32;
        hash = hash.wrapping_mul(16_777_619);
    }
    let hue = (hash % 360) as f32;
    let sat = (52 + ((hash >> 8) % 15)) as f32 / 100.0;
    let light = (24 + ((hash >> 16) % 8)) as f32 / 100.0;

    let c = (1.0 - (2.0 * light - 1.0).abs()) * sat;
    let x = c * (1.0 - ((hue / 60.0) % 2.0 - 1.0).abs());
    let m = light - c / 2.0;
    let (rp, gp, bp) = match (hue / 60.0) as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    (
        ((rp + m) * 255.0).round().clamp(0.0, 255.0) as u8,
        ((gp + m) * 255.0).round().clamp(0.0, 255.0) as u8,
        ((bp + m) * 255.0).round().clamp(0.0, 255.0) as u8,
    )
}

/// Generates a deterministic organic waveform matching `apps/web/src/lib/waveform.ts`.
pub fn generate_track_waveform(track_id: &str, bar_count: usize) -> Vec<f32> {
    if bar_count == 0 {
        return Vec::new();
    }
    let mut hash: u32 = 0x811c_9dc5;
    for byte in track_id.bytes() {
        hash ^= byte as u32;
        hash = hash.wrapping_mul(0x0100_0193);
    }
    let mut state = hash;
    let mut next_rand = || -> f32 {
        state = state.wrapping_add(0x6d2b_79f5);
        let mut t = (state ^ (state >> 15)).wrapping_mul(1 | state);
        t = (t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t))) ^ t;
        ((t ^ (t >> 14)) as f64 / 4_294_967_296.0) as f32
    };

    if bar_count == 1 {
        return vec![(0.55 + next_rand() * 0.25).clamp(0.18, 1.0)];
    }

    let tau = std::f32::consts::TAU;
    let pi = std::f32::consts::PI;
    let phase1 = next_rand() * tau;
    let phase2 = next_rand() * tau;
    let phase3 = next_rand() * tau;
    let freq1 = 2.0 + next_rand() * 1.8;
    let freq2 = 4.5 + next_rand() * 3.5;
    let freq3 = 9.0 + next_rand() * 6.0;
    let target_floor = 0.18 + next_rand() * 0.04;
    let target_peak = 0.90 + next_rand() * 0.10;

    let mut raw = Vec::with_capacity(bar_count);
    for i in 0..bar_count {
        let pos = i as f32 / (bar_count - 1) as f32;
        let edge_fade = 0.58 + 0.42 * (pos * pi).sin();
        let h1 = 0.5 + 0.5 * (pos * pi * freq1 + phase1).sin();
        let h2 = 0.5 + 0.5 * (pos * pi * freq2 + phase2).sin();
        let h3 = 0.5 + 0.5 * (pos * pi * freq3 + phase3).sin();
        let jitter = next_rand();
        raw.push((h1 * 0.38 + h2 * 0.24 + h3 * 0.14 + jitter * 0.24) * edge_fade);
    }

    let mut smoothed = Vec::with_capacity(bar_count);
    let mut min_v = f32::INFINITY;
    let mut max_v = f32::NEG_INFINITY;
    for i in 0..bar_count {
        let curr = raw[i];
        let val = if i == 0 {
            curr * 0.75 + raw[1] * 0.25
        } else if i == bar_count - 1 {
            curr * 0.75 + raw[bar_count - 2] * 0.25
        } else {
            raw[i - 1] * 0.2 + curr * 0.6 + raw[i + 1] * 0.2
        };
        min_v = min_v.min(val);
        max_v = max_v.max(val);
        smoothed.push(val);
    }

    let span = max_v - min_v;
    if span <= 0.0 {
        return vec![0.6; bar_count];
    }
    smoothed
        .into_iter()
        .map(|v| (target_floor + ((v - min_v) / span) * (target_peak - target_floor)).clamp(0.18, 1.0))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lru_evicts_oldest_entry_when_capacity_exceeded() {
        let mut cache = LruCache::new();
        let art = DecodedArtwork {
            pixels: SharedPixelBuffer::<Rgba8Pixel>::new(1, 1),
            ambient_palette: [(20, 20, 20), (16, 16, 16), (12, 12, 12)],
        };
        for i in 0..=MAX_MEMORY_ENTRIES {
            cache.insert(format!("k{i}"), art.clone());
        }
        assert!(cache.get("k0").is_none());
        assert!(cache.get(&format!("k{MAX_MEMORY_ENTRIES}")).is_some());
    }

    #[test]
    fn generates_deterministic_waveform_and_ambient_rgb() {
        let w1 = generate_track_waveform("track-abc", 48);
        let w2 = generate_track_waveform("track-abc", 48);
        let w3 = generate_track_waveform("track-xyz", 48);
        assert_eq!(w1.len(), 48);
        assert_eq!(w1, w2);
        assert_ne!(w1, w3);
        assert!(w1.iter().all(|&a| (0.18..=1.0).contains(&a)));

        let red_pixels = vec![240, 20, 40, 255].repeat(32);
        let (r, g, b) = sample_ambient_rgb(&red_pixels);
        assert!(r > g && r > b);
        assert_eq!(derive_ambient_rgb("same"), derive_ambient_rgb("same"));
    }

    #[test]
    fn samples_smooth_three_stop_ambient_palette() {
        let mut rgba = Vec::with_capacity((THUMB_SIZE * THUMB_SIZE * 4) as usize);
        for y in 0..THUMB_SIZE {
            for _x in 0..THUMB_SIZE {
                let px = if y < THUMB_SIZE / 3 {
                    [235, 45, 75, 255]
                } else if y < (THUMB_SIZE * 2) / 3 {
                    [110, 80, 190, 255]
                } else {
                    [25, 160, 130, 255]
                };
                rgba.extend_from_slice(&px);
            }
        }
        let palette = sample_ambient_palette(&rgba);
        for &(r, g, b) in &palette {
            assert!((10..=118).contains(&r), "r={r} out of range");
            assert!((10..=118).contains(&g), "g={g} out of range");
            assert!((10..=118).contains(&b), "b={b} out of range");
        }
        // Top band is red-dominant, bottom band is green/teal-dominant
        assert!(palette[0].0 > palette[0].1 && palette[0].0 > palette[0].2);
        assert!(palette[2].1 > palette[2].0);

        let derived = derive_ambient_palette("track-seed-1");
        assert_eq!(derived, derive_ambient_palette("track-seed-1"));
        assert!(derived[0] != derived[2]);
    }

    #[test]
    fn builds_upgraded_artwork_fetch_candidates_with_original_fallback() {
        let g_wh = "https://lh3.googleusercontent.com/abc123=w120-h120-l90-rj";
        assert_eq!(
            artwork_fetch_candidates(g_wh),
            vec![
                "https://lh3.googleusercontent.com/abc123=w512-h512-l90-rj",
                g_wh,
            ]
        );

        let g_s = "https://yt3.ggpht.com/avatar=s120";
        assert_eq!(
            artwork_fetch_candidates(g_s),
            vec!["https://yt3.ggpht.com/avatar=s512", g_s]
        );

        let g_large = "https://lh3.googleusercontent.com/abc123=w600-h600-l90-rj";
        assert_eq!(artwork_fetch_candidates(g_large), vec![g_large]);

        let yt_mq = "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg";
        assert_eq!(
            artwork_fetch_candidates(yt_mq),
            vec!["https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", yt_mq]
        );

        let yt_webp = "https://i.ytimg.com/vi_webp/dQw4w9WgXcQ/default.webp";
        assert_eq!(
            artwork_fetch_candidates(yt_webp),
            vec!["https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", yt_webp]
        );

        let local = r"C:\Music\cover.jpg";
        assert_eq!(artwork_fetch_candidates(local), vec![local]);
    }

    #[test]
    fn builds_high_res_hero_artwork_candidates_with_fallbacks() {
        let g_wh = "https://lh3.googleusercontent.com/abc123=w120-h120-l90-rj";
        assert_eq!(
            artwork_hero_fetch_candidates(g_wh),
            vec![
                "https://lh3.googleusercontent.com/abc123=w800-h800-l90-rj",
                g_wh,
            ]
        );

        let g_s = "https://yt3.ggpht.com/avatar=s120";
        assert_eq!(
            artwork_hero_fetch_candidates(g_s),
            vec!["https://yt3.ggpht.com/avatar=s800", g_s]
        );

        let yt_hq = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";
        assert_eq!(
            artwork_hero_fetch_candidates(yt_hq),
            vec![
                "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
                "https://i.ytimg.com/vi/dQw4w9WgXcQ/sddefault.jpg",
                "https://i.ytimg.com/vi/dQw4w9WgXcQ/hq720.jpg",
                yt_hq,
            ]
        );

        let local = r"C:\Music\cover.jpg";
        assert_eq!(artwork_hero_fetch_candidates(local), vec![local]);
    }
}

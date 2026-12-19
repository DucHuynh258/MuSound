use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OfflineTrackRecord {
    pub track_id: String,
    pub source_type: String,
    pub source_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub duration_sec: u64,
    pub thumbnail_url: Option<String>,
    pub mime_type: Option<String>,
    pub file_path: String,
    pub file_size_bytes: u64,
    pub saved_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OfflineCacheIndex {
    pub tracks: Vec<OfflineTrackRecord>,
    pub total_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OfflineClearResult {
    pub freed_bytes: u64,
    pub index: OfflineCacheIndex,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OfflineDownloadProgress {
    pub track_id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub progress: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineDownloadRequest {
    pub track_id: String,
    pub source_type: String,
    pub source_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub duration_sec: u64,
    pub thumbnail_url: Option<String>,
    pub mime_type: Option<String>,
    pub url: String,
    pub auth_token: Option<String>,
}

pub fn offline_cache_dir_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("offline-cache")
}

pub fn offline_index_file_path(app_data_dir: &Path) -> PathBuf {
    offline_cache_dir_path(app_data_dir).join("index.json")
}

fn strip_windows_verbatim_prefix(raw: &str) -> String {
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        raw.to_string()
    }
}

fn now_iso_timestamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let days = secs.div_euclid(86_400);
    let secs_of_day = secs.rem_euclid(86_400);
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;

    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}Z")
}

fn fnv1a_128_hex(input: &str) -> String {
    const OFFSET_BASIS: u128 = 0x6c62272e07bb0142_62b821756295c58d;
    const PRIME: u128 = 0x0000000001000000_000000000000013b;
    let mut hash = OFFSET_BASIS;
    for byte in input.as_bytes() {
        hash ^= u128::from(*byte);
        hash = hash.wrapping_mul(PRIME);
    }
    format!("{hash:032x}")
}

pub fn compute_total_size_bytes(tracks: &[OfflineTrackRecord]) -> u64 {
    tracks.iter().fold(0u64, |acc, item| acc.saturating_add(item.file_size_bytes))
}

pub fn safe_filename_for_track(track_id: &str, ext: &str) -> String {
    let clean_ext: String = ext
        .trim()
        .trim_start_matches('.')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    let final_ext = if clean_ext.is_empty() {
        "m4a".to_string()
    } else {
        clean_ext
    };

    let trimmed = track_id.trim();
    let is_safe_id = !trimmed.is_empty()
        && trimmed.len() <= 80
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');

    let stem = if is_safe_id {
        trimmed.to_string()
    } else {
        format!("track-{}", fnv1a_128_hex(trimmed))
    };

    format!("{stem}.{final_ext}")
}

pub fn extension_for_mime(mime: Option<&str>) -> &'static str {
    let normalized = mime
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match normalized.as_str() {
        "audio/mpeg" | "audio/mp3" => "mp3",
        "audio/mp4" | "audio/x-m4a" | "audio/aac" => "m4a",
        "audio/flac" | "audio/x-flac" => "flac",
        "audio/wav" | "audio/x-wav" | "audio/wave" => "wav",
        "audio/ogg" => "ogg",
        "audio/opus" => "opus",
        "audio/webm" => "webm",
        _ => "m4a",
    }
}

pub fn load_manifest(index_path: &Path) -> OfflineCacheIndex {
    let Ok(contents) = fs::read_to_string(index_path) else {
        return OfflineCacheIndex::default();
    };
    let mut index: OfflineCacheIndex = serde_json::from_str(&contents).unwrap_or_default();
    index.total_size_bytes = compute_total_size_bytes(&index.tracks);
    index
}

pub fn save_manifest(index_path: &Path, index: &OfflineCacheIndex) -> Result<(), String> {
    if let Some(parent) = index_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Không thể tạo thư mục bộ nhớ đệm offline: {err}"))?;
    }
    let mut normalized = index.clone();
    normalized.total_size_bytes = compute_total_size_bytes(&normalized.tracks);
    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|err| format!("Không thể tuần tự hóa chỉ mục offline: {err}"))?;
    let tmp_path = index_path.with_extension("json.tmp");
    fs::write(&tmp_path, json)
        .map_err(|err| format!("Không thể ghi tệp chỉ mục offline tạm: {err}"))?;
    if index_path.exists() {
        let _ = fs::remove_file(index_path);
    }
    fs::rename(&tmp_path, index_path)
        .map_err(|err| format!("Không thể hoàn tất lưu chỉ mục offline: {err}"))
}

pub fn upsert_track_entry(index: &mut OfflineCacheIndex, record: OfflineTrackRecord) {
    if let Some(existing) = index.tracks.iter_mut().find(|item| item.track_id == record.track_id) {
        *existing = record;
    } else {
        index.tracks.push(record);
    }
    index.total_size_bytes = compute_total_size_bytes(&index.tracks);
}

pub fn remove_track_entry(
    index: &mut OfflineCacheIndex,
    track_id: &str,
) -> Option<OfflineTrackRecord> {
    let pos = index.tracks.iter().position(|item| item.track_id == track_id)?;
    let removed = index.tracks.remove(pos);
    index.total_size_bytes = compute_total_size_bytes(&index.tracks);
    Some(removed)
}

pub fn lookup_track_path(index: &OfflineCacheIndex, track_id: &str) -> Option<String> {
    let record = index.tracks.iter().find(|item| item.track_id == track_id)?;
    let path = Path::new(&record.file_path);
    if path.is_file() {
        Some(record.file_path.clone())
    } else {
        None
    }
}

pub fn reconcile_manifest(index: &mut OfflineCacheIndex) -> bool {
    let prev_len = index.tracks.len();
    index.tracks.retain(|item| Path::new(&item.file_path).is_file());
    let next_total = compute_total_size_bytes(&index.tracks);
    let changed = index.tracks.len() != prev_len || index.total_size_bytes != next_total;
    index.total_size_bytes = next_total;
    changed
}

pub fn delete_track_and_file(
    index: &mut OfflineCacheIndex,
    track_id: &str,
) -> Option<OfflineTrackRecord> {
    let removed = remove_track_entry(index, track_id)?;
    let path = Path::new(&removed.file_path);
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    Some(removed)
}

pub fn clear_cache(cache_dir: &Path, index: &mut OfflineCacheIndex) -> Result<u64, String> {
    let mut freed_bytes = 0u64;

    if cache_dir.exists() {
        let entries = fs::read_dir(cache_dir)
            .map_err(|err| format!("Không thể đọc thư mục bộ nhớ đệm offline: {err}"))?;
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let file_name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("");
            if file_name == "index.json" || file_name == "index.json.tmp" {
                continue;
            }
            let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            if fs::remove_file(&path).is_ok() {
                freed_bytes = freed_bytes.saturating_add(size);
            }
        }
    }

    index.tracks.clear();
    index.total_size_bytes = 0;
    Ok(freed_bytes)
}

pub async fn download_audio_file_with_progress<F>(
    cache_dir: &Path,
    request: &OfflineDownloadRequest,
    mut on_progress: F,
) -> Result<OfflineTrackRecord, String>
where
    F: FnMut(OfflineDownloadProgress),
{
    let trimmed_url = request.url.trim();
    if trimmed_url.is_empty() {
        return Err("Đường dẫn tải âm thanh không hợp lệ".to_string());
    }
    let trimmed_id = request.track_id.trim();
    if trimmed_id.is_empty() {
        return Err("Mã bài hát không hợp lệ".to_string());
    }

    fs::create_dir_all(cache_dir)
        .map_err(|err| format!("Không thể tạo thư mục bộ nhớ đệm offline: {err}"))?;

    let client = reqwest::Client::builder()
        .build()
        .map_err(|err| format!("Không thể khởi tạo trình tải offline: {err}"))?;

    let mut req_builder = client.get(trimmed_url);
    if let Some(token) = request
        .auth_token
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        req_builder = req_builder.bearer_auth(token);
    }

    let response = req_builder
        .send()
        .await
        .map_err(|err| format!("Không thể tải luồng âm thanh: {err}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Máy chủ trả về mã lỗi {} khi tải bài hát",
            response.status().as_u16()
        ));
    }

    let header_mime = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(ToString::to_string);
    let effective_mime = header_mime
        .as_deref()
        .filter(|value| value.to_ascii_lowercase().starts_with("audio/"))
        .or(request.mime_type.as_deref())
        .map(|value| value.split(';').next().unwrap_or(value).trim().to_string());

    let ext = extension_for_mime(effective_mime.as_deref());
    let file_name = safe_filename_for_track(trimmed_id, ext);
    let final_path = cache_dir.join(&file_name);
    let temp_path = cache_dir.join(format!("{file_name}.part"));
    let total_bytes = response.content_length();

    let mut temp_file = fs::File::create(&temp_path)
        .map_err(|err| format!("Không thể tạo tệp tạm để tải bài hát: {err}"))?;

    let mut downloaded_bytes: u64 = 0;
    let mut last_percent: u8 = 0;
    let mut stream = response.bytes_stream();

    on_progress(OfflineDownloadProgress {
        track_id: trimmed_id.to_string(),
        downloaded_bytes: 0,
        total_bytes,
        progress: 0,
    });

    while let Some(chunk_result) = stream.next().await {
        let chunk = match chunk_result {
            Ok(bytes) => bytes,
            Err(err) => {
                drop(temp_file);
                let _ = fs::remove_file(&temp_path);
                return Err(format!("Kết nối bị gián đoạn khi tải bài hát: {err}"));
            }
        };

        if let Err(err) = temp_file.write_all(&chunk) {
            drop(temp_file);
            let _ = fs::remove_file(&temp_path);
            return Err(format!("Không thể ghi dữ liệu bài hát xuống ổ cứng: {err}"));
        }

        downloaded_bytes = downloaded_bytes.saturating_add(chunk.len() as u64);
        let percent = match total_bytes {
            Some(total) if total > 0 => ((downloaded_bytes.saturating_mul(100)) / total).min(99) as u8,
            _ => 0,
        };
        if percent != last_percent || (total_bytes.is_none() && downloaded_bytes > 0) {
            last_percent = percent;
            on_progress(OfflineDownloadProgress {
                track_id: trimmed_id.to_string(),
                downloaded_bytes,
                total_bytes,
                progress: percent,
            });
        }
    }

    if let Err(err) = temp_file.flush() {
        drop(temp_file);
        let _ = fs::remove_file(&temp_path);
        return Err(format!("Không thể hoàn tất ghi tệp bài hát: {err}"));
    }
    drop(temp_file);

    if downloaded_bytes == 0 {
        let _ = fs::remove_file(&temp_path);
        return Err("Tệp âm thanh tải về trống".to_string());
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    if let Err(err) = fs::rename(&temp_path, &final_path) {
        let _ = fs::remove_file(&temp_path);
        return Err(format!("Không thể lưu tệp bài hát offline: {err}"));
    }

    on_progress(OfflineDownloadProgress {
        track_id: trimmed_id.to_string(),
        downloaded_bytes,
        total_bytes: Some(total_bytes.unwrap_or(downloaded_bytes)),
        progress: 100,
    });

    Ok(OfflineTrackRecord {
        track_id: trimmed_id.to_string(),
        source_type: request.source_type.clone(),
        source_id: request.source_id.clone(),
        title: request.title.clone(),
        artist: request.artist.clone(),
        duration_sec: request.duration_sec,
        thumbnail_url: request.thumbnail_url.clone(),
        mime_type: effective_mime,
        file_path: strip_windows_verbatim_prefix(&final_path.to_string_lossy()),
        file_size_bytes: downloaded_bytes,
        saved_at: now_iso_timestamp(),
    })
}

pub fn record_downloaded_track(
    index: &mut OfflineCacheIndex,
    record: OfflineTrackRecord,
) {
    let previous_file = index
        .tracks
        .iter()
        .find(|item| item.track_id == record.track_id)
        .map(|item| item.file_path.clone());
    if let Some(prev) = previous_file {
        if prev != record.file_path {
            let _ = fs::remove_file(prev);
        }
    }
    upsert_track_entry(index, record);
}

#[cfg(test)]
pub async fn download_to_cache_with_progress<F>(
    cache_dir: &Path,
    index_path: &Path,
    request: &OfflineDownloadRequest,
    on_progress: F,
) -> Result<OfflineCacheIndex, String>
where
    F: FnMut(OfflineDownloadProgress),
{
    let record = download_audio_file_with_progress(cache_dir, request, on_progress).await?;
    let mut index = load_manifest(index_path);
    record_downloaded_track(&mut index, record);
    save_manifest(index_path, &index)?;
    Ok(index)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("musound-offline-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample_record(track_id: &str, file_path: &Path, size: u64) -> OfflineTrackRecord {
        OfflineTrackRecord {
            track_id: track_id.to_string(),
            source_type: "youtube".to_string(),
            source_id: Some("dQw4w9WgXcQ".to_string()),
            title: format!("Track {track_id}"),
            artist: "Artist".to_string(),
            duration_sec: 180,
            thumbnail_url: None,
            mime_type: Some("audio/mp4".to_string()),
            file_path: file_path.to_string_lossy().to_string(),
            file_size_bytes: size,
            saved_at: "2026-12-19T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn manages_manifest_add_read_lookup_size_delete_and_clear() {
        let root = make_temp_dir("manifest");
        let cache_dir = offline_cache_dir_path(&root);
        let index_path = offline_index_file_path(&root);
        fs::create_dir_all(&cache_dir).unwrap();

        let file_a = cache_dir.join("track-a.m4a");
        let file_b = cache_dir.join("track-b.mp3");
        fs::write(&file_a, vec![1u8; 1200]).unwrap();
        fs::write(&file_b, vec![2u8; 800]).unwrap();

        let mut index = load_manifest(&index_path);
        assert_eq!(index, OfflineCacheIndex::default());

        upsert_track_entry(&mut index, sample_record("track-a", &file_a, 1200));
        upsert_track_entry(&mut index, sample_record("track-b", &file_b, 800));
        assert_eq!(index.tracks.len(), 2);
        assert_eq!(index.total_size_bytes, 2000);

        upsert_track_entry(&mut index, sample_record("track-a", &file_a, 1500));
        assert_eq!(index.tracks.len(), 2);
        assert_eq!(index.total_size_bytes, 2300);

        save_manifest(&index_path, &index).unwrap();
        let mut loaded = load_manifest(&index_path);
        assert_eq!(loaded.tracks.len(), 2);
        assert_eq!(loaded.total_size_bytes, 2300);

        assert_eq!(
            lookup_track_path(&loaded, "track-a"),
            Some(file_a.to_string_lossy().to_string())
        );
        assert_eq!(lookup_track_path(&loaded, "missing"), None);

        let removed = delete_track_and_file(&mut loaded, "track-a");
        assert!(removed.is_some());
        assert!(!file_a.exists());
        assert_eq!(loaded.tracks.len(), 1);
        assert_eq!(loaded.total_size_bytes, 800);
        assert_eq!(lookup_track_path(&loaded, "track-a"), None);

        fs::remove_file(&file_b).unwrap();
        assert_eq!(lookup_track_path(&loaded, "track-b"), None);
        assert!(reconcile_manifest(&mut loaded));
        assert!(loaded.tracks.is_empty());
        assert_eq!(loaded.total_size_bytes, 0);

        let file_c = cache_dir.join("track-c.flac");
        let orphan_part = cache_dir.join("track-d.part");
        fs::write(&file_c, vec![3u8; 500]).unwrap();
        fs::write(&orphan_part, vec![4u8; 250]).unwrap();
        upsert_track_entry(&mut loaded, sample_record("track-c", &file_c, 500));
        save_manifest(&index_path, &loaded).unwrap();

        let freed = clear_cache(&cache_dir, &mut loaded).unwrap();
        assert_eq!(freed, 750);
        assert!(loaded.tracks.is_empty());
        assert_eq!(loaded.total_size_bytes, 0);
        assert!(!file_c.exists());
        assert!(!orphan_part.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sanitizes_track_filenames_against_path_traversal() {
        let safe = safe_filename_for_track("../evil\\track:id", "m4a");
        assert!(!safe.contains(".."));
        assert!(!safe.contains('/'));
        assert!(!safe.contains('\\'));
        assert!(safe.ends_with(".m4a"));

        let uuid_name = safe_filename_for_track("11111111-1111-4111-8111-111111111111", "mp3");
        assert_eq!(uuid_name, "11111111-1111-4111-8111-111111111111.mp3");
    }

    #[test]
    fn load_manifest_returns_default_on_missing_or_corrupt_json() {
        let root = make_temp_dir("corrupt");
        let missing = root.join("missing.json");
        assert_eq!(load_manifest(&missing), OfflineCacheIndex::default());

        let corrupt = root.join("corrupt.json");
        fs::write(&corrupt, b"{ invalid json").unwrap();
        assert_eq!(load_manifest(&corrupt), OfflineCacheIndex::default());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn downloads_audio_with_bearer_auth_emits_progress_and_renames_atomically() {
        let root = make_temp_dir("download");
        let cache_dir = offline_cache_dir_path(&root);
        let index_path = offline_index_file_path(&root);

        let payload = vec![0x41u8; 4096];
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let payload_for_server = payload.clone();
        let server_handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let n = stream.read(&mut buf).unwrap();
            let request_text = String::from_utf8_lossy(&buf[..n]).to_string();
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                payload_for_server.len()
            );
            stream.write_all(header.as_bytes()).unwrap();
            stream.write_all(&payload_for_server).unwrap();
            stream.flush().unwrap();
            request_text
        });

        let request = OfflineDownloadRequest {
            track_id: "dl-track-1".to_string(),
            source_type: "upload".to_string(),
            source_id: None,
            title: "Downloaded Song".to_string(),
            artist: "MuSound Artist".to_string(),
            duration_sec: 120,
            thumbnail_url: None,
            mime_type: None,
            url: format!("http://{addr}/api/tracks/dl-track-1/stream"),
            auth_token: Some("secret-jwt".to_string()),
        };

        let mut progress_events = Vec::new();
        let index = tauri::async_runtime::block_on(download_to_cache_with_progress(
            &cache_dir,
            &index_path,
            &request,
            |event| progress_events.push(event),
        ))
        .unwrap();

        let raw_req = server_handle.join().unwrap().to_ascii_lowercase();
        assert!(raw_req.contains("authorization: bearer secret-jwt"));

        assert_eq!(index.tracks.len(), 1);
        assert_eq!(index.total_size_bytes, payload.len() as u64);
        assert_eq!(index.tracks[0].mime_type.as_deref(), Some("audio/mpeg"));

        let saved_path = PathBuf::from(&index.tracks[0].file_path);
        assert!(saved_path.exists());
        assert!(saved_path.extension().and_then(|e| e.to_str()) == Some("mp3"));
        assert!(!cache_dir.join("dl-track-1.mp3.part").exists());
        assert_eq!(fs::read(&saved_path).unwrap(), payload);

        assert!(!progress_events.is_empty());
        assert_eq!(progress_events.first().unwrap().progress, 0);
        assert_eq!(progress_events.last().unwrap().progress, 100);
        assert_eq!(
            progress_events.last().unwrap().downloaded_bytes,
            payload.len() as u64
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn cleans_up_temp_state_and_returns_error_on_non_2xx_response() {
        let root = make_temp_dir("download-err");
        let cache_dir = offline_cache_dir_path(&root);
        let index_path = offline_index_file_path(&root);

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server_handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 1024];
            let _ = stream.read(&mut buf);
            stream
                .write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .unwrap();
        });

        let request = OfflineDownloadRequest {
            track_id: "err-track-1".to_string(),
            source_type: "youtube".to_string(),
            source_id: Some("vid1".to_string()),
            title: "Blocked".to_string(),
            artist: "Artist".to_string(),
            duration_sec: 100,
            thumbnail_url: None,
            mime_type: Some("audio/mp4".to_string()),
            url: format!("http://{addr}/api/tracks/err-track-1/stream"),
            auth_token: None,
        };

        let result = tauri::async_runtime::block_on(download_to_cache_with_progress(
            &cache_dir,
            &index_path,
            &request,
            |_| {},
        ));
        server_handle.join().unwrap();

        assert!(result.is_err());
        assert!(load_manifest(&index_path).tracks.is_empty());
        assert!(!cache_dir.join("err-track-1.m4a").exists());
        assert!(!cache_dir.join("err-track-1.m4a.part").exists());

        let _ = fs::remove_dir_all(&root);
    }
}

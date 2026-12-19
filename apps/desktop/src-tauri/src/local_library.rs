use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::probe::Probe;
use lofty::tag::Accessor;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

const UNKNOWN_ARTIST: &str = "Nghệ sĩ không rõ";
const UNKNOWN_TITLE: &str = "Không rõ tên";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalTrackRecord {
    pub id: String,
    pub source_type: String,
    pub local_path: String,
    pub folder_path: String,
    pub title: String,
    pub artist: String,
    pub duration_sec: u64,
    pub cover_path: Option<String>,
    pub mime_type: String,
    pub file_size_bytes: u64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalLibraryIndex {
    pub folders: Vec<String>,
    pub tracks: Vec<LocalTrackRecord>,
    pub last_scanned_at: Option<String>,
}

pub fn audio_mime_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    let stem = path.file_stem()?.to_str()?;
    if stem.trim().is_empty() {
        return None;
    }
    match ext.as_str() {
        "mp3" => Some("audio/mpeg"),
        "m4a" => Some("audio/mp4"),
        "flac" => Some("audio/flac"),
        "wav" => Some("audio/wav"),
        _ => None,
    }
}

pub fn is_supported_audio_path(path: &Path) -> bool {
    audio_mime_type(path).is_some()
}

fn path_key(path: &str) -> String {
    if cfg!(windows) {
        path.replace('/', "\\").to_ascii_lowercase()
    } else {
        path.to_string()
    }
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

fn trim_trailing_separators(mut s: String) -> String {
    while s.len() > 1 && (s.ends_with('\\') || s.ends_with('/')) {
        // Preserve Windows drive roots such as "C:\"
        let bytes = s.as_bytes();
        if s.len() == 3 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
            break;
        }
        s.pop();
    }
    s
}

pub fn normalize_folder_path(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let text = resolved.to_string_lossy();
    trim_trailing_separators(strip_windows_verbatim_prefix(&text))
}

fn normalize_file_path(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    strip_windows_verbatim_prefix(&resolved.to_string_lossy())
}

pub fn derive_title_from_path(path: &Path) -> String {
    let raw = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(UNKNOWN_TITLE);
    let cleaned = raw
        .replace('_', " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if cleaned.is_empty() {
        UNKNOWN_TITLE.to_string()
    } else {
        cleaned
    }
}

pub fn normalize_track_metadata(
    raw_title: Option<&str>,
    raw_artist: Option<&str>,
    path: &Path,
    duration_sec: u64,
) -> (String, String, u64) {
    let title = raw_title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| derive_title_from_path(path));
    let artist = raw_artist
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| UNKNOWN_ARTIST.to_string());
    (title, artist, duration_sec)
}

fn deterministic_track_id(local_path: &str) -> String {
    // 128-bit FNV-1a for stable local IDs without pulling an extra hashing crate.
    const OFFSET_BASIS: u128 = 0x6c62272e07bb0142_62b821756295c58d;
    const PRIME: u128 = 0x0000000001000000_000000000000013b;
    let key = path_key(local_path);
    let mut hash = OFFSET_BASIS;
    for byte in key.as_bytes() {
        hash ^= u128::from(*byte);
        hash = hash.wrapping_mul(PRIME);
    }
    format!("local-{hash:032x}")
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

    // Howard Hinnant's civil-from-days algorithm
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

fn cover_extension_for_mime(mime: Option<&str>) -> &'static str {
    match mime.map(|m| m.to_ascii_lowercase()).as_deref() {
        Some("image/png") => "png",
        Some("image/webp") => "webp",
        Some("image/bmp") => "bmp",
        Some("image/gif") => "gif",
        _ => "jpg",
    }
}

fn extract_cover_art(
    tag: &lofty::tag::Tag,
    track_id: &str,
    covers_dir: &Path,
) -> Option<String> {
    let pictures = tag.pictures();
    let picture = pictures
        .iter()
        .find(|pic| pic.pic_type() == PictureType::CoverFront)
        .or_else(|| pictures.first())?;

    let data = picture.data();
    if data.is_empty() {
        return None;
    }

    if fs::create_dir_all(covers_dir).is_err() {
        return None;
    }

    let ext = cover_extension_for_mime(picture.mime_type().map(|m| m.as_str()));
    let target = covers_dir.join(format!("{track_id}.{ext}"));
    if fs::write(&target, data).is_ok() {
        Some(strip_windows_verbatim_prefix(&target.to_string_lossy()))
    } else {
        None
    }
}

fn read_local_track(
    path: &Path,
    normalized_folder: &str,
    covers_dir: &Path,
    timestamp: &str,
) -> Option<LocalTrackRecord> {
    let mime_type = audio_mime_type(path)?.to_string();
    let local_path = normalize_file_path(path);
    let id = deterministic_track_id(&local_path);
    let file_size_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);

    let mut raw_title: Option<String> = None;
    let mut raw_artist: Option<String> = None;
    let mut duration_sec: u64 = 0;
    let mut cover_path: Option<String> = None;

    if let Ok(tagged_file) = Probe::open(path).and_then(|probe| probe.read()) {
        duration_sec = tagged_file.properties().duration().as_secs();
        if let Some(tag) = tagged_file.primary_tag().or_else(|| tagged_file.first_tag()) {
            raw_title = tag.title().map(|c| c.into_owned());
            raw_artist = tag.artist().map(|c| c.into_owned());
            cover_path = extract_cover_art(tag, &id, covers_dir);
        }
    }

    let (title, artist, duration_sec) = normalize_track_metadata(
        raw_title.as_deref(),
        raw_artist.as_deref(),
        path,
        duration_sec,
    );

    Some(LocalTrackRecord {
        id,
        source_type: "local".to_string(),
        local_path,
        folder_path: normalized_folder.to_string(),
        title,
        artist,
        duration_sec,
        cover_path,
        mime_type,
        file_size_bytes,
        created_at: timestamp.to_string(),
    })
}

fn cleanup_orphan_covers(index: &LocalLibraryIndex, covers_dir: &Path) {
    let active: HashSet<String> = index
        .tracks
        .iter()
        .filter_map(|track| track.cover_path.as_deref())
        .map(path_key)
        .collect();

    let Ok(entries) = fs::read_dir(covers_dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let normalized = strip_windows_verbatim_prefix(&path.to_string_lossy());
        if !active.contains(&path_key(&normalized)) {
            let _ = fs::remove_file(path);
        }
    }
}

fn sort_tracks(tracks: &mut [LocalTrackRecord]) {
    tracks.sort_by(|a, b| {
        a.artist
            .to_lowercase()
            .cmp(&b.artist.to_lowercase())
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
            .then_with(|| path_key(&a.local_path).cmp(&path_key(&b.local_path)))
    });
}

pub fn load_index(index_path: &Path) -> LocalLibraryIndex {
    let Ok(contents) = fs::read_to_string(index_path) else {
        return LocalLibraryIndex::default();
    };
    serde_json::from_str(&contents).unwrap_or_default()
}

pub fn save_index(index_path: &Path, index: &LocalLibraryIndex) -> Result<(), String> {
    if let Some(parent) = index_path.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("Không thể tạo thư mục dữ liệu: {err}"))?;
    }
    let json = serde_json::to_string_pretty(index)
        .map_err(|err| format!("Không thể lưu chỉ mục thư viện: {err}"))?;
    let tmp_path = index_path.with_extension("json.tmp");
    fs::write(&tmp_path, json).map_err(|err| format!("Không thể ghi tệp chỉ mục tạm: {err}"))?;
    if index_path.exists() {
        let _ = fs::remove_file(index_path);
    }
    fs::rename(&tmp_path, index_path)
        .map_err(|err| format!("Không thể hoàn tất lưu chỉ mục: {err}"))
}

pub fn add_folder_to_index(index: &mut LocalLibraryIndex, folder_path: &str) -> bool {
    let trimmed = trim_trailing_separators(strip_windows_verbatim_prefix(folder_path.trim()));
    if trimmed.is_empty() {
        return false;
    }
    let key = path_key(&trimmed);
    if index.folders.iter().any(|existing| path_key(existing) == key) {
        return false;
    }
    index.folders.push(trimmed);
    true
}

pub fn remove_folder_from_index(
    index: &mut LocalLibraryIndex,
    folder_path: &str,
    covers_dir: &Path,
) -> bool {
    let key = path_key(&trim_trailing_separators(strip_windows_verbatim_prefix(
        folder_path.trim(),
    )));
    let prev_len = index.folders.len();
    index.folders.retain(|existing| path_key(existing) != key);
    if index.folders.len() == prev_len {
        return false;
    }
    index
        .tracks
        .retain(|track| path_key(&track.folder_path) != key);
    cleanup_orphan_covers(index, covers_dir);
    true
}

pub fn scan_directory_into_index(
    index: &mut LocalLibraryIndex,
    folder: &Path,
    covers_dir: &Path,
) -> Result<usize, String> {
    let normalized_folder = normalize_folder_path(folder);
    let folder_key = path_key(&normalized_folder);
    let timestamp = now_iso_timestamp();

    // Remove previous tracks for this folder before replacing them with the fresh scan.
    index
        .tracks
        .retain(|track| path_key(&track.folder_path) != folder_key);

    if !folder.exists() || !folder.is_dir() {
        index.last_scanned_at = Some(timestamp);
        cleanup_orphan_covers(index, covers_dir);
        return Ok(0);
    }

    let mut seen_ids: HashSet<String> = index.tracks.iter().map(|t| t.id.clone()).collect();
    let mut found = Vec::new();

    for entry in WalkDir::new(folder).follow_links(false).into_iter().flatten() {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !is_supported_audio_path(path) {
            continue;
        }
        if let Some(record) = read_local_track(path, &normalized_folder, covers_dir, &timestamp) {
            if seen_ids.insert(record.id.clone()) {
                found.push(record);
            }
        }
    }

    let count = found.len();
    index.tracks.extend(found);
    sort_tracks(&mut index.tracks);
    index.last_scanned_at = Some(timestamp);
    cleanup_orphan_covers(index, covers_dir);
    Ok(count)
}

pub fn rescan_all_folders(
    index: &mut LocalLibraryIndex,
    covers_dir: &Path,
) -> Result<usize, String> {
    let folders = index.folders.clone();
    index.tracks.clear();
    let mut total = 0usize;
    for folder in &folders {
        total += scan_directory_into_index(index, Path::new(folder), covers_dir)?;
    }
    if folders.is_empty() {
        index.last_scanned_at = Some(now_iso_timestamp());
        cleanup_orphan_covers(index, covers_dir);
    }
    Ok(total)
}

pub fn index_file_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("local-library").join("index.json")
}

pub fn covers_dir_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("local-library").join("covers")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("musound-local-lib-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn filters_supported_audio_extensions_and_maps_mime_types() {
        assert!(is_supported_audio_path(Path::new("song.mp3")));
        assert!(is_supported_audio_path(Path::new("Album/Track.M4A")));
        assert!(is_supported_audio_path(Path::new("lossless.FLAC")));
        assert!(is_supported_audio_path(Path::new("voice.wav")));

        assert_eq!(audio_mime_type(Path::new("a.mp3")), Some("audio/mpeg"));
        assert_eq!(audio_mime_type(Path::new("a.m4a")), Some("audio/mp4"));
        assert_eq!(audio_mime_type(Path::new("a.flac")), Some("audio/flac"));
        assert_eq!(audio_mime_type(Path::new("a.wav")), Some("audio/wav"));

        assert!(!is_supported_audio_path(Path::new("clip.mp4")));
        assert!(!is_supported_audio_path(Path::new("song.ogg")));
        assert!(!is_supported_audio_path(Path::new("cover.jpg")));
        assert!(!is_supported_audio_path(Path::new("notes.txt")));
        assert!(!is_supported_audio_path(Path::new(".mp3")));
        assert_eq!(audio_mime_type(Path::new(".mp3")), None);
    }

    #[test]
    fn normalizes_metadata_and_strips_windows_verbatim_prefix() {
        let path = Path::new("C:\\Music\\My_Favorite__Song.flac");
        assert_eq!(
            normalize_track_metadata(Some("  Nàng Thơ  "), Some("  Hoàng Dũng "), path, 254),
            ("Nàng Thơ".to_string(), "Hoàng Dũng".to_string(), 254)
        );
        assert_eq!(
            normalize_track_metadata(Some("   "), None, path, 0),
            (
                "My Favorite Song".to_string(),
                "Nghệ sĩ không rõ".to_string(),
                0
            )
        );
        assert_eq!(
            normalize_folder_path(Path::new(r"\\?\C:\Music\Albums\")),
            r"C:\Music\Albums"
        );
    }

    #[test]
    fn scans_recursively_persists_index_and_cleans_up_removed_folders_and_covers() {
        let root = make_temp_dir("scan");
        let folder_a = root.join("folder_a");
        let nested_a = folder_a.join("disc1");
        let folder_b = root.join("folder_b");
        let app_data = root.join("app_data");
        let covers = covers_dir_path(&app_data);
        let index_path = index_file_path(&app_data);

        fs::create_dir_all(&nested_a).unwrap();
        fs::create_dir_all(&folder_b).unwrap();
        fs::create_dir_all(&covers).unwrap();

        fs::write(folder_a.join("alpha_track.mp3"), b"fake mp3 bytes").unwrap();
        fs::write(nested_a.join("beta_track.FLAC"), b"fake flac bytes").unwrap();
        fs::write(nested_a.join("ignore.txt"), b"not audio").unwrap();
        fs::write(folder_b.join("gamma.wav"), b"fake wav bytes").unwrap();

        let mut index = LocalLibraryIndex::default();
        assert!(add_folder_to_index(&mut index, &normalize_folder_path(&folder_a)));
        assert!(!add_folder_to_index(&mut index, &normalize_folder_path(&folder_a)));
        assert!(add_folder_to_index(&mut index, &normalize_folder_path(&folder_b)));

        let count_a = scan_directory_into_index(&mut index, &folder_a, &covers).unwrap();
        assert_eq!(count_a, 2);
        let count_b = scan_directory_into_index(&mut index, &folder_b, &covers).unwrap();
        assert_eq!(count_b, 1);
        assert_eq!(index.tracks.len(), 3);
        assert!(index.tracks.iter().all(|t| t.source_type == "local"));

        // Attach a synthetic cover file to an A track to verify cleanup on folder removal
        let orphan_cover = covers.join("orphan-cover.jpg");
        fs::write(&orphan_cover, b"jpg").unwrap();
        let a_norm = normalize_folder_path(&folder_a);
        if let Some(track) = index.tracks.iter_mut().find(|t| t.folder_path == a_norm) {
            track.cover_path = Some(orphan_cover.to_string_lossy().to_string());
        }

        save_index(&index_path, &index).unwrap();
        let loaded = load_index(&index_path);
        assert_eq!(loaded.folders.len(), 2);
        assert_eq!(loaded.tracks.len(), 3);

        // Remove folder A: its tracks and orphaned cover must disappear; folder B stays
        let mut updated = loaded;
        assert!(remove_folder_from_index(&mut updated, &a_norm, &covers));
        assert_eq!(updated.folders.len(), 1);
        assert_eq!(updated.tracks.len(), 1);
        assert_eq!(updated.tracks[0].title, "gamma");
        assert!(!orphan_cover.exists());

        // Rescan after deleting gamma.wav clears stale track while keeping folder entry
        fs::remove_file(folder_b.join("gamma.wav")).unwrap();
        let rescanned = rescan_all_folders(&mut updated, &covers).unwrap();
        assert_eq!(rescanned, 0);
        assert_eq!(updated.folders.len(), 1);
        assert!(updated.tracks.is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn load_index_returns_empty_default_when_missing_or_corrupt() {
        let root = make_temp_dir("corrupt");
        let missing = root.join("missing.json");
        assert_eq!(load_index(&missing), LocalLibraryIndex::default());

        let corrupt = root.join("corrupt.json");
        fs::write(&corrupt, b"{ not json").unwrap();
        assert_eq!(load_index(&corrupt), LocalLibraryIndex::default());

        let _ = fs::remove_dir_all(&root);
    }
}

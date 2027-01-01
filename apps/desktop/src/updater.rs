use futures_util::StreamExt;
use serde::Deserialize;
use std::cmp::Ordering;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const DEFAULT_RELEASE_API_URL: &str =
    "https://api.github.com/repos/DucHuynh258/MuSound/releases/latest";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AvailableUpdate {
    pub version: String,
    pub release_notes: String,
    pub asset_name: String,
    pub download_url: String,
    pub expected_size: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

#[derive(Debug, Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: Option<u64>,
}

fn parse_semver(raw: &str) -> Option<(u64, u64, u64, bool)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let (core, is_pre) = match trimmed.split_once('-') {
        Some((c, _)) => (c, true),
        None => (trimmed, false),
    };
    let core = core.split('+').next().unwrap_or(core);
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch, is_pre))
}

pub fn compare_semver(current: &str, candidate: &str) -> Option<Ordering> {
    let (c_maj, c_min, c_pat, c_pre) = parse_semver(current)?;
    let (n_maj, n_min, n_pat, n_pre) = parse_semver(candidate)?;
    let core_cmp = (n_maj, n_min, n_pat).cmp(&(c_maj, c_min, c_pat));
    if core_cmp != Ordering::Equal {
        return Some(core_cmp);
    }
    // Stable release ranks higher than prerelease of the same core version.
    Some(match (c_pre, n_pre) {
        (true, false) => Ordering::Greater,
        (false, true) => Ordering::Less,
        _ => Ordering::Equal,
    })
}

pub fn is_allowed_download_url(raw: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(raw.trim()) else {
        return false;
    };
    if url.scheme() != "https" {
        return false;
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    host == "github.com"
        || host.ends_with(".github.com")
        || host == "objects.githubusercontent.com"
        || host == "release-assets.githubusercontent.com"
}

fn select_windows_exe_asset(assets: &[GitHubAsset]) -> Option<&GitHubAsset> {
    assets.iter().find(|a| {
        let lower = a.name.to_ascii_lowercase();
        (lower == "musound-desktop.exe" || lower.contains("musound-desktop") && lower.ends_with(".exe"))
            && !lower.contains("uninstall")
            && !lower.contains("setup")
    })
}

pub async fn check_for_update(http: &reqwest::Client) -> Result<Option<AvailableUpdate>, String> {
    let api_url = option_env!("MUSOUND_UPDATE_URL")
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(DEFAULT_RELEASE_API_URL);

    let resp = http
        .get(api_url)
        .header(reqwest::header::USER_AGENT, format!("MuSoundDesktop/{CURRENT_VERSION}"))
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|err| {
            #[cfg(debug_assertions)]
            eprintln!("[updater] check failed: {err}");
            #[cfg(not(debug_assertions))]
            let _ = err;
            "Không thể kiểm tra cập nhật lúc này.".to_string()
        })?;

    if resp.status().as_u16() == 404 {
        return Ok(None);
    }
    if !resp.status().is_success() {
        #[cfg(debug_assertions)]
        eprintln!("[updater] HTTP {}", resp.status().as_u16());
        return Err("Không thể kiểm tra cập nhật lúc này.".to_string());
    }

    let release: GitHubRelease = resp
        .json()
        .await
        .map_err(|err| {
            #[cfg(debug_assertions)]
            eprintln!("[updater] parse failed: {err}");
            #[cfg(not(debug_assertions))]
            let _ = err;
            "Không thể kiểm tra cập nhật lúc này.".to_string()
        })?;

    if release.draft || release.prerelease {
        return Ok(None);
    }
    let Some(Ordering::Greater) = compare_semver(CURRENT_VERSION, &release.tag_name) else {
        return Ok(None);
    };
    let Some(asset) = select_windows_exe_asset(&release.assets) else {
        return Ok(None);
    };
    if !is_allowed_download_url(&asset.browser_download_url) {
        return Err("Không thể tải bản cập nhật lúc này.".to_string());
    }

    Ok(Some(AvailableUpdate {
        version: release.tag_name.trim_start_matches(['v', 'V']).to_string(),
        release_notes: release.body.unwrap_or_default().trim().to_string(),
        asset_name: asset.name.clone(),
        download_url: asset.browser_download_url.clone(),
        expected_size: asset.size,
    }))
}

pub async fn download_update<F>(
    http: &reqwest::Client,
    data_dir: &Path,
    update: &AvailableUpdate,
    mut on_progress: F,
) -> Result<PathBuf, String>
where
    F: FnMut(u8),
{
    if !is_allowed_download_url(&update.download_url) {
        return Err("Không thể tải bản cập nhật lúc này.".to_string());
    }

    let updates_dir = data_dir.join("updates");
    fs::create_dir_all(&updates_dir)
        .map_err(|_| "Không thể chuẩn bị bản cập nhật.".to_string())?;
    let part_path = updates_dir.join("musound-desktop-update.exe.part");
    let final_path = updates_dir.join(format!("musound-desktop-{}.exe", update.version));

    let resp = http
        .get(&update.download_url)
        .header(reqwest::header::USER_AGENT, format!("MuSoundDesktop/{CURRENT_VERSION}"))
        .send()
        .await
        .map_err(|err| {
            #[cfg(debug_assertions)]
            eprintln!("[updater] download failed: {err}");
            #[cfg(not(debug_assertions))]
            let _ = err;
            "Không thể tải bản cập nhật lúc này.".to_string()
        })?;

    if !resp.status().is_success() {
        return Err("Không thể tải bản cập nhật lúc này.".to_string());
    }

    let total = resp.content_length().or(update.expected_size);
    let mut file = fs::File::create(&part_path)
        .map_err(|_| "Không thể chuẩn bị bản cập nhật.".to_string())?;
    let mut stream = resp.bytes_stream();
    let mut downloaded = 0u64;
    let mut last_pct = 0u8;

    on_progress(0);
    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(err) => {
                #[cfg(debug_assertions)]
                eprintln!("[updater] stream error: {err}");
                #[cfg(not(debug_assertions))]
                let _ = err;
                drop(file);
                let _ = fs::remove_file(&part_path);
                return Err("Kết nối bị gián đoạn khi tải bản cập nhật.".to_string());
            }
        };
        if let Err(_) = file.write_all(&chunk) {
            drop(file);
            let _ = fs::remove_file(&part_path);
            return Err("Không thể lưu bản cập nhật.".to_string());
        }
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if let Some(t) = total.filter(|&v| v > 0) {
            let pct = ((downloaded.saturating_mul(100)) / t).min(99) as u8;
            if pct != last_pct {
                last_pct = pct;
                on_progress(pct);
            }
        }
    }
    let _ = file.flush();
    drop(file);

    // shortcut: verifies HTTPS GitHub origin, exact byte size, and PE `MZ` header instead of SHA-256 signature; add sha2/minisign if signed binaries are required.
    if let Some(expected) = update.expected_size {
        if downloaded != expected {
            let _ = fs::remove_file(&part_path);
            return Err("Bản cập nhật tải về chưa đầy đủ. Vui lòng thử lại.".to_string());
        }
    }
    let header = fs::read(&part_path).map_err(|_| "Không thể kiểm tra bản cập nhật.".to_string())?;
    if header.len() < 1024 || &header[..2] != b"MZ" {
        let _ = fs::remove_file(&part_path);
        return Err("Bản cập nhật tải về không hợp lệ. Vui lòng thử lại.".to_string());
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&part_path, &final_path)
        .map_err(|_| "Không thể hoàn tất bản cập nhật.".to_string())?;
    on_progress(100);
    Ok(final_path)
}

#[cfg(windows)]
pub fn launch_windows_self_replace(data_dir: &Path, new_exe: &Path) -> Result<(), String> {
    let current_exe = std::env::current_exe()
        .map_err(|_| "Không thể cài đặt bản cập nhật lúc này.".to_string())?;
    let updates_dir = data_dir.join("updates");
    let _ = fs::create_dir_all(&updates_dir);
    let script_path = updates_dir.join("apply-update.cmd");
    let pid = std::process::id();

    let cur = current_exe.to_string_lossy().replace('"', "");
    let src = new_exe.to_string_lossy().replace('"', "");
    let bak = format!("{cur}.bak");

    let script = format!(
        "@echo off\r\n\
        setlocal\r\n\
        :waitloop\r\n\
        tasklist /FI \"PID eq {pid}\" 2>NUL | find /I \"{pid}\" >NUL\r\n\
        if not errorlevel 1 (\r\n\
          timeout /t 1 /nobreak >NUL\r\n\
          goto waitloop\r\n\
        )\r\n\
        copy /Y \"{cur}\" \"{bak}\" >NUL\r\n\
        move /Y \"{src}\" \"{cur}\" >NUL\r\n\
        if errorlevel 1 (\r\n\
          copy /Y \"{bak}\" \"{cur}\" >NUL\r\n\
        ) else (\r\n\
          del /F /Q \"{bak}\" >NUL 2>&1\r\n\
        )\r\n\
        start \"\" \"{cur}\"\r\n\
        del /F /Q \"%~f0\" >NUL 2>&1\r\n"
    );
    fs::write(&script_path, script)
        .map_err(|_| "Không thể cài đặt bản cập nhật lúc này.".to_string())?;

    std::process::Command::new("cmd")
        .args(["/C", &script_path.to_string_lossy()])
        .spawn()
        .map_err(|_| "Không thể cài đặt bản cập nhật lúc này.".to_string())?;
    Ok(())
}

#[cfg(not(windows))]
pub fn launch_windows_self_replace(_data_dir: &Path, _new_exe: &Path) -> Result<(), String> {
    Err("Tự động cập nhật chỉ hỗ trợ trên Windows.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_correctly() {
        assert_eq!(compare_semver("2.0.0", "2.0.1"), Some(Ordering::Greater));
        assert_eq!(compare_semver("v2.0.0", "v2.1.0"), Some(Ordering::Greater));
        assert_eq!(compare_semver("2.0.0", "2.0.0"), Some(Ordering::Equal));
        assert_eq!(compare_semver("2.1.0", "2.0.9"), Some(Ordering::Less));
        assert_eq!(compare_semver("2.0.0-beta.1", "2.0.0"), Some(Ordering::Greater));
        assert_eq!(compare_semver("2.0.0", "2.0.0-rc.1"), Some(Ordering::Less));
    }

    #[test]
    fn restricts_download_urls_to_https_github_hosts() {
        assert!(is_allowed_download_url(
            "https://github.com/DucHuynh258/MuSound/releases/download/v2.1.0/musound-desktop.exe"
        ));
        assert!(is_allowed_download_url(
            "https://objects.githubusercontent.com/some/asset.exe"
        ));
        assert!(!is_allowed_download_url("http://github.com/a/b/c.exe"));
        assert!(!is_allowed_download_url("https://evil.example.com/musound-desktop.exe"));
    }
}

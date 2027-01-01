use crate::utils::atomic_replace_file;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub fn default_api_url() -> String {
    option_env!("MUSOUND_API_URL")
        .or(option_env!("NEXT_PUBLIC_API_URL"))
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "/" && !s.eq_ignore_ascii_case("same-origin"))
        .unwrap_or("http://localhost:4000")
        .trim_end_matches('/')
        .to_string()
}

pub fn app_data_dir() -> PathBuf {
    #[cfg(windows)]
    if let Some(app_data) = std::env::var_os("APPDATA") {
        return PathBuf::from(app_data).join("MuSound");
    }
    #[cfg(not(windows))]
    if let Some(xdg) = std::env::var_os("XDG_DATA_HOME") {
        return PathBuf::from(xdg).join("musound");
    }
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        return PathBuf::from(home).join(".musound");
    }
    std::env::temp_dir().join("musound")
}

pub fn config_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("desktop-config.json")
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default = "default_api_url")]
    pub api_base_url: String,
    #[serde(default)]
    pub auth_token: Option<String>,
    #[serde(default)]
    pub stream_token: Option<String>,
    #[serde(default = "default_volume")]
    pub volume: f32,
    #[serde(default = "default_true")]
    pub autoplay_enabled: bool,
    #[serde(default)]
    pub last_email: String,
}

fn default_volume() -> f32 {
    0.85
}

fn default_true() -> bool {
    true
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            api_base_url: default_api_url(),
            auth_token: None,
            stream_token: None,
            volume: default_volume(),
            autoplay_enabled: true,
            last_email: String::new(),
        }
    }
}

pub fn normalize_api_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        default_api_url()
    } else {
        trimmed.to_string()
    }
}

pub fn load_config(data_dir: &Path) -> AppConfig {
    let path = config_file_path(data_dir);
    let Ok(contents) = fs::read_to_string(&path) else {
        return AppConfig::default();
    };
    let mut cfg: AppConfig = serde_json::from_str(&contents).unwrap_or_default();
    cfg.api_base_url = normalize_api_url(&cfg.api_base_url);
    cfg.volume = cfg.volume.clamp(0.0, 1.0);
    cfg
}

pub fn save_config(data_dir: &Path, config: &AppConfig) -> Result<(), String> {
    fs::create_dir_all(data_dir)
        .map_err(|_| "Không thể lưu cài đặt.".to_string())?;
    let path = config_file_path(data_dir);
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(config)
        .map_err(|_| "Không thể lưu cài đặt.".to_string())?;
    fs::write(&tmp, json).map_err(|_| "Không thể lưu cài đặt.".to_string())?;
    atomic_replace_file(&tmp, &path)
        .map_err(|_| "Không thể lưu cài đặt.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("musound-cfg-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn saves_and_loads_config_round_trip() {
        let dir = temp_dir("roundtrip");
        let cfg = AppConfig {
            api_base_url: "https://example.com".to_string(),
            auth_token: Some("jwt-123".to_string()),
            stream_token: Some("st-456".to_string()),
            volume: 0.42,
            autoplay_enabled: false,
            last_email: "user@example.com".to_string(),
        };
        save_config(&dir, &cfg).unwrap();
        let loaded = load_config(&dir);
        assert_eq!(loaded, cfg);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn falls_back_to_default_on_missing_or_corrupt_config() {
        let dir = temp_dir("corrupt");
        let def = load_config(&dir);
        assert!(def.auth_token.is_none());
        assert_eq!(def.volume, 0.85);
        assert!(def.autoplay_enabled);

        fs::write(config_file_path(&dir), b"{broken").unwrap();
        let recovered = load_config(&dir);
        assert_eq!(recovered, AppConfig::default());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn normalizes_api_base_url() {
        assert_eq!(
            normalize_api_url("  https://api.musound.dev/// "),
            "https://api.musound.dev"
        );
        assert!(!normalize_api_url("   ").is_empty());
    }
}

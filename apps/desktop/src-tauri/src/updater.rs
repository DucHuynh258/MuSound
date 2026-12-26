use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use serde::{Deserialize, Serialize};

use crate::QuitState;

pub const UPDATE_PROGRESS_EVENT: &str = "desktop-update-progress";
pub const PUBKEY_PLACEHOLDER: &str = "REPLACE_WITH_TAURI_SIGNER_PUBLIC_KEY";
const PROGRESS_EMIT_BYTE_STEP: u64 = 128 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAppInfo {
    pub version: String,
    pub updater_configured: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateInfo {
    pub current_version: String,
    pub version: String,
    pub body: Option<String>,
    pub date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateCheckResult {
    pub status: String,
    pub current_version: String,
    pub update: Option<DesktopUpdateInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateProgress {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub progress: Option<u8>,
    pub stage: String,
}

#[derive(Default)]
pub struct PendingUpdateState {
    pub update: tauri::async_runtime::Mutex<Option<Update>>,
}

pub fn is_valid_pubkey(pubkey: Option<&str>) -> bool {
    let Some(raw) = pubkey else {
        return false;
    };
    let trimmed = raw.trim();
    !trimmed.is_empty()
        && trimmed != PUBKEY_PLACEHOLDER
        && !trimmed.starts_with("REPLACE_WITH_")
}

pub fn compute_progress_percent(downloaded: u64, total: Option<u64>) -> Option<u8> {
    let total_bytes = total?;
    if total_bytes == 0 {
        return None;
    }
    let ratio = (downloaded as f64 / total_bytes as f64) * 100.0;
    let rounded = ratio.round().clamp(0.0, 100.0);
    Some(rounded as u8)
}

pub fn read_configured_pubkey(app: &AppHandle) -> Option<String> {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|value| value.get("pubkey"))
        .and_then(|value| value.as_str())
        .map(ToOwned::to_owned)
}

fn to_update_info(update: &Update) -> DesktopUpdateInfo {
    DesktopUpdateInfo {
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        body: update.body.clone(),
        date: update.date.map(|d| d.to_string()),
    }
}

#[tauri::command]
pub fn get_desktop_app_info(app: AppHandle) -> DesktopAppInfo {
    let version = app.package_info().version.to_string();
    let pubkey = read_configured_pubkey(&app);
    DesktopAppInfo {
        version,
        updater_configured: is_valid_pubkey(pubkey.as_deref()),
    }
}

#[tauri::command]
pub async fn check_desktop_update(
    app: AppHandle,
    state: tauri::State<'_, PendingUpdateState>,
) -> Result<DesktopUpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();
    let pubkey = read_configured_pubkey(&app);
    if !is_valid_pubkey(pubkey.as_deref()) {
        let mut guard = state.update.lock().await;
        *guard = None;
        return Ok(DesktopUpdateCheckResult {
            status: "unconfigured".to_string(),
            current_version,
            update: None,
        });
    }

    let updater = app
        .updater()
        .map_err(|err| format!("Không thể khởi tạo trình cập nhật: {err}"))?;
    let maybe_update = updater
        .check()
        .await
        .map_err(|err| format!("Không thể kiểm tra bản cập nhật: {err}"))?;

    let mut guard = state.update.lock().await;
    match maybe_update {
        Some(update) => {
            let info = to_update_info(&update);
            *guard = Some(update);
            Ok(DesktopUpdateCheckResult {
                status: "available".to_string(),
                current_version,
                update: Some(info),
            })
        }
        None => {
            *guard = None;
            Ok(DesktopUpdateCheckResult {
                status: "up-to-date".to_string(),
                current_version,
                update: None,
            })
        }
    }
}

#[tauri::command]
pub async fn install_desktop_update(
    app: AppHandle,
    state: tauri::State<'_, PendingUpdateState>,
) -> Result<(), String> {
    let pubkey = read_configured_pubkey(&app);
    if !is_valid_pubkey(pubkey.as_deref()) {
        return Err("Chưa cấu hình khóa ký cập nhật cho ứng dụng Desktop.".to_string());
    }

    let pending = {
        let mut guard = state.update.lock().await;
        guard.take()
    };

    let update = match pending {
        Some(u) => u,
        None => {
            let updater = app
                .updater()
                .map_err(|err| format!("Không thể khởi tạo trình cập nhật: {err}"))?;
            updater
                .check()
                .await
                .map_err(|err| format!("Không thể kiểm tra bản cập nhật: {err}"))?
                .ok_or_else(|| "Hiện không có bản cập nhật nào để cài đặt.".to_string())?
        }
    };

    let app_for_chunk = app.clone();
    let app_for_finish = app.clone();
    let mut downloaded_bytes: u64 = 0;
    let mut last_emitted_bytes: u64 = 0;
    let mut last_emitted_percent: Option<u8> = None;

    let bytes = update
        .download(
            move |chunk_length, content_length| {
                downloaded_bytes = downloaded_bytes.saturating_add(chunk_length as u64);
                let progress = compute_progress_percent(downloaded_bytes, content_length);
                let percent_changed = progress != last_emitted_percent;
                let enough_bytes =
                    downloaded_bytes.saturating_sub(last_emitted_bytes) >= PROGRESS_EMIT_BYTE_STEP;
                let is_complete = content_length
                    .map(|total| downloaded_bytes >= total)
                    .unwrap_or(false);

                if percent_changed || enough_bytes || is_complete {
                    last_emitted_bytes = downloaded_bytes;
                    last_emitted_percent = progress;
                    let _ = app_for_chunk.emit(
                        UPDATE_PROGRESS_EVENT,
                        DesktopUpdateProgress {
                            downloaded_bytes,
                            total_bytes: content_length,
                            progress,
                            stage: "downloading".to_string(),
                        },
                    );
                }
            },
            move || {
                let _ = app_for_finish.emit(
                    UPDATE_PROGRESS_EVENT,
                    DesktopUpdateProgress {
                        downloaded_bytes: 0,
                        total_bytes: None,
                        progress: Some(100),
                        stage: "installing".to_string(),
                    },
                );
            },
        )
        .await
        .map_err(|err| format!("Không thể tải bản cập nhật: {err}"))?;

    if let Some(quit_state) = app.try_state::<QuitState>() {
        quit_state.quitting.store(true, Ordering::SeqCst);
    }

    if let Err(err) = update.install(bytes) {
        if let Some(quit_state) = app.try_state::<QuitState>() {
            quit_state.quitting.store(false, Ordering::SeqCst);
        }
        return Err(format!("Không thể cài đặt bản cập nhật: {err}"));
    }

    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_updater_pubkey() {
        assert!(!is_valid_pubkey(None));
        assert!(!is_valid_pubkey(Some("")));
        assert!(!is_valid_pubkey(Some("   ")));
        assert!(!is_valid_pubkey(Some(PUBKEY_PLACEHOLDER)));
        assert!(!is_valid_pubkey(Some("REPLACE_WITH_ANYTHING")));
        assert!(is_valid_pubkey(Some(
            "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk="
        )));
    }

    #[test]
    fn computes_progress_percentage_safely() {
        assert_eq!(compute_progress_percent(50, None), None);
        assert_eq!(compute_progress_percent(50, Some(0)), None);
        assert_eq!(compute_progress_percent(0, Some(100)), Some(0));
        assert_eq!(compute_progress_percent(25, Some(100)), Some(25));
        assert_eq!(compute_progress_percent(1, Some(3)), Some(33));
        assert_eq!(compute_progress_percent(150, Some(100)), Some(100));
    }
}

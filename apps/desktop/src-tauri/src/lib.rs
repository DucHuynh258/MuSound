mod local_library;
mod offline_cache;
mod tray;
mod updater;
mod utils;

use local_library::{
    add_folder_to_index, covers_dir_path, index_file_path, load_index, normalize_folder_path,
    remove_folder_from_index, rescan_all_folders, save_index, scan_directory_into_index,
    LocalLibraryIndex,
};
use offline_cache::{
    clear_cache, delete_track_and_file, download_audio_file_with_progress, load_manifest,
    lookup_track_path, offline_cache_dir_path, offline_index_file_path, reconcile_manifest,
    record_downloaded_track, save_manifest, OfflineCacheIndex, OfflineClearResult,
    OfflineDownloadRequest,
};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tray::TrayState;

pub const WINDOW_VISIBILITY_EVENT_NAME: &str = "desktop-window-visibility";

#[derive(Default)]
pub struct QuitState {
    pub quitting: AtomicBool,
}

pub struct WindowVisibilityState {
    pub visible: AtomicBool,
}

impl Default for WindowVisibilityState {
    fn default() -> Self {
        Self {
            visible: AtomicBool::new(true),
        }
    }
}

impl WindowVisibilityState {
    pub fn update(&self, next: bool) -> bool {
        self.visible.swap(next, Ordering::SeqCst) != next
    }
}

pub fn emit_window_visibility(app: &AppHandle, visible: bool) {
    let should_emit = app
        .try_state::<WindowVisibilityState>()
        .map(|state| state.update(visible))
        .unwrap_or(false);
    if should_emit {
        let _ = app.emit(WINDOW_VISIBILITY_EVENT_NAME, visible);
    }
}

#[derive(Default)]
pub struct OfflineCacheState {
    pub manifest_lock: Mutex<()>,
}

fn app_data_paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("Không thể truy cập thư mục dữ liệu ứng dụng: {err}"))?;
    let index_path = index_file_path(&app_data_dir);
    let covers_dir = covers_dir_path(&app_data_dir);
    Ok((index_path, covers_dir))
}

fn offline_cache_paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("Không thể truy cập thư mục dữ liệu ứng dụng: {err}"))?;
    Ok((
        offline_cache_dir_path(&app_data_dir),
        offline_index_file_path(&app_data_dir),
    ))
}

fn grant_offline_cache_scope(app: &AppHandle, cache_dir: &Path) {
    let _ = fs::create_dir_all(cache_dir);
    let _ = app.asset_protocol_scope().allow_directory(cache_dir, true);
}

fn grant_folder_scope(app: &AppHandle, folder_path: &str) {
    let path = Path::new(folder_path);
    if path.exists() {
        let _ = app.asset_protocol_scope().allow_directory(path, true);
    }
}

fn grant_library_scopes(app: &AppHandle, index: &LocalLibraryIndex, covers_dir: &Path) {
    let _ = fs::create_dir_all(covers_dir);
    let _ = app.asset_protocol_scope().allow_directory(covers_dir, true);
    for folder in &index.folders {
        grant_folder_scope(app, folder);
    }
}

#[tauri::command]
fn update_tray_state(
    app: AppHandle,
    title: Option<String>,
    artist: Option<String>,
    is_playing: bool,
) -> Result<(), String> {
    tray::update_tray_display(&app, title.as_deref(), artist.as_deref(), is_playing)
}

#[tauri::command]
async fn pick_local_folder(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app.dialog().file().blocking_pick_folder();
        picked
            .and_then(|file_path| file_path.into_path().ok())
            .map(|path| normalize_folder_path(&path))
    })
    .await
    .map_err(|err| format!("Không thể mở hộp thoại chọn thư mục: {err}"))
}

#[tauri::command]
fn get_local_library(app: AppHandle) -> Result<LocalLibraryIndex, String> {
    let (index_path, covers_dir) = app_data_paths(&app)?;
    let index = load_index(&index_path);
    grant_library_scopes(&app, &index, &covers_dir);
    Ok(index)
}

#[tauri::command]
async fn add_local_folder(app: AppHandle, folder_path: String) -> Result<LocalLibraryIndex, String> {
    let trimmed = folder_path.trim().to_string();
    if trimmed.is_empty() {
        return Err("Đường dẫn thư mục không hợp lệ".to_string());
    }
    let path = PathBuf::from(&trimmed);
    if !path.exists() || !path.is_dir() {
        return Err("Thư mục không tồn tại hoặc không thể truy cập".to_string());
    }

    let (index_path, covers_dir) = app_data_paths(&app)?;
    let normalized = normalize_folder_path(&path);
    grant_folder_scope(&app, &normalized);

    let app_for_scope = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut index = load_index(&index_path);
        add_folder_to_index(&mut index, &normalized);
        scan_directory_into_index(&mut index, Path::new(&normalized), &covers_dir)?;
        save_index(&index_path, &index)?;
        grant_library_scopes(&app_for_scope, &index, &covers_dir);
        Ok(index)
    })
    .await
    .map_err(|err| format!("Không thể quét thư mục nhạc: {err}"))?
}

#[tauri::command]
fn remove_local_folder(app: AppHandle, folder_path: String) -> Result<LocalLibraryIndex, String> {
    let (index_path, covers_dir) = app_data_paths(&app)?;
    let mut index = load_index(&index_path);
    remove_folder_from_index(&mut index, &folder_path, &covers_dir);
    save_index(&index_path, &index)?;
    Ok(index)
}

#[tauri::command]
async fn rescan_local_library(
    app: AppHandle,
    folder_path: Option<String>,
) -> Result<LocalLibraryIndex, String> {
    let (index_path, covers_dir) = app_data_paths(&app)?;
    let app_for_scope = app.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let mut index = load_index(&index_path);
        match folder_path.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
            Some(target) => {
                let normalized = normalize_folder_path(Path::new(&target));
                add_folder_to_index(&mut index, &normalized);
                scan_directory_into_index(&mut index, Path::new(&normalized), &covers_dir)?;
            }
            None => {
                rescan_all_folders(&mut index, &covers_dir)?;
            }
        }
        save_index(&index_path, &index)?;
        grant_library_scopes(&app_for_scope, &index, &covers_dir);
        Ok(index)
    })
    .await
    .map_err(|err| format!("Không thể quét lại thư viện nhạc trên máy: {err}"))?
}

#[tauri::command]
fn get_offline_cache(
    app: AppHandle,
    state: tauri::State<'_, OfflineCacheState>,
) -> Result<OfflineCacheIndex, String> {
    let (cache_dir, index_path) = offline_cache_paths(&app)?;
    grant_offline_cache_scope(&app, &cache_dir);
    let _guard = state
        .manifest_lock
        .lock()
        .map_err(|_| "Không thể truy cập chỉ mục offline".to_string())?;
    let mut index = load_manifest(&index_path);
    if reconcile_manifest(&mut index) {
        let _ = save_manifest(&index_path, &index);
    }
    Ok(index)
}

#[tauri::command]
fn get_offline_track_path(
    app: AppHandle,
    state: tauri::State<'_, OfflineCacheState>,
    track_id: String,
) -> Result<Option<String>, String> {
    let (cache_dir, index_path) = offline_cache_paths(&app)?;
    grant_offline_cache_scope(&app, &cache_dir);
    let _guard = state
        .manifest_lock
        .lock()
        .map_err(|_| "Không thể truy cập chỉ mục offline".to_string())?;
    let index = load_manifest(&index_path);
    Ok(lookup_track_path(&index, &track_id))
}

#[tauri::command]
async fn download_track_offline(
    app: AppHandle,
    state: tauri::State<'_, OfflineCacheState>,
    request: OfflineDownloadRequest,
) -> Result<OfflineCacheIndex, String> {
    let (cache_dir, index_path) = offline_cache_paths(&app)?;
    grant_offline_cache_scope(&app, &cache_dir);
    let app_for_progress = app.clone();
    let record = download_audio_file_with_progress(&cache_dir, &request, |progress| {
        let _ = app_for_progress.emit("offline-download-progress", progress);
    })
    .await?;
    let _guard = state
        .manifest_lock
        .lock()
        .map_err(|_| "Không thể truy cập chỉ mục offline".to_string())?;
    let mut index = load_manifest(&index_path);
    record_downloaded_track(&mut index, record);
    save_manifest(&index_path, &index)?;
    Ok(index)
}

#[tauri::command]
fn delete_offline_track(
    app: AppHandle,
    state: tauri::State<'_, OfflineCacheState>,
    track_id: String,
) -> Result<OfflineCacheIndex, String> {
    let (_cache_dir, index_path) = offline_cache_paths(&app)?;
    let _guard = state
        .manifest_lock
        .lock()
        .map_err(|_| "Không thể truy cập chỉ mục offline".to_string())?;
    let mut index = load_manifest(&index_path);
    delete_track_and_file(&mut index, &track_id);
    save_manifest(&index_path, &index)?;
    Ok(index)
}

#[tauri::command]
fn clear_offline_cache(
    app: AppHandle,
    state: tauri::State<'_, OfflineCacheState>,
) -> Result<OfflineClearResult, String> {
    let (cache_dir, index_path) = offline_cache_paths(&app)?;
    let _guard = state
        .manifest_lock
        .lock()
        .map_err(|_| "Không thể truy cập chỉ mục offline".to_string())?;
    let mut index = load_manifest(&index_path);
    let freed_bytes = clear_cache(&cache_dir, &mut index)?;
    save_manifest(&index_path, &index)?;
    Ok(OfflineClearResult { freed_bytes, index })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(QuitState::default())
        .manage(WindowVisibilityState::default())
        .manage(OfflineCacheState::default())
        .manage(TrayState::default())
        .manage(updater::PendingUpdateState::default())
        .invoke_handler(tauri::generate_handler![
            update_tray_state,
            pick_local_folder,
            get_local_library,
            add_local_folder,
            remove_local_folder,
            rescan_local_library,
            get_offline_cache,
            get_offline_track_path,
            download_track_offline,
            delete_offline_track,
            clear_offline_cache,
            updater::get_desktop_app_info,
            updater::check_desktop_update,
            updater::install_desktop_update
        ])
        .setup(|app| {
            tray::setup_tray(app.handle())?;
            if let Ok((index_path, covers_dir)) = app_data_paths(app.handle()) {
                let index = load_index(&index_path);
                grant_library_scopes(app.handle(), &index, &covers_dir);
            }
            if let Ok((cache_dir, _index_path)) = offline_cache_paths(app.handle()) {
                grant_offline_cache_scope(app.handle(), &cache_dir);
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let is_quitting = window
                    .app_handle()
                    .try_state::<QuitState>()
                    .map(|state| state.quitting.load(Ordering::SeqCst))
                    .unwrap_or(false);
                if !is_quitting {
                    api.prevent_close();
                    let _ = window.hide();
                    emit_window_visibility(window.app_handle(), false);
                }
            }
            WindowEvent::Resized(_) => {
                let is_visible = window.is_visible().unwrap_or(true)
                    && !window.is_minimized().unwrap_or(false);
                emit_window_visibility(window.app_handle(), is_visible);
            }
            WindowEvent::Focused(true) => {
                if window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false) {
                    emit_window_visibility(window.app_handle(), true);
                }
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("error while running MuSound desktop application");
}

#[cfg(test)]
mod tests {
    use super::WindowVisibilityState;

    #[test]
    fn window_visibility_state_reports_only_real_transitions() {
        let state = WindowVisibilityState::default();
        assert!(!state.update(true));
        assert!(state.update(false));
        assert!(!state.update(false));
        assert!(state.update(true));
        assert!(!state.update(true));
    }
}

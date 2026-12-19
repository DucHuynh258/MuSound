mod local_library;
mod tray;

use local_library::{
    add_folder_to_index, covers_dir_path, index_file_path, load_index, normalize_folder_path,
    remove_folder_from_index, rescan_all_folders, save_index, scan_directory_into_index,
    LocalLibraryIndex,
};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tray::TrayState;

#[derive(Default)]
pub struct QuitState {
    pub quitting: AtomicBool,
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(QuitState::default())
        .manage(TrayState::default())
        .invoke_handler(tauri::generate_handler![
            update_tray_state,
            pick_local_folder,
            get_local_library,
            add_local_folder,
            remove_local_folder,
            rescan_local_library
        ])
        .setup(|app| {
            tray::setup_tray(app.handle())?;
            if let Ok((index_path, covers_dir)) = app_data_paths(app.handle()) {
                let index = load_index(&index_path);
                grant_library_scopes(app.handle(), &index, &covers_dir);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let is_quitting = window
                    .app_handle()
                    .try_state::<QuitState>()
                    .map(|state| state.quitting.load(Ordering::SeqCst))
                    .unwrap_or(false);
                if !is_quitting {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running MuSound desktop application");
}

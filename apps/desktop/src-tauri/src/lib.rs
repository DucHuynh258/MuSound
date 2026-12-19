mod tray;

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager, WindowEvent};
use tray::TrayState;

#[derive(Default)]
pub struct QuitState {
    pub quitting: AtomicBool,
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(QuitState::default())
        .manage(TrayState::default())
        .invoke_handler(tauri::generate_handler![update_tray_state])
        .setup(|app| {
            tray::setup_tray(app.handle())?;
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

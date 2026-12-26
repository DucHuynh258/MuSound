use std::sync::{atomic::Ordering, Mutex};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Wry,
};

use crate::QuitState;

pub const TRAY_ID: &str = "main-tray";
pub const TRAY_EVENT_NAME: &str = "tray-action";

pub const MENU_ID_SHOW: &str = "show";
pub const MENU_ID_TOGGLE_PLAY: &str = "toggle-play";
pub const MENU_ID_NEXT: &str = "next";
pub const MENU_ID_PREV: &str = "prev";
pub const MENU_ID_QUIT: &str = "quit";

#[derive(Default)]
pub struct TrayState {
    pub play_pause_item: Mutex<Option<MenuItem<Wry>>>,
}

pub fn format_tray_tooltip(title: Option<&str>, artist: Option<&str>, is_playing: bool) -> String {
    let clean_title = title.map(str::trim).filter(|s| !s.is_empty());
    let Some(track_title) = clean_title else {
        return "MuSound".to_string();
    };

    let clean_artist = artist.map(str::trim).filter(|s| !s.is_empty());
    let track_label = match clean_artist {
        Some(a) => format!("{track_title} - {a}"),
        None => track_title.to_string(),
    };

    let status_label = if is_playing { "Đang phát" } else { "Tạm dừng" };
    format!("MuSound — {status_label}: {track_label}")
}

pub fn format_play_pause_label(has_track: bool, is_playing: bool) -> &'static str {
    if !has_track {
        "Phát / Tạm dừng"
    } else if is_playing {
        "Tạm dừng"
    } else {
        "Phát"
    }
}

pub fn parse_tray_menu_action(id: &str) -> Option<&'static str> {
    match id {
        MENU_ID_SHOW => Some(MENU_ID_SHOW),
        MENU_ID_TOGGLE_PLAY => Some(MENU_ID_TOGGLE_PLAY),
        MENU_ID_NEXT => Some(MENU_ID_NEXT),
        MENU_ID_PREV => Some(MENU_ID_PREV),
        MENU_ID_QUIT => Some(MENU_ID_QUIT),
        _ => None,
    }
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        crate::emit_window_visibility(app, true);
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, MENU_ID_SHOW, "Hiện MuSound", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let toggle_play_item = MenuItem::with_id(
        app,
        MENU_ID_TOGGLE_PLAY,
        format_play_pause_label(false, false),
        true,
        None::<&str>,
    )?;
    let next_item = MenuItem::with_id(app, MENU_ID_NEXT, "Bài tiếp theo", true, None::<&str>)?;
    let prev_item = MenuItem::with_id(app, MENU_ID_PREV, "Bài trước", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, MENU_ID_QUIT, "Thoát", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &sep1,
            &toggle_play_item,
            &next_item,
            &prev_item,
            &sep2,
            &quit_item,
        ],
    )?;

    if let Some(tray_state) = app.try_state::<TrayState>() {
        if let Ok(mut guard) = tray_state.play_pause_item.lock() {
            *guard = Some(toggle_play_item);
        }
    }

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip(format_tray_tooltip(None, None, false))
        .show_menu_on_left_click(false)
        .on_menu_event(|app_handle, event| {
            let Some(action) = parse_tray_menu_action(event.id().as_ref()) else {
                return;
            };
            match action {
                MENU_ID_SHOW => show_main_window(app_handle),
                MENU_ID_QUIT => {
                    if let Some(quit_state) = app_handle.try_state::<QuitState>() {
                        quit_state.quitting.store(true, Ordering::SeqCst);
                    }
                    app_handle.exit(0);
                }
                playback_action => {
                    let _ = app_handle.emit(TRAY_EVENT_NAME, playback_action);
                }
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

pub fn update_tray_display(
    app: &AppHandle,
    title: Option<&str>,
    artist: Option<&str>,
    is_playing: bool,
) -> Result<(), String> {
    let tooltip = format_tray_tooltip(title, artist, is_playing);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_tooltip(Some(tooltip))
            .map_err(|err| err.to_string())?;
    }

    let has_track = title.map(str::trim).filter(|s| !s.is_empty()).is_some();
    let label = format_play_pause_label(has_track, is_playing);
    if let Some(tray_state) = app.try_state::<TrayState>() {
        if let Ok(guard) = tray_state.play_pause_item.lock() {
            if let Some(item) = guard.as_ref() {
                item.set_text(label).map_err(|err| err.to_string())?;
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_tray_tooltip_for_empty_playing_and_paused_states() {
        assert_eq!(format_tray_tooltip(None, None, false), "MuSound");
        assert_eq!(format_tray_tooltip(Some("   "), Some("Artist"), true), "MuSound");
        assert_eq!(
            format_tray_tooltip(Some("Nàng Thơ"), Some("Hoàng Dũng"), true),
            "MuSound — Đang phát: Nàng Thơ - Hoàng Dũng"
        );
        assert_eq!(
            format_tray_tooltip(Some("Nơi Này Có Anh"), Some("Sơn Tùng M-TP"), false),
            "MuSound — Tạm dừng: Nơi Này Có Anh - Sơn Tùng M-TP"
        );
        assert_eq!(
            format_tray_tooltip(Some("Instrumental Demo"), None, true),
            "MuSound — Đang phát: Instrumental Demo"
        );
    }

    #[test]
    fn formats_play_pause_menu_label() {
        assert_eq!(format_play_pause_label(false, false), "Phát / Tạm dừng");
        assert_eq!(format_play_pause_label(true, true), "Tạm dừng");
        assert_eq!(format_play_pause_label(true, false), "Phát");
    }

    #[test]
    fn maps_valid_tray_menu_ids_and_ignores_unknown_ids() {
        assert_eq!(parse_tray_menu_action("show"), Some("show"));
        assert_eq!(parse_tray_menu_action("toggle-play"), Some("toggle-play"));
        assert_eq!(parse_tray_menu_action("next"), Some("next"));
        assert_eq!(parse_tray_menu_action("prev"), Some("prev"));
        assert_eq!(parse_tray_menu_action("quit"), Some("quit"));
        assert_eq!(parse_tray_menu_action("invalid"), None);
    }
}

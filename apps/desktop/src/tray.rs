use tray_icon::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tray_icon::{Icon, MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};

pub const MENU_ID_SHOW: &str = "show";
pub const MENU_ID_TOGGLE_PLAY: &str = "toggle-play";
pub const MENU_ID_NEXT: &str = "next";
pub const MENU_ID_PREV: &str = "prev";
pub const MENU_ID_QUIT: &str = "quit";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayAction {
    Show,
    TogglePlay,
    Next,
    Prev,
    Quit,
}

pub struct TrayController {
    _tray: TrayIcon,
    play_pause_item: MenuItem,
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
    let status = if is_playing { "Đang phát" } else { "Tạm dừng" };
    format!("MuSound — {status}: {track_label}")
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

fn load_tray_icon() -> Result<Icon, String> {
    let png_bytes = include_bytes!("../assets/icons/32x32.png");
    let img = image::load_from_memory(png_bytes)
        .map_err(|err| format!("Không thể đọc icon khay hệ thống: {err}"))?
        .to_rgba8();
    let (width, height) = img.dimensions();
    Icon::from_rgba(img.into_raw(), width, height)
        .map_err(|err| format!("Không thể tạo icon khay hệ thống: {err}"))
}

impl TrayController {
    pub fn new<F>(on_action: F) -> Result<Self, String>
    where
        F: Fn(TrayAction) + Send + Sync + 'static,
    {
        let show_item = MenuItem::with_id(MENU_ID_SHOW, "Hiện MuSound", true, None);
        let sep1 = PredefinedMenuItem::separator();
        let play_pause_item =
            MenuItem::with_id(MENU_ID_TOGGLE_PLAY, format_play_pause_label(false, false), true, None);
        let next_item = MenuItem::with_id(MENU_ID_NEXT, "Bài tiếp theo", true, None);
        let prev_item = MenuItem::with_id(MENU_ID_PREV, "Bài trước", true, None);
        let sep2 = PredefinedMenuItem::separator();
        let quit_item = MenuItem::with_id(MENU_ID_QUIT, "Thoát", true, None);

        let menu = Menu::new();
        menu.append_items(&[
            &show_item,
            &sep1,
            &play_pause_item,
            &next_item,
            &prev_item,
            &sep2,
            &quit_item,
        ])
        .map_err(|err| format!("Không thể tạo menu khay hệ thống: {err}"))?;

        let icon = load_tray_icon()?;
        let tray = TrayIconBuilder::new()
            .with_menu(Box::new(menu))
            .with_tooltip("MuSound")
            .with_icon(icon)
            .with_menu_on_left_click(false)
            .build()
            .map_err(|err| format!("Không thể khởi tạo khay hệ thống: {err}"))?;

        let cb_menu = std::sync::Arc::new(on_action);
        let cb_icon = std::sync::Arc::clone(&cb_menu);

        MenuEvent::set_event_handler(Some(move |event: MenuEvent| {
            let action = match event.id.as_ref() {
                MENU_ID_SHOW => Some(TrayAction::Show),
                MENU_ID_TOGGLE_PLAY => Some(TrayAction::TogglePlay),
                MENU_ID_NEXT => Some(TrayAction::Next),
                MENU_ID_PREV => Some(TrayAction::Prev),
                MENU_ID_QUIT => Some(TrayAction::Quit),
                _ => None,
            };
            if let Some(a) = action {
                cb_menu(a);
            }
        }));

        TrayIconEvent::set_event_handler(Some(move |event: TrayIconEvent| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                cb_icon(TrayAction::Show);
            }
        }));

        Ok(Self {
            _tray: tray,
            play_pause_item,
        })
    }

    pub fn update_display(&self, title: Option<&str>, artist: Option<&str>, is_playing: bool) {
        let tooltip = format_tray_tooltip(title, artist, is_playing);
        let _ = self._tray.set_tooltip(Some(tooltip));
        let has_track = title.map(str::trim).filter(|s| !s.is_empty()).is_some();
        self.play_pause_item
            .set_text(format_play_pause_label(has_track, is_playing));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_tray_tooltip_and_label() {
        assert_eq!(format_tray_tooltip(None, None, false), "MuSound");
        assert_eq!(
            format_tray_tooltip(Some("Nàng Thơ"), Some("Hoàng Dũng"), true),
            "MuSound — Đang phát: Nàng Thơ - Hoàng Dũng"
        );
        assert_eq!(format_play_pause_label(false, false), "Phát / Tạm dừng");
        assert_eq!(format_play_pause_label(true, true), "Tạm dừng");
        assert_eq!(format_play_pause_label(true, false), "Phát");
    }
}

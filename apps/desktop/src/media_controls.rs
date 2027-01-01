use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, PlatformConfig};
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaAction {
    Play,
    Pause,
    Toggle,
    Next,
    Previous,
    Stop,
}

pub struct MediaController {
    controls: MediaControls,
}

impl MediaController {
    pub fn try_new<W, F>(window: &W, on_action: F) -> Option<Self>
    where
        W: HasWindowHandle,
        F: Fn(MediaAction) + Send + Sync + 'static,
    {
        #[cfg(target_os = "windows")]
        let hwnd = {
            let handle = window.window_handle().ok()?;
            match handle.as_raw() {
                RawWindowHandle::Win32(h) => Some(h.hwnd.get() as *mut std::ffi::c_void),
                _ => return None,
            }
        };

        #[cfg(not(target_os = "windows"))]
        let hwnd = {
            let _ = window;
            None
        };

        let config = PlatformConfig {
            dbus_name: "musound",
            display_name: "MuSound",
            hwnd,
        };

        let mut controls = match MediaControls::new(config) {
            Ok(c) => c,
            Err(err) => {
                eprintln!("SMTC/MediaControls unavailable: {err:?}");
                return None;
            }
        };

        if let Err(err) = controls.attach(move |event: MediaControlEvent| {
            let action = match event {
                MediaControlEvent::Play => Some(MediaAction::Play),
                MediaControlEvent::Pause => Some(MediaAction::Pause),
                MediaControlEvent::Toggle => Some(MediaAction::Toggle),
                MediaControlEvent::Next => Some(MediaAction::Next),
                MediaControlEvent::Previous => Some(MediaAction::Previous),
                MediaControlEvent::Stop => Some(MediaAction::Stop),
                _ => None,
            };
            if let Some(a) = action {
                on_action(a);
            }
        }) {
            eprintln!("Failed to attach media controls handler: {err:?}");
            return None;
        }

        Some(Self { controls })
    }

    pub fn update_metadata(&mut self, title: &str, artist: &str, duration_sec: u64) {
        let _ = self.controls.set_metadata(MediaMetadata {
            title: Some(title),
            artist: Some(artist),
            album: None,
            cover_url: None,
            duration: (duration_sec > 0).then(|| Duration::from_secs(duration_sec)),
        });
    }

    pub fn set_playback(&mut self, has_track: bool, is_playing: bool) {
        let state = if !has_track {
            MediaPlayback::Stopped
        } else if is_playing {
            MediaPlayback::Playing { progress: None }
        } else {
            MediaPlayback::Paused { progress: None }
        };
        let _ = self.controls.set_playback(state);
    }
}

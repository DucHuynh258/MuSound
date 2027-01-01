use std::time::{Duration, Instant};

pub const FADE_OUT_MS: u64 = 5_000;
pub const MIN_CUSTOM_MINUTES: u32 = 1;
pub const MAX_CUSTOM_MINUTES: u32 = 480;
#[allow(dead_code)]
pub const EXTEND_MINUTES: u32 = 5;

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum SleepTimerMode {
    #[default]
    Off,
    Countdown {
        ends_at: Instant,
    },
    EndOfTrack,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SleepTimerTick {
    pub expired: bool,
    pub fade_gain: f32,
    pub progress: f32,
    pub label: String,
}

#[derive(Debug, Default)]
pub struct SleepTimerState {
    mode: SleepTimerMode,
    total_duration_ms: u64,
}

impl SleepTimerState {
    pub fn set_countdown_minutes(&mut self, minutes: u32, now: Instant) -> Option<u32> {
        let clamped = minutes.clamp(MIN_CUSTOM_MINUTES, MAX_CUSTOM_MINUTES);
        let duration = Duration::from_secs(u64::from(clamped) * 60);
        self.mode = SleepTimerMode::Countdown {
            ends_at: now + duration,
        };
        self.total_duration_ms = duration.as_millis() as u64;
        Some(clamped)
    }

    #[allow(dead_code)]
    pub fn parse_and_set_custom(&mut self, raw: &str, now: Instant) -> Option<u32> {
        let trimmed = raw.trim();
        if trimmed.is_empty() || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let parsed: u32 = trimmed.parse().ok()?;
        if !(MIN_CUSTOM_MINUTES..=MAX_CUSTOM_MINUTES).contains(&parsed) {
            return None;
        }
        self.set_countdown_minutes(parsed, now)
    }

    pub fn extend_minutes(&mut self, minutes: u32, now: Instant) -> bool {
        let SleepTimerMode::Countdown { ends_at } = self.mode else {
            return false;
        };
        let current_remaining = ends_at.saturating_duration_since(now);
        let max_duration = Duration::from_secs(u64::from(MAX_CUSTOM_MINUTES) * 60);
        let next_remaining = current_remaining
            .saturating_add(Duration::from_secs(u64::from(minutes) * 60))
            .min(max_duration);
        self.mode = SleepTimerMode::Countdown {
            ends_at: now + next_remaining,
        };
        self.total_duration_ms = self.total_duration_ms.max(next_remaining.as_millis() as u64);
        true
    }

    pub fn set_end_of_track(&mut self) {
        self.mode = SleepTimerMode::EndOfTrack;
        self.total_duration_ms = 0;
    }

    pub fn cancel(&mut self) {
        self.mode = SleepTimerMode::Off;
        self.total_duration_ms = 0;
    }

    pub fn mode_str(&self) -> &'static str {
        match self.mode {
            SleepTimerMode::Off => "off",
            SleepTimerMode::Countdown { .. } => "countdown",
            SleepTimerMode::EndOfTrack => "end_of_track",
        }
    }

    pub fn is_countdown(&self) -> bool {
        matches!(self.mode, SleepTimerMode::Countdown { .. })
    }

    pub fn remaining_ms(&self, now: Instant) -> u64 {
        match self.mode {
            SleepTimerMode::Countdown { ends_at } => {
                ends_at.saturating_duration_since(now).as_millis() as u64
            }
            SleepTimerMode::Off | SleepTimerMode::EndOfTrack => 0,
        }
    }

    pub fn fade_gain(&self, now: Instant, is_playing: bool) -> f32 {
        let rem = self.remaining_ms(now);
        if !matches!(self.mode, SleepTimerMode::Countdown { .. })
            || !is_playing
            || rem >= FADE_OUT_MS
        {
            return 1.0;
        }
        (rem as f32 / FADE_OUT_MS as f32).clamp(0.0, 1.0)
    }

    pub fn label(&self, now: Instant) -> String {
        match self.mode {
            SleepTimerMode::Off => String::new(),
            SleepTimerMode::EndOfTrack => "Hết bài này".to_string(),
            SleepTimerMode::Countdown { .. } => format_remaining_ms(self.remaining_ms(now)),
        }
    }

    pub fn progress(&self, now: Instant) -> f32 {
        match self.mode {
            SleepTimerMode::Off => 0.0,
            SleepTimerMode::EndOfTrack => 1.0,
            SleepTimerMode::Countdown { .. } => {
                if self.total_duration_ms == 0 {
                    0.0
                } else {
                    (self.remaining_ms(now) as f32 / self.total_duration_ms as f32).clamp(0.0, 1.0)
                }
            }
        }
    }

    pub fn tick(&mut self, now: Instant, is_playing: bool) -> SleepTimerTick {
        if let SleepTimerMode::Countdown { ends_at } = self.mode {
            if now >= ends_at {
                self.mode = SleepTimerMode::Off;
                self.total_duration_ms = 0;
                return SleepTimerTick {
                    expired: true,
                    fade_gain: 1.0,
                    progress: 0.0,
                    label: String::new(),
                };
            }
            let fade_gain = self.fade_gain(now, is_playing);
            let progress = self.progress(now);
            let label = format_remaining_ms(self.remaining_ms(now));
            return SleepTimerTick {
                expired: false,
                fade_gain,
                progress,
                label,
            };
        }
        SleepTimerTick {
            expired: false,
            fade_gain: 1.0,
            progress: self.progress(now),
            label: self.label(now),
        }
    }

    pub fn consume_end_of_track(&mut self) -> bool {
        if self.mode == SleepTimerMode::EndOfTrack {
            self.mode = SleepTimerMode::Off;
            self.total_duration_ms = 0;
            true
        } else {
            false
        }
    }
}

pub fn format_remaining_ms(remaining_ms: u64) -> String {
    let total_sec = remaining_ms.div_ceil(1000);
    let hours = total_sec / 3600;
    let minutes = (total_sec % 3600) / 60;
    let seconds = total_sec % 60;
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes}:{seconds:02}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_remaining_ms_with_ceil_seconds() {
        assert_eq!(format_remaining_ms(0), "0:00");
        assert_eq!(format_remaining_ms(1), "0:01");
        assert_eq!(format_remaining_ms(5_000), "0:05");
        assert_eq!(format_remaining_ms(60_000), "1:00");
        assert_eq!(format_remaining_ms(900_000), "15:00");
        assert_eq!(format_remaining_ms(3_600_000), "1:00:00");
        assert_eq!(format_remaining_ms(3_661_000), "1:01:01");
    }

    #[test]
    fn parses_custom_minutes_strictly() {
        let mut timer = SleepTimerState::default();
        let now = Instant::now();
        assert_eq!(timer.parse_and_set_custom("0", now), None);
        assert_eq!(timer.parse_and_set_custom("-5", now), None);
        assert_eq!(timer.parse_and_set_custom("481", now), None);
        assert_eq!(timer.parse_and_set_custom("10.5", now), None);
        assert_eq!(timer.parse_and_set_custom("  ", now), None);
        assert_eq!(timer.parse_and_set_custom("15m", now), None);
        assert_eq!(timer.mode_str(), "off");

        assert_eq!(timer.parse_and_set_custom(" 45 ", now), Some(45));
        assert_eq!(timer.mode_str(), "countdown");
        assert_eq!(timer.label(now), "45:00");
    }

    #[test]
    fn clamps_presets_and_extend_cap() {
        let mut timer = SleepTimerState::default();
        let now = Instant::now();
        assert!(!timer.extend_minutes(EXTEND_MINUTES, now));

        assert_eq!(timer.set_countdown_minutes(0, now), Some(MIN_CUSTOM_MINUTES));
        assert_eq!(timer.remaining_ms(now), 60_000);

        assert_eq!(timer.set_countdown_minutes(999, now), Some(MAX_CUSTOM_MINUTES));
        assert_eq!(timer.remaining_ms(now), u64::from(MAX_CUSTOM_MINUTES) * 60_000);

        assert_eq!(timer.set_countdown_minutes(478, now), Some(478));
        assert!(timer.extend_minutes(EXTEND_MINUTES, now));
        assert_eq!(timer.remaining_ms(now), u64::from(MAX_CUSTOM_MINUTES) * 60_000);
    }

    #[test]
    fn applies_fade_out_curve_and_expires() {
        let mut timer = SleepTimerState::default();
        let start = Instant::now();
        timer.set_countdown_minutes(1, start);
        let ends = start + Duration::from_secs(60);

        let t1 = timer.tick(ends - Duration::from_secs(10), true);
        assert!(!t1.expired);
        assert_eq!(t1.fade_gain, 1.0);
        assert!((t1.progress - (10.0 / 60.0)).abs() < 0.01);
        assert_eq!(t1.label, "0:10");

        let t2 = timer.tick(ends - Duration::from_millis(2_500), true);
        assert!(!t2.expired);
        assert!((t2.fade_gain - 0.5).abs() < 0.01);

        let t3 = timer.tick(ends - Duration::from_millis(2_500), false);
        assert!(!t3.expired);
        assert_eq!(t3.fade_gain, 1.0);

        assert!(timer.extend_minutes(EXTEND_MINUTES, ends - Duration::from_millis(2_500)));
        let t4 = timer.tick(ends - Duration::from_millis(2_500), true);
        assert!(!t4.expired);
        assert_eq!(t4.fade_gain, 1.0);

        let exp = timer.tick(ends + Duration::from_secs(EXTEND_MINUTES as u64 * 60), true);
        assert!(exp.expired);
        assert_eq!(exp.fade_gain, 1.0);
        assert_eq!(timer.mode_str(), "off");
    }

    #[test]
    fn handles_end_of_track_single_shot() {
        let mut timer = SleepTimerState::default();
        assert!(!timer.consume_end_of_track());
        timer.set_end_of_track();
        assert_eq!(timer.mode_str(), "end_of_track");
        assert_eq!(timer.label(Instant::now()), "Hết bài này");
        assert_eq!(timer.fade_gain(Instant::now(), true), 1.0);
        assert!(timer.consume_end_of_track());
        assert_eq!(timer.mode_str(), "off");
        assert!(!timer.consume_end_of_track());
    }
}

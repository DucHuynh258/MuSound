use crate::models::{LyricLine, NonMusicSegment};

pub const MAX_LYRICS_OFFSET_SEC: f64 = 600.0;

fn round_millis(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

/// Parses LRC-formatted synced lyrics (`[mm:ss.xx]`, multi-timestamp lines) into sorted lines.
pub fn parse_lrc(raw: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    for raw_line in raw.lines() {
        let mut rest = raw_line;
        let mut timestamps = Vec::new();
        while rest.starts_with('[') {
            let Some(close_idx) = rest.find(']') else {
                break;
            };
            let tag = &rest[1..close_idx];
            if let Some(sec) = parse_lrc_timestamp(tag) {
                timestamps.push(sec);
                rest = &rest[close_idx + 1..];
            } else {
                break;
            }
        }
        if timestamps.is_empty() {
            continue;
        }
        let text = strip_inline_lrc_tags(rest).trim().to_string();
        if text.is_empty() {
            continue;
        }
        for time_sec in timestamps {
            lines.push(LyricLine { time_sec, text: text.clone() });
        }
    }
    lines.sort_by(|a, b| a.time_sec.total_cmp(&b.time_sec));
    lines
}

fn parse_lrc_timestamp(tag: &str) -> Option<f64> {
    let (min_str, sec_part) = tag.split_once(':')?;
    if min_str.is_empty() || min_str.len() > 3 || !min_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let (sec_str, frac_str) = match sec_part.split_once('.') {
        Some((s, f)) => (s, Some(f)),
        None => (sec_part, None),
    };
    if sec_str.len() != 2 || !sec_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let mins: f64 = min_str.parse().ok()?;
    let secs: f64 = sec_str.parse().ok()?;
    let frac = match frac_str {
        Some(f) if (1..=3).contains(&f.len()) && f.bytes().all(|b| b.is_ascii_digit()) => {
            format!("0.{f}").parse::<f64>().ok()?
        }
        None => 0.0,
        _ => return None,
    };
    Some(round_millis(mins * 60.0 + secs + frac))
}

fn strip_inline_lrc_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(open) = rest.find('[') {
        out.push_str(&rest[..open]);
        let after_open = &rest[open + 1..];
        if let Some(close) = after_open.find(']') {
            let tag = &after_open[..close];
            if parse_lrc_timestamp(tag).is_some() {
                rest = &after_open[close + 1..];
                continue;
            }
        }
        out.push('[');
        rest = after_open;
    }
    out.push_str(rest);
    out
}

/// Returns active lyric index or `-1` when before the first timestamp or empty.
pub fn find_active_lyric_index(lines: &[LyricLine], current_time_sec: f64) -> isize {
    if lines.is_empty() || !current_time_sec.is_finite() || current_time_sec < lines[0].time_sec {
        return -1;
    }
    let mut low = 0usize;
    let mut high = lines.len();
    while low < high {
        let mid = low + (high - low) / 2;
        if lines[mid].time_sec <= current_time_sec {
            low = mid + 1;
        } else {
            high = mid;
        }
    }
    low.saturating_sub(1) as isize
}

pub fn normalize_non_music_segments(segments: &[NonMusicSegment]) -> Vec<NonMusicSegment> {
    let mut valid: Vec<NonMusicSegment> = segments
        .iter()
        .filter(|s| s.start_sec.is_finite() && s.end_sec.is_finite() && s.start_sec >= 0.0 && s.end_sec > s.start_sec)
        .map(|s| NonMusicSegment {
            start_sec: round_millis(s.start_sec),
            end_sec: round_millis(s.end_sec),
        })
        .filter(|s| s.end_sec > s.start_sec)
        .collect();
    if valid.len() <= 1 {
        return valid;
    }
    valid.sort_by(|a, b| a.start_sec.total_cmp(&b.start_sec).then_with(|| a.end_sec.total_cmp(&b.end_sec)));
    let mut merged = vec![valid[0].clone()];
    for seg in valid.into_iter().skip(1) {
        let last = merged.last_mut().unwrap();
        if seg.start_sec <= last.end_sec {
            last.end_sec = last.end_sec.max(seg.end_sec);
        } else {
            merged.push(seg);
        }
    }
    merged
}

pub fn playback_time_to_lyric_time(
    playback_sec: f64,
    segments: &[NonMusicSegment],
    offset_sec: f64,
) -> f64 {
    if !playback_sec.is_finite() {
        return 0.0;
    }
    let safe_offset = if offset_sec.is_finite() { offset_sec } else { 0.0 };
    let normalized = normalize_non_music_segments(segments);
    let mut removed = 0.0;
    for seg in normalized {
        if seg.end_sec <= playback_sec {
            removed += seg.end_sec - seg.start_sec;
        } else if seg.start_sec < playback_sec {
            removed += playback_sec - seg.start_sec;
        } else {
            break;
        }
    }
    round_millis(playback_sec - removed - safe_offset)
}

pub fn lyric_time_to_playback_time(
    lyric_time_sec: f64,
    segments: &[NonMusicSegment],
    offset_sec: f64,
) -> f64 {
    if !lyric_time_sec.is_finite() {
        return 0.0;
    }
    let safe_offset = if offset_sec.is_finite() { offset_sec } else { 0.0 };
    let mut video_time = (lyric_time_sec + safe_offset).max(0.0);
    for seg in normalize_non_music_segments(segments) {
        if seg.start_sec <= video_time {
            video_time += seg.end_sec - seg.start_sec;
        } else {
            break;
        }
    }
    round_millis(video_time)
}

pub fn clamp_offset_sec(offset_sec: f64) -> f64 {
    if !offset_sec.is_finite() {
        return 0.0;
    }
    round_millis(offset_sec.clamp(-MAX_LYRICS_OFFSET_SEC, MAX_LYRICS_OFFSET_SEC))
}

pub fn compute_sync_offset_for_line(
    playback_sec: f64,
    line_time_sec: f64,
    segments: &[NonMusicSegment],
) -> f64 {
    let music_time = playback_time_to_lyric_time(playback_sec, segments, 0.0);
    let safe_line_time = if line_time_sec.is_finite() { line_time_sec } else { 0.0 };
    clamp_offset_sec(music_time - safe_line_time)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_lrc_multi_timestamps_and_finds_active_line() {
        let raw = "[ti:Test]\n[00:10.50]First line\n[00:20.00][01:05.25]Chorus\n[00:30.00]\n";
        let lines = parse_lrc(raw);
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].time_sec, 10.5);
        assert_eq!(lines[1].text, "Chorus");
        assert_eq!(lines[2].time_sec, 65.25);

        assert_eq!(find_active_lyric_index(&lines, 5.0), -1);
        assert_eq!(find_active_lyric_index(&lines, 10.5), 0);
        assert_eq!(find_active_lyric_index(&lines, 25.0), 1);
        assert_eq!(find_active_lyric_index(&lines, 90.0), 2);
    }

    #[test]
    fn maps_between_playback_and_lyric_time_with_segments_and_offset() {
        let segs = vec![
            NonMusicSegment { start_sec: 0.0, end_sec: 10.0 },
            NonMusicSegment { start_sec: 8.0, end_sec: 12.0 },
        ];
        assert_eq!(playback_time_to_lyric_time(25.0, &segs, 1.5), 11.5);
        assert_eq!(lyric_time_to_playback_time(11.5, &segs, 1.5), 25.0);
        assert_eq!(clamp_offset_sec(999.0), MAX_LYRICS_OFFSET_SEC);
    }

    #[test]
    fn computes_sync_offset_for_line_with_segments_and_clamping() {
        let intro_only = vec![NonMusicSegment { start_sec: 0.0, end_sec: 20.0 }];
        assert_eq!(compute_sync_offset_for_line(35.0, 12.5, &intro_only), 2.5);
        assert_eq!(compute_sync_offset_for_line(35.0, 18.0, &intro_only), -3.0);
        assert_eq!(compute_sync_offset_for_line(2000.0, 10.0, &[]), MAX_LYRICS_OFFSET_SEC);
        assert_eq!(compute_sync_offset_for_line(10.0, 2000.0, &[]), -MAX_LYRICS_OFFSET_SEC);
    }
}

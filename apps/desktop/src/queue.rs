use crate::models::PlayableTrack;
use std::collections::{HashMap, HashSet};

pub const AUTOPLAY_MAX_UPCOMING: usize = 8;
pub const AUTOPLAY_REFILL_THRESHOLD: usize = 3;
const MAX_HISTORY_STACK: usize = 50;
const MAX_RECENT_IDS: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RepeatMode {
    Off,
    All,
    One,
}

impl RepeatMode {
    pub fn next(self) -> Self {
        match self {
            RepeatMode::Off => RepeatMode::All,
            RepeatMode::All => RepeatMode::One,
            RepeatMode::One => RepeatMode::Off,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            RepeatMode::Off => "off",
            RepeatMode::All => "all",
            RepeatMode::One => "one",
        }
    }
}

pub struct QueueState {
    pub current_track: Option<PlayableTrack>,
    pub queue: Vec<PlayableTrack>,
    pub queue_index: usize,
    pub history_stack: Vec<PlayableTrack>,
    pub is_shuffled: bool,
    pub repeat_mode: RepeatMode,
    pub autoplay_enabled: bool,
    pub discovery_mode: String,
    pub radio_seed_track: Option<PlayableTrack>,
    pub manual_queue_ids: HashSet<String>,
    pub reason_labels: HashMap<String, String>,
    pub liked_ids: HashSet<String>,
    pub recently_played_ids: Vec<String>,
}

impl Default for QueueState {
    fn default() -> Self {
        Self {
            current_track: None,
            queue: Vec::new(),
            queue_index: 0,
            history_stack: Vec::new(),
            is_shuffled: false,
            repeat_mode: RepeatMode::Off,
            autoplay_enabled: true,
            discovery_mode: "balanced".to_string(),
            radio_seed_track: None,
            manual_queue_ids: HashSet::new(),
            reason_labels: HashMap::new(),
            liked_ids: HashSet::new(),
            recently_played_ids: Vec::new(),
        }
    }
}

impl QueueState {
    fn record_recent(&mut self, track_id: &str) {
        self.recently_played_ids.retain(|id| id != track_id);
        self.recently_played_ids.insert(0, track_id.to_string());
        if self.recently_played_ids.len() > MAX_RECENT_IDS {
            self.recently_played_ids.truncate(MAX_RECENT_IDS);
        }
    }

    fn push_history(&mut self, track: PlayableTrack) {
        self.history_stack.push(track);
        if self.history_stack.len() > MAX_HISTORY_STACK {
            let overflow = self.history_stack.len() - MAX_HISTORY_STACK;
            self.history_stack.drain(0..overflow);
        }
    }

    pub fn play_now(&mut self, track: PlayableTrack, new_queue: Option<Vec<PlayableTrack>>) -> PlayableTrack {
        self.radio_seed_track = None;
        self.manual_queue_ids.clear();
        self.reason_labels.clear();

        if let Some(prev) = self.current_track.take() {
            if prev.id != track.id {
                self.push_history(prev);
            }
        }
        let mut upcoming = Vec::new();
        upcoming.push(track.clone());
        if let Some(list) = new_queue {
            for item in list {
                if item.id != track.id && !upcoming.iter().any(|existing| existing.id == item.id) {
                    self.manual_queue_ids.insert(item.id.clone());
                    upcoming.push(item);
                }
            }
        }
        self.record_recent(&track.id);
        self.queue = upcoming;
        self.queue_index = 0;
        self.current_track = Some(track.clone());
        track
    }

    pub fn play_from_list(&mut self, list: &[PlayableTrack], start_index: usize) -> Option<PlayableTrack> {
        let track = list.get(start_index)?.clone();
        let ordered: Vec<PlayableTrack> = list.iter().skip(start_index).cloned().collect();
        Some(self.play_now(track, Some(ordered)))
    }

    pub fn play_capped_context(
        &mut self,
        list: &[PlayableTrack],
        start_index: usize,
        max_upcoming: usize,
        is_suggestion: bool,
        reason_label: Option<&str>,
    ) -> Option<PlayableTrack> {
        let track = list.get(start_index)?.clone();
        let mut upcoming = Vec::with_capacity(max_upcoming);
        for item in list.iter().skip(start_index + 1) {
            if upcoming.len() >= max_upcoming {
                break;
            }
            if item.id == track.id || upcoming.iter().any(|existing: &PlayableTrack| existing.id == item.id) {
                continue;
            }
            upcoming.push(item.clone());
        }
        let played = self.play_now(track, None);
        for item in upcoming {
            if is_suggestion {
                if let Some(label) = reason_label {
                    self.reason_labels.insert(item.id.clone(), label.to_string());
                }
            } else {
                self.manual_queue_ids.insert(item.id.clone());
            }
            self.queue.push(item);
        }
        Some(played)
    }

    pub fn reorder_queue(&mut self, from_index: usize, to_index: usize) -> bool {
        if from_index == 0
            || to_index == 0
            || from_index >= self.queue.len()
            || to_index >= self.queue.len()
            || from_index == to_index
        {
            return false;
        }
        let item = self.queue.remove(from_index);
        self.queue.insert(to_index, item);
        true
    }

    pub fn clear_upcoming(&mut self) {
        if self.queue.len() > 1 {
            self.queue.truncate(1);
        }
        self.manual_queue_ids.clear();
        self.reason_labels.clear();
    }

    pub fn start_radio(&mut self, track: PlayableTrack) -> bool {
        if track.is_local() {
            return false;
        }
        let is_same = self
            .current_track
            .as_ref()
            .map(|c| c.id == track.id)
            .unwrap_or(false);
        if !is_same {
            if let Some(prev) = self.current_track.take() {
                self.push_history(prev);
            }
            self.queue = vec![track.clone()];
            self.queue_index = 0;
            self.current_track = Some(track.clone());
            self.record_recent(&track.id);
        } else {
            self.clear_autoplay_suggestions();
        }
        self.manual_queue_ids.clear();
        self.reason_labels.clear();
        self.queue.truncate(1);
        self.autoplay_enabled = true;
        self.radio_seed_track = Some(track);
        true
    }

    pub fn clear_radio_seed(&mut self) {
        self.radio_seed_track = None;
    }

    pub fn clear_autoplay_suggestions(&mut self) {
        if self.queue.len() <= 1 {
            return;
        }
        let current = self.queue[0].clone();
        let manual: Vec<PlayableTrack> = self
            .queue
            .iter()
            .skip(1)
            .filter(|t| self.manual_queue_ids.contains(&t.id))
            .cloned()
            .collect();
        self.queue = std::iter::once(current).chain(manual).collect();
        self.reason_labels.clear();
    }

    pub fn play_queue_index(&mut self, index: usize) -> Option<PlayableTrack> {
        if index >= self.queue.len() {
            return None;
        }
        if let Some(prev) = self.current_track.take() {
            self.push_history(prev);
        }
        let selected = self.queue.remove(index);
        self.manual_queue_ids.remove(&selected.id);
        self.queue.insert(0, selected.clone());
        self.queue_index = 0;
        self.record_recent(&selected.id);
        self.current_track = Some(selected.clone());
        Some(selected)
    }

    pub fn enqueue(&mut self, track: PlayableTrack) {
        if self.current_track.is_none() {
            let _ = self.play_now(track, None);
            return;
        }
        if !self.queue.iter().any(|t| t.id == track.id) {
            self.manual_queue_ids.insert(track.id.clone());
            // Insert before autoplay suggestions so manual queue items play first.
            let insert_at = self
                .queue
                .iter()
                .enumerate()
                .skip(1)
                .find(|(_, t)| !self.manual_queue_ids.contains(&t.id))
                .map(|(idx, _)| idx)
                .unwrap_or(self.queue.len());
            self.queue.insert(insert_at, track);
        }
    }

    pub fn remove_from_queue(&mut self, index: usize) -> Option<PlayableTrack> {
        if index == 0 || index >= self.queue.len() {
            return None;
        }
        let removed = self.queue.remove(index);
        self.manual_queue_ids.remove(&removed.id);
        self.reason_labels.remove(&removed.id);
        Some(removed)
    }

    pub fn is_autoplay_item(&self, index: usize, track_id: &str) -> bool {
        index > 0 && !self.manual_queue_ids.contains(track_id)
    }

    pub fn toggle_shuffle(&mut self) -> bool {
        self.is_shuffled = !self.is_shuffled;
        if self.is_shuffled && self.queue.len() > 2 {
            let seed = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos() as u64)
                .unwrap_or(0x9e37_79b9_7f4a_7c15);
            let mut state = seed;
            let upcoming = &mut self.queue[1..];
            for i in (1..upcoming.len()).rev() {
                state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                let j = (state as usize) % (i + 1);
                upcoming.swap(i, j);
            }
        }
        self.is_shuffled
    }

    pub fn cycle_repeat(&mut self) -> RepeatMode {
        self.repeat_mode = self.repeat_mode.next();
        self.repeat_mode
    }

    pub fn next_track(&mut self, from_ended: bool) -> Option<PlayableTrack> {
        if from_ended && self.repeat_mode == RepeatMode::One {
            return self.current_track.clone();
        }
        if self.queue.len() > 1 {
            let current = self.queue.remove(0);
            self.manual_queue_ids.remove(&current.id);
            if self.repeat_mode == RepeatMode::All {
                self.queue.push(current.clone());
            }
            self.push_history(current);
            let next = self.queue[0].clone();
            self.manual_queue_ids.remove(&next.id);
            self.record_recent(&next.id);
            self.current_track = Some(next.clone());
            return Some(next);
        }
        if self.repeat_mode == RepeatMode::All {
            return self.current_track.clone();
        }
        None
    }

    pub fn prev_track(&mut self) -> Option<PlayableTrack> {
        let prev = self.history_stack.pop()?;
        if let Some(curr) = self.current_track.take() {
            if self.queue.first().map(|t| t.id.as_str()) == Some(curr.id.as_str()) {
                self.queue.insert(0, prev.clone());
            } else {
                self.queue.insert(0, curr);
                self.queue.insert(0, prev.clone());
            }
        } else {
            self.queue.insert(0, prev.clone());
        }
        self.current_track = Some(prev.clone());
        Some(prev)
    }

    pub fn upcoming_count(&self) -> usize {
        self.queue.len().saturating_sub(1)
    }

    pub fn autoplay_needed(&self) -> usize {
        AUTOPLAY_MAX_UPCOMING.saturating_sub(self.upcoming_count())
    }

    pub fn should_refill_autoplay(&self, is_offline: bool) -> bool {
        if is_offline || !self.autoplay_enabled {
            return false;
        }
        let Some(curr) = self.current_track.as_ref() else {
            return false;
        };
        if curr.is_local() {
            return false;
        }
        self.upcoming_count() < AUTOPLAY_REFILL_THRESHOLD
    }

    pub fn append_autoplay_tracks(
        &mut self,
        candidates: Vec<PlayableTrack>,
        reasons: HashMap<String, String>,
    ) {
        for track in candidates {
            if self.upcoming_count() >= AUTOPLAY_MAX_UPCOMING {
                break;
            }
            if self.queue.iter().any(|t| t.id == track.id) {
                continue;
            }
            if self.recently_played_ids.iter().take(15).any(|id| id == &track.id) {
                continue;
            }
            if let Some(label) = reasons.get(&track.id) {
                self.reason_labels.insert(track.id.clone(), label.clone());
            }
            self.queue.push(track);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(id: &str) -> PlayableTrack {
        PlayableTrack {
            id: id.to_string(),
            source_type: "youtube".to_string(),
            source_id: Some(id.to_string()),
            title: format!("Title {id}"),
            artist: "Artist".to_string(),
            duration_sec: 180,
            thumbnail_url: None,
            local_path: None,
            cover_path: None,
            is_cached: false,
            mime_type: None,
        }
    }

    #[test]
    fn plays_advances_goes_back_and_respects_repeat_modes() {
        let mut q = QueueState::default();
        let list = vec![sample("a"), sample("b"), sample("c")];
        q.play_from_list(&list, 1);
        assert_eq!(q.current_track.as_ref().unwrap().id, "b");
        assert_eq!(q.upcoming_count(), 1);

        let next = q.next_track(false).unwrap();
        assert_eq!(next.id, "c");

        let prev = q.prev_track().unwrap();
        assert_eq!(prev.id, "b");

        q.repeat_mode = RepeatMode::One;
        assert_eq!(q.next_track(true).unwrap().id, "b");

        q.repeat_mode = RepeatMode::All;
        assert_eq!(q.next_track(true).unwrap().id, "c");
        assert_eq!(q.queue.last().unwrap().id, "b");
    }

    #[test]
    fn preserves_manual_queue_items_when_clearing_autoplay_and_locks_radio() {
        let mut q = QueueState::default();
        q.play_now(sample("a"), None);
        q.append_autoplay_tracks(
            vec![sample("auto1"), sample("auto2")],
            HashMap::from([("auto1".to_string(), "Cùng gu".to_string())]),
        );
        q.enqueue(sample("manual1"));
        assert_eq!(q.queue[1].id, "manual1");
        assert!(!q.is_autoplay_item(1, "manual1"));
        assert!(q.is_autoplay_item(2, "auto1"));

        q.clear_autoplay_suggestions();
        assert_eq!(q.queue.len(), 2);
        assert_eq!(q.queue[1].id, "manual1");

        assert!(q.start_radio(sample("seed")));
        assert_eq!(q.radio_seed_track.as_ref().unwrap().id, "seed");
        assert!(q.autoplay_enabled);

        let mut local = sample("loc1");
        local.source_type = "local".to_string();
        assert!(!q.start_radio(local));
    }

    #[test]
    fn caps_home_context_queue_to_autoplay_max_upcoming() {
        let mut q = QueueState::default();
        let list: Vec<PlayableTrack> = (0..50).map(|i| sample(&format!("t{i}"))).collect();

        let played = q
            .play_capped_context(&list, 0, AUTOPLAY_MAX_UPCOMING, false, None)
            .unwrap();
        assert_eq!(played.id, "t0");
        assert_eq!(q.upcoming_count(), AUTOPLAY_MAX_UPCOMING);
        assert_eq!(q.queue.len(), AUTOPLAY_MAX_UPCOMING + 1);
        assert_eq!(q.queue[1].id, "t1");
        assert_eq!(q.queue[8].id, "t8");

        let played_tail = q
            .play_capped_context(&list, 45, AUTOPLAY_MAX_UPCOMING, false, None)
            .unwrap();
        assert_eq!(played_tail.id, "t45");
        assert_eq!(q.upcoming_count(), 4);
        assert_eq!(q.queue.last().unwrap().id, "t49");
    }

    #[test]
    fn play_from_list_slices_forward_without_wrapping() {
        let mut q = QueueState::default();
        let list: Vec<PlayableTrack> = (0..10).map(|i| sample(&format!("s{i}"))).collect();
        let played = q.play_from_list(&list, 7).unwrap();
        assert_eq!(played.id, "s7");
        let ids: Vec<&str> = q.queue.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(ids, vec!["s7", "s8", "s9"]);
    }

    #[test]
    fn marks_suggestion_origin_as_autoplay_and_caps_append_to_max_upcoming() {
        let mut q = QueueState::default();
        let list: Vec<PlayableTrack> = (0..12).map(|i| sample(&format!("r{i}"))).collect();
        q.play_capped_context(&list, 0, AUTOPLAY_MAX_UPCOMING, true, Some("Khám phá mới cho bạn"));
        assert_eq!(q.upcoming_count(), AUTOPLAY_MAX_UPCOMING);
        assert!(q.is_autoplay_item(1, "r1"));
        assert_eq!(
            q.reason_labels.get("r1").map(String::as_str),
            Some("Khám phá mới cho bạn")
        );

        let mut q2 = QueueState::default();
        q2.play_now(sample("seed"), None);
        let many: Vec<PlayableTrack> = (0..20).map(|i| sample(&format!("a{i}"))).collect();
        q2.append_autoplay_tracks(many, HashMap::new());
        assert_eq!(q2.upcoming_count(), AUTOPLAY_MAX_UPCOMING);
    }

    #[test]
    fn reorders_and_clears_upcoming_queue_items() {
        let mut q = QueueState::default();
        let list = vec![sample("c0"), sample("u1"), sample("u2"), sample("u3")];
        q.play_from_list(&list, 0);

        assert!(!q.reorder_queue(0, 1));
        assert!(!q.reorder_queue(1, 0));
        assert!(!q.reorder_queue(2, 2));
        assert!(q.reorder_queue(2, 1));
        let ids: Vec<&str> = q.queue.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(ids, vec!["c0", "u2", "u1", "u3"]);

        q.clear_upcoming();
        assert_eq!(q.queue.len(), 1);
        assert_eq!(q.queue[0].id, "c0");
        assert!(q.manual_queue_ids.is_empty());
        assert!(q.reason_labels.is_empty());
    }
}

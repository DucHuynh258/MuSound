export interface ShortcutTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
}

export interface ShortcutEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: ShortcutTargetLike | null;
  preventDefault: () => void;
}

export interface PlayerOverlayEscapeState {
  isSleepTimerOpen?: boolean;
  isNowPlayingOpen: boolean;
  isPlayerSheetOpen: boolean;
  isLyricsOpen: boolean;
  isQueueOpen: boolean;
  isDesktopViewport?: boolean;
}

export type PlayerEscapeAction =
  | "close-sleep-timer"
  | "close-now-playing"
  | "close-player-sheet"
  | "close-lyrics"
  | "close-queue"
  | null;

export function resolvePlayerEscapeAction(state: PlayerOverlayEscapeState): PlayerEscapeAction {
  if (state.isSleepTimerOpen) {
    return "close-sleep-timer";
  }
  if (state.isNowPlayingOpen && (state.isDesktopViewport ?? true)) {
    return "close-now-playing";
  }
  if (state.isPlayerSheetOpen) {
    return "close-player-sheet";
  }
  if (state.isLyricsOpen) {
    return "close-lyrics";
  }
  if (state.isQueueOpen) {
    return "close-queue";
  }
  return null;
}

export interface PlayerShortcutActions {
  currentTime: number;
  volume: number;
  togglePlayPause: () => void;
  seekTo: (seconds: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  focusSearch: () => void;
  onEscape?: () => void;
}

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const INTERACTIVE_TAGS = new Set(["BUTTON", "A", "SUMMARY"]);

export function isEditableShortcutTarget(target: ShortcutTargetLike | null): boolean {
  if (!target) {
    return false;
  }

  const tag = target.tagName?.toUpperCase();
  if (tag && EDITABLE_TAGS.has(tag)) {
    return true;
  }

  if (target.isContentEditable) {
    return true;
  }

  const attr = target.getAttribute?.("contenteditable");
  if (attr !== null && attr !== undefined && attr !== "false") {
    return true;
  }

  return false;
}

function isInteractiveButtonTarget(target: ShortcutTargetLike | null): boolean {
  if (!target) {
    return false;
  }
  const tag = target.tagName?.toUpperCase();
  if (tag && INTERACTIVE_TAGS.has(tag)) {
    return true;
  }
  const role = target.getAttribute?.("role")?.toLowerCase();
  return role === "button" || role === "link";
}

function roundVolume(value: number): number {
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100));
}

export function handlePlayerShortcutKeyDown(
  event: ShortcutEventLike,
  actions: PlayerShortcutActions
): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }

  if (isEditableShortcutTarget(event.target)) {
    return false;
  }

  if (event.code === "Space" || event.key === " ") {
    if (isInteractiveButtonTarget(event.target)) {
      return false;
    }
    event.preventDefault();
    actions.togglePlayPause();
    return true;
  }

  switch (event.key) {
    case "ArrowLeft":
      event.preventDefault();
      actions.seekTo(actions.currentTime - 5);
      return true;
    case "ArrowRight":
      event.preventDefault();
      actions.seekTo(actions.currentTime + 5);
      return true;
    case "ArrowUp":
      event.preventDefault();
      actions.setVolume(roundVolume(actions.volume + 0.05));
      return true;
    case "ArrowDown":
      event.preventDefault();
      actions.setVolume(roundVolume(actions.volume - 0.05));
      return true;
    case "m":
    case "M":
      event.preventDefault();
      actions.toggleMute();
      return true;
    case "/":
      event.preventDefault();
      actions.focusSearch();
      return true;
    case "Escape":
      if (actions.onEscape) {
        actions.onEscape();
        return true;
      }
      return false;
    default:
      return false;
  }
}

import { describe, expect, it, vi } from "vitest";
import {
  handlePlayerShortcutKeyDown,
  isEditableShortcutTarget,
  resolvePlayerEscapeAction,
  type ShortcutEventLike,
  type ShortcutTargetLike,
} from "./playerShortcuts";

function createTarget(
  tagName: string,
  options: { isContentEditable?: boolean; contentEditableAttr?: string | null; role?: string | null } = {}
): ShortcutTargetLike {
  return {
    tagName,
    isContentEditable: options.isContentEditable ?? false,
    getAttribute: (name: string) => {
      if (name === "contenteditable") return options.contentEditableAttr ?? null;
      if (name === "role") return options.role ?? null;
      return null;
    },
  };
}

function createEvent(
  overrides: Partial<ShortcutEventLike> = {}
): ShortcutEventLike & { prevented: boolean } {
  const event = {
    key: "",
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: createTarget("BODY"),
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
    ...overrides,
  };
  return event;
}

describe("playerShortcuts", () => {
  it("detects editable targets for INPUT, TEXTAREA, SELECT, and contentEditable", () => {
    expect(isEditableShortcutTarget(createTarget("INPUT"))).toBe(true);
    expect(isEditableShortcutTarget(createTarget("textarea"))).toBe(true);
    expect(isEditableShortcutTarget(createTarget("SELECT"))).toBe(true);
    expect(isEditableShortcutTarget(createTarget("DIV", { isContentEditable: true }))).toBe(true);
    expect(
      isEditableShortcutTarget(createTarget("DIV", { contentEditableAttr: "true" }))
    ).toBe(true);
    expect(
      isEditableShortcutTarget(createTarget("DIV", { contentEditableAttr: "false" }))
    ).toBe(false);
    expect(isEditableShortcutTarget(createTarget("BODY"))).toBe(false);
  });

  it("handles Space, ArrowLeft/Right, ArrowUp/Down, M, /, and Escape", () => {
    const actions = {
      currentTime: 20,
      volume: 0.5,
      togglePlayPause: vi.fn(),
      seekTo: vi.fn(),
      setVolume: vi.fn(),
      toggleMute: vi.fn(),
      focusSearch: vi.fn(),
      onEscape: vi.fn(),
    };

    const spaceEvt = createEvent({ key: " ", code: "Space" });
    expect(handlePlayerShortcutKeyDown(spaceEvt, actions)).toBe(true);
    expect(spaceEvt.prevented).toBe(true);
    expect(actions.togglePlayPause).toHaveBeenCalledTimes(1);

    const leftEvt = createEvent({ key: "ArrowLeft" });
    expect(handlePlayerShortcutKeyDown(leftEvt, actions)).toBe(true);
    expect(leftEvt.prevented).toBe(true);
    expect(actions.seekTo).toHaveBeenCalledWith(15);

    const rightEvt = createEvent({ key: "ArrowRight" });
    expect(handlePlayerShortcutKeyDown(rightEvt, actions)).toBe(true);
    expect(rightEvt.prevented).toBe(true);
    expect(actions.seekTo).toHaveBeenCalledWith(25);

    const upEvt = createEvent({ key: "ArrowUp" });
    expect(handlePlayerShortcutKeyDown(upEvt, actions)).toBe(true);
    expect(upEvt.prevented).toBe(true);
    expect(actions.setVolume).toHaveBeenCalledWith(0.55);

    const downEvt = createEvent({ key: "ArrowDown" });
    expect(handlePlayerShortcutKeyDown(downEvt, actions)).toBe(true);
    expect(downEvt.prevented).toBe(true);
    expect(actions.setVolume).toHaveBeenCalledWith(0.45);

    const muteEvt = createEvent({ key: "M" });
    expect(handlePlayerShortcutKeyDown(muteEvt, actions)).toBe(true);
    expect(actions.toggleMute).toHaveBeenCalledTimes(1);

    const searchEvt = createEvent({ key: "/" });
    expect(handlePlayerShortcutKeyDown(searchEvt, actions)).toBe(true);
    expect(searchEvt.prevented).toBe(true);
    expect(actions.focusSearch).toHaveBeenCalledTimes(1);

    const escEvt = createEvent({ key: "Escape" });
    expect(handlePlayerShortcutKeyDown(escEvt, actions)).toBe(true);
    expect(actions.onEscape).toHaveBeenCalledTimes(1);
  });

  it("ignores shortcuts inside editable controls, modifier combos, and Space on buttons", () => {
    const actions = {
      currentTime: 20,
      volume: 0.5,
      togglePlayPause: vi.fn(),
      seekTo: vi.fn(),
      setVolume: vi.fn(),
      toggleMute: vi.fn(),
      focusSearch: vi.fn(),
      onEscape: vi.fn(),
    };

    for (const tag of ["INPUT", "TEXTAREA", "SELECT"]) {
      const target = createTarget(tag);
      for (const key of [" ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "m", "/"]) {
        const evt = createEvent({ key, code: key === " " ? "Space" : key, target });
        expect(handlePlayerShortcutKeyDown(evt, actions)).toBe(false);
        expect(evt.prevented).toBe(false);
      }
    }

    const contentEditableEvt = createEvent({
      key: "/",
      target: createTarget("DIV", { isContentEditable: true }),
    });
    expect(handlePlayerShortcutKeyDown(contentEditableEvt, actions)).toBe(false);

    const cmdSpaceEvt = createEvent({ key: " ", code: "Space", metaKey: true });
    expect(handlePlayerShortcutKeyDown(cmdSpaceEvt, actions)).toBe(false);

    const buttonSpaceEvt = createEvent({
      key: " ",
      code: "Space",
      target: createTarget("BUTTON"),
    });
    expect(handlePlayerShortcutKeyDown(buttonSpaceEvt, actions)).toBe(false);

    expect(actions.togglePlayPause).not.toHaveBeenCalled();
    expect(actions.seekTo).not.toHaveBeenCalled();
    expect(actions.setVolume).not.toHaveBeenCalled();
    expect(actions.toggleMute).not.toHaveBeenCalled();
    expect(actions.focusSearch).not.toHaveBeenCalled();
  });

  it("prioritizes closing sleep timer before overlays and drawers on Escape", () => {
    expect(
      resolvePlayerEscapeAction({
        isSleepTimerOpen: true,
        isNowPlayingOpen: true,
        isPlayerSheetOpen: true,
        isLyricsOpen: true,
        isQueueOpen: true,
      })
    ).toBe("close-sleep-timer");
  });

  it("prioritizes closing full-screen Now Playing before mobile sheet, lyrics, and queue on Escape", () => {
    expect(
      resolvePlayerEscapeAction({
        isNowPlayingOpen: true,
        isPlayerSheetOpen: true,
        isLyricsOpen: true,
        isQueueOpen: true,
      })
    ).toBe("close-now-playing");

    expect(
      resolvePlayerEscapeAction({
        isNowPlayingOpen: false,
        isPlayerSheetOpen: true,
        isLyricsOpen: true,
        isQueueOpen: true,
      })
    ).toBe("close-player-sheet");

    expect(
      resolvePlayerEscapeAction({
        isNowPlayingOpen: false,
        isPlayerSheetOpen: false,
        isLyricsOpen: true,
        isQueueOpen: true,
      })
    ).toBe("close-lyrics");

    expect(
      resolvePlayerEscapeAction({
        isNowPlayingOpen: false,
        isPlayerSheetOpen: false,
        isLyricsOpen: false,
        isQueueOpen: true,
      })
    ).toBe("close-queue");

    expect(
      resolvePlayerEscapeAction({
        isNowPlayingOpen: false,
        isPlayerSheetOpen: false,
        isLyricsOpen: false,
        isQueueOpen: false,
      })
    ).toBeNull();
  });

  it("ignores desktop isNowPlayingOpen when isDesktopViewport is false", () => {
    expect(
      resolvePlayerEscapeAction({
        isNowPlayingOpen: true,
        isPlayerSheetOpen: true,
        isLyricsOpen: true,
        isQueueOpen: true,
        isDesktopViewport: false,
      })
    ).toBe("close-player-sheet");

    expect(
      resolvePlayerEscapeAction({
        isNowPlayingOpen: true,
        isPlayerSheetOpen: false,
        isLyricsOpen: true,
        isQueueOpen: true,
        isDesktopViewport: false,
      })
    ).toBe("close-lyrics");

    expect(
      resolvePlayerEscapeAction({
        isNowPlayingOpen: true,
        isPlayerSheetOpen: false,
        isLyricsOpen: false,
        isQueueOpen: false,
        isDesktopViewport: false,
      })
    ).toBeNull();
  });
});

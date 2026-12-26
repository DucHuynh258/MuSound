import { describe, expect, it, vi } from "vitest";
import {
  type DesktopRuntime,
  createDesktopBridge,
  type TrayAction,
} from "./desktopBridge";

describe("desktopBridge", () => {
  it("behaves as a safe no-op on Web/PWA when no Tauri runtime is available", async () => {
    const bridge = createDesktopBridge(() => null);

    expect(bridge.isDesktop()).toBe(false);
    await expect(bridge.invoke("update_tray_state", { isPlaying: true })).resolves.toBeNull();
    expect(bridge.convertFileSrc("C:\\Music\\song.mp3")).toBe("C:\\Music\\song.mp3");

    const handler = vi.fn();
    const unlistenEvent = await bridge.listen("custom-event", handler);
    const unlistenTray = await bridge.onTrayAction(handler);
    const unlistenVisibility = await bridge.onWindowVisibilityChange(handler);
    expect(typeof unlistenEvent).toBe("function");
    expect(typeof unlistenTray).toBe("function");
    expect(typeof unlistenVisibility).toBe("function");
    unlistenEvent();
    unlistenTray();
    unlistenVisibility();

    await expect(
      bridge.syncTrayState({ title: "Nàng Thơ", artist: "Hoàng Dũng", isPlaying: true })
    ).resolves.toBeUndefined();
  });

  it("bridges invoke, listen, convertFileSrc, and tray sync on Desktop runtime", async () => {
    const unlistenMock = vi.fn();
    const registeredListeners = new Map<string, (event: { payload: unknown }) => void>();

    const invokeMock = vi.fn(async () => "ok");
    const listenMock = vi.fn(async (eventName: string, cb: (event: { payload: unknown }) => void) => {
      registeredListeners.set(eventName, cb);
      return unlistenMock;
    });
    const convertFileSrcMock = vi.fn(
      (filePath: string, protocol?: string) =>
        `asset://localhost/${protocol ?? "asset"}/${encodeURIComponent(filePath)}`
    );

    const runtime: DesktopRuntime = {
      invoke: invokeMock as unknown as DesktopRuntime["invoke"],
      listen: listenMock as unknown as DesktopRuntime["listen"],
      convertFileSrc: convertFileSrcMock,
    };

    const bridge = createDesktopBridge(() => runtime);

    expect(bridge.isDesktop()).toBe(true);
    await expect(bridge.invoke("ping", { n: 1 })).resolves.toBe("ok");
    expect(invokeMock).toHaveBeenCalledWith("ping", { n: 1 });

    expect(bridge.convertFileSrc("C:\\Music\\song.mp3", "asset")).toBe(
      "asset://localhost/asset/C%3A%5CMusic%5Csong.mp3"
    );

    const actions: TrayAction[] = [];
    const unlistenTray = await bridge.onTrayAction((action) => actions.push(action));
    const trayCb = registeredListeners.get("tray-action");
    expect(trayCb).toBeDefined();

    trayCb!({ payload: "toggle-play" });
    trayCb!({ payload: "next" });
    trayCb!({ payload: "prev" });
    trayCb!({ payload: "unknown-action" });
    expect(actions).toEqual(["toggle-play", "next", "prev"]);

    unlistenTray();
    expect(unlistenMock).toHaveBeenCalledTimes(1);

    const visibilityUpdates: boolean[] = [];
    const unlistenVisibility = await bridge.onWindowVisibilityChange((visible) =>
      visibilityUpdates.push(visible)
    );
    const visibilityCb = registeredListeners.get("desktop-window-visibility");
    expect(visibilityCb).toBeDefined();

    visibilityCb!({ payload: false });
    visibilityCb!({ payload: "invalid" });
    visibilityCb!({ payload: 1 });
    visibilityCb!({ payload: true });
    expect(visibilityUpdates).toEqual([false, true]);

    unlistenVisibility();
    expect(unlistenMock).toHaveBeenCalledTimes(2);

    await bridge.syncTrayState({
      title: "Nơi Này Có Anh",
      artist: "Sơn Tùng M-TP",
      isPlaying: true,
    });
    expect(invokeMock).toHaveBeenCalledWith("update_tray_state", {
      title: "Nơi Này Có Anh",
      artist: "Sơn Tùng M-TP",
      isPlaying: true,
    });
  });

  it("swallows tray sync invoke errors so playback is never interrupted", async () => {
    const runtime: DesktopRuntime = {
      invoke: vi.fn(async () => {
        throw new Error("tray unavailable");
      }),
      listen: vi.fn(async () => () => {}),
      convertFileSrc: (filePath) => filePath,
    };

    const bridge = createDesktopBridge(() => runtime);
    await expect(
      bridge.syncTrayState({ title: "Track", artist: "Artist", isPlaying: false })
    ).resolves.toBeUndefined();
  });
});

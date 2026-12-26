export type TrayAction = "show" | "toggle-play" | "next" | "prev" | "quit";

export interface TrayStatePayload {
  title: string | null;
  artist: string | null;
  isPlaying: boolean;
}

export interface DesktopRuntime {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  listen: <T = unknown>(
    event: string,
    handler: (event: { payload: T }) => void
  ) => Promise<() => void>;
  convertFileSrc: (filePath: string, protocol?: string) => string;
}

export interface DesktopBridge {
  isDesktop: () => boolean;
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T | null>;
  listen: <T = unknown>(event: string, handler: (payload: T) => void) => Promise<() => void>;
  convertFileSrc: (filePath: string, protocol?: string) => string;
  syncTrayState: (state: TrayStatePayload) => Promise<void>;
  onTrayAction: (handler: (action: TrayAction) => void) => Promise<() => void>;
  onWindowVisibilityChange: (handler: (visible: boolean) => void) => Promise<() => void>;
}

const VALID_TRAY_ACTIONS = new Set<string>(["show", "toggle-play", "next", "prev", "quit"]);

interface TauriGlobal {
  core?: {
    invoke?: DesktopRuntime["invoke"];
    convertFileSrc?: DesktopRuntime["convertFileSrc"];
  };
  event?: {
    listen?: DesktopRuntime["listen"];
  };
}

export function getWindowDesktopRuntime(): DesktopRuntime | null {
  if (typeof window === "undefined") {
    return null;
  }

  const tauri = (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
  const invoke = tauri?.core?.invoke;
  const listen = tauri?.event?.listen;
  const convertFileSrc = tauri?.core?.convertFileSrc;

  if (
    typeof invoke !== "function" ||
    typeof listen !== "function" ||
    typeof convertFileSrc !== "function"
  ) {
    return null;
  }

  return {
    invoke: invoke.bind(tauri!.core),
    listen: listen.bind(tauri!.event),
    convertFileSrc: convertFileSrc.bind(tauri!.core),
  };
}

function noopUnlisten(): void {}

export function createDesktopBridge(
  getRuntime: () => DesktopRuntime | null = getWindowDesktopRuntime
): DesktopBridge {
  return {
    isDesktop: () => getRuntime() !== null,

    invoke: async <T = unknown>(
      cmd: string,
      args?: Record<string, unknown>
    ): Promise<T | null> => {
      const runtime = getRuntime();
      if (!runtime) {
        return null;
      }
      return runtime.invoke<T>(cmd, args);
    },

    listen: async <T = unknown>(
      event: string,
      handler: (payload: T) => void
    ): Promise<() => void> => {
      const runtime = getRuntime();
      if (!runtime) {
        return noopUnlisten;
      }
      return runtime.listen<T>(event, (tauriEvent) => {
        handler(tauriEvent.payload);
      });
    },

    convertFileSrc: (filePath: string, protocol?: string): string => {
      const runtime = getRuntime();
      if (!runtime) {
        return filePath;
      }
      return runtime.convertFileSrc(filePath, protocol);
    },

    syncTrayState: async (state: TrayStatePayload): Promise<void> => {
      const runtime = getRuntime();
      if (!runtime) {
        return;
      }
      try {
        await runtime.invoke("update_tray_state", {
          title: state.title,
          artist: state.artist,
          isPlaying: state.isPlaying,
        });
      } catch {
        // Tray updates are best-effort and must never interrupt playback
      }
    },

    onTrayAction: async (handler: (action: TrayAction) => void): Promise<() => void> => {
      const runtime = getRuntime();
      if (!runtime) {
        return noopUnlisten;
      }
      return runtime.listen<unknown>("tray-action", (event) => {
        if (typeof event.payload === "string" && VALID_TRAY_ACTIONS.has(event.payload)) {
          handler(event.payload as TrayAction);
        }
      });
    },

    onWindowVisibilityChange: async (
      handler: (visible: boolean) => void
    ): Promise<() => void> => {
      const runtime = getRuntime();
      if (!runtime) {
        return noopUnlisten;
      }
      return runtime.listen<unknown>("desktop-window-visibility", (event) => {
        if (typeof event.payload === "boolean") {
          handler(event.payload);
        }
      });
    },
  };
}

export const desktopBridge: DesktopBridge = createDesktopBridge();

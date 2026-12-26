import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type DesktopUpdateClient,
  type DesktopUpdateInfo,
  type DesktopUpdateProgress,
  setDesktopUpdateClient,
  useDesktopUpdateStore,
} from "./desktopUpdateStore";

const SAMPLE_UPDATE: DesktopUpdateInfo = {
  currentVersion: "0.1.0",
  version: "0.2.0",
  body: "Sửa lỗi và cải thiện tốc độ phát nhạc.",
  date: "2026-12-27T00:00:00Z",
};

function createMockClient(
  overrides: Partial<DesktopUpdateClient> = {}
): {
  client: DesktopUpdateClient;
  emitProgress: (payload: DesktopUpdateProgress) => void;
} {
  let progressHandler: ((payload: DesktopUpdateProgress) => void) | null = null;
  const client: DesktopUpdateClient = {
    isDesktop: () => true,
    getAppInfo: vi.fn(async () => ({ version: "0.1.0", updaterConfigured: true })),
    checkForUpdate: vi.fn(async () => ({
      status: "up-to-date" as const,
      currentVersion: "0.1.0",
      update: null,
    })),
    installUpdate: vi.fn(async () => {}),
    onProgress: vi.fn(async (handler) => {
      progressHandler = handler;
      return () => {
        progressHandler = null;
      };
    }),
    ...overrides,
  };
  return {
    client,
    emitProgress: (payload) => progressHandler?.(payload),
  };
}

describe("desktopUpdateStore", () => {
  beforeEach(() => {
    useDesktopUpdateStore.getState().reset();
  });

  afterEach(() => {
    setDesktopUpdateClient(null);
  });

  it("is a safe no-op on Web", async () => {
    const { client } = createMockClient({ isDesktop: () => false });
    setDesktopUpdateClient(client);

    await useDesktopUpdateStore.getState().loadAppInfo();
    await useDesktopUpdateStore.getState().checkForUpdate({ silent: false });
    await useDesktopUpdateStore.getState().installUpdate();
    const unlisten = await useDesktopUpdateStore.getState().subscribeProgress();
    unlisten();

    expect(client.getAppInfo).not.toHaveBeenCalled();
    expect(client.checkForUpdate).not.toHaveBeenCalled();
    expect(client.installUpdate).not.toHaveBeenCalled();
    expect(client.onProgress).not.toHaveBeenCalled();
    expect(useDesktopUpdateStore.getState().status).toBe("idle");
  });

  it("loads desktop app info", async () => {
    const { client } = createMockClient({
      getAppInfo: vi.fn(async () => ({ version: "0.1.5", updaterConfigured: false })),
    });
    setDesktopUpdateClient(client);

    await useDesktopUpdateStore.getState().loadAppInfo();

    const state = useDesktopUpdateStore.getState();
    expect(state.currentVersion).toBe("0.1.5");
    expect(state.updaterConfigured).toBe(false);
  });

  it("handles silent startup checks quietly unless an update is available", async () => {
    const upToDate = createMockClient();
    setDesktopUpdateClient(upToDate.client);
    await useDesktopUpdateStore.getState().checkForUpdate({ silent: true });
    expect(useDesktopUpdateStore.getState().status).toBe("idle");
    expect(useDesktopUpdateStore.getState().error).toBeNull();

    const unconfigured = createMockClient({
      checkForUpdate: vi.fn(async () => ({
        status: "unconfigured" as const,
        currentVersion: "0.1.0",
        update: null,
      })),
    });
    setDesktopUpdateClient(unconfigured.client);
    await useDesktopUpdateStore.getState().checkForUpdate({ silent: true });
    expect(useDesktopUpdateStore.getState().status).toBe("idle");
    expect(useDesktopUpdateStore.getState().updaterConfigured).toBe(false);

    const networkError = createMockClient({
      checkForUpdate: vi.fn(async () => {
        throw new Error("offline");
      }),
    });
    setDesktopUpdateClient(networkError.client);
    await useDesktopUpdateStore.getState().checkForUpdate({ silent: true });
    expect(useDesktopUpdateStore.getState().status).toBe("idle");
    expect(useDesktopUpdateStore.getState().error).toBeNull();

    const available = createMockClient({
      checkForUpdate: vi.fn(async () => ({
        status: "available" as const,
        currentVersion: "0.1.0",
        update: SAMPLE_UPDATE,
      })),
    });
    setDesktopUpdateClient(available.client);
    await useDesktopUpdateStore.getState().checkForUpdate({ silent: true });
    const state = useDesktopUpdateStore.getState();
    expect(state.status).toBe("available");
    expect(state.availableUpdate).toEqual(SAMPLE_UPDATE);
    expect(state.dismissed).toBe(false);
  });

  it("surfaces up-to-date, unconfigured, and error states for manual checks", async () => {
    const upToDate = createMockClient();
    setDesktopUpdateClient(upToDate.client);
    await useDesktopUpdateStore.getState().checkForUpdate({ silent: false });
    expect(useDesktopUpdateStore.getState().status).toBe("up-to-date");

    const unconfigured = createMockClient({
      checkForUpdate: vi.fn(async () => ({
        status: "unconfigured" as const,
        currentVersion: "0.1.0",
        update: null,
      })),
    });
    setDesktopUpdateClient(unconfigured.client);
    await useDesktopUpdateStore.getState().checkForUpdate({ silent: false });
    expect(useDesktopUpdateStore.getState().status).toBe("unconfigured");

    const failing = createMockClient({
      checkForUpdate: vi.fn(async () => {
        throw new Error("Mất kết nối GitHub");
      }),
    });
    setDesktopUpdateClient(failing.client);
    await useDesktopUpdateStore.getState().checkForUpdate({ silent: false });
    expect(useDesktopUpdateStore.getState().status).toBe("error");
    expect(useDesktopUpdateStore.getState().error).toBe("Mất kết nối GitHub");
  });

  it("tracks download/install progress events and preserves availableUpdate on error", async () => {
    let rejectInstall: ((err: Error) => void) | null = null;
    const { client, emitProgress } = createMockClient({
      checkForUpdate: vi.fn(async () => ({
        status: "available" as const,
        currentVersion: "0.1.0",
        update: SAMPLE_UPDATE,
      })),
      installUpdate: vi.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectInstall = reject;
          })
      ),
    });
    setDesktopUpdateClient(client);

    await useDesktopUpdateStore.getState().subscribeProgress();
    await useDesktopUpdateStore.getState().checkForUpdate({ silent: false });
    const installPromise = useDesktopUpdateStore.getState().installUpdate();

    emitProgress({
      downloadedBytes: 512,
      totalBytes: 1024,
      progress: 50,
      stage: "downloading",
    });
    expect(useDesktopUpdateStore.getState().status).toBe("downloading");
    expect(useDesktopUpdateStore.getState().progress).toBe(50);
    expect(useDesktopUpdateStore.getState().downloadedBytes).toBe(512);
    expect(useDesktopUpdateStore.getState().totalBytes).toBe(1024);

    emitProgress({
      downloadedBytes: 0,
      totalBytes: null,
      progress: 100,
      stage: "installing",
    });
    expect(useDesktopUpdateStore.getState().status).toBe("installing");
    expect(useDesktopUpdateStore.getState().progress).toBe(100);

    rejectInstall!(new Error("Chữ ký không hợp lệ"));
    await installPromise;

    const failedState = useDesktopUpdateStore.getState();
    expect(failedState.status).toBe("error");
    expect(failedState.error).toBe("Chữ ký không hợp lệ");
    expect(failedState.availableUpdate).toEqual(SAMPLE_UPDATE);
  });

  it("dismisses banner without losing availableUpdate", async () => {
    const { client } = createMockClient({
      checkForUpdate: vi.fn(async () => ({
        status: "available" as const,
        currentVersion: "0.1.0",
        update: SAMPLE_UPDATE,
      })),
    });
    setDesktopUpdateClient(client);

    await useDesktopUpdateStore.getState().checkForUpdate({ silent: true });
    useDesktopUpdateStore.getState().dismissBanner();

    const state = useDesktopUpdateStore.getState();
    expect(state.dismissed).toBe(true);
    expect(state.availableUpdate).toEqual(SAMPLE_UPDATE);
  });
});

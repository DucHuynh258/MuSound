import type { User } from "@musound/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import * as api from "../lib/api";
import { desktopBridge } from "../lib/desktopBridge";
import { useAuthStore } from "./authStore";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    fetchCurrentUser: vi.fn(),
    loginUser: vi.fn(),
    registerUser: vi.fn(),
    logoutUser: vi.fn(),
    clearDesktopAuthToken: vi.fn(),
  };
});

vi.mock("../lib/desktopBridge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/desktopBridge")>();
  return {
    ...actual,
    desktopBridge: {
      ...actual.desktopBridge,
      isDesktop: vi.fn(() => false),
    },
  };
});

const sampleUser: User = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "minh@example.com",
  displayName: "Minh Anh",
  createdAt: "2026-12-18T00:00:00.000Z",
};

describe("authStore (ApiClient seam)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(desktopBridge.isDesktop).mockReturnValue(false);
    useAuthStore.setState({
      user: null,
      status: "idle",
      error: null,
      hydrated: false,
      isOfflineMode: false,
    });
  });

  it("hydrate sets authenticated user when /api/auth/me succeeds", async () => {
    vi.mocked(api.fetchCurrentUser).mockResolvedValueOnce(sampleUser);

    await useAuthStore.getState().hydrate();

    const state = useAuthStore.getState();
    expect(state.status).toBe("authenticated");
    expect(state.user).toEqual(sampleUser);
    expect(state.hydrated).toBe(true);
    expect(state.error).toBeNull();
  });

  it("hydrate sets unauthenticated cleanly on 401 without error banner", async () => {
    vi.mocked(api.fetchCurrentUser).mockRejectedValueOnce(
      new ApiError("Vui lòng đăng nhập để tiếp tục", 401, { code: "UNAUTHORIZED" })
    );

    await useAuthStore.getState().hydrate();

    const state = useAuthStore.getState();
    expect(state.status).toBe("unauthenticated");
    expect(state.user).toBeNull();
    expect(state.hydrated).toBe(true);
    expect(state.error).toBeNull();
  });

  it("login stores authenticated user and surfaces Vietnamese error on failure", async () => {
    vi.mocked(api.loginUser).mockRejectedValueOnce(
      new ApiError("Email hoặc mật khẩu không đúng", 401, { code: "INVALID_CREDENTIALS" })
    );

    await expect(
      useAuthStore.getState().login({ email: "minh@example.com", password: "bad" })
    ).rejects.toThrow("Email hoặc mật khẩu không đúng");

    expect(useAuthStore.getState().status).toBe("unauthenticated");
    expect(useAuthStore.getState().error).toBe("Email hoặc mật khẩu không đúng");

    vi.mocked(api.loginUser).mockResolvedValueOnce(sampleUser);
    const user = await useAuthStore
      .getState()
      .login({ email: "minh@example.com", password: "good" });

    expect(user).toEqual(sampleUser);
    expect(useAuthStore.getState().status).toBe("authenticated");
    expect(useAuthStore.getState().user).toEqual(sampleUser);
    expect(useAuthStore.getState().error).toBeNull();
  });

  it("register stores new user and logout clears session state", async () => {
    vi.mocked(api.registerUser).mockResolvedValueOnce(sampleUser);
    await useAuthStore.getState().register({
      email: "minh@example.com",
      password: "secret-password",
      displayName: "Minh Anh",
    });

    expect(useAuthStore.getState().status).toBe("authenticated");
    expect(useAuthStore.getState().user).toEqual(sampleUser);

    vi.mocked(api.logoutUser).mockResolvedValueOnce({ ok: true });
    await useAuthStore.getState().logout();

    expect(useAuthStore.getState().status).toBe("unauthenticated");
    expect(useAuthStore.getState().user).toBeNull();
  });

  it("enters offline mode on Desktop NETWORK_ERROR during hydrate and recovers on retryOnline", async () => {
    vi.mocked(desktopBridge.isDesktop).mockReturnValue(true);
    vi.mocked(api.fetchCurrentUser).mockRejectedValueOnce(
      new ApiError("Không thể kết nối đến máy chủ. Vui lòng thử lại.", 0, {
        code: "NETWORK_ERROR",
      })
    );

    await useAuthStore.getState().hydrate();

    expect(useAuthStore.getState().status).toBe("offline");
    expect(useAuthStore.getState().isOfflineMode).toBe(true);
    expect(useAuthStore.getState().hydrated).toBe(true);
    expect(useAuthStore.getState().user).toBeNull();
    expect(api.clearDesktopAuthToken).not.toHaveBeenCalled();

    vi.mocked(api.fetchCurrentUser).mockResolvedValueOnce(sampleUser);
    await useAuthStore.getState().retryOnline();

    expect(useAuthStore.getState().status).toBe("authenticated");
    expect(useAuthStore.getState().isOfflineMode).toBe(false);
    expect(useAuthStore.getState().user).toEqual(sampleUser);
  });

  it("does not enter offline mode on Web/PWA NETWORK_ERROR or Desktop 401", async () => {
    // Web/PWA NETWORK_ERROR -> stays unauthenticated
    vi.mocked(desktopBridge.isDesktop).mockReturnValue(false);
    vi.mocked(api.fetchCurrentUser).mockRejectedValueOnce(
      new ApiError("Không thể kết nối đến máy chủ. Vui lòng thử lại.", 0, {
        code: "NETWORK_ERROR",
      })
    );

    await useAuthStore.getState().hydrate();
    expect(useAuthStore.getState().status).toBe("unauthenticated");
    expect(useAuthStore.getState().isOfflineMode).toBe(false);

    // Desktop 401 -> clears token and stays unauthenticated
    vi.mocked(desktopBridge.isDesktop).mockReturnValue(true);
    useAuthStore.setState({ user: null, status: "idle", error: null, hydrated: false, isOfflineMode: false });
    vi.mocked(api.fetchCurrentUser).mockRejectedValueOnce(
      new ApiError("Vui lòng đăng nhập để tiếp tục", 401, { code: "UNAUTHORIZED" })
    );

    await useAuthStore.getState().hydrate();
    expect(useAuthStore.getState().status).toBe("unauthenticated");
    expect(useAuthStore.getState().isOfflineMode).toBe(false);
    expect(api.clearDesktopAuthToken).toHaveBeenCalledTimes(1);
  });
});

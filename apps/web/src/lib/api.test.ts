import { DESKTOP_CLIENT_HEADER, DESKTOP_CLIENT_VALUE, type User } from "@musound/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DESKTOP_TOKEN_STORAGE_KEY,
  apiFetch,
  getDesktopAuthToken,
  loginUser,
  logoutUser,
  probeTrackStream,
  registerUser,
  resolveApiBaseUrl,
  setDesktopAuthToken,
} from "./api";

const sampleUser: User = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "desktop@example.com",
  displayName: "Desktop Listener",
  createdAt: "2026-12-18T00:00:00.000Z",
};

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => Array.from(data.keys())[index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function stubDesktopWindow(enabled: boolean) {
  const localStorage = createMemoryStorage();
  const win = enabled
    ? {
        localStorage,
        __TAURI__: {
          core: {
            invoke: vi.fn(),
            convertFileSrc: (p: string) => p,
          },
          event: {
            listen: vi.fn(),
          },
        },
      }
    : { localStorage };

  vi.stubGlobal("window", win);
  return { localStorage };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("api desktop bearer auth integration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps pure cookie behavior on Web/PWA without desktop header or bearer token", async () => {
    const { localStorage } = stubDesktopWindow(false);
    localStorage.setItem(DESKTOP_TOKEN_STORAGE_KEY, "stale-should-not-be-sent");

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ user: sampleUser, token: "ignored-on-web" }))
      .mockResolvedValueOnce(jsonResponse({ tracks: [] }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await loginUser({ email: "desktop@example.com", password: "secret" });
    await apiFetch("/api/tracks", { method: "GET" });
    await probeTrackStream("track-1");

    const loginHeaders = new Headers(fetchMock.mock.calls[0]![1]?.headers);
    expect(loginHeaders.has(DESKTOP_CLIENT_HEADER)).toBe(false);
    expect(loginHeaders.has("Authorization")).toBe(false);
    expect(getDesktopAuthToken()).toBeNull();

    const apiHeaders = new Headers(fetchMock.mock.calls[1]![1]?.headers);
    expect(apiHeaders.has("Authorization")).toBe(false);
    expect(fetchMock.mock.calls[1]![1]?.credentials).toBe("include");

    const probeHeaders = new Headers(fetchMock.mock.calls[2]![1]?.headers);
    expect(probeHeaders.has("Authorization")).toBe(false);
    expect(fetchMock.mock.calls[2]![1]?.credentials).toBe("include");
  });

  it("requests, stores, attaches, and clears bearer token on Desktop runtime", async () => {
    const { localStorage } = stubDesktopWindow(true);

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ user: sampleUser, token: "jwt-reg-token" }, 201))
      .mockResolvedValueOnce(jsonResponse({ user: sampleUser, token: "jwt-login-token" }, 200))
      .mockResolvedValueOnce(jsonResponse({ user: sampleUser }, 200))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }, 200));
    vi.stubGlobal("fetch", fetchMock);

    await registerUser({
      email: "desktop@example.com",
      password: "secret",
      displayName: "Desktop Listener",
    });
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).get(DESKTOP_CLIENT_HEADER)).toBe(
      DESKTOP_CLIENT_VALUE
    );
    expect(localStorage.getItem(DESKTOP_TOKEN_STORAGE_KEY)).toBe("jwt-reg-token");

    await loginUser({ email: "desktop@example.com", password: "secret" });
    expect(new Headers(fetchMock.mock.calls[1]![1]?.headers).get(DESKTOP_CLIENT_HEADER)).toBe(
      DESKTOP_CLIENT_VALUE
    );
    expect(getDesktopAuthToken()).toBe("jwt-login-token");

    await apiFetch("/api/auth/me", { method: "GET" });
    expect(new Headers(fetchMock.mock.calls[2]![1]?.headers).get("Authorization")).toBe(
      "Bearer jwt-login-token"
    );

    await probeTrackStream("track-42");
    expect(new Headers(fetchMock.mock.calls[3]![1]?.headers).get("Authorization")).toBe(
      "Bearer jwt-login-token"
    );

    await logoutUser();
    expect(getDesktopAuthToken()).toBeNull();
    expect(localStorage.getItem(DESKTOP_TOKEN_STORAGE_KEY)).toBeNull();

    setDesktopAuthToken("temp-token");
    expect(getDesktopAuthToken()).toBe("temp-token");
    setDesktopAuthToken(null);
    expect(getDesktopAuthToken()).toBeNull();
  });
});

describe("resolveApiBaseUrl", () => {
  it("keeps localhost when accessed on localhost and swaps hostname on LAN IP", () => {
    expect(resolveApiBaseUrl("http://localhost:4000", "localhost")).toBe("http://localhost:4000");
    expect(resolveApiBaseUrl("http://localhost:4000", "192.168.1.51")).toBe(
      "http://192.168.1.51:4000"
    );
    expect(resolveApiBaseUrl("http://127.0.0.1:4000/", "192.168.1.51")).toBe(
      "http://192.168.1.51:4000"
    );
  });

  it("keeps explicit non-local API URLs unchanged", () => {
    expect(resolveApiBaseUrl("https://api.musound.example.com", "192.168.1.51")).toBe(
      "https://api.musound.example.com"
    );
    expect(resolveApiBaseUrl("http://localhost:4000", undefined)).toBe("http://localhost:4000");
  });
});

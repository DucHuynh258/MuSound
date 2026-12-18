import type {
  ApiErrorResponse,
  AuthResponse,
  LoginInput,
  LogoutResponse,
  RegisterInput,
  Track,
  TrackListResponse,
  UploadTrackResponse,
  User,
} from "@musound/shared";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") || "http://localhost:4000";

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly fieldErrors?: Record<string, string[]>;

  constructor(
    message: string,
    status: number,
    options?: { code?: string; fieldErrors?: Record<string, string[]> }
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = options?.code;
    this.fieldErrors = options?.fieldErrors;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;
  if (!isFormData && init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers,
      credentials: "include",
    });
  } catch {
    throw new ApiError("Không thể kết nối đến máy chủ. Vui lòng thử lại.", 0, {
      code: "NETWORK_ERROR",
    });
  }

  let payload: unknown = null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const errBody = (payload ?? {}) as Partial<ApiErrorResponse>;
    throw new ApiError(
      errBody.error || "Đã xảy ra lỗi không xác định",
      response.status,
      {
        code: errBody.code,
        fieldErrors: errBody.fieldErrors,
      }
    );
  }

  return payload as T;
}

export async function registerUser(input: RegisterInput): Promise<User> {
  const res = await apiFetch<AuthResponse>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.user;
}

export async function loginUser(input: LoginInput): Promise<User> {
  const res = await apiFetch<AuthResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.user;
}

export async function fetchCurrentUser(): Promise<User> {
  const res = await apiFetch<AuthResponse>("/api/auth/me", {
    method: "GET",
  });
  return res.user;
}

export async function logoutUser(): Promise<LogoutResponse> {
  return apiFetch<LogoutResponse>("/api/auth/logout", {
    method: "POST",
  });
}

export async function fetchTracks(): Promise<Track[]> {
  const res = await apiFetch<TrackListResponse>("/api/tracks", {
    method: "GET",
  });
  return res.tracks;
}

export interface UploadTrackInput {
  file: File;
  title?: string;
  artist?: string;
  durationSec?: number;
}

export async function uploadTrack(input: UploadTrackInput): Promise<Track> {
  const formData = new FormData();
  formData.append("file", input.file);
  if (input.title?.trim()) {
    formData.append("title", input.title.trim());
  }
  if (input.artist?.trim()) {
    formData.append("artist", input.artist.trim());
  }
  if (typeof input.durationSec === "number" && Number.isFinite(input.durationSec)) {
    formData.append("durationSec", String(Math.max(0, Math.round(input.durationSec))));
  }

  const res = await apiFetch<UploadTrackResponse>("/api/tracks/upload", {
    method: "POST",
    body: formData,
  });
  return res.track;
}

export function getTrackStreamUrl(trackId: string): string {
  return `${API_BASE_URL}/api/tracks/${encodeURIComponent(trackId)}/stream`;
}

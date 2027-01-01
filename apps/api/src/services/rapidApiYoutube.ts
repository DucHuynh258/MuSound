export interface RapidApiYoutubeConfig {
  apiKey: string;
  host?: string;
  fallbackHost?: string;
  format?: "mp3" | "m4a";
  fetchImpl?: typeof fetch;
  pollIntervalMs?: number;
  maxWaitMs?: number;
}

export interface RapidApiAudioResult {
  url: string;
  mimeType: string;
}

const DEFAULT_RAPIDAPI_HOST = "youtube-info-download-api.p.rapidapi.com";
const DEFAULT_POLL_INTERVAL_MS = 1_000;
const DEFAULT_MAX_WAIT_MS = 25_000;
const REQUEST_TIMEOUT_MS = 15_000;
const MP36_MAX_ATTEMPTS = 3;

function normalizeHost(raw: string): string {
  return raw.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!lower || lower === "localhost" || lower.endsWith(".localhost") || lower === "::1" || lower === "0.0.0.0") {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) {
      return true;
    }
    if (a === 169 && b === 254) {
      return true;
    }
    if (a === 192 && b === 168) {
      return true;
    }
    if (a === 172 && b >= 16 && b <= 31) {
      return true;
    }
  }
  return false;
}

export function isSafeExternalHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return false;
    }
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isValidDownloadedAudioBuffer(head: Buffer, mimeType: string): boolean {
  if (head.length < 4) {
    return false;
  }
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (normalized === "audio/mp4" || normalized === "audio/m4a") {
    return head.length >= 8 && head.subarray(4, 8).toString("ascii") === "ftyp";
  }
  // audio/mpeg: accept ID3 tag header or MPEG audio frame sync (11 set bits).
  const isId3 = head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33;
  const isMpegSync = head[0] === 0xff && (head[1]! & 0xe0) === 0xe0;
  return isId3 || isMpegSync;
}

function resolveMimeType(rawFormat: unknown, fallbackFormat: "mp3" | "m4a"): string {
  const fmt = typeof rawFormat === "string" ? rawFormat.trim().toLowerCase() : fallbackFormat;
  return fmt === "m4a" || fmt === "mp4" ? "audio/mp4" : "audio/mpeg";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
  });
}

async function resolveViaDownloadApi(
  trimmedId: string,
  host: string,
  apiKey: string,
  format: "mp3" | "m4a",
  fetchFn: typeof fetch,
  pollIntervalMs: number,
  maxWaitMs: number,
  sanitize: (msg: string) => string
): Promise<RapidApiAudioResult> {
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(trimmedId)}`;
  const startUrl = `https://${host}/ajax/download.php?url=${encodeURIComponent(watchUrl)}&format=${encodeURIComponent(format)}`;

  let startRes: Response;
  try {
    startRes = await fetchFn(startUrl, {
      method: "GET",
      headers: {
        "x-rapidapi-host": host,
        "x-rapidapi-key": apiKey,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message.split("\n")[0] : String(error);
    throw new Error(`RapidAPI (${host}) request failed: ${sanitize(msg)}`);
  }

  if (startRes.status === 429) {
    throw new Error(`RapidAPI (${host}) quota exceeded (HTTP 429)`);
  }
  if (!startRes.ok) {
    throw new Error(`RapidAPI (${host}) HTTP ${startRes.status}`);
  }

  const startData = (await startRes.json()) as Record<string, unknown> | null;
  if (!startData || typeof startData !== "object") {
    throw new Error(`RapidAPI (${host}) returned invalid JSON`);
  }

  const directCandidate =
    typeof startData.download_url === "string" && startData.download_url.trim()
      ? startData.download_url.trim()
      : typeof startData.url === "string" && startData.url.trim()
        ? startData.url.trim()
        : "";
  if (directCandidate && isSafeExternalHttpsUrl(directCandidate)) {
    return {
      url: directCandidate,
      mimeType: resolveMimeType(startData.format, format),
    };
  }

  const progressUrl =
    typeof startData.progress_url === "string" ? startData.progress_url.trim() : "";
  if (!progressUrl || !isSafeExternalHttpsUrl(progressUrl)) {
    throw new Error(`RapidAPI (${host}) returned neither download URL nor valid progress_url`);
  }

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() <= deadline) {
    let pollRes: Response;
    try {
      // Do NOT send RapidAPI auth headers to progress_url; progress checks are free and cross-origin.
      pollRes = await fetchFn(progressUrl, {
        method: "GET",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message.split("\n")[0] : String(error);
      throw new Error(`RapidAPI (${host}) progress request failed: ${sanitize(msg)}`);
    }

    if (!pollRes.ok) {
      throw new Error(`RapidAPI (${host}) progress HTTP ${pollRes.status}`);
    }

    const pollData = (await pollRes.json()) as Record<string, unknown> | null;
    if (pollData && typeof pollData === "object") {
      const readyUrl =
        typeof pollData.download_url === "string" && pollData.download_url.trim()
          ? pollData.download_url.trim()
          : typeof pollData.url === "string" && pollData.url.trim()
            ? pollData.url.trim()
            : "";
      if (readyUrl && isSafeExternalHttpsUrl(readyUrl)) {
        return {
          url: readyUrl,
          mimeType: resolveMimeType(pollData.format ?? startData.format, format),
        };
      }

      const progressNum = Number(pollData.progress ?? 0);
      if (pollData.success === 0 && Number.isFinite(progressNum) && progressNum >= 1000) {
        const text =
          typeof pollData.text === "string" && pollData.text.trim()
            ? sanitize(pollData.text.trim().slice(0, 120))
            : "conversion failed";
        throw new Error(`RapidAPI (${host}) conversion failed: ${text}`);
      }
    }

    if (Date.now() + pollIntervalMs > deadline) {
      break;
    }
    await sleep(pollIntervalMs);
  }

  throw new Error(`RapidAPI (${host}) progress polling timed out`);
}

async function resolveViaYoutubeMp36(
  trimmedId: string,
  host: string,
  apiKey: string,
  fetchFn: typeof fetch,
  pollIntervalMs: number,
  maxWaitMs: number,
  sanitize: (msg: string) => string
): Promise<RapidApiAudioResult> {
  const url = `https://${host}/dl?id=${encodeURIComponent(trimmedId)}`;
  const deadline = Date.now() + maxWaitMs;

  // Cap retries strictly because each /dl call can consume quota.
  for (let attempt = 1; attempt <= MP36_MAX_ATTEMPTS; attempt += 1) {
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "GET",
        headers: {
          "x-rapidapi-host": host,
          "x-rapidapi-key": apiKey,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message.split("\n")[0] : String(error);
      throw new Error(`RapidAPI (${host}) request failed: ${sanitize(msg)}`);
    }

    if (res.status === 429) {
      throw new Error(`RapidAPI (${host}) quota exceeded (HTTP 429)`);
    }
    if (!res.ok) {
      throw new Error(`RapidAPI (${host}) HTTP ${res.status}`);
    }

    const data = (await res.json()) as Record<string, unknown> | null;
    if (!data || typeof data !== "object") {
      throw new Error(`RapidAPI (${host}) returned invalid JSON`);
    }

    const status = typeof data.status === "string" ? data.status.trim().toLowerCase() : "";
    if (status === "ok") {
      const link = typeof data.link === "string" ? data.link.trim() : "";
      if (!link || !isSafeExternalHttpsUrl(link)) {
        throw new Error(`RapidAPI (${host}) returned invalid download link`);
      }
      return { url: link, mimeType: "audio/mpeg" };
    }

    if (status === "processing") {
      if (attempt < MP36_MAX_ATTEMPTS && Date.now() + pollIntervalMs <= deadline) {
        await sleep(pollIntervalMs);
        continue;
      }
      throw new Error(`RapidAPI (${host}) still processing after ${attempt} attempts`);
    }

    const msg =
      typeof data.msg === "string" && data.msg.trim()
        ? sanitize(data.msg.trim().slice(0, 120))
        : `status=${status || "unknown"}`;
    throw new Error(`RapidAPI (${host}) conversion failed: ${msg}`);
  }

  throw new Error(`RapidAPI (${host}) still processing after ${MP36_MAX_ATTEMPTS} attempts`);
}

async function resolveViaYoutubeMp32025(
  trimmedId: string,
  host: string,
  apiKey: string,
  fetchFn: typeof fetch,
  sanitize: (msg: string) => string
): Promise<RapidApiAudioResult> {
  const url = `https://${host}/v1/social/youtube/audio?id=${encodeURIComponent(trimmedId)}&quality=128kbps&ext=m4a`;
  let res: Response;
  try {
    res = await fetchFn(url, {
      method: "GET",
      headers: {
        "x-rapidapi-host": host,
        "x-rapidapi-key": apiKey,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message.split("\n")[0] : String(error);
    throw new Error(`RapidAPI (${host}) request failed: ${sanitize(msg)}`);
  }

  if (res.status === 429) {
    throw new Error(`RapidAPI (${host}) quota exceeded (HTTP 429)`);
  }
  if (!res.ok) {
    throw new Error(`RapidAPI (${host}) HTTP ${res.status}`);
  }

  const data = (await res.json()) as Record<string, unknown> | null;
  if (!data || typeof data !== "object") {
    throw new Error(`RapidAPI (${host}) returned invalid JSON`);
  }

  if (data.error) {
    const detail =
      typeof data.message === "string" && data.message.trim()
        ? data.message.trim()
        : typeof data.error !== "boolean"
          ? String(data.error)
          : "unknown error";
    throw new Error(`RapidAPI (${host}) conversion failed: ${sanitize(detail.slice(0, 120))}`);
  }

  const candidate =
    typeof data.linkDownload === "string" && data.linkDownload.trim()
      ? data.linkDownload.trim()
      : typeof data.linkStream === "string" && data.linkStream.trim()
        ? data.linkStream.trim()
        : "";
  if (!candidate || !isSafeExternalHttpsUrl(candidate)) {
    throw new Error(`RapidAPI (${host}) returned invalid download link`);
  }

  return { url: candidate, mimeType: "audio/mp4" };
}

export async function resolveRapidApiYoutubeAudio(
  sourceId: string,
  config: RapidApiYoutubeConfig
): Promise<RapidApiAudioResult> {
  const trimmedId = sourceId.trim();
  if (!trimmedId) {
    throw new Error("Thiếu mã video YouTube");
  }
  const apiKey = config.apiKey.trim();
  if (!apiKey) {
    throw new Error("RapidAPI key chưa được cấu hình");
  }

  const primaryHost = normalizeHost(config.host || DEFAULT_RAPIDAPI_HOST) || DEFAULT_RAPIDAPI_HOST;
  const seen = new Set<string>([primaryHost.toLowerCase()]);
  const hosts = [primaryHost];
  for (const rawFallback of (config.fallbackHost ?? "").split(",")) {
    const normalized = normalizeHost(rawFallback);
    const lower = normalized.toLowerCase();
    if (normalized && !seen.has(lower)) {
      seen.add(lower);
      hosts.push(normalized);
    }
  }
  const format = config.format ?? "mp3";
  const fetchFn = config.fetchImpl ?? globalThis.fetch;
  const pollIntervalMs = Math.max(0, Math.floor(config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS));
  const maxWaitMs = Math.max(100, Math.floor(config.maxWaitMs ?? DEFAULT_MAX_WAIT_MS));
  const sanitize = (msg: string) => msg.split(apiKey).join("<REDACTED>");

  const errors: string[] = [];
  for (const host of hosts) {
    const lower = host.toLowerCase();
    try {
      if (lower.includes("youtube-mp36")) {
        return await resolveViaYoutubeMp36(
          trimmedId,
          host,
          apiKey,
          fetchFn,
          pollIntervalMs,
          maxWaitMs,
          sanitize
        );
      }
      if (lower.includes("youtube-mp3-2025")) {
        return await resolveViaYoutubeMp32025(trimmedId, host, apiKey, fetchFn, sanitize);
      }
      return await resolveViaDownloadApi(
        trimmedId,
        host,
        apiKey,
        format,
        fetchFn,
        pollIntervalMs,
        maxWaitMs,
        sanitize
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(sanitize(msg));
    }
  }

  throw new Error(errors.join(" | "));
}

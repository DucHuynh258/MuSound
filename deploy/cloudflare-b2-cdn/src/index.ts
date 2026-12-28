interface Env {
  B2_ENDPOINT: string;
  B2_REGION: string;
  B2_BUCKET: string;
  B2_ACCESS_KEY_ID: string;
  B2_SECRET_ACCESS_KEY: string;
  CDN_SIGNING_SECRET: string;
  ALLOWED_ORIGIN?: string;
}

const EDGE_CACHE_CONTROL = "public, max-age=2592000, immutable";
const TEXT_ENCODER = new TextEncoder();

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function toHex(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let out = "";
  for (let i = 0; i < arr.length; i += 1) {
    out += arr[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

async function hmacRaw(key: BufferSource, data: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return crypto.subtle.sign("HMAC", cryptoKey, TEXT_ENCODER.encode(data));
}

async function sha256Hex(data: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", TEXT_ENCODER.encode(data));
  return toHex(digest);
}

async function verifySignature(
  key: string,
  expRaw: string | null,
  sigRaw: string | null,
  secret: string
): Promise<boolean> {
  if (!expRaw || !sigRaw || !/^\d+$/.test(expRaw)) {
    return false;
  }
  const exp = Number(expRaw);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(exp) || exp <= nowSec) {
    return false;
  }
  const mac = await hmacRaw(TEXT_ENCODER.encode(secret), `${key}:${exp}`);
  const expected = base64UrlEncode(new Uint8Array(mac));
  return constantTimeEqual(expected, sigRaw);
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

function encodeS3Path(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join("/");
}

async function fetchFromPrivateB2(env: Env, key: string): Promise<Response> {
  const endpoint = env.B2_ENDPOINT.trim().replace(/\/+$/, "");
  const endpointUrl = new URL(endpoint);
  const canonicalUri = `/${encodeS3Path(env.B2_BUCKET)}/${encodeS3Path(key)}`;
  const targetUrl = `${endpointUrl.origin}${canonicalUri}`;

  const { amzDate, dateStamp } = formatAmzDate(new Date());
  const payloadHash = await sha256Hex("");
  const host = endpointUrl.host;
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [
    "GET",
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const scope = `${dateStamp}/${env.B2_REGION}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = await hmacRaw(TEXT_ENCODER.encode(`AWS4${env.B2_SECRET_ACCESS_KEY}`), dateStamp);
  const kRegion = await hmacRaw(kDate, env.B2_REGION);
  const kService = await hmacRaw(kRegion, "s3");
  const kSigning = await hmacRaw(kService, "aws4_request");
  const signature = toHex(await hmacRaw(kSigning, stringToSign));

  const authorization = `AWS4-HMAC-SHA256 Credential=${env.B2_ACCESS_KEY_ID}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return fetch(targetUrl, {
    method: "GET",
    headers: {
      Host: host,
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      Authorization: authorization,
    },
  });
}

function buildCorsHeaders(origin: string): HeadersInit {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range",
    "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
    "Access-Control-Max-Age": "86400",
  };
}

function applyCors(headers: Headers, origin: string): void {
  const cors = buildCorsHeaders(origin);
  for (const [k, v] of Object.entries(cors)) {
    headers.set(k, v);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const allowedOrigin = env.ALLOWED_ORIGIN?.trim() || "*";
    const method = request.method.toUpperCase();

    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: buildCorsHeaders(allowedOrigin) });
    }
    if (method !== "GET" && method !== "HEAD") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: buildCorsHeaders(allowedOrigin),
      });
    }

    const url = new URL(request.url);
    const rawSegments = url.pathname.replace(/^\/+/, "").split("/").filter(Boolean);
    if (rawSegments.length === 0) {
      return new Response("Not Found", { status: 404, headers: buildCorsHeaders(allowedOrigin) });
    }

    let decodedKey: string;
    try {
      decodedKey = rawSegments.map((s) => decodeURIComponent(s)).join("/");
    } catch {
      return new Response("Bad Request", { status: 400, headers: buildCorsHeaders(allowedOrigin) });
    }
    if (!decodedKey || decodedKey.includes("..") || decodedKey.includes("\0")) {
      return new Response("Forbidden", { status: 403, headers: buildCorsHeaders(allowedOrigin) });
    }

    const valid = await verifySignature(
      decodedKey,
      url.searchParams.get("exp"),
      url.searchParams.get("sig"),
      env.CDN_SIGNING_SECRET
    );
    if (!valid) {
      return new Response("Forbidden", { status: 403, headers: buildCorsHeaders(allowedOrigin) });
    }

    const canonicalCacheUrl = `${url.origin}/${decodedKey.split("/").map(encodeURIComponent).join("/")}`;
    const cacheKey = new Request(canonicalCacheUrl, { method: "GET" });
    const cache = caches.default;

    // Look up full object in edge cache; forward Range header so Cloudflare slices 206 locally.
    const rangeHeader = request.headers.get("Range");
    const lookupRequest = rangeHeader
      ? new Request(canonicalCacheUrl, { method: "GET", headers: { Range: rangeHeader } })
      : cacheKey;

    let cached = await cache.match(lookupRequest);
    if (!cached) {
      const originRes = await fetchFromPrivateB2(env, decodedKey);
      if (!originRes.ok) {
        return new Response(originRes.status === 404 ? "Not Found" : "Upstream Error", {
          status: originRes.status,
          headers: buildCorsHeaders(allowedOrigin),
        });
      }

      const headersToCache = new Headers();
      headersToCache.set("Content-Type", originRes.headers.get("Content-Type") || "audio/mp4");
      const contentLength = originRes.headers.get("Content-Length");
      if (contentLength) {
        headersToCache.set("Content-Length", contentLength);
      }
      headersToCache.set("Accept-Ranges", "bytes");
      headersToCache.set("Cache-Control", EDGE_CACHE_CONTROL);

      const fullResponse = new Response(originRes.body, {
        status: 200,
        headers: headersToCache,
      });

      ctx.waitUntil(cache.put(cacheKey, fullResponse.clone()));
      cached = fullResponse;
      if (rangeHeader) {
        const sliced = await cache.match(lookupRequest);
        if (sliced) {
          cached = sliced;
        }
      }
    }

    const outHeaders = new Headers(cached.headers);
    applyCors(outHeaders, allowedOrigin);
    return new Response(method === "HEAD" ? null : cached.body, {
      status: cached.status,
      headers: outHeaders,
    });
  },
};

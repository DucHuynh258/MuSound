interface PagesFunctionEnv {
  API_UPSTREAM_URL?: string;
}

interface PagesFunctionContext {
  request: Request;
  env: PagesFunctionEnv;
}

type HeadersWithGetSetCookie = Headers & {
  getSetCookie?: () => string[];
};

export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  const upstreamBase = context.env.API_UPSTREAM_URL?.trim().replace(/\/+$/, "");
  if (!upstreamBase) {
    return new Response(
      JSON.stringify({
        error: "API_UPSTREAM_URL chưa được cấu hình trên Cloudflare Pages",
        code: "UPSTREAM_NOT_CONFIGURED",
      }),
      {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }
    );
  }

  const incomingUrl = new URL(context.request.url);
  const targetUrl = `${upstreamBase}${incomingUrl.pathname}${incomingUrl.search}`;

  const requestHeaders = new Headers();
  context.request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === "host") {
      return;
    }
    requestHeaders.set(key, value);
  });

  const method = context.request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetch(targetUrl, {
      method,
      headers: requestHeaders,
      body: hasBody ? context.request.body : undefined,
      redirect: "manual",
    });
  } catch {
    return new Response(
      JSON.stringify({
        error: "Không thể kết nối tới máy chủ API upstream",
        code: "UPSTREAM_UNAVAILABLE",
      }),
      {
        status: 502,
        headers: { "Content-Type": "application/json" },
      }
    );
  }

  const responseHeaders = new Headers();
  const headersWithCookies = upstreamResponse.headers as HeadersWithGetSetCookie;
  const setCookies =
    typeof headersWithCookies.getSetCookie === "function"
      ? headersWithCookies.getSetCookie()
      : null;

  upstreamResponse.headers.forEach((value, key) => {
    if (setCookies && key.toLowerCase() === "set-cookie") {
      return;
    }
    responseHeaders.append(key, value);
  });

  if (setCookies && setCookies.length > 0) {
    for (const cookie of setCookies) {
      responseHeaders.append("set-cookie", cookie);
    }
  }

  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: responseHeaders,
  });
}

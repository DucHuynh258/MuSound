interface Env {
  API_PING_URL: string;
}

interface ScheduledController {
  cron: string;
  scheduledTime: number;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

async function pingApi(env: Env): Promise<{ ok: boolean; status: number; elapsedMs: number; error?: string }> {
  const targetUrl = env.API_PING_URL?.trim();
  if (!targetUrl) {
    return { ok: false, status: 0, elapsedMs: 0, error: "API_PING_URL is not configured" };
  }

  const startedAt = Date.now();
  try {
    const response = await fetch(targetUrl, {
      method: "GET",
      headers: { "User-Agent": "MuSound-KeepAlive-Worker/1.0" },
      signal: AbortSignal.timeout(25_000),
    });
    const elapsedMs = Date.now() - startedAt;
    console.log(`[keepalive] GET ${targetUrl} -> ${response.status} (${elapsedMs}ms)`);
    return { ok: response.ok, status: response.status, elapsedMs };
  } catch (error) {
    const elapsedMs = Date.now() - startedAt;
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[keepalive] GET ${targetUrl} failed (${elapsedMs}ms): ${message}`);
    return { ok: false, status: 0, elapsedMs, error: message };
  }
}

export default {
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(pingApi(env));
  },

  async fetch(_request: Request, env: Env): Promise<Response> {
    const result = await pingApi(env);
    return new Response(JSON.stringify(result), {
      status: result.ok ? 200 : 502,
      headers: { "Content-Type": "application/json" },
    });
  },
};

import { Innertube, Log, UniversalCache } from "youtubei.js";
import { DEFAULT_PLAYER_CACHE_DIR } from "./fastStream.js";

const WARM_TIMEOUT_MS = 25_000;

async function main(): Promise<void> {
  Log.setLevel(Log.Level.NONE);
  const cacheDir = process.env.YOUTUBE_PLAYER_CACHE_DIR?.trim() || DEFAULT_PLAYER_CACHE_DIR;
  const startedAt = Date.now();

  const timer = setTimeout(() => {
    console.warn(`[warmPlayerCache] timed out after ${WARM_TIMEOUT_MS}ms; continuing startup`);
    process.exit(0);
  }, WARM_TIMEOUT_MS);
  if (typeof timer.unref === "function") {
    timer.unref();
  }

  try {
    const cache = new UniversalCache(true, cacheDir);
    const yt = await Innertube.create({
      retrieve_player: true,
      cache,
    });
    const playerId = yt.session.player?.player_id ?? "unknown";
    console.log(
      `[warmPlayerCache] cached player ${playerId} in ${Date.now() - startedAt}ms at ${cacheDir}`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.warn(`[warmPlayerCache] non-fatal failure: ${message}`);
  } finally {
    clearTimeout(timer);
    process.exit(0);
  }
}

void main();

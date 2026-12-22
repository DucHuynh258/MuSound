import { createApp } from "./app.js";
import { env } from "./lib/env.js";
import { resetStaleCachingTracks } from "./services/cacheManager.js";

async function start(): Promise<void> {
  try {
    const resetCount = await resetStaleCachingTracks();
    if (resetCount > 0) {
      console.log(`Reset ${resetCount} stale caching track(s) back to 'none'`);
    }
  } catch (error) {
    console.error(
      "Failed to reset stale caching tracks on startup:",
      error instanceof Error ? error.message : error
    );
  }

  const app = createApp();
  app.listen(env.PORT, "0.0.0.0", () => {
    console.log(`MuSound API listening on http://0.0.0.0:${env.PORT}`);
  });
}

void start();

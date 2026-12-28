import { createApp } from "./app.js";
import { pool } from "./db/index.js";
import { env } from "./lib/env.js";
import { resetStaleCachingTracks } from "./services/cacheManager.js";
import {
  DEFAULT_PLAY_HISTORY_PRUNE_INTERVAL_MS,
  prunePlayHistory,
} from "./services/history.js";

async function start(): Promise<void> {
  const app = createApp();
  let historyPruneInterval: ReturnType<typeof setInterval> | null = null;

  const runHistoryPrune = () => {
    void prunePlayHistory()
      .then((result) => {
        if (result.totalDeleted > 0) {
          console.log(
            `Pruned ${result.totalDeleted} play_history row(s) (age=${result.deletedByAge}, userCap=${result.deletedByUserCap})`
          );
        }
      })
      .catch((error) => {
        console.error(
          "Failed to prune play_history:",
          error instanceof Error ? error.message : error
        );
      });
  };

  const server = app.listen(env.PORT, "0.0.0.0", () => {
    console.log(`MuSound API listening on http://0.0.0.0:${env.PORT}`);
    void resetStaleCachingTracks()
      .then((resetCount) => {
        if (resetCount > 0) {
          console.log(`Reset ${resetCount} stale caching track(s) back to 'none'`);
        }
      })
      .catch((error) => {
        console.error(
          "Failed to reset stale caching tracks on startup:",
          error instanceof Error ? error.message : error
        );
      });
    runHistoryPrune();
    historyPruneInterval = setInterval(runHistoryPrune, DEFAULT_PLAY_HISTORY_PRUNE_INTERVAL_MS);
    historyPruneInterval.unref();
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    if (historyPruneInterval) {
      clearInterval(historyPruneInterval);
      historyPruneInterval = null;
    }
    console.log(`Received ${signal}, shutting down gracefully...`);

    const forceExitTimer = setTimeout(() => {
      console.error("Forced shutdown after timeout.");
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    server.close(async (closeError) => {
      if (closeError) {
        console.error("Error closing HTTP server:", closeError.message);
      }
      try {
        if (pool) {
          await pool.end();
        }
        clearTimeout(forceExitTimer);
        process.exit(closeError ? 1 : 0);
      } catch (poolError) {
        console.error(
          "Error closing Postgres pool:",
          poolError instanceof Error ? poolError.message : poolError
        );
        clearTimeout(forceExitTimer);
        process.exit(1);
      }
    });
  };

  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

void start();

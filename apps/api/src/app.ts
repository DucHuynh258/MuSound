import { healthResponseSchema } from "@musound/shared";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { checkDatabaseConnection } from "./db/index.js";
import { env } from "./lib/env.js";
import { createAuthRouter } from "./routes/auth.js";
import { createSearchRouter } from "./routes/search.js";
import { createTracksRouter } from "./routes/tracks.js";
import { type MusicProvider, createMusicProvider } from "./services/music.js";
import { type StorageProvider, createStorageProvider } from "./services/storage.js";

export interface AppDependencies {
  storageProvider?: StorageProvider;
  musicProvider?: MusicProvider;
}

export function createApp(deps: AppDependencies = {}) {
  const app = express();
  const storageProvider = deps.storageProvider ?? createStorageProvider(env);
  const musicProvider = deps.musicProvider ?? createMusicProvider(env);

  app.use(
    cors({
      origin: env.WEB_ORIGIN,
      credentials: true,
    })
  );
  app.use(express.json());
  app.use(cookieParser());

  app.get("/api/health", async (_req, res) => {
    const dbCheck = await checkDatabaseConnection();
    const payload = healthResponseSchema.parse({
      status: "ok",
      service: "musound-api",
      storageProvider: storageProvider.mode,
      databaseConfigured: Boolean(env.DATABASE_URL),
      databaseConnected: dbCheck.connected,
      ...(dbCheck.postgresVersion ? { postgresVersion: dbCheck.postgresVersion } : {}),
      timestamp: new Date().toISOString(),
    });
    res.json(payload);
  });

  app.use("/api/auth", createAuthRouter());
  app.use("/api/search", createSearchRouter(musicProvider));
  app.use("/api/tracks", createTracksRouter(storageProvider, musicProvider));

  return app;
}

import { healthResponseSchema } from "@musound/shared";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { checkDatabaseConnection } from "./db/index.js";
import { env, resolveAllowedOrigins } from "./lib/env.js";
import { createArtworkRouter } from "./routes/artwork.js";
import { createAuthRouter } from "./routes/auth.js";
import { createExploreRouter } from "./routes/explore.js";
import { createLibraryRouter } from "./routes/library.js";
import { createOnboardingRouter } from "./routes/onboarding.js";
import { createPlaylistsRouter } from "./routes/playlists.js";
import { createPreferencesRouter } from "./routes/preferences.js";
import { createRecommendationsRouter } from "./routes/recommendations.js";
import { createSearchRouter } from "./routes/search.js";
import { createTracksRouter } from "./routes/tracks.js";
import { type ArtworkService, createArtworkService } from "./services/artwork.js";
import { type CacheManager, createCacheManager } from "./services/cacheManager.js";
import { type LyricsProvider, createLyricsProvider } from "./services/lyrics.js";
import { type MusicProvider, createMusicProvider } from "./services/music.js";
import { type SponsorBlockProvider, createSponsorBlockProvider } from "./services/sponsorblock.js";
import { type StorageProvider, createStorageProvider } from "./services/storage.js";

export interface AppDependencies {
  storageProvider?: StorageProvider;
  musicProvider?: MusicProvider;
  cacheManager?: CacheManager;
  lyricsProvider?: LyricsProvider;
  sponsorBlockProvider?: SponsorBlockProvider;
  artworkService?: ArtworkService;
  allowedOrigins?: string[];
}

export function createApp(deps: AppDependencies = {}) {
  const app = express();
  app.set("trust proxy", 1);
  const storageProvider = deps.storageProvider ?? createStorageProvider(env);
  const musicProvider = deps.musicProvider ?? createMusicProvider(env);
  const cacheManager =
    deps.cacheManager ??
    createCacheManager({
      storageProvider,
      musicProvider,
      maxConcurrency: env.CACHE_CONCURRENCY,
      maxCacheBytes: env.CACHE_MAX_BYTES,
    });
  const lyricsProvider =
    deps.lyricsProvider ??
    createLyricsProvider(
      musicProvider.getLyrics
        ? { fallbackPlainLyrics: (sourceId) => musicProvider.getLyrics!(sourceId) }
        : undefined
    );
  const sponsorBlockProvider = deps.sponsorBlockProvider ?? createSponsorBlockProvider();
  const artworkService =
    deps.artworkService ?? createArtworkService({ ffmpegPath: env.FFMPEG_PATH });
  const allowedOrigins = new Set(
    (deps.allowedOrigins ?? resolveAllowedOrigins(env.WEB_ORIGIN)).map((origin) =>
      origin.trim().replace(/\/+$/, "")
    )
  );

  app.locals.cacheManager = cacheManager;

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );
  app.use(express.json());
  app.use(cookieParser());

  app.get("/api/ping", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "musound-api",
      timestamp: new Date().toISOString(),
    });
  });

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

  app.use("/api/artwork", createArtworkRouter(artworkService));
  app.use("/api/auth", createAuthRouter());
  app.use("/api/explore", createExploreRouter(musicProvider));
  app.use("/api/onboarding", createOnboardingRouter(musicProvider));
  app.use("/api/search", createSearchRouter(musicProvider));
  app.use(
    "/api/tracks",
    createTracksRouter(
      storageProvider,
      musicProvider,
      cacheManager,
      lyricsProvider,
      sponsorBlockProvider
    )
  );
  app.use("/api/playlists", createPlaylistsRouter(cacheManager, musicProvider));
  app.use("/api/preferences", createPreferencesRouter());
  app.use("/api/recommendations", createRecommendationsRouter(musicProvider));
  app.use("/api", createLibraryRouter(cacheManager));

  return app;
}

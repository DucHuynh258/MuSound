import { healthResponseSchema } from "@musound/shared";
import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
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
import { type UserFeedCache, createUserFeedCache } from "./services/userFeedCache.js";

export interface RateLimitOverrides {
  authMax?: number;
  artworkMax?: number;
  uploadMax?: number;
  apiMax?: number;
}

export interface AppDependencies {
  storageProvider?: StorageProvider;
  musicProvider?: MusicProvider;
  cacheManager?: CacheManager;
  lyricsProvider?: LyricsProvider;
  sponsorBlockProvider?: SponsorBlockProvider;
  artworkService?: ArtworkService;
  allowedOrigins?: string[];
  checkDatabaseConnection?: typeof checkDatabaseConnection;
  allowRegistration?: boolean;
  registrationInviteCode?: string;
  maxUserUploadBytes?: number;
  enableRateLimit?: boolean;
  rateLimitOverrides?: RateLimitOverrides;
  userFeedCache?: UserFeedCache;
  youtubeServerStreamEnabled?: boolean;
  rapidApiEnabled?: boolean;
}

function createApiRateLimiter(windowMs: number, max: number, skip?: (req: Request) => boolean) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip,
    handler: (_req, res) => {
      res.status(429).json({
        error: "Quá nhiều yêu cầu, vui lòng thử lại sau.",
        code: "RATE_LIMITED",
      });
    },
  });
}

export function createApp(deps: AppDependencies = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );
  const storageProvider = deps.storageProvider ?? createStorageProvider(env);
  const musicProvider = deps.musicProvider ?? createMusicProvider(env);
  const youtubeServerStreamEnabled =
    deps.youtubeServerStreamEnabled ?? env.YOUTUBE_SERVER_STREAM_ENABLED;
  const rapidApiEnabled = deps.rapidApiEnabled ?? Boolean(env.RAPIDAPI_KEY);
  const cacheManager =
    deps.cacheManager ??
    createCacheManager({
      storageProvider,
      musicProvider,
      maxConcurrency: env.CACHE_CONCURRENCY,
      maxCacheBytes: env.CACHE_MAX_BYTES,
      youtubeServerStreamEnabled,
      rapidApiEnabled,
      ffmpegPath: env.FFMPEG_PATH,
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

  const userFeedCache = deps.userFeedCache ?? createUserFeedCache();
  const invalidateUserFeed = (userId: string) => {
    userFeedCache.invalidateUser(userId);
  };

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
  app.use(
    compression({
      threshold: 1024,
      filter: (req, res) => {
        if (req.headers["x-no-compression"]) {
          return false;
        }
        if (
          /^\/api\/tracks\/[^/]+\/stream(?:\/|$)/.test(req.path) ||
          req.path.startsWith("/api/artwork")
        ) {
          return false;
        }
        return compression.filter(req, res);
      },
    })
  );

  const healthCheckDb = deps.checkDatabaseConnection ?? checkDatabaseConnection;
  const enableRateLimit = deps.enableRateLimit ?? env.NODE_ENV !== "test";

  app.get("/api/ping", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "musound-api",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/health", async (_req, res) => {
    const dbCheck = await healthCheckDb();
    const isDegraded = Boolean(env.DATABASE_URL) && !dbCheck.connected;
    const payload = healthResponseSchema.parse({
      status: isDegraded ? "degraded" : "ok",
      service: "musound-api",
      storageProvider: storageProvider.mode,
      databaseConfigured: Boolean(env.DATABASE_URL),
      databaseConnected: dbCheck.connected,
      ...(dbCheck.postgresVersion ? { postgresVersion: dbCheck.postgresVersion } : {}),
      timestamp: new Date().toISOString(),
    });
    res.status(isDegraded ? 503 : 200).json(payload);
  });

  if (enableRateLimit) {
    const apiLimiter = createApiRateLimiter(
      60 * 1000,
      deps.rateLimitOverrides?.apiMax ?? 300,
      (req) => req.path === "/ping" || req.path === "/health"
    );
    const authLimiter = createApiRateLimiter(
      15 * 60 * 1000,
      deps.rateLimitOverrides?.authMax ?? 20
    );
    const artworkLimiter = createApiRateLimiter(
      60 * 1000,
      deps.rateLimitOverrides?.artworkMax ?? 120
    );
    const uploadLimiter = createApiRateLimiter(
      15 * 60 * 1000,
      deps.rateLimitOverrides?.uploadMax ?? 15
    );

    app.use("/api", apiLimiter);
    app.use("/api/auth/login", authLimiter);
    app.use("/api/auth/register", authLimiter);
    app.use("/api/artwork", artworkLimiter);
    app.use("/api/tracks/upload", uploadLimiter);
  }

  app.use("/api/artwork", createArtworkRouter(artworkService));
  app.use(
    "/api/auth",
    createAuthRouter({
      allowRegistration: deps.allowRegistration,
      registrationInviteCode: deps.registrationInviteCode,
    })
  );
  app.use("/api/explore", createExploreRouter(musicProvider, userFeedCache));
  app.use("/api/onboarding", createOnboardingRouter(musicProvider, { onUserActivity: invalidateUserFeed }));
  app.use("/api/search", createSearchRouter(musicProvider));
  app.use(
    "/api/tracks",
    createTracksRouter(
      storageProvider,
      musicProvider,
      cacheManager,
      lyricsProvider,
      sponsorBlockProvider,
      {
        maxUserUploadBytes: deps.maxUserUploadBytes,
        onUserActivity: invalidateUserFeed,
        youtubeServerStreamEnabled,
        rapidApiEnabled,
      }
    )
  );
  app.use("/api/playlists", createPlaylistsRouter(cacheManager, musicProvider));
  app.use("/api/preferences", createPreferencesRouter({ onUserActivity: invalidateUserFeed }));
  app.use("/api/recommendations", createRecommendationsRouter(musicProvider, userFeedCache));
  app.use("/api", createLibraryRouter(cacheManager, { onUserActivity: invalidateUserFeed }));

  app.use("/api", (_req, res) => {
    res.status(404).json({
      error: "Không tìm thấy endpoint",
      code: "NOT_FOUND",
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      return;
    }
    if (err instanceof SyntaxError && (err as { status?: number }).status === 400) {
      res.status(400).json({
        error: "Dữ liệu JSON không hợp lệ",
        code: "INVALID_JSON",
      });
      return;
    }
    console.error("Unhandled API error:", err instanceof Error ? err.stack ?? err.message : err);
    res.status(500).json({
      error: "Đã xảy ra lỗi máy chủ nội bộ",
      code: "INTERNAL_ERROR",
    });
  });

  return app;
}

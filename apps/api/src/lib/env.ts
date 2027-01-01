import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const apiEnvPath = path.resolve(currentDir, "../../.env");

dotenv.config({ path: apiEnvPath, quiet: true });

export const DEFAULT_TAURI_ORIGINS = [
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
] as const;

export const DEFAULT_WEB_ORIGIN = [
  "http://localhost:3000",
  ...DEFAULT_TAURI_ORIGINS,
].join(",");

export function parseAllowedOrigins(raw: string): string[] {
  return raw
    .split(",")
    .map((entry) => entry.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function isValidOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "tauri:";
  } catch {
    return false;
  }
}

export function resolveAllowedOrigins(webOrigin: string): string[] {
  return Array.from(new Set([...parseAllowedOrigins(webOrigin), ...DEFAULT_TAURI_ORIGINS]));
}

function parseBooleanEnv(raw: string | undefined): boolean {
  const normalized = raw?.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  return !["false", "0", "no", "off"].includes(normalized);
}

const optionalTrimmedString = z
  .string()
  .optional()
  .transform((val) => (val?.trim() ? val.trim() : undefined));

const DEFAULT_CACHE_MAX_BYTES = 8 * 1024 * 1024 * 1024;
const DEFAULT_MAX_USER_UPLOAD_BYTES = 500 * 1024 * 1024;
const DEFAULT_PLAY_HISTORY_RETENTION_DAYS = 30;
const DEFAULT_PLAY_HISTORY_MAX_PER_USER = 500;

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    WEB_ORIGIN: z
      .string()
      .default(DEFAULT_WEB_ORIGIN)
      .refine(
        (val) => {
          const origins = parseAllowedOrigins(val);
          return origins.length > 0 && origins.every(isValidOrigin);
        },
        { message: "WEB_ORIGIN must contain one or more valid comma-separated origins" }
      ),
    JWT_SECRET: z.string().min(16).default("musound-dev-secret-change-in-production"),
    COOKIE_SAME_SITE: z.enum(["lax", "none", "strict"]).default("lax"),
    DATABASE_URL: z.string().optional().transform((val) => (val?.trim() ? val.trim() : undefined)),
    DATABASE_URL_UNPOOLED: z.string().optional().transform((val) => (val?.trim() ? val.trim() : undefined)),
    STORAGE_PROVIDER: z.enum(["local", "s3"]).default("local"),
    LOCAL_STORAGE_DIR: z.string().default(".local-storage"),
    S3_ENDPOINT: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    CDN_BASE_URL: optionalTrimmedString,
    CDN_SIGNING_SECRET: optionalTrimmedString,
    YTDLP_PATH: z.string().default("yt-dlp"),
    FFMPEG_PATH: z.string().default("ffmpeg"),
    YTMUSIC_INNERTUBE_ENABLED: z.string().optional().transform(parseBooleanEnv),
    YOUTUBE_SERVER_STREAM_ENABLED: z.string().optional().transform(parseBooleanEnv),
    RAPIDAPI_KEY: optionalTrimmedString,
    RAPIDAPI_YOUTUBE_HOST: z
      .string()
      .trim()
      .min(1)
      .default("youtube-info-download-api.p.rapidapi.com"),
    RAPIDAPI_YOUTUBE_FALLBACK_HOST: optionalTrimmedString,
    RAPIDAPI_YOUTUBE_FORMAT: z.enum(["mp3", "m4a"]).default("mp3"),
    YTDLP_COOKIES_FILE: optionalTrimmedString,
    YTDLP_COOKIES_BASE64: optionalTrimmedString,
    YTDLP_PLAYER_CLIENTS: optionalTrimmedString,
    YTDLP_POT_PROVIDER_URL: optionalTrimmedString,
    YTDLP_PROXY: optionalTrimmedString,
    CACHE_CONCURRENCY: z.coerce.number().int().min(1).max(5).default(2),
    CACHE_MAX_BYTES: z.coerce.number().int().min(0).default(DEFAULT_CACHE_MAX_BYTES),
    PLAY_HISTORY_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .min(0)
      .default(DEFAULT_PLAY_HISTORY_RETENTION_DAYS),
    PLAY_HISTORY_MAX_PER_USER: z.coerce
      .number()
      .int()
      .min(0)
      .default(DEFAULT_PLAY_HISTORY_MAX_PER_USER),
    ALLOW_REGISTRATION: z.string().optional().transform(parseBooleanEnv),
    REGISTRATION_INVITE_CODE: optionalTrimmedString,
    MAX_USER_UPLOAD_BYTES: z.coerce.number().int().min(0).default(DEFAULT_MAX_USER_UPLOAD_BYTES),
    RUN_MIGRATIONS_ON_STARTUP: z.string().optional().transform(parseBooleanEnv),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "production" && data.JWT_SECRET === "musound-dev-secret-change-in-production") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["JWT_SECRET"],
        message: "JWT_SECRET must be explicitly configured in production",
      });
    }
    if (data.STORAGE_PROVIDER === "s3") {
      const requiredS3Keys = [
        "S3_ENDPOINT",
        "S3_REGION",
        "S3_BUCKET",
        "S3_ACCESS_KEY_ID",
        "S3_SECRET_ACCESS_KEY",
      ] as const;
      for (const key of requiredS3Keys) {
        if (!data[key]?.trim()) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${key} is required when STORAGE_PROVIDER=s3`,
          });
        }
      }
    }
    if (data.CDN_BASE_URL) {
      let validCdnUrl = false;
      try {
        const parsed = new URL(data.CDN_BASE_URL);
        validCdnUrl = parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        validCdnUrl = false;
      }
      if (!validCdnUrl) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["CDN_BASE_URL"],
          message: "CDN_BASE_URL must be a valid http(s) URL",
        });
      }
      if (!data.CDN_SIGNING_SECRET || data.CDN_SIGNING_SECRET.length < 16) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["CDN_SIGNING_SECRET"],
          message: "CDN_SIGNING_SECRET (>= 16 chars) is required when CDN_BASE_URL is set",
        });
      }
    }
    if (data.YTDLP_PROXY) {
      let validProxyUrl = false;
      try {
        const parsed = new URL(data.YTDLP_PROXY);
        validProxyUrl = [
          "http:",
          "https:",
          "socks4:",
          "socks4a:",
          "socks5:",
          "socks5h:",
        ].includes(parsed.protocol);
      } catch {
        validProxyUrl = false;
      }
      if (!validProxyUrl) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["YTDLP_PROXY"],
          message: "YTDLP_PROXY must be a valid http(s) or socks proxy URL",
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export const env: Env = envSchema.parse(process.env);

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
    DATABASE_URL: z.string().optional().transform((val) => (val?.trim() ? val.trim() : undefined)),
    DATABASE_URL_UNPOOLED: z.string().optional().transform((val) => (val?.trim() ? val.trim() : undefined)),
    STORAGE_PROVIDER: z.enum(["local", "s3"]).default("local"),
    LOCAL_STORAGE_DIR: z.string().default(".local-storage"),
    S3_ENDPOINT: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    YTDLP_PATH: z.string().default("yt-dlp"),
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
  });

export type Env = z.infer<typeof envSchema>;

export const env: Env = envSchema.parse(process.env);

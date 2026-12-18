import { healthResponseSchema } from "@musound/shared";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { checkDatabaseConnection } from "./db/index.js";
import { env } from "./lib/env.js";
import { createAuthRouter } from "./routes/auth.js";

export function createApp() {
  const app = express();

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
      storageProvider: env.STORAGE_PROVIDER,
      databaseConfigured: Boolean(env.DATABASE_URL),
      databaseConnected: dbCheck.connected,
      ...(dbCheck.postgresVersion ? { postgresVersion: dbCheck.postgresVersion } : {}),
      timestamp: new Date().toISOString(),
    });
    res.json(payload);
  });

  app.use("/api/auth", createAuthRouter());

  return app;
}

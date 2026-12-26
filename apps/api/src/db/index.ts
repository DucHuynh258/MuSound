import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../lib/env.js";
import * as schema from "./schema.js";

export const pool = env.DATABASE_URL
  ? new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    })
  : null;

if (pool) {
  pool.on("error", (error) => {
    console.error("Postgres pool error:", error.message);
  });
}

export const db = pool ? drizzle(pool, { schema }) : null;

export async function checkDatabaseConnection(): Promise<{
  connected: boolean;
  postgresVersion?: string;
}> {
  if (!db) {
    return { connected: false };
  }

  try {
    const result = await db.execute<{ version: string }>(sql`SELECT version()`);
    const version = result.rows[0]?.version;
    return {
      connected: true,
      postgresVersion: typeof version === "string" ? version : undefined,
    };
  } catch (error) {
    console.error("Database health check failed:", error instanceof Error ? error.message : error);
    return { connected: false };
  }
}

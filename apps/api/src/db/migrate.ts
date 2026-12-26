import "../lib/env.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

async function runMigrations(): Promise<void> {
  const connectionString =
    process.env.DATABASE_URL_UNPOOLED?.trim() || process.env.DATABASE_URL?.trim();

  if (!connectionString) {
    console.log("No DATABASE_URL configured; skipping database migrations.");
    return;
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const migrationsFolder = path.resolve(currentDir, "../../drizzle");
  const migrationPool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 15_000,
  });

  try {
    console.log(`Running database migrations from ${migrationsFolder}...`);
    await migrate(drizzle(migrationPool), { migrationsFolder });
    console.log("Database migrations completed successfully.");
  } finally {
    await migrationPool.end();
  }
}

runMigrations().catch((error) => {
  console.error(
    "Database migration failed:",
    error instanceof Error ? error.stack ?? error.message : error
  );
  process.exit(1);
});

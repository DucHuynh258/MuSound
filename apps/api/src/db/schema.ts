import type { CacheStatus, TrackSourceType } from "@musound/shared";
import { integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  displayName: text("display_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;

export const tracks = pgTable("tracks", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceType: text("source_type").$type<TrackSourceType>().notNull(),
  sourceId: text("source_id").unique(),
  title: text("title").notNull(),
  artist: text("artist").notNull(),
  durationSec: integer("duration_sec").default(0).notNull(),
  thumbnailUrl: text("thumbnail_url"),
  storageKey: text("storage_key"),
  mimeType: text("mime_type"),
  fileSizeBytes: integer("file_size_bytes"),
  cacheStatus: text("cache_status").$type<CacheStatus>().default("none").notNull(),
  uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type TrackRow = typeof tracks.$inferSelect;
export type NewTrackRow = typeof tracks.$inferInsert;

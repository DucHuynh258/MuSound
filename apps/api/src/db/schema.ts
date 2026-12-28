import type {
  CacheStatus,
  DiscoveryMode,
  ExploreRegion,
  LyricsSource,
  LyricsStatus,
  NonMusicSegment,
  OnboardingStatus,
  TasteArtist,
  TasteGenre,
  TrackSourceType,
} from "@musound/shared";
import {
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  displayName: text("display_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;

export const tracks = pgTable(
  "tracks",
  {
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
  },
  (table) => [
    index("tracks_source_type_cache_status_idx").on(table.sourceType, table.cacheStatus),
    index("tracks_uploaded_by_idx").on(table.uploadedBy),
  ]
);

export type TrackRow = typeof tracks.$inferSelect;
export type NewTrackRow = typeof tracks.$inferInsert;

export const playlists = pgTable(
  "playlists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    coverUrl: text("cover_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("playlists_user_id_idx").on(table.userId)]
);

export type PlaylistRow = typeof playlists.$inferSelect;
export type NewPlaylistRow = typeof playlists.$inferInsert;

export const playlistTracks = pgTable(
  "playlist_tracks",
  {
    playlistId: uuid("playlist_id")
      .notNull()
      .references(() => playlists.id, { onDelete: "cascade" }),
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.playlistId, table.trackId] }),
    index("playlist_tracks_track_id_idx").on(table.trackId),
  ]
);

export type PlaylistTrackRow = typeof playlistTracks.$inferSelect;
export type NewPlaylistTrackRow = typeof playlistTracks.$inferInsert;

export const likes = pgTable(
  "likes",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.trackId] }),
    index("likes_track_id_idx").on(table.trackId),
    index("likes_user_created_at_idx").on(table.userId, table.createdAt.desc()),
  ]
);

export type LikeRow = typeof likes.$inferSelect;
export type NewLikeRow = typeof likes.$inferInsert;

export const playHistory = pgTable(
  "play_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    playedAt: timestamp("played_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("play_history_user_played_at_idx").on(table.userId, table.playedAt.desc()),
    index("play_history_played_at_idx").on(table.playedAt.desc()),
    index("play_history_track_played_at_idx").on(table.trackId, table.playedAt.desc()),
  ]
);

export type PlayHistoryRow = typeof playHistory.$inferSelect;
export type NewPlayHistoryRow = typeof playHistory.$inferInsert;

export const trackLyrics = pgTable("track_lyrics", {
  trackId: uuid("track_id")
    .primaryKey()
    .references(() => tracks.id, { onDelete: "cascade" }),
  status: text("status").$type<LyricsStatus>().notNull(),
  syncedLyrics: text("synced_lyrics"),
  plainLyrics: text("plain_lyrics"),
  source: text("source").$type<LyricsSource>().default("lrclib").notNull(),
  offsetMs: integer("offset_ms").default(0).notNull(),
  nonMusicSegments: jsonb("non_music_segments").$type<NonMusicSegment[]>().default([]).notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
});

export type TrackLyricsRow = typeof trackLyrics.$inferSelect;
export type NewTrackLyricsRow = typeof trackLyrics.$inferInsert;

export const trackFeedback = pgTable(
  "track_feedback",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    score: real("score").default(0).notNull(),
    scoreBeforeBlock: real("score_before_block"),
    removeCount: integer("remove_count").default(0).notNull(),
    skipCount: integer("skip_count").default(0).notNull(),
    ignoreCount: integer("ignore_count").default(0).notNull(),
    suppressedUntil: timestamp("suppressed_until", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.trackId] }),
    index("track_feedback_user_suppressed_idx").on(table.userId, table.suppressedUntil),
  ]
);

export type TrackFeedbackRow = typeof trackFeedback.$inferSelect;
export type NewTrackFeedbackRow = typeof trackFeedback.$inferInsert;

export const userPreferences = pgTable("user_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  discoveryMode: text("discovery_mode").$type<DiscoveryMode>().default("balanced").notNull(),
  exploreRegion: text("explore_region").$type<ExploreRegion>().default("VN").notNull(),
  recentSearches: jsonb("recent_searches").$type<string[]>().default([]).notNull(),
  onboardingStatus: text("onboarding_status")
    .$type<OnboardingStatus>()
    .default("pending")
    .notNull(),
  onboardingCompletedAt: timestamp("onboarding_completed_at", { withTimezone: true }),
  tasteArtists: jsonb("taste_artists").$type<TasteArtist[]>().default([]).notNull(),
  tasteGenres: jsonb("taste_genres").$type<TasteGenre[]>().default([]).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type UserPreferencesRow = typeof userPreferences.$inferSelect;
export type NewUserPreferencesRow = typeof userPreferences.$inferInsert;

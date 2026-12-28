CREATE INDEX IF NOT EXISTS "tracks_source_type_cache_status_idx" ON "tracks" ("source_type", "cache_status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracks_uploaded_by_idx" ON "tracks" ("uploaded_by");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "playlists_user_id_idx" ON "playlists" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "playlist_tracks_track_id_idx" ON "playlist_tracks" ("track_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "likes_track_id_idx" ON "likes" ("track_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "likes_user_created_at_idx" ON "likes" ("user_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "play_history_track_played_at_idx" ON "play_history" ("track_id", "played_at" DESC);

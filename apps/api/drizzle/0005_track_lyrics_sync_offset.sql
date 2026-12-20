ALTER TABLE "track_lyrics" ADD COLUMN IF NOT EXISTS "offset_ms" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "track_lyrics" ADD COLUMN IF NOT EXISTS "non_music_segments" jsonb DEFAULT '[]'::jsonb NOT NULL;

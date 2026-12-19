CREATE TABLE IF NOT EXISTS "track_lyrics" (
	"track_id" uuid PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"synced_lyrics" text,
	"plain_lyrics" text,
	"source" text DEFAULT 'lrclib' NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "track_lyrics" ADD CONSTRAINT "track_lyrics_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
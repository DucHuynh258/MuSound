CREATE TABLE IF NOT EXISTS "track_feedback" (
	"user_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"score" real DEFAULT 0 NOT NULL,
	"score_before_block" real,
	"remove_count" integer DEFAULT 0 NOT NULL,
	"skip_count" integer DEFAULT 0 NOT NULL,
	"ignore_count" integer DEFAULT 0 NOT NULL,
	"suppressed_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_feedback_user_id_track_id_pk" PRIMARY KEY("user_id","track_id")
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "track_feedback" ADD CONSTRAINT "track_feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "track_feedback" ADD CONSTRAINT "track_feedback_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "track_feedback_user_suppressed_idx" ON "track_feedback" USING btree ("user_id","suppressed_until");

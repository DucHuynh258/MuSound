ALTER TABLE "user_preferences" ADD COLUMN IF NOT EXISTS "onboarding_status" text DEFAULT 'pending' NOT NULL;
--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN IF NOT EXISTS "onboarding_completed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN IF NOT EXISTS "taste_artists" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN IF NOT EXISTS "taste_genres" jsonb DEFAULT '[]'::jsonb NOT NULL;

CREATE TABLE "tracks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text,
	"title" text NOT NULL,
	"artist" text NOT NULL,
	"duration_sec" integer DEFAULT 0 NOT NULL,
	"thumbnail_url" text,
	"storage_key" text,
	"mime_type" text,
	"file_size_bytes" integer,
	"cache_status" text DEFAULT 'none' NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tracks_source_id_unique" UNIQUE("source_id")
);
--> statement-breakpoint
ALTER TABLE "tracks" ADD CONSTRAINT "tracks_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
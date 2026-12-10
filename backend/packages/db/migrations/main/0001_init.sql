CREATE TABLE "municipality" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"status" text DEFAULT 'onboarding' NOT NULL,
	"db_ref" jsonb NOT NULL,
	"boundary" geography(MultiPolygon,4326),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "municipality_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE INDEX "municipality_boundary_gix" ON "municipality" USING gist ("boundary");--> statement-breakpoint
CREATE INDEX "municipality_active_idx" ON "municipality" USING btree ("status") WHERE "municipality"."status" = 'active';
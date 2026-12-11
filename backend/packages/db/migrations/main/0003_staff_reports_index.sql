CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"display_name" text NOT NULL,
	"role" text NOT NULL,
	"municipality_id" text,
	"status" text DEFAULT 'active' NOT NULL,
	"last_sign_in_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_email_lower" CHECK ("account"."email" = lower("account"."email")),
	CONSTRAINT "account_role_valid" CHECK ("account"."role" in ('field_officer', 'municipality_manager', 'master_admin')),
	CONSTRAINT "account_status_valid" CHECK ("account"."status" in ('active', 'disabled')),
	CONSTRAINT "account_role_scope" CHECK (("account"."role" = 'master_admin') = ("account"."municipality_id" is null))
);
--> statement-breakpoint
CREATE TABLE "auth_session" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"previous_token_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "issue_index" (
	"municipality_id" text NOT NULL,
	"issue_id" text NOT NULL,
	"ref_code" text NOT NULL,
	"status" text NOT NULL,
	"category" text NOT NULL,
	"severity" text NOT NULL,
	"title_en" text,
	"title_ar" text,
	"title_fr" text,
	"title_i18n" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"location" geography(Point,4326) NOT NULL,
	"upvote_count" integer DEFAULT 0 NOT NULL,
	"needs_review" boolean DEFAULT false NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	"source_version" integer NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_index_municipality_id_issue_id_pk" PRIMARY KEY("municipality_id","issue_id"),
	CONSTRAINT "issue_index_status_valid" CHECK ("issue_index"."status" in ('reported', 'acknowledged', 'in_progress', 'resolved', 'rejected', 'duplicate', 'cant_fix')),
	CONSTRAINT "issue_index_category_valid" CHECK ("issue_index"."category" in ('pothole', 'road_damage', 'streetlight', 'garbage', 'water_leak', 'sewage', 'sidewalk', 'traffic_sign', 'fallen_tree', 'graffiti', 'stray_animals', 'other')),
	CONSTRAINT "issue_index_severity_valid" CHECK ("issue_index"."severity" in ('low', 'medium', 'high', 'critical'))
);
--> statement-breakpoint
CREATE TABLE "report" (
	"id" text PRIMARY KEY NOT NULL,
	"ref_code" text NOT NULL,
	"device_key" text NOT NULL,
	"municipality_id" text,
	"location" geography(Point,4326) NOT NULL,
	"description" text,
	"locale" text NOT NULL,
	"photos" jsonb NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"issue_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"routed_at" timestamp with time zone,
	CONSTRAINT "report_photo_count" CHECK (jsonb_array_length("report"."photos") between 1 and 3),
	CONSTRAINT "report_status_valid" CHECK ("report"."status" in ('received', 'routed', 'unassigned'))
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_municipality_id_municipality_id_fk" FOREIGN KEY ("municipality_id") REFERENCES "public"."municipality"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_index" ADD CONSTRAINT "issue_index_municipality_id_municipality_id_fk" FOREIGN KEY ("municipality_id") REFERENCES "public"."municipality"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report" ADD CONSTRAINT "report_municipality_id_municipality_id_fk" FOREIGN KEY ("municipality_id") REFERENCES "public"."municipality"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_email_key" ON "account" USING btree ("email");--> statement-breakpoint
CREATE INDEX "account_municipality_idx" ON "account" USING btree ("municipality_id");--> statement-breakpoint
CREATE INDEX "auth_session_account_idx" ON "auth_session" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "auth_session_expires_idx" ON "auth_session" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "issue_index_public_gix" ON "issue_index" USING gist ("location") WHERE "issue_index"."status" in ('reported', 'acknowledged', 'in_progress', 'resolved');--> statement-breakpoint
CREATE INDEX "issue_index_status_idx" ON "issue_index" USING btree ("municipality_id","status");--> statement-breakpoint
CREATE INDEX "issue_index_reported_idx" ON "issue_index" USING btree ("reported_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "report_ref_code_key" ON "report" USING btree ("ref_code");--> statement-breakpoint
CREATE INDEX "report_device_idx" ON "report" USING btree ("device_key","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "report_received_idx" ON "report" USING btree ("created_at") WHERE "report"."status" = 'received';--> statement-breakpoint
CREATE INDEX "report_unassigned_idx" ON "report" USING btree ("created_at") WHERE "report"."status" = 'unassigned';--> statement-breakpoint
CREATE INDEX "report_issue_idx" ON "report" USING btree ("municipality_id","issue_id");--> statement-breakpoint
ALTER TABLE "municipality" ADD CONSTRAINT "municipality_status_valid" CHECK ("municipality"."status" in ('onboarding', 'active', 'suspended'));
CREATE TABLE "field_role" (
	"id" text PRIMARY KEY NOT NULL,
	"name_en" text,
	"name_ar" text,
	"name_fr" text,
	"name_i18n" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"name_mt" text[] DEFAULT '{}' NOT NULL,
	"description_en" text,
	"description_ar" text,
	"description_fr" text,
	"description_i18n" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"description_mt" text[] DEFAULT '{}' NOT NULL,
	"categories" text[] DEFAULT '{}' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_role_name_present" CHECK (num_nonnulls("field_role"."name_en", "field_role"."name_ar", "field_role"."name_fr") > 0 or "field_role"."name_i18n" <> '{}'::jsonb),
	CONSTRAINT "field_role_description_present" CHECK (num_nonnulls("field_role"."description_en", "field_role"."description_ar", "field_role"."description_fr") > 0 or "field_role"."description_i18n" <> '{}'::jsonb),
	CONSTRAINT "field_role_categories_valid" CHECK ("field_role"."categories" <@ array['pothole', 'road_damage', 'streetlight', 'garbage', 'water_leak', 'sewage', 'sidewalk', 'traffic_sign', 'fallen_tree', 'graffiti', 'stray_animals', 'other']::text[])
);
--> statement-breakpoint
CREATE TABLE "issue" (
	"id" text PRIMARY KEY NOT NULL,
	"ref_code" text NOT NULL,
	"status" text DEFAULT 'reported' NOT NULL,
	"category" text NOT NULL,
	"severity" text NOT NULL,
	"title_en" text,
	"title_ar" text,
	"title_fr" text,
	"title_i18n" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"title_mt" text[] DEFAULT '{}' NOT NULL,
	"description_en" text,
	"description_ar" text,
	"description_fr" text,
	"description_i18n" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"description_mt" text[] DEFAULT '{}' NOT NULL,
	"location" geography(Point,4326) NOT NULL,
	"field_role_id" text,
	"assignee_id" text,
	"upvote_count" integer DEFAULT 0 NOT NULL,
	"needs_review" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_title_present" CHECK (num_nonnulls("issue"."title_en", "issue"."title_ar", "issue"."title_fr") > 0 or "issue"."title_i18n" <> '{}'::jsonb),
	CONSTRAINT "issue_status_valid" CHECK ("issue"."status" in ('reported', 'acknowledged', 'in_progress', 'resolved', 'rejected', 'duplicate', 'cant_fix')),
	CONSTRAINT "issue_category_valid" CHECK ("issue"."category" in ('pothole', 'road_damage', 'streetlight', 'garbage', 'water_leak', 'sewage', 'sidewalk', 'traffic_sign', 'fallen_tree', 'graffiti', 'stray_animals', 'other')),
	CONSTRAINT "issue_severity_valid" CHECK ("issue"."severity" in ('low', 'medium', 'high', 'critical')),
	CONSTRAINT "issue_version_positive" CHECK ("issue"."version" > 0),
	CONSTRAINT "issue_upvotes_non_negative" CHECK ("issue"."upvote_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "issue_event" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "issue_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"issue_id" text NOT NULL,
	"type" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"note" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_event_type_valid" CHECK ("issue_event"."type" in ('created', 'status_changed', 'assigned', 'upvoted', 'classified', 'note')),
	CONSTRAINT "issue_event_actor_valid" CHECK ("issue_event"."actor_type" in ('system', 'staff', 'resident'))
);
--> statement-breakpoint
CREATE TABLE "issue_media" (
	"id" text PRIMARY KEY NOT NULL,
	"issue_id" text NOT NULL,
	"kind" text NOT NULL,
	"path" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_media_kind_valid" CHECK ("issue_media"."kind" in ('report', 'resolution'))
);
--> statement-breakpoint
CREATE TABLE "issue_report" (
	"report_id" text PRIMARY KEY NOT NULL,
	"issue_id" text NOT NULL,
	"original" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "outbox_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"topic" text NOT NULL,
	"aggregate_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "staff" (
	"account_id" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"role" text NOT NULL,
	"field_role_id" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_role_valid" CHECK ("staff"."role" in ('field_officer', 'municipality_manager'))
);
--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_field_role_id_field_role_id_fk" FOREIGN KEY ("field_role_id") REFERENCES "public"."field_role"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_assignee_id_staff_account_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."staff"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_event" ADD CONSTRAINT "issue_event_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_media" ADD CONSTRAINT "issue_media_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_report" ADD CONSTRAINT "issue_report_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_field_role_id_field_role_id_fk" FOREIGN KEY ("field_role_id") REFERENCES "public"."field_role"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issue_ref_code_key" ON "issue" USING btree ("ref_code");--> statement-breakpoint
CREATE INDEX "issue_status_idx" ON "issue" USING btree ("status","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "issue_field_role_idx" ON "issue" USING btree ("field_role_id","status","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "issue_assignee_idx" ON "issue" USING btree ("assignee_id","status");--> statement-breakpoint
CREATE INDEX "issue_open_gix" ON "issue" USING gist ("location") WHERE "issue"."status" in ('reported', 'acknowledged', 'in_progress');--> statement-breakpoint
CREATE INDEX "issue_event_issue_idx" ON "issue_event" USING btree ("issue_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "issue_media_issue_idx" ON "issue_media" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "issue_report_issue_idx" ON "issue_report" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox" USING btree ("id") WHERE "outbox"."published_at" is null;--> statement-breakpoint
CREATE INDEX "outbox_published_idx" ON "outbox" USING btree ("published_at") WHERE "outbox"."published_at" is not null;--> statement-breakpoint
CREATE INDEX "staff_field_role_idx" ON "staff" USING btree ("field_role_id");
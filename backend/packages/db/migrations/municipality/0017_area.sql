CREATE TABLE "area" (
	"id" text PRIMARY KEY NOT NULL,
	"name_en" text,
	"name_ar" text,
	"name_fr" text,
	"name_i18n" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"boundary" geography(MultiPolygon,4326) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "area_name_present" CHECK (num_nonnulls("area"."name_en", "area"."name_ar", "area"."name_fr") > 0 or "area"."name_i18n" <> '{}'::jsonb)
);
--> statement-breakpoint
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_action_valid";--> statement-breakpoint
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_target_valid";--> statement-breakpoint
CREATE INDEX "area_boundary_gix" ON "area" USING gist ("boundary");--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_action_valid" CHECK ("audit_log"."action" in ('issue.status_changed', 'issue.assigned', 'issue.classified', 'issue.edited', 'issue.merged', 'issue.transferred_out', 'issue.transferred_in', 'staff.invited', 'staff.updated', 'staff.setup_link_sent', 'staff.signed_in', 'staff.password_set', 'staff.password_changed', 'field_role.created', 'field_role.updated', 'area.created', 'area.updated', 'area.deleted'));--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_target_valid" CHECK ("audit_log"."target_type" in ('issue', 'staff', 'field_role', 'area'));
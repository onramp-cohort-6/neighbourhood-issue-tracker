DROP INDEX "audit_log_target_idx";--> statement-breakpoint
DROP INDEX "audit_log_actor_idx";--> statement-breakpoint
DROP INDEX "issue_status_idx";--> statement-breakpoint
DROP INDEX "issue_field_role_idx";--> statement-breakpoint
DROP INDEX "issue_priority_idx";--> statement-breakpoint
DROP INDEX "issue_event_issue_idx";--> statement-breakpoint
CREATE INDEX "audit_log_target_idx" ON "audit_log" USING btree ("target_type","target_id","id");--> statement-breakpoint
CREATE INDEX "audit_log_actor_idx" ON "audit_log" USING btree ("actor_id","id");--> statement-breakpoint
CREATE INDEX "issue_status_idx" ON "issue" USING btree ("status","id");--> statement-breakpoint
CREATE INDEX "issue_field_role_idx" ON "issue" USING btree ("field_role_id","status","id");--> statement-breakpoint
CREATE INDEX "issue_priority_idx" ON "issue" USING btree ("priority_score","id");--> statement-breakpoint
CREATE INDEX "issue_event_issue_idx" ON "issue_event" USING btree ("issue_id","id");
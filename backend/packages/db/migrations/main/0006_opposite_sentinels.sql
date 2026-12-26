DROP INDEX "issue_index_reported_idx";--> statement-breakpoint
DROP INDEX "report_device_idx";--> statement-breakpoint
CREATE INDEX "issue_index_public_newest_idx" ON "issue_index" USING btree ("issue_id") WHERE "issue_index"."status" in ('reported', 'acknowledged', 'in_progress', 'resolved');--> statement-breakpoint
CREATE INDEX "issue_index_public_upvoted_idx" ON "issue_index" USING btree ("upvote_count","issue_id") WHERE "issue_index"."status" in ('reported', 'acknowledged', 'in_progress', 'resolved');--> statement-breakpoint
CREATE INDEX "report_device_idx" ON "report" USING btree ("device_key","id");
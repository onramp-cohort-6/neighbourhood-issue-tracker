ALTER TABLE "issue" ADD COLUMN "hazards" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "priority_score" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "issue_priority_idx" ON "issue" USING btree ("priority_score" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_priority_range" CHECK ("issue"."priority_score" between 0 and 100);
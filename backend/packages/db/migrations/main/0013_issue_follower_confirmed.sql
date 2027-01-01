ALTER TABLE "issue_follower" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
-- Every follow made before a confirmation could be asked for counts as before.
UPDATE "issue_follower" SET "confirmed_at" = "created_at" WHERE "confirmed_at" IS NULL;

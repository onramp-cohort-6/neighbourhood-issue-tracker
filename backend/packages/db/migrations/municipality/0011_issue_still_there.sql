ALTER TABLE "issue" ADD COLUMN "still_there_yes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "still_there_no" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "still_there_answer_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "still_there_asked_at" timestamp with time zone;
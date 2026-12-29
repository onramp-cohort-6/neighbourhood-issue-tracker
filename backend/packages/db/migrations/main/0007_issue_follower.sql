CREATE TABLE "issue_follower" (
	"id" text PRIMARY KEY NOT NULL,
	"municipality_id" text NOT NULL,
	"issue_id" text NOT NULL,
	"email" text NOT NULL,
	"locale" text NOT NULL,
	"token_hash" text NOT NULL,
	"notified_change" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_follower_locale_valid" CHECK ("issue_follower"."locale" in ('en', 'ar', 'fr'))
);
--> statement-breakpoint
ALTER TABLE "issue_follower" ADD CONSTRAINT "issue_follower_municipality_id_municipality_id_fk" FOREIGN KEY ("municipality_id") REFERENCES "public"."municipality"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issue_follower_issue_email_key" ON "issue_follower" USING btree ("issue_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "issue_follower_token_key" ON "issue_follower" USING btree ("token_hash");
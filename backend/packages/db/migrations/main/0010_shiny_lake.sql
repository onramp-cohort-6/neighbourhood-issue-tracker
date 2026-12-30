CREATE TABLE "platform_setting" (
	"id" text PRIMARY KEY NOT NULL,
	"theme_color" text,
	"logo_path" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "municipality" ADD COLUMN "theme_color" text;--> statement-breakpoint
ALTER TABLE "municipality" ADD COLUMN "logo_path" text;
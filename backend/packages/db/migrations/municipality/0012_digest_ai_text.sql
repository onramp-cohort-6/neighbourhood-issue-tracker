ALTER TABLE "digest" ADD COLUMN "headline_en" text;--> statement-breakpoint
ALTER TABLE "digest" ADD COLUMN "headline_ar" text;--> statement-breakpoint
ALTER TABLE "digest" ADD COLUMN "headline_fr" text;--> statement-breakpoint
ALTER TABLE "digest" ADD COLUMN "headline_i18n" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "digest" ADD COLUMN "headline_mt" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "digest" ADD COLUMN "highlights" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "digest" ADD COLUMN "emailed_to" text[] DEFAULT '{}' NOT NULL;
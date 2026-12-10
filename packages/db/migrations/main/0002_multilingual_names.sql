ALTER TABLE "municipality" ALTER COLUMN "name_ar" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "municipality" ALTER COLUMN "name_en" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "municipality" ADD COLUMN "name_fr" text;--> statement-breakpoint
ALTER TABLE "municipality" ADD COLUMN "name_i18n" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "municipality" ADD COLUMN "name_mt" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "municipality" ADD CONSTRAINT "municipality_name_present" CHECK (num_nonnulls("municipality"."name_en", "municipality"."name_ar", "municipality"."name_fr") > 0 or "municipality"."name_i18n" <> '{}'::jsonb);
CREATE TABLE "digest" (
	"week_start" date PRIMARY KEY NOT NULL,
	"figures" jsonb NOT NULL,
	"summary_en" text,
	"summary_ar" text,
	"summary_fr" text,
	"summary_i18n" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"summary_mt" text[] DEFAULT '{}' NOT NULL,
	"emailed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "digest_summary_present" CHECK (num_nonnulls("digest"."summary_en", "digest"."summary_ar", "digest"."summary_fr") > 0 or "digest"."summary_i18n" <> '{}'::jsonb)
);

ALTER TABLE "issue" ADD COLUMN "embedding" vector(1024);--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "embedding_model" text;--> statement-breakpoint
CREATE INDEX "issue_embedding_idx" ON "issue" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_embedding_has_model" CHECK (("issue"."embedding" is null) = ("issue"."embedding_model" is null));
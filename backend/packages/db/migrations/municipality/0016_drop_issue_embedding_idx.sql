-- No query asks for the nearest vectors of the table: the duplicate check compares a report
-- with the few open issues near it, found by place. The index was paid for on every write.
DROP INDEX IF EXISTS "issue_embedding_idx";

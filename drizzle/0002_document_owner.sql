ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "owner_id" uuid;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_documents_owner" ON "documents" USING btree ("owner_id");

CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE "document_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"chunk_index" integer NOT NULL,
	"page_number" integer NOT NULL,
	"column_index" integer DEFAULT 0 NOT NULL,
	"reading_order" integer DEFAULT 0 NOT NULL,
	"char_start_index" integer DEFAULT 0 NOT NULL,
	"char_end_index" integer DEFAULT 0 NOT NULL,
	"block_type" text DEFAULT 'paragraph' NOT NULL,
	"content" text NOT NULL,
	"bbox" jsonb NOT NULL,
	"line_bboxes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"token_count" integer NOT NULL,
	"embedding" vector(1536),
	"search_tsv" "tsvector",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"file_path" text NOT NULL,
	"mime_type" text DEFAULT 'application/pdf' NOT NULL,
	"file_size_bytes" bigint NOT NULL,
	"total_pages" integer DEFAULT 1 NOT NULL,
	"checksum" text NOT NULL,
	"status" text DEFAULT 'indexed' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_chunks_embedding" ON "document_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "idx_chunks_search_tsv" ON "document_chunks" USING gin ("search_tsv");--> statement-breakpoint
CREATE INDEX "idx_chunks_doc_page" ON "document_chunks" USING btree ("document_id","page_number");--> statement-breakpoint
CREATE INDEX "idx_chunks_doc_reading_order" ON "document_chunks" USING btree ("document_id","page_number","reading_order");--> statement-breakpoint
CREATE INDEX "idx_documents_checksum" ON "documents" USING btree ("checksum");
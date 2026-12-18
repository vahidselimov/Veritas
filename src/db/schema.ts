import {
  pgTable,
  uuid,
  text,
  bigint,
  integer,
  timestamp,
  jsonb,
  vector,
  index,
  customType,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// Custom tsvector type for PostgreSQL full-text search
const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

export interface BoundingBox {
  x: number; // 0.0 - 1.0 (relative to page width)
  y: number; // 0.0 - 1.0 (relative to page height)
  w: number; // 0.0 - 1.0 (relative width)
  h: number; // 0.0 - 1.0 (relative height)
}

export interface SpanBoundingBox extends BoundingBox {
  charStart: number;
  charEnd: number;
}

export interface LineBoundingBox extends BoundingBox {
  charStart: number;
  charEnd: number;
  spans?: SpanBoundingBox[];
}

// 1. Documents Table
export const documents = pgTable(
  'documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    filePath: text('file_path').notNull(),
    mimeType: text('mime_type').notNull().default('application/pdf'),
    fileSizeBytes: bigint('file_size_bytes', { mode: 'number' }).notNull(),
    totalPages: integer('total_pages').notNull().default(1),
    checksum: text('checksum').notNull(),
    status: text('status').notNull().default('indexed'), // 'uploading' | 'processing' | 'indexed' | 'ocr_required' | 'failed'
    /** Who uploaded it. Null means everyone sees it. */
    ownerId: uuid('owner_id'),
    metadata: jsonb('metadata').notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    checksumIdx: index('idx_documents_checksum').on(table.checksum),
    ownerIdx: index('idx_documents_owner').on(table.ownerId),
  })
);

// 2. Document Chunks Table (Grounded Bounding Boxes + Offsets + XY-Cut + Vector + BM25)
export const documentChunks = pgTable(
  'document_chunks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    chunkIndex: integer('chunk_index').notNull(),
    pageNumber: integer('page_number').notNull(),
    columnIndex: integer('column_index').notNull().default(0),
    readingOrder: integer('reading_order').notNull().default(0),
    charStartIndex: integer('char_start_index').notNull().default(0),
    charEndIndex: integer('char_end_index').notNull().default(0),
    blockType: text('block_type').notNull().default('paragraph'),
    content: text('content').notNull(),
    // Normalized Bounding Box { x, y, w, h }
    bbox: jsonb('bbox').$type<BoundingBox>().notNull(),
    // Line-level normalized bounding boxes for coordinate caching
    lineBboxes: jsonb('line_bboxes').$type<LineBoundingBox[]>().notNull().default(sql`'[]'::jsonb`),
    tokenCount: integer('token_count').notNull(),
    // Vectors of smaller models are padded with zeros to this size
    embedding: vector('embedding', { dimensions: 1536 }),
    // The provider that made the vector; only vectors of one provider can be compared
    embeddingModel: text('embedding_model'),
    // Full-text search tsvector generated column
    searchTsv: tsvector('search_tsv'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    embeddingHnswIdx: index('idx_chunks_embedding').using(
      'hnsw',
      table.embedding.op('vector_cosine_ops')
    ),
    searchTsvIdx: index('idx_chunks_search_tsv').using('gin', table.searchTsv),
    docPageIdx: index('idx_chunks_doc_page').on(table.documentId, table.pageNumber),
    docOrderIdx: index('idx_chunks_doc_reading_order').on(table.documentId, table.pageNumber, table.readingOrder),
  })
);

export type Document = typeof documents.$inferSelect;
export type NewDocument = typeof documents.$inferInsert;
export type DocumentChunk = typeof documentChunks.$inferSelect;
export type NewDocumentChunk = typeof documentChunks.$inferInsert;

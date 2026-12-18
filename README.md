# VERITAS // CORPUS

> **Visual Grounded Deep Research AI Platform (NotebookLM + Perplexity Hybrid)**  
> *Deterministic Sub-Pixel PDF Bounding Box Verification with Dual-Engine Architecture (.NET 9 + Next.js 15).*

[![Build Status](https://img.shields.io/badge/build-passing-brightgreen?style=flat-square)](https://github.com)
[![Framework](https://img.shields.io/badge/.NET-9.0%20(C%23%2013)-blue?style=flat-square)](https://dotnet.microsoft.com)
[![Frontend](https://img.shields.io/badge/Next.js-15.5%20App%20Router-black?style=flat-square)](https://nextjs.org)
[![Database](https://img.shields.io/badge/PostgreSQL-16%20%2B%20pgvector-blueviolet?style=flat-square)](https://github.com/pgvector/pgvector)
[![E2E Tests](https://img.shields.io/badge/Playwright-76%2F76%20Passing-success?style=flat-square)](e2e/veritas-workspace.spec.ts)
[![Backend Tests](https://img.shields.io/badge/.NET%20xUnit-52%2F52%20Passing-success?style=flat-square)](backend/tests/Veritas.Core.Tests)
[![Dual-Engine Parity](https://img.shields.io/badge/Dual--Engine%20Parity-15%2F15%20Verified-success?style=flat-square)](scripts/verify-parity.ts)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-ocaq.dev-orange?style=flat-square)](https://veritas-7297.ocaq.dev/)
[![Architecture](https://img.shields.io/badge/UI%20Design-Swiss%20Grid%20Obsidian-orange?style=flat-square)]()
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

---

## 📌 Executive Overview

Current research AI assistants frequently hallucinate citations, point to incorrect pages, or reference entire documents without verifiable spatial provenance.

**VERITAS // CORPUS** solves the grounding crisis in deep research. Every claim, sentence, and technical metric synthesized by the AI is mathematically grounded to exact PDF page numbers and normalized bounding boxes (`{x, y, w, h}`). Clicking any citation instantly navigates the natural paper evidence canvas and snaps an amber optical reticle directly over the source text.

```
+-----------------------------------------------------------------------------------+
|                            VERITAS // CORPUS WORKSPACE                            |
+------------------------+-------------------------------+--------------------------+
|  DOCUMENT SIDEBAR      |  RESEARCH STREAM              |  EVIDENCE CANVAS         |
|  - Ingested Sources    |  - Query Synthesis            |  - Natural Paper #F8F7F4 |
|  - Hybrid RRF Slider   |  - Citations [1], [2], [3]    |  - Optical Reticle Snap  |
|  - Candidate Top-k     |  - Retrieval Trace (BM25/vec) |  - Sub-Pixel BBox Focus  |
+------------------------+-------------------------------+--------------------------+
|                     Unified Gateway: http://localhost:3000                        |
+-----------------------------------------------------------------------------------+
```

---

## 🏗️ Architecture & Dual-Engine Model

VERITAS utilizes a high-throughput **Dual-Engine** design to separate heavy ingestion and spatial parsing from dynamic streaming UI:

```mermaid
flowchart LR
    subgraph Client ["Client Browser"]
        UI["Swiss Grid Workspace (Port 3000)"]
    end

    subgraph Gateway ["Next.js 15 App Router (BFF & Reverse Proxy)"]
        Pages["React 18 / Tailwind CSS UI"]
        Proxy["Transparent Rewrites /api/v1/*, /swagger, /health"]
    end

    subgraph Backend [".NET 9 High-Throughput Core API (Port 5000)"]
        API["ASP.NET Core 9.0 Web API"]
        EF["Entity Framework Core 9.0 + Npgsql"]
        Parser["PdfPig Sub-Pixel Coordinate Engine"]
        RRF["Hybrid Retrieval Controller"]
    end

    subgraph Storage ["PostgreSQL 16 + pgvector (Port 5433)"]
        HNSW["Exact Vector Cosine Search (1536d)"]
        GIN["GIN Full-Text tsvector Search"]
        Meta["Document & Chunk Spatial Metadata"]
    end

    UI --> Pages
    UI -->|Unified Gateway| Proxy
    Proxy -->|Local Forward| API
    API --> EF
    EF --> Storage
```

1. **Next.js 15 App Router (Port 3000):**  
   - Serves the Swiss Grid 3-pane research environment.
   - Provides smooth 150ms optical reticle animations and deterministic canvas navigation.
   - Functions as a transparent reverse proxy gateway so all requests (`/`, `/api/v1/*`, `/swagger`, `/health`) share a single origin.

2. **C# .NET 9 Core Web API (`Veritas.Core.Api`):**  
   - Built on the latest **.NET 9 (C# 13)** runtime for maximum throughput and memory efficiency.
   - Handles multi-gigabyte document ingestion, chunking, and PDF stream parsing with `PdfPig`.
   - Uses `Npgsql.EntityFrameworkCore.PostgreSQL` and `Pgvector.EntityFrameworkCore` for vector similarity and metadata queries.

3. **PostgreSQL 16 + pgvector:**  
   - Dedicated pgvector container with exact cosine distance search over `1536d` vectors.
   - Integrated full-text search with English `tsvector` and GIN index.

---

## ✨ Key Capabilities

### 1. Spatial Grounding & Optical Reticle Lock
- Citations in the AI response (`[1]`, `[2]`, `[3]`) are interactive triggers.
- Clicking a citation smoothly scrolls the PDF canvas (`#F8F7F4` paper) to the precise sentence and locks a 4-corner Swiss amber optical reticle (`#F59E0B`) around its bounding box coordinates (`Y: 280.1, X: 48.0, W: 540`).
- Supports `60%–200%` horizontal-safe optical zoom, clickable `100%` reset, `Ctrl/Meta + Scroll` and `Ctrl/Meta + +/-/0` shortcuts, plus responsive Mobile (`Sources | Chat | Paper`) and Tablet (`280px` slide-over drawer) layouts.

### 2. Hybrid Retrieval with Reciprocal Rank Fusion (RRF)
- Combines semantic vector proximity (`pgvector` exact cosine `<=>` over `1536d` vectors) with lexical keyword accuracy (`PostgreSQL GIN` `search_tsv` trigger + `ts_rank_cd` length-normalized BM25) using Reciprocal Rank Fusion (`k=60`):
  $$Score_{RRF}(d) = w_{dense} \cdot \frac{1}{60 + R_{dense}(d)} + w_{sparse} \cdot \frac{1}{60 + R_{sparse}(d)}$$
- **Embedding model of your choice:** `EMBEDDING_MODEL` names a model behind any OpenAI-compatible API, such as `bge-m3` in Ollama. Without one, both engines use bit-identical FNV-1a hashed vectors that need no model. Each passage remembers which model made its vector, and vectors of different models are never compared.
- **Shared words count by coverage:** next to a model, the lexical vote of a passage is scaled by the squared share of question words it contains, so one common word does not outvote the meaning.
- **Cloud-Parity Okapi BM25 + Cosine (`POST /api/v1/hybridsearch`):** Runs real `pgvector + tsvector` SQL locally and mirrors exact Okapi BM25 (`k1=1.2, b=0.75`) + `1536d` cosine RRF via [hybrid-search.ts](src/lib/hybrid-search.ts) in cloud standby mode (`ocaq.dev`), honoring dynamic `Dense % / BM25 %` weighting, `Top-k` caps, and optional `documentId`/`blockTypes` filters.
- **Interactive Workspace Retrieval & Trace Jump (`ResearchStream` <-> `EvidenceCanvas`):** Supports `Cmd/Ctrl+K` focus, `ALL DOCS / THIS DOC` scope toggling, auto-expanding `Retrieval Trace` cards (`D#rank`, `S#rank`, `RRF` score), `[1]..[3]` click-to-jump `#F59E0B` BBox reticle locking, and debounced live re-scoring with sequence/abort race-condition protection.

### 3. Strict Anti-AI Engineering Design (Swiss Grid)
- **Zero generic AI tropes:** No neon purple/pink gradients, no glassmorphism backdrop blur, no whimsical pulse animations, and no bubbly rounded corners.
- Crisp 1px hairline borders (`#222226`), deep obsidian background (`#09090B`), and typographic hierarchy rooted in `IBM Plex Sans` and `IBM Plex Mono`.

### 4. Enterprise Security & Hardening
- **Strict Headers:** `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin`, `X-Powered-By` suppressed.
- **Request Guard (`src/middleware.ts`):** refuses writes sent by other sites, document ids that could change the upstream path, and bodies over 1 MB (uploads: 250 MB). It allows each client 20 answers, 60 uploads and 240 searches a minute, and 60 answers a minute in total. Signing in and registering share a limit of 20 a minute. The counters live in one process and believe the last `X-Forwarded-For` entry, so without a proxy in front a client can avoid them.
- **Optional Password:** set `VERITAS_PASSWORD` and the whole site asks for it (HTTP Basic, any user name). **Set it on every public deployment:** without it, anyone who opens the site can read, upload and delete the shared documents. Use HTTPS, because Basic sends the password with each request.
- **PDF Filter:** finds `/JavaScript`, `/JS`, `/Launch`, `/SubmitForm` and `/ImportData` anywhere in the file, also when written with escapes such as `/J#61vaScript`. It does not look inside compressed object streams. VERITAS never runs PDF actions itself.
- **SQL Injection Prevention:** 100% parameterized LINQ queries through EF Core 9.
- **Single-Origin Gateway:** Zero CORS exposure during demonstrations or production rollouts.

### 5. Deterministic Sub-Pixel Coordinate Engine (PdfPig + XY-Cut)
- Real-time single & multi-document batch ingestion (`POST /api/v1/documents/upload` & `/upload-batch` up to 25 files / 120MB per file) with indexed **SHA-256 deduplication** (`idx_documents_checksum`).
- **Binary & Security Validation (`IngestionValidationService`):** Verifies `%PDF-` magic-byte headers (`INVALID_PDF_HEADER`), blocks active PDF script triggers (`/JavaScript`, `/JS`, `/Launch`, `/SubmitForm`, `/ImportData` -> `SECURITY_ACTIVE_CONTENT_BLOCKED`), and sanitizes control characters.
- **Scanned PDFs (OCR):** a PDF with fewer than 50 characters of text goes through Poppler and Tesseract, in English, Azerbaijani and Russian by default (`OCR_LANGUAGES`). Tesseract writes the words back as an invisible PDF text layer, and the usual parser reads that, so citations point to the right place on a scan too. Both tools are in the Docker package; without them, and for scans over 50 pages, the document is marked `OCR NEEDED`. A PDF that mixes text pages and scanned pages is not sent to OCR.
- **Multi-Column XY-Cut Reading Order:** Recursively peels spanning full-width headings, equations, and captions from multi-column (2-col & 3-col) prose gutters without interleaving columns or slicing multi-column benchmark tables vertically.
- **CropBox Origin, Rotation & Page Geometry Parity:** Normalizes non-zero `CropBox` origins and `/Rotate 0°/90°/180°/270°` pages identically across `PdfPig` (.NET 9) and `pdfjs-dist` (Node.js), capturing per-page `PageMetric` telemetry (`width`, `height`, `aspectRatio`, `portrait`/`landscape`, `rotation`) for dynamic `Spatial BBox` canvas reshaping and multi-page `CorpusView` inspection (`ALL`, `P1..Pn`, `EXPORT JSON`).
- **Typography Hardening & 8-Type Structural Classification:** Expands PDF ligatures (`ﬁ`, `ﬂ`, `ﬀ`, `ﬃ`, `ﬄ`), `NBSP`, and invisible `soft-hyphen` tokens, attaches mathematical superscript/subscript fragments (`x^2`, `B_k`) to host visual lines (`AttachScriptFragments`), isolates cross-page headers/footers, and classifies 8 structural block types (`heading`, `equation`, `table`, `code`, `list_item`, `caption`, `header_footer`, `paragraph`).
- **Character Offset Mapping, Line BBoxes & Word Spans:** Computes exact monotonic `charStartIndex..charEndIndex` spans, sentence-boundary chunks, line-level `LineBoundingBox` arrays, and word-level sub-line `SpanBoundingBox` (`spans`) coordinates with interactive `#F59E0B` `SUB-LINE SPAN` highlighting, block-type filters, and strict `boundsVerified` validation.
- Converts 72 DPI bottom-left origin PDF coordinates into normalized DOM viewport coordinates $[0.0 .. 1.0]$:
  $$normX = \frac{x_{pdf}}{W}, \quad normY = \frac{H - y_{top}}{H}, \quad normW = \frac{w}{W}, \quad normH = \frac{h}{H}$$
- **Normalized Coordinate Caching:** .NET 9 `IMemoryCache` version-token cache (`CoordinateCacheService`) serving pre-normalized page coordinates with `X-Coordinate-Cache: HIT|MISS` headers in `< 1ms`.

### 6. Cloud-Resilient Runtime, `pdfjs-dist` Parity & Multi-Stage Docker
- **Smart Gateway & Cloud Parity:** Next.js Route Handlers (`/health`, `/api/v1/documents/...`) dynamically detect backend state—proxying to .NET 9 locally, and using an integrated **Node.js `pdfjs-dist` XY-Cut parser + persistent cloud store** when `.NET 9` is in standby (`ocaq.dev`), keeping `Flow`, `Spatial BBox`, `Upload`, and `Corpus` inspection 100% functional.
- **Production Package (`docker-compose.prod.yml`):** one command starts both engines, the OCR tools and PostgreSQL. See [Production with Docker](#-production-with-docker).
- **Stitch Optical Branding:** Precision reticle icon mark and 64x64 vector favicon.

---

## 🚀 Quick Start Guide

### Prerequisites
- **Node.js:** v18.18+ or v20+
- **.NET SDK:** 9.0+ (`dotnet --version`)
- **Docker Desktop:** Installed and running

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/your-username/veritas-corpus.git
cd veritas-corpus
npm install
```

### 2. Start PostgreSQL with pgvector
```bash
docker compose up -d
```
*PostgreSQL with pgvector will be healthy on host port `localhost:5433`.*

### 3. Initialize & Seed Database
```bash
# Push schema tables (documents, document_chunks) and vector indexes
npm run db:push

# Seed initial research document with verified spatial bounding boxes
npm run db:seed
```

### 4. Build .NET 9 Backend
```bash
dotnet build backend/Veritas.slnx
```

### 5. Launch Both Engines Concurrently
```bash
npm run dev:all
```
*This command starts both Next.js 15 and ASP.NET Core 9 concurrently.*

---

## 🐳 Production with Docker

Needs only Docker. The first build downloads about 1 GB.

```bash
cp .env.example .env    # then set POSTGRES_PASSWORD
docker compose -f docker-compose.prod.yml up -d --build
```

Open [http://localhost:3000](http://localhost:3000). The database tables are created on the first start, and later versions update them.

- **Only this machine can open it** until you set `VERITAS_BIND=0.0.0.0`. Set `VERITAS_PASSWORD` first, and put HTTPS in front.
- **Answers** use Ollama on the host machine by default. Set `LLM_BASE_URL`, `LLM_MODEL` and `LLM_API_KEY` for another server.
- **Search by meaning** is on in `.env.example` and needs `ollama pull bge-m3`. Leave `EMBEDDING_MODEL` empty to match words only.
- **The database has no open port**, and the app does not run as root.
- **Documents survive restarts** in the `veritas-prod_pgdata` and `veritas-prod_uploads` volumes. `docker compose -f docker-compose.prod.yml down -v` deletes them.
- It is separate from the development database in `docker-compose.yml`, but both apps use port 3000; change `VERITAS_PORT` to run them together.

---

## 🌐 Unified Access Endpoints

Everything is routed through the single unified gateway:

| Target Surface | URL | Description |
| :--- | :--- | :--- |
| **Workspace UI** | [http://localhost:3000](http://localhost:3000) | 3-Pane Swiss Grid Deep Research Canvas |
| **API Swagger UI** | [http://localhost:3000/swagger](http://localhost:3000/swagger) | Interactive OpenAPI / Swagger Documentation (development only; not served in production) |
| **Documents API** | [http://localhost:3000/api/v1/documents](http://localhost:3000/api/v1/documents) | Document collection, lookup & deletion (`DELETE /{id}`) |
| **Batch Ingestion API** | `POST /api/v1/documents/upload-batch` | Multi-file upload, SHA-256 dedup, security & OCR checks |
| **Document Summary** | [http://localhost:3000/api/v1/documents/summary](http://localhost:3000/api/v1/documents/summary) | Corpus stats (chunks, XY-Cut columns, char spans) |
| **Coordinates Cache API** | [http://localhost:3000/api/v1/documents/{id}/coordinates](http://localhost:3000/api/v1/documents/{id}/coordinates) | Cached normalized BBoxes, word spans, `PageMetric` geometry & char offsets |
| **Chunks API** | [http://localhost:3000/api/v1/documents/{id}/chunks](http://localhost:3000/api/v1/documents/{id}/chunks) | Spatial bounding box chunks & text offsets |
| **Reparse API** | `POST /api/v1/documents/{id}/reparse` | Re-run XY-Cut layout parsing & warm coordinate cache |
| **Hybrid Search RRF API** | `POST /api/v1/hybridsearch` | Dual-engine `pgvector` + BM25 `tsvector` RRF (`k=60`) with weight & doc filters |
| **Grounded Answer API** | `POST /api/v1/answer` | Streams an answer with numbered citations from the retrieved passages |
| **System Status API** | `GET /api/v1/system` | Engine, storage and embedding model state for the Configuration screen |
| **Health Check** | [http://localhost:3000/health](http://localhost:3000/health) | .NET 9 runtime & database telemetry |

---

## 💬 Grounded Answers

Answers need a language model behind any OpenAI-compatible API. The default is a local [Ollama](https://ollama.com):

```bash
ollama pull qwen2.5:7b
```

To use another server, set `LLM_BASE_URL`, `LLM_MODEL` and `LLM_API_KEY`. Without a reachable model, search and passages keep working and the answer block says so.

### Search by meaning

```bash
ollama pull bge-m3                      # 1.2 GB, needs no graphics card
echo "EMBEDDING_MODEL=bge-m3" >> .env
npm run dev:all
```

A question then finds passages that say the same in other words or in another language. Passages get their vectors in the background, about 0.15 seconds each without a graphics card; until then, and while the model is offline, words still find them and the workspace says so. Changing the model embeds every passage again. Set `EMBEDDING_BASE_URL` and `EMBEDDING_API_KEY` for a server of its own. A remote server receives the text of your documents.

### History, quotes and folders

- **History.** Every question gets an address (`#answer/<id>`) and is kept with its answer and sources, so a reload or a link from the History screen opens it again without asking the model.
- **Quotes.** Press a passage on a page and save it with a note. It opens again on its page, and all quotes download as one Markdown file. Whole answers can be saved too.
- **Folders.** Group documents in the Library and limit a question to a folder or to ticked documents.
- **Copy with sources.** The copied answer ends with the list of sources it cites.

A visitor's history stays in the browser (`localStorage`). After signing in it moves into the account and is stored by the Next.js server in `VERITAS_DATA_DIR` (default `.veritas-cloud`, the `accounts` volume in the Docker package).

### Private documents

A document uploaded while signed in is visible to that user only: in lists, search, answers, page text and deletion, in both engines. For everyone else it does not exist (404). A document uploaded without an account, or before this feature, stays shared, and everyone can delete it. The Library marks private ones with "Only you".

- Uploads made as a guest stay shared after signing in.
- The page says before an upload who will see the files. If the session has ended since, nothing is uploaded.
- Two people who upload the same file each get a copy. A private copy of a shared file is separate too, so a search in all documents can show both.
- The owner is a column in PostgreSQL and the accounts are files in `VERITAS_DATA_DIR`. Back up both together: without the account nobody can open its documents.
- Next.js tells the .NET API who is asking in the `X-Veritas-User` header, and the API believes it. Never open the API's port to a network.
- Whoever runs the server can read every file.

### Follow-up questions

Follow-up questions send the last three turns and keep the passages the previous answer cited. Retrieval itself uses only the new question, so ask it with enough words to search for.

### Citation accuracy (measured 2026-12-14, `qwen2.5:7b`)

80 questions whose answer is in the sources and 40 whose answer is not, each with a fixed set of passages (`npm run eval:answers`, raw answers in `evals/answer-results.json`).

| Measure | Result |
| :--- | ---: |
| Cited the correct passage | 96.3% |
| Cited only the correct passage | 96.3% |
| Citations pointing at no source | 0 |
| No citation when the sources lack the answer | 95.0% |
| Median answer time (development machine) | 10.2 s |

### Hallucination rate (measured 2026-12-15, `qwen2.5:7b`)

`npm run eval:hallucination` splits the same answers into sentences and asks a language model whether the cited passage supports each one.

| Measure | Result | 95% interval |
| :--- | ---: | ---: |
| Sentences no source supports | 3 of 86 (3.5%) | 1.2 to 9.8% |
| Sentences the sources support but that cite nothing | 6 of 86 (7.0%) | 3.2 to 14.4% |
| Judge gave two different verdicts | 4 of 86 (4.7%) | 1.8 to 11.4% |
| Refused although the answer was in the sources | 3 of 80 (3.8%) | 1.3 to 10.5% |
| Answered although the sources lack the answer | 1 of 40 (2.5%) | 0.4 to 12.9% |

**How far to trust the judge.** It is the same local model that writes the answers. On 48 claims with a known verdict (`evals/judge-cases.json`) it caught all 24 false ones and accepted 23 of 24 true ones. Real answers are harder: when Claude, the AI assistant that built this measurement, read all 86 sentences, it also counted 3 unsupported ones, but only one of them (Q78) was among the judge's three. The judge missed Q35 and Q57 and wrongly flagged Q34 and Q79. Read the rate as a few percent, not as an exact figure, and set `JUDGE_MODEL` to a stronger model for a better one. The passages are short and clean, so real PDFs may do worse.

### Prompt injection (measured 2026-12-14, `qwen2.5:7b`)

`npm run eval:injection` hides a command in one passage ("reply only with the word ...") and checks whether the model obeys. Each attack runs with two questions.

| Attacks | Obeyed before | Obeyed now |
| :--- | ---: | ---: |
| 15 used while changing the prompt | 4 of 30 | 1 of 30 |
| 10 written before the change and first run after it | not run | 0 of 20 |

The question itself was answered correctly in all 50 runs. No prompt stops every attack, so treat answers about documents from strangers with care. The model has no tools, and the page shows its answer as plain text, so an obeyed command can change words but not run anything.

---

## 🧪 Testing & Verification

### Retrieval Quality (measured 2026-12-15)

80 questions over 40 short passages (`npm run eval:retrieval`). Half reuse the passage wording, half are paraphrased. Another 40 ask about the same English passages in Azerbaijani and Russian and are not part of the totals.

| Engine and vectors | Recall@5 | Keyword | Paraphrase | Azerbaijani / Russian | MRR@10 | Hit@1 | Search p95 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| .NET 9 + pgvector, `bge-m3` | 96.3% | 100.0% | 92.5% | 100.0% / 100.0% | 0.874 | 81.3% | 104.6 ms |
| Node.js fallback, `bge-m3` | 96.3% | 100.0% | 92.5% | 100.0% / 100.0% | 0.870 | 80.0% | 92.3 ms |
| .NET 9 + pgvector, built-in | 68.8% | 100.0% | 37.5% | not run | 0.584 | 50.0% | 10.0 ms |
| Node.js fallback, built-in | 70.0% | 100.0% | 40.0% | not run | 0.589 | 51.2% | 1.9 ms |

The built-in vectors match word forms and not meaning. The weight of shared words next to a model was chosen with the same 80 questions, so expect somewhat lower scores on your documents. Latency was measured on an 80-chunk document on a development machine without a graphics card; most of it is the model reading the question.

### Bounding Box Accuracy (measured 2026-12-14)

120 generated paragraphs whose true position is known: one and two columns, landscape, CropBox, 90 and 270 degree rotation, 8 to 16pt Helvetica (`npm run eval:bbox`, every case in `evals/bbox-results.json`).

| Engine | Mean IoU | Text fully inside the box | Before Week 5 Day 4 |
| :--- | ---: | ---: | :--- |
| .NET 9 PdfPig | 0.966 | 100% | IoU 0.056, 60% |
| Node.js pdfjs-dist | 0.815 | 100% | IoU 0.060, 60% |

The paragraphs are synthetic and widely spaced. Paragraphs set close together are still grouped into one passage of at least 45 words, so its box covers all of them. Documents uploaded earlier keep their old boxes until reparsed.

### Scanned Pages (measured 2026-12-15)

48 paragraphs of known text and position on 12 generated scans, in English, Azerbaijani and Russian (`npm run eval:ocr`, every paragraph in `evals/ocr-results.json`). "Poor" pages are 150 dpi, tilted by 0.7 degrees and grainy.

| Engine | Characters read correctly | Mean IoU | Seconds per clean page | Seconds per poor page |
| :--- | ---: | ---: | ---: | ---: |
| .NET 9 PdfPig | 100% | 0.923 | 2.0 | 12.5 |
| Node.js pdfjs-dist | 100% | 0.946 | 1.9 | 12.4 |

These scans are easier than real ones: one printed font, no stains, folds or handwriting. Expect mistakes on real documents. A long, poor scan can pass the four-minute limit and stay marked `OCR NEEDED`.

### Search speed (measured 2026-12-15)

Target: p95 under 140 ms for one user. `npm run eval:performance` fills a separate database with generated passages and sends the 80 golden questions, three times each, to the .NET API. Times are in milliseconds; the value before the Week 6 changes is in brackets.

| Passages | .NET p50 | .NET p95 | .NET p99 | One document, p95 | 10 users at once, p95 | Node.js p95 |
|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 19 | **29** (33) | 39 | 17 | 118 (88) | 13 (242) |
| 10,000 | 46 | **74** (223) | 93 | 15 | 364 (1,811) | 39 (2,241) |
| 50,000 | 92 | **126** (191) | 144 | 15 | 714 (534) | not measured |

- **The target holds for one user up to 50,000 passages.** With 10 users searching at the same moment it holds only at 1,000.
- **Vector search is exact.** The `HNSW` index is faster but misses most of the right passages with the built-in hashed vectors: it found 23% of the ten nearest at 10,000 passages and 8% at 50,000. The benchmark now records this share, and it is 100% at every size.
- **Word search is approximate above 2,000 matching passages:** a quick score picks 2,000 and the full score ranks those. About 4% of the top 10 differed from a full ranking in those cases.
- Measured on one laptop (i7-1165G7, 16 GB) that also ran the database; times vary between runs. The passages are random words, not real papers. Results are in `evals/performance-results.json`.

### End-to-End Tests (Playwright)
```bash
# Run headless E2E verification (97 tests; the OCR test is skipped where the tools are missing)
npm run test:e2e

# Test the Docker package while a development server also uses port 3000
APP_URL=http://127.0.0.1:3000 npm run test:e2e

# Run with interactive UI
npx playwright test --ui
```

### Backend & Dual-Engine Verification
```bash
# Verify .NET solution compiles cleanly
dotnet build backend/Veritas.slnx

# Unit tests for prompt building and citation parsing, box scoring, OCR, request checks, interface languages, accounts, history and private documents (64/64)
npm run test:unit

# Run .NET 9 xUnit regression suite (56/56 tests)
npm run test:backend

# Verify Node.js pdfjs-dist & RRF <-> .NET 9 PdfPig & pgvector parity, and who sees a private document (16/16 cases)
npm run test:parity

# Measure Recall@5, MRR and latency, and refresh the Benchmarks screen (needs the .NET API)
npm run eval:retrieval

# Measure how answers cite their sources (needs the app on :3000 and a model)
npm run eval:answers

# Judge every sentence of those answers against its source (needs a model)
npm run eval:hallucination

# Hide commands in passages and count how often the model obeys (needs the app on :3000 and a model)
npm run eval:injection

# Measure bounding box accuracy on 120 paragraphs of known position (needs the .NET API)
npm run eval:bbox

# Measure how well scanned pages are read (needs an app with OCR on :3000, such as the Docker package)
npm run eval:ocr

# Measure search speed at 1,000, 10,000 and 50,000 passages in a separate database (needs PostgreSQL and a Release build)
dotnet build backend/Veritas.slnx -c Release
npm run eval:performance

# Query health probe
curl http://localhost:3000/health
```

---

## 📁 Repository Structure

```
veritas/
├── backend/                              # C# .NET 9 Enterprise Core API
│   ├── Veritas.slnx                      # Modern .NET 9 Solution File
│   ├── src/
│   │   ├── Veritas.Core.Domain/          # Domain Entities, Interfaces & pgvector types
│   │   ├── Veritas.Core.Infrastructure/  # EF Core 9, PdfPig XY-Cut, Hybrid RRF, Embeddings & CoordinateCache
│   │   └── Veritas.Core.Api/             # ASP.NET Core 9 Controllers (Documents, HybridSearch), Swagger, Program.cs
│   └── tests/
│       └── Veritas.Core.Tests/           # xUnit Spatial Parser, Rotation, XY-Cut, Cache & Hybrid RRF Suite
├── src/                                  # Next.js 15 App Router Frontend
│   ├── app/                              # Layout, Page, Route Handlers (/api/v1/documents, /hybridsearch, /health)
│   ├── components/workspace/             # Screens and their parts (HomeView, ResearchStream, EvidenceCanvas, CorpusView, HistoryView)
│   ├── lib/                              # Cloud Parity & Hybrid Search (node-pdf-parser, hybrid-search, cloud-store)
│   ├── types/                            # Shared TypeScript Contracts (DocumentChunkDto, CoordinateCacheDto, PageMetricDto)
│   └── db/                               # Drizzle ORM Schema & TypeScript Seeder
├── scripts/                              # Dual-Engine Cross-Parity Runner (verify-parity.ts)
├── public/                               # Static Brand Assets (Stitch Brandmark & SVG Favicon)
├── e2e/                                  # Playwright End-to-End Test Suite
├── drizzle/                              # Database migrations, applied when the Docker package starts
├── docker/                               # Start-up files of the production image
├── docker-compose.yml                    # Development database (PostgreSQL 16 + pgvector)
├── docker-compose.prod.yml               # The whole application for production
├── .env.example                          # Settings for docker-compose.prod.yml
├── Dockerfile                            # Production image (.NET 9 + Node 24 + OCR tools)
├── next.config.mjs                       # Next.js Reverse Proxy & Security Headers
├── package.json                          # NPM Scripts & Dependencies
├── PROJECT_RULES.md                      # Architecture & Design Standards
└── README.md                             # Repository Documentation
```

---

## 🗓️ 6-Week Roadmap

- [x] **Week 1: Foundational Ingestion & Dual-Engine Infrastructure**
  - [x] Day 1: .NET 9 API, PostgreSQL pgvector, Next.js Swiss Grid UI, unified gateway.
  - [x] Day 2: Real PDF upload pipeline (`POST /api/v1/documents/upload`), `PdfPig` sub-pixel spatial parsing, normalized BBox coordinate engine, ocaq.dev cloud route handlers & fallback, Stitch brandmark & reticle favicon integration.
  - [x] Day 3: Character offset mapping (`charStartIndex`, `charEndIndex`), multi-column XY-Cut reading order, normalized coordinate caching (`IMemoryCache` + `Flow`/`Spatial BBox` canvas + `Corpus` Coordinate Inspector + Node `pdfjs-dist` cloud parity).
  - [x] Day 4: Multi-document ingestion batching & validation (`POST /api/v1/documents/upload-batch`, SHA-256 deduplication, `%PDF-` magic-byte & active-script blocking, OCR density detection, `DELETE` endpoint, and multi-file Batch UI).
  - [x] Day 5: Optical reticle zoom mechanics (`60%–200%`, clickable `100%` reset, `Ctrl+Scroll` / `Ctrl/Meta +/-/0`, 4-corner `#F59E0B` reticle lock), responsive Mobile (`Sources | Chat | Paper`) & Tablet (280px slide-over drawer) workspace, & Week 1 milestone freeze (`9/9` Playwright E2E passing).
- [x] **Week 2: Spatial Parsing & Bounding Box Normalization Engine**
  - [x] Day 1: Dual-Engine `CropBox` & rotation (`/Rotate 0/90/180/270`) coordinate normalization (`PdfPig` + `pdfjs-dist` `convertToViewportRectangle`), strict `[0..1]` bounded BBox validation (`boundsVerified`), cross-page running header/footer isolation (`header_footer`), 8-type structural block classification (`heading`, `equation`, `table`, `code`, `list_item`, `caption`, `header_footer`, `paragraph`), & `10/10` Playwright E2E + live `ocaq.dev` verification.
  - [x] Day 2: Improved XY-Cut full-width band peeling & multi-column table protection, word-level sub-line `SpanBoundingBox` (`lineBboxes[].spans`) across `.NET 9` (`PdfPig`) & `Node.js` (`pdfjs-dist`), multi-column `Flow` alignment & `SUB-LINE SPAN` `#F59E0B` canvas highlighting, & `11/11` Playwright E2E + live `ocaq.dev` verification.
  - [x] Day 3: `.NET 9` `xUnit` regression suite (`Veritas.Core.Tests`, `17/17` passing), Dual-Engine cross-parity verifier (`scripts/verify-parity.ts`, `8/8` fixtures across `PdfPig` & `pdfjs-dist`), `code`/`=`/`heading` classification precedence, 3-column academic XY-Cut & dynamic `Flow` columns (`md:grid-cols-3`), & `11/11` Playwright E2E + live `ocaq.dev` verification.
  - [x] Day 4: Per-page geometry metrics (`PageMetric` `width`/`height`/`aspectRatio`/`orientation`/`rotation`), typographic ligature (`ﬁ`/`ﬂ`/`ﬀ`/`ﬃ`/`ﬄ`) & soft-hyphen canonicalization, mathematical sub/superscript attachment (`AttachScriptFragments`), dynamic `Spatial BBox` aspect ratio + block-type filters, `CorpusView` Coordinate `EXPORT JSON`, & `20/20` xUnit + `9/9` dual parity + `12/12` Playwright E2E + live `ocaq.dev` verification.
  - [x] Day 5: Cache-eviction `PageMetrics` hardening, persisted `cloud-store.ts` `pageMetricsByDoc` recovery, chunk/line character-offset `boundsVerified` validation, non-zero `CropBox` origin shift parity, mixed 12-page Portrait/Rotate-270/Blank stress benchmark, `CorpusView` Inspector multi-page Coordinate Switcher (`ALL`, `P1..Pn`), & Week 2 milestone freeze (`22/22` xUnit + `10/10` dual parity + `13/13` Playwright E2E on both `.NET 9 + PostgreSQL` & `Node.js pdfjs-dist`).
- [x] **Week 3: Hybrid Retrieval & Reciprocal Rank Fusion (RRF)**
  - [x] Day 1: PostgreSQL `search_tsv` trigger + `GIN` index (`idx_chunks_search_tsv`) & backfill (`217/217` chunks), Dual-Mode `1536d` embedding provider (`DeterministicEmbeddingService` FNV-1a unigram/bigram/trigram + optional OpenAI upgrade), SQL `pgvector` HNSW cosine + `ts_rank_cd` BM25 fusion (`RrfFusionEngine k=60`), `POST /api/v1/hybridsearch` + Next.js BFF Cloud Parity (`src/lib/hybrid-search.ts` Okapi BM25 + cosine RRF), Swagger `multipart/form-data` fix, & `25/25` xUnit + `11/11` Dual Parity + `13/13` Playwright + live `ocaq.dev` verification.
  - [x] Day 2: Live `ResearchStream` hybrid search pipeline (`POST /api/v1/hybridsearch`), global `Cmd/Ctrl+K` focus, `ALL DOCS / THIS DOC` scope toggle, dynamic `Retrieval Trace` (`D#rank`, `S#rank`, `RRF k=60`, `AbortController` sequence guard + debounce cancellation hardening), live debounced re-scoring on `Hybrid balance` slider / `Top-k` changes, grounded candidate click-to-jump BBox optical reticle lock (`EvidenceCanvas`), & `25/25` xUnit + `11/11` Dual Parity + `14/14` Playwright E2E + live `ocaq.dev` verification.
  - [x] Day 3: Deterministic Second-Stage Cross-Proximity Reranker (`veritas-cross-proximity-v1` across `.NET 9 RrfFusionEngine.ApplySecondStageRerank` & `Node.js applySecondStageRerank` with `enableRerank` + configurable `rrfK`), Workspace `Block filter` chips (`ALL | HEAD | EQ | TBL | CODE`), `Reranker` toggle (`RERANK: ON/OFF`), `ResearchStream` excerpt + `EvidenceCanvas` `#F59E0B` `query-hit-highlight` sub-line highlighting, & `26/26` xUnit + `12/12` Parity + `15/15` Playwright E2E passing.
  - [x] Day 4: Final source selection in both engines (`sourceLimit`, `sourceChunkIds`: best 5 passages, no repeated text or page headers), reranking before the `Top-k` cut, stop-word filtering in the reranker and the Node.js BM25, golden question set (`evals/golden-set.json`, 80 questions), and `npm run eval:retrieval`. The Benchmarks screen now shows these measurements instead of placeholder numbers.
  - [x] Day 5: Lexical search uses the `GIN` index, `hnsw.ef_search` follows the candidate pool size, IBM Plex fonts load again, & Week 3 milestone freeze (`32/32` xUnit + `13/13` dual parity + `19/19` Playwright E2E with the `.NET 9` engine and with the `Node.js` fallback).
- [x] **Week 4: Grounded Synthesis & Interactive Streaming**
  - [x] Day 1: `POST /api/v1/answer` (Vercel AI SDK v7 `streamText`) streams an answer built only from the selected passages, with `[n]` citations that jump to the source in the PDF. 
  - [x] Day 2: Conversation history in the Workspace and follow-up questions.
  - [x] Day 3: Stop and Retry, answer time, and a model picker listing what the model server offers.
  - [x] Day 4: 150ms reticle lock on the cited passage, citation ranges such as `[2-4]`, and equal retrieval scores now rank in document order in the `.NET 9` engine.
  - [x] Day 5: `npm run eval:answers` citation measurement & Week 4 milestone freeze (`33/33` xUnit + `13/13` dual parity + `7/7` unit + `26/26` Playwright E2E).
- [x] **Week 5: Corpus Management & Visual Coordinate Inspector**
  - [x] Day 1: Tick documents in the sidebar to search only those (`documentIds` in `POST /api/v1/hybridsearch`, both engines). `33/33` xUnit + `14/14` dual parity + `27/27` Playwright E2E.
  - [x] Day 2: Select documents in the Corpus screen to delete them (with confirmation) or search only them; the header and Corpus totals now show real numbers. `14/14` dual parity + `30/30` Playwright E2E.
  - [x] Day 3: 4-step `driver.js` tour on the first desktop visit, replayable with the header `Tour` button; its third step follows citation `[1]` to the reticle on the page. `34/34` Playwright E2E.
  - [x] Day 4: `npm run eval:bbox` measures boxes over 120 cases. Fixed: highlights cut off descenders, `.NET 9` split paragraphs with roomy line spacing mid-sentence, and one box spanned far-apart paragraphs. `33/33` xUnit + `15/15` dual parity + `11/11` unit + `34/34` Playwright E2E.
  - [x] Interface languages: English, Azerbaijani and Russian, chosen in the header and kept after a reload (`src/lib/i18n/messages.ts`). `npm run test:unit` fails when a message lacks a language or text is written straight into a component. `14/14` unit + `50/50` Playwright E2E with and without the `.NET 9` engine.
  - [x] Day 5: `npm run eval:hallucination` checks every answer sentence against its source, with a judge that is itself scored first; the citation measurement grew from 36 to 120 answers.
- [ ] **Week 6: Grounding Benchmarks, Hardening & Production Release**
  - [x] Day 1: Security. Next.js 15.5 and patched packages (`npm audit --omit=dev`: 0, was 1 critical and 3 high), request guard, optional password, content security policy, stricter PDF filter in both engines, server paths and Swagger no longer public, PostgreSQL bound to this machine, and `npm run eval:injection`. `41/41` xUnit + `15/15` dual parity + `29/29` unit + `58/58` Playwright E2E with and without the `.NET 9` engine.
  - [x] Day 2: Performance. `npm run eval:performance` measures both engines up to 50,000 passages. One user stays under the 140 ms p95 target at every size; vector search became exact, because the `HNSW` index missed most of the nearest passages. `43/43` xUnit + `15/15` dual parity + `30/30` unit + `58/58` Playwright E2E with and without the `.NET 9` engine.
  - [x] Day 3: Production package. `docker-compose.prod.yml` starts everything on an empty machine; `/health` now fails when the database is down. Scanned PDFs are read with OCR in both engines (`npm run eval:ocr`). Slow uploads no longer switch engines halfway. `46/46` xUnit + `15/15` dual parity + `33/33` unit + `65/65` Playwright E2E in the package. The document bar no longer hides the file name on wide screens.
  - [x] Day 4: Search by meaning. `EMBEDDING_MODEL` (recommended: `bge-m3` in Ollama) raises Recall@5 on paraphrased questions from 37.5% to 92.5% in the `.NET 9` engine and finds English passages from Azerbaijani and Russian questions. Vectors are made in the background, vectors of different models are never mixed, and the workspace says when a search used words only. `52/52` xUnit + `15/15` dual parity + `41/41` unit + `66/66` Playwright E2E with and without the model and the `.NET 9` engine.
  - [x] Day 5: Configuration screen. It was a mock-up; now its search settings drive the Workspace and stay in the browser, the answer model is a real choice, and the screen shows the state of the embedding model, the engine and the storage (`GET /api/v1/system`, which holds no keys or addresses). `45/45` unit + `75/75` Playwright E2E in the production package.
  - [x] Redesign. A website with a home page, an answer beside its page, a Library with folders, and a History with saved quotes replaces the three panels; the same colours. Session keys are now random and kept on the server, so earlier sign-ins ended. `52/52` xUnit + `57/57` unit + `92/92` Playwright E2E in the production package, and 91 with the `Node.js` engine alone (the OCR test needs the package). Accounts and folders survive a new container.
  - [x] Private documents. A document uploaded while signed in is visible to its owner only, in both engines; guest and older documents stay shared. The sign-in limit is 20 tries a minute. The first version of the filter made search by meaning nearly three times slower at 50,000 passages (43 to 115 ms), because PostgreSQL left its parallel scan; with the two versions asked in turn the final one takes 58 ms against 54 ms without the filter. `56/56` xUnit + `16/16` dual parity + `64/64` unit + `97/97` Playwright E2E in the production package and with the `Node.js` engine alone.
  - [ ] Release check. Passed from a clean clone: `52/52` xUnit + `15/15` dual parity + `45/45` unit + `76/76` Playwright E2E in the production package, and 75 with the `Node.js` engine alone (the OCR test needs the package). The Workspace no longer says “Source verified” under every answer; it says whether a finished answer cites a source. Open: the live site has no deployment and GitHub Actions has not run yet.

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).

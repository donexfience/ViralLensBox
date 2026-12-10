# ViralLens Docs — Grounded, Version-Aware Document Intelligence

> **Chat with your contracts, policies, manuals, and table-heavy PDFs—built from scratch in TypeScript (Next.js + Tailwind CSS frontend, Express backend) with strict multi-tenant privacy, atomic document versioning, verifiable citations, prompt-injection defense, and cryptographic hard deletion.**

---

## Quick Start (One Command)

### Prerequisites
- **Node.js `>= 22.13`** (tested on Node 24; uses built-in `node:sqlite` with FTS5 and `PRAGMA secure_delete = ON`—zero native C++ compilation required)
- One AI provider: **OpenAI**, **Google Gemini**, **Anthropic** (paired with OpenAI/Gemini/Ollama embeddings), **or local Ollama** (`nomic-embed-text` + any local chat model—zero cloud cost)

### Option A — Local Single-Command Run (Recommended)
```bash
# 1. Configure your AI provider (optional if running local Ollama)
cp .env.example .env
# Edit .env and add OPENAI_API_KEY, GEMINI_API_KEY, or ANTHROPIC_API_KEY (or leave blank to auto-use local Ollama)

# 2. Install workspace dependencies & start API + Web concurrently
npm install
npm run dev
```
- **Frontend**: http://localhost:3000
- **Backend API**: http://localhost:4000 (`/api/health` reports active provider, encryption, and `secure_delete` status)

### Option B — One-Command Docker Run
```bash
cp .env.example .env
# Add JWT_SECRET, ENCRYPTION_KEY, and your AI provider key(s) in .env
docker compose up --build
```

### Run Verification & Eval Suites
```bash
npm run typecheck   # Strict TypeScript check across shared, api, and web
npm test            # Vitest + Supertest suite (isolation, PDF tables, versioning, injection, crypto-shredding)
npm run eval        # Deterministic quantitative RAG & security eval report
EVAL_LIVE=1 npm run eval  # Run the same eval suite against your live configured LLM/embedding provider
```

---

## How It Works

```mermaid
flowchart LR
    subgraph Web["Next.js + Tailwind Frontend (apps/web)"]
        AuthUI[Sign Up / Sign In]
        Workspace[3-Pane Workspace]
        Inspector[Source & Doc Inspector]
    end

    subgraph API["Express + TypeScript Backend (apps/api)"]
        Auth[scrypt + HttpOnly JWT + CSRF]
        Ingest[Abort-Safe Async Ingestion Queue]
        Parser[Coordinate PDF Table Parser\n+ DOCX / CSV / MD / TXT]
        Scan[Hidden-Text & Injection Scanner]
        Chunk[Table-Aware Chunker\n+ Contextual Headers + Parent IDs]
        RAG[Tenant-Scoped Hybrid Retriever\nDense + FTS5 BM25 + RRF + MMR]
        Verify[Abstention Gate + Nonce Spotlighting\n+ Numeric Faithfulness Verifier]
        AI[Multi-Provider Adapter\nOpenAI / Gemini / Anthropic / Ollama]
    end

    subgraph Data["Embedded ACID Storage"]
        SQLite[(SQLite WAL + FTS5\nPRAGMA secure_delete = ON)]
        Vault[(AES-256-GCM Encrypted Files\nUUID Tenant Paths)]
    end

    Workspace --> Auth --> Ingest --> Parser --> Scan --> Chunk --> AI
    Chunk --> SQLite
    Ingest --> Vault
    Workspace --> RAG --> SQLite
    RAG --> Verify --> AI
    Verify --> Inspector
```

### Mapping Every Early-User Requirement to Concrete Engineering

1. **"A wrong answer is worse than no answer, and I need to see where each answer came from."**
   - **Hybrid Retrieval (Dense Cosine + SQLite FTS5 BM25) fused via Reciprocal Rank Fusion (RRF)**: Combines semantic understanding with exact matching on dollar amounts, legal clause IDs, dates, and SKUs.
   - **Maximal Marginal Relevance (MMR) Diversity Reranking**: Prevents top-K results from collapsing into 6 overlapping chunks from the same page, ensuring coverage across sections and multiple documents.
   - **Parent-Document ("Small-to-Big") Neighbor Expansion**: Indexes granular child chunks (~320 tokens) for high vector precision, then dynamically expands top hits with adjacent sibling context from the same section so caveats/exceptions in neighboring paragraphs aren't lost.
   - **Two-Layer Abstention Gate**: (1) Pre-LLM retrieval gate short-circuits and abstains when cosine similarity and lexical overlap fall below threshold; (2) generation contract forbids extrapolation and requires explicit refusal when evidence is insufficient.
   - **Post-Generation Citation Verifier & Deterministic Numeric Faithfulness Auditor**: Strips hallucinated out-of-range `[n]` indices and cross-checks high-stakes literals (currencies, percentages, durations, section numbers) in cited sentences against the actual cited chunk—surfacing an explicit **"Faithfulness Audit"** warning if an ungrounded figure appears.
   - **Side-by-Side Source Inspector**: Clicking any inline `[n]` pill renders the verbatim chunk (including formatted Markdown tables), page range, section breadcrumb, retrieval scores, and a direct link to open/download the original file.

2. **"My documents are private. Nobody else should ever see them, or anything taken from them."**
   - **Authentication**: Native `crypto.scrypt` password hashing (per-user 16-byte salt + `timingSafeEqual`) + stateless HMAC-SHA256 JWT stored in `HttpOnly`, `SameSite=Lax` cookies + origin-checked CSRF middleware + auth rate limiting.
   - **Pre-Filtered Tenant Isolation**: Every SQL query, vector dot product, FTS5 search, file download, and chat lookup strictly enforces `WHERE user_id = ?` *before* ranking or retrieval. Cross-tenant ID probes return `404 Not Found` (preventing ID enumeration).
   - **At-Rest File Encryption**: Raw files are encrypted on disk with per-document random 256-bit **AES-256-GCM** Data Encryption Keys (DEKs) under UUID-only tenant directories (`data/uploads/<userId>/<documentId>/<versionId>.enc`).

3. **"I often upload a newer version of a document. I can't have answers coming from the old one."**
   - **Two-Level Document Model (`documents` + immutable `document_versions`)**: Re-uploading the same filename—or clicking **Upload New Version**—automatically creates `v2` (with SHA-256 deduplication to skip identical re-uploads).
   - **Zero-Downtime Atomic Cutover**: `v1` remains live while `v2` parses and embeds asynchronously. Upon completion, a single SQLite `BEGIN IMMEDIATE` transaction computes a **structural diff** (`pages`, `tables`, `sections added/removed`), marks `v1` as `superseded`, **physically purges all `v1` chunks & FTS5 rows**, and activates `v2`. If `v2` fails, `v1` remains untouched.
   - **Stale Historical Citation Warnings**: Past chat messages dynamically check whether their cited version has since been superseded and display an amber **`Cites superseded version`** badge.

4. **"My files are long PDFs full of tables, not neat text."**
   - **Coordinate-Aware PDF Layout Engine (`pdfjs-dist`)**: Groups text runs by 2D `(x, y)` coordinates into visual rows, clusters X-column anchors to reconstruct clean **GFM Markdown tables**, strips repeating headers/footers across pages, stitches multi-page tables carrying forward column headers, and explicitly detects/warns on scanned image-only PDFs.
   - **Table-Aware Hierarchical Chunking + Contextual Prefixes**: Small tables stay atomic; large tables split strictly on **row boundaries** while repeating the header + separator row at the top of every chunk. Every chunk carries a Contextual Retrieval prefix (`[Document | Version | Page | Section]`).
   - **Non-Blocking Async Ingestion + Live SSE Progress**: Uploads return `202 Accepted` immediately and stream live page/chunk progress to the UI via Server-Sent Events (`/api/documents/events`). Also supports **DOCX** (preserving HTML tables), **CSV/TSV**, **Markdown**, and **TXT**.

5. **"Half my documents were written by other people. I don't always know what's in them."**
   - **3-Layer Indirect Prompt Injection Defense**:
     1. *Ingestion Forensics*: Scans PDFs for microscopic hidden text (`< 2.2pt`), off-page text, adversarial override directives, and Markdown image exfiltration links—flagging a clear **Untrusted Content Notice** in the Document Inspector.
     2. *Per-Request Nonce Spotlighting*: Encloses retrieved chunks in randomized XML tags (`<doc_chunk_<random_hex>>`) with strict system rules treating document content exclusively as passive untrusted data.
     3. *Output & Render Sanitization*: Strips external Markdown image URLs (`![...](http...)`) in both the backend verifier and React renderer (and never executes raw HTML).
   - **Instant Document Discovery**: Automatically generates a concise **Document Overview**, detected section outline, page/table stats, and **3–4 clickable Suggested Questions** upon upload.

6. **"When I delete something, I expect it to be gone."**
   - **Abort-Safe Cryptographic Hard Deletion**:
     1. Cancels any in-flight ingestion job via `AbortController` + tombstone guard (preventing async workers from resurrecting chunks after deletion).
     2. Atomically deletes FTS5 rows, chunks/embeddings, versions, and the document's wrapped DEK inside a SQLite transaction with **`PRAGMA secure_delete = ON`** (physically zeroing freed database pages on disk) + `PRAGMA wal_checkpoint(TRUNCATE)`.
     3. Scrubs verbatim excerpts from historical `message_citations` (`source_deleted = 1`, `excerpt = ''`).
     4. Overwrites encrypted `.enc` files with zeros and removes the directory on disk.
   - Includes **Delete Account & All Data** in Account Settings, immediately invalidating active sessions.

---

## Key Architectural Decisions & Trade-Offs

| Decision | Trade-Off Considered | Why We Chose This |
|---|---|---|
| **Single ACID SQLite (WAL + FTS5 + `Float32Array` exact vectors + `PRAGMA secure_delete = ON`)** | vs. Postgres + separate Pinecone/Qdrant vector DB | Eliminates dual-store drift on version cutover and hard deletion (100% atomic), guarantees exact 100% recall under strict `user_id` pre-filtering (`< 15ms` for 10k+ chunks/tenant), enables verifiable zero-overwrite deletion, and runs with **one command** locally. |
| **Coordinate-based `pdfjs-dist` layout & table reconstruction** | vs. naive `pdf-parse` or per-page VLM OCR | `pdf-parse` scrambles multi-column tables; per-page VLM OCR is too slow/expensive on 100-page PDFs and breaks offline models. Coordinate clustering handles structured digital PDFs fast and cleanly, while explicitly flagging scanned low-text PDFs. |
| **Direct REST Multi-Provider AI Adapter (`fetch`)** | vs. LangChain / SDK bloat | Supports OpenAI, Gemini, Anthropic, and local Ollama cleanly with full SSE streaming control, zero framework abstractions hiding prompt boundaries, and a deterministic feature-hashed mock provider for fast CI tests. |
| **Physical purge of superseded `v1` index rows on `v2` cutover** | vs. keeping `v1` vectors filtered by flag | Guarantees `v1` text cannot leak into retrieval even via a future SQL regression, keeps per-tenant vector scan lean, and preserves `v1` metadata + structural diff in Version History. |

---

## What We Chose Not to Build (and Why)

- **OCR for Scanned / Image-Only PDFs**: Running local Tesseract or per-page Vision-LLM OCR adds heavy system binaries or high token cost/latency on 100+ page PDFs. Instead, v1 explicitly detects low-text scanned PDFs (`SCANNED_LOW_TEXT` notice) so users aren't misled by silent empty indexing.
- **GraphRAG / Entity Knowledge Graphs**: Multi-call LLM entity extraction per chunk is slow, costly, and fragile on diverse unseen documents. Hybrid RRF + MMR + Parent-Document expansion + Table Reconstruction delivers higher precision on contracts, policies, and manuals.
- **HyDE (Hypothetical Document Embeddings)**: Adds an extra LLM call per query and risks hallucinating plausible-sounding legal terms that pull wrong clauses.
- **Team Workspaces / RBAC / OAuth SSO**: The brief emphasizes strict individual privacy (*"Nobody else should ever see them"*); keeping strict single-user tenant isolation avoids permission-leak complexity in v1.
- **Cross-Encoder Neural Reranker Microservice**: Requires Python/GPU or a paid Cohere/Rerank API key; Hybrid RRF + MMR + Parent-Document expansion achieves strong precision with zero extra dependencies.

---

## Biggest Risks in This Product

1. **Scanned / Image-Only PDFs & Complex Merged-Cell Tables**: Coordinate-based extraction works well on digital PDFs with aligned columns, but scanned PDFs require an OCR stage and deeply nested/rotated financial tables may still lose layout fidelity. *Next step*: plug in an optional Vision-LLM table fallback triggered *only* on pages flagged as low-text or high-complexity tables.
2. **Abstention Threshold Calibration Across Embedding Models**: Cosine similarity distributions differ across `text-embedding-3-small`, `text-embedding-004`, and `nomic-embed-text`. While `RAG_MIN_COSINE` is configurable and paired with FTS5 lexical gating, edge-case queries on small local models can still over-abstain or under-abstain. *Next step*: per-provider calibrated thresholds + lightweight LLM relevance grader.
3. **Indirect Prompt Injection Cat-and-Mouse**: Spotlighting, forensics scanning, and output sanitization dramatically raise the bar, especially on frontier models, but smaller local models (e.g., 1B–3B parameters) remain more susceptible to subtle social-engineering text embedded inside third-party contracts. *Next step*: secondary classifier/guardrail model on flagged chunks before generation.
4. **Scaling Single-Node SQLite Beyond ~100k Chunks per Tenant**: Exact dot-product scanning is blazingly fast up to tens of thousands of chunks per user (`< 15ms`), and WAL handles concurrent readers well, but heavy multi-user concurrent ingestion and massive per-tenant corpora will eventually outgrow embedded SQLite. *Next step*: swap the storage/retriever repository to PostgreSQL + `pgvector` partitioned by `user_id` + Redis/BullMQ worker queue.

---

## Repository Layout

```text
ViralLens/
├── package.json              # Workspace scripts: dev, build, typecheck, test, eval
├── docker-compose.yml        # Optional 1-command Docker setup
├── .env.example              # Provider & security configuration template
├── CLAUDE.md                 # AI engineering rules, prompts, and real bugs caught
├── DEMO_SCRIPT.md            # 3-minute demo script + hardest-defended decision
├── packages/shared/          # Shared Zod schemas & TypeScript DTOs
└── apps/
    ├── api/                  # Express + TypeScript backend, ingestion, RAG, tests, evals
    └── web/                  # Next.js 15 App Router + Tailwind CSS 3-pane workspace
```

# CLAUDE.md — AI Engineering Setup, Rules & Lessons Learned

This document captures the rules, architecture guardrails, key prompts, and **real mistakes caught during development** while building ViralLens Docs with AI assistance.

---

## 1. Engineering Guardrails & Coding Rules

1. **TypeScript Strictness Throughout**:
   - `strict: true` across `@virallens/shared`, `@virallens/api`, and `@virallens/web`.
   - Shared Zod validation schemas and DTOs live exclusively in `packages/shared` so frontend and backend contracts never drift.
2. **Zero Ready-Made RAG Frameworks**:
   - Do not use LangChain, LlamaIndex, or starter "chat with PDF" templates.
   - Build PDF layout/table parsing, chunking, hybrid retrieval (Dense + FTS5 BM25 + RRF + MMR + Parent-Document expansion), abstention gating, prompt spotlighting, citation verification, and provider adapters from scratch for full transparency and debuggability.
3. **Non-Negotiable Security Invariants**:
   - **Tenant Isolation**: Every SQL query on `documents`, `document_versions`, `chunks`, `chunks_fts`, `conversations`, `messages`, and `message_citations` MUST pre-filter by `user_id = ?`. Never retrieve globally and filter in application memory.
   - **Active Versions Only**: Every retrieval query MUST join `document_versions` with `dv.status = 'active'` AND version cutover MUST physically purge prior versions' chunks and FTS5 entries inside the same `BEGIN IMMEDIATE` transaction.
   - **No Enumeration**: Unauthorized access to another tenant's resource IDs MUST return `404 Not Found` (never `403 Forbidden`).
   - **No Secrets in Repo**: Never commit `.env`, API keys, or `data/`. Validate production secrets on startup.
   - **True Hard Delete**: Enable `PRAGMA secure_delete = ON`, encrypt uploaded files with per-document AES-256-GCM DEKs, abort in-flight ingestion jobs via `AbortController` before deletion, scrub historical citation excerpts, and shred files on disk.
   - **Untrusted Documents**: Wrap every retrieved chunk in per-request randomized XML nonce tags (`<doc_chunk_<nonce>>`), flag hidden micro-text and prompt-injection patterns at parse time, and strip external Markdown image links (`![...](http...)`) in both backend verification and React rendering.
4. **Verification Gate Before Calling Anything Done**:
   - `npm run typecheck` must pass with 0 errors across all 3 workspaces.
   - `npm test` must prove tenant isolation, real multi-page table PDF parsing, atomic versioning, abstention, prompt-injection forensics, and byte-level hard deletion.
   - `npm run eval` must report 100% pass across recall, isolation, supersession, abstention, and hard-delete cleanliness.

---

## 2. Core Prompts & Workflow Used

1. **Requirements-First Architecture Prompt**:
   > *"Map each of the six early-user quotes in the brief to concrete database, retrieval, parsing, security, and UI invariants—not just prompt instructions. Identify which advanced RAG & security techniques (Parent-Document expansion, MMR diversity, deterministic numeric faithfulness checking, nonce spotlighting, crypto-shredding) can be implemented deterministically in pure TypeScript + Node 24 without fragile native C++ builds."*
2. **Coordinate-Aware PDF Parser Prompt**:
   > *"Replace naive text flattening with a `pdfjs-dist` 2D bounding-box layout engine that clusters runs into visual rows, detects column anchors for GFM Markdown tables, strips repeating page headers/footers across >=50% of pages, stitches multi-page tables carrying forward column headers, and flags microscopic (<2.2pt) or off-page text as hidden prompt-injection forensics."*
3. **Adversarial Verification Prompt**:
   > *"Write an automated Vitest + Supertest suite using `pdf-lib` to generate real multi-page table PDFs and microscopic-text prompt-injection PDFs, plus a byte-level SQLite disk scan verifying zero residual canary bytes after hard deletion."*

---

## 3. Where the AI Was Wrong — And How We Caught It

### Real Catch #1: Two-Letter Stop Words in FTS5 Defeating the Pre-LLM Abstention Gate
- **What the AI generated**: In `apps/api/src/rag/retriever.ts`, the initial `buildSafeFtsQuery()` allowed tokens of `length >= 2` and had a `STOP_WORDS` set that omitted 2-letter English function words (`"in"`, `"is"`, `"of"`, `"on"`, `"to"`, `"at"`, `"by"`).
- **Why it broke**: When we ran the quantitative eval harness (`npm run eval`) with out-of-corpus questions like *"Who won the 1998 World Cup final **in** Paris?"* and *"What **is** the recommended torque specification for a Boeing 737 wing bolt?"*, the FTS5 query became `"won" OR "1998" OR ... OR "in" OR "paris"`. Because almost every business contract contains `"in"` and `"is"`, SQLite FTS5 returned `candidatesLexical > 0` for **every** unrelated question, causing the pre-LLM abstention gate `(weakDense && noLexical)` to fail completely (`0/2` abstention precision!).
- **How we caught it**: Running `npm run eval` immediately surfaced `[FAIL] Abstention Precision (0/2)`.
- **How we fixed it**: Expanded `STOP_WORDS` to cover all common 1–4 letter function words and changed the FTS5 tokenizer filter to require `t.length >= 3 || /\d/.test(t)` (preserving short numeric identifiers like `v2`, `30`, `Q4` while eliminating function-word false matches). Re-running `npm run eval` immediately jumped Abstention Precision from `0%` to `100%`.

### Real Catch #2: Express 5 `@types/express` Strict Parameter Typing
- **What the AI generated**: Route handlers in `apps/api/src/routes/documents.ts` and `chat.ts` passed `req.params.id` directly into `string`-typed service methods.
- **Why it broke**: `@types/express@5` types `req.params[key]` as `string | string[]`, which failed strict compilation (`TS2322`).
- **How we caught it**: Running `npm run typecheck` across all workspaces caught it before runtime; explicitly normalized route params with `String(req.params.id)`.

### Real Catch #3: Table Row vs. Header Selection Bias in Deterministic Mock Evaluation
- **What the AI generated**: The test-only `MockChatProvider` ranked candidate lines solely by raw query-word overlap count.
- **Why it broke**: For *"What is the Monthly Fee and SLA Uptime for the Enterprise tier?"*, the Markdown table header `| Tier | Monthly Fee | SLA Uptime | Support Window |` matched 4 query words whereas the actual answer row `| Enterprise | $4,500 | 99.99% | 24x7 Dedicated |` only matched 1 word (`Enterprise`), so the mock returned the header without the price.
- **How we caught it**: The real `pdf-lib` multi-page table PDF test in `tests/system.test.ts` asserted `expect(content).toContain('$4,500')` and failed immediately, prompting us to pair table headers with value-bearing data rows cleanly.

### Real Catch #4: Node.js `POST` SSE Premature Abort via `req.on('close')`
- **What the AI generated**: In `apps/api/src/routes/chat.ts`, the SSE streaming route attached `req.on('close', () => { if (!res.writableEnded) abortController.abort(); })` to cancel LLM calls on client disconnect.
- **Why it broke**: On Node 18–24 `POST` requests whose JSON body has already been consumed by `express.json()`, Node emits `'close'` on the incoming `req` stream as soon as the request body finishes reading—NOT when the client disconnects the response! As a result, `abortController.abort()` fired mid-retrieval, cancelling the Ollama embedding `fetch` and ending the SSE stream silently after `"Searching active documents..."`.
- **How we caught it**: Running a live full-stack HTTP SSE test against the running dev server (`POST /api/conversations/:id/messages?stream=1`) immediately exposed the truncated SSE stream, whereas our Supertest unit tests had used the non-streaming JSON mode.
- **How we fixed it**: Switched the disconnect listener from `req.on('close')` to `res.on('close')` (which fires only when the underlying response socket closes) and added an SSE streaming assertion to the test suite.

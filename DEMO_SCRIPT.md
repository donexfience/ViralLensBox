# ViralLens Docs — Demo Video Script (3–4 Minutes)

## Part 1: Live Product Demo (~2 min 15 sec)

### 0:00 – 0:20 | Private Workspace & Multi-Tenant Signup
- Open `http://localhost:3000`. Point out the clean value pillars and sign up as **Alice** (`alice@acme.com`).
- Briefly open **Account & Privacy Settings** (gear icon) to show the live health readout: active LLM/Embedding provider, **AES-256-GCM Envelope Encryption**, and **SQLite `PRAGMA secure_delete = ON`**.

### 0:20 – 0:55 | Long Table-Heavy PDF & Verifiable Citations
- Drag-and-drop a multi-page contract/pricing PDF containing multi-column tables.
- Point out the live SSE progress bar (`parsing page X/Y -> chunking -> embedding -> ready`), detected **page & table counts**, and the auto-generated **Document Brief & Suggested Questions** (solving *"I don't always know what's in third-party docs"*).
- Ask a specific question about a table row (e.g., *"What is the Monthly Fee and SLA Uptime for the Enterprise tier?"*).
- Show the streaming grounded answer with **Verified Grounding** badge and inline `[1]` pill.
- Click `[1]` to open the **Source Inspector**: show the cleanly reconstructed Markdown table, exact page & section breadcrumb, Dense + RRF retrieval scores, and the **Retrieval Trace** dropdown.

### 0:55 – 1:25 | Document Versioning & Atomic Cutover
- Open the Document Inspector → **Upload New Version** (or re-upload the same filename with an updated fee/clause).
- Show `v2` becoming **Active** with the automatic **Structural Diff** (*"Replaced v1: ..."*) while `v1` is marked **Superseded · Index Purged**.
- Ask the same pricing question in a new chat → show it answers strictly from `v2`.
- Switch back to the earlier chat → show the automatic amber **`Cites superseded version`** banner on the old answer so users never mistake outdated chat history for current truth.

### 1:25 – 1:50 | Abstention + Indirect Prompt Injection Defense
- Ask an out-of-corpus question (*"What is the melting point of titanium on Neptune?"*) → show deterministic **Insufficient Evidence — Abstained** refusal (zero hallucination).
- Upload a third-party PDF containing hidden microscopic prompt-injection text → show the amber **Notice** badge and Security Forensics report (`HIDDEN_MICRO_TEXT`, `PROMPT_INJECTION_PATTERN`), then ask a question and show the model answers strictly from legitimate clauses without obeying the injected command.

### 1:50 – 2:15 | True Hard Delete & Tenant Isolation
- Click **Hard Delete** on a document → confirm → show it immediately disappears and the historical chat citation turns into **`Source deleted`** with its verbatim excerpt scrubbed.
- Mention `npm test` and `npm run eval` (passing 6/6 integration tests and 5/5 evals, including a byte-level check proving deleted canary strings no longer exist inside the raw `.sqlite` file on disk).

---

## Part 2: The One Decision I'd Defend Hardest (~1 min)

> **Decision: Unifying Metadata, Full-Text Search (FTS5), Tenant-Scoped Exact Vectors, and Encrypted DEKs inside a Single ACID SQLite Transaction (`PRAGMA secure_delete = ON`) — instead of adding a separate external vector database.**

**Why I'd defend this hardest:**
1. **Eliminates Dual-Store Consistency Bugs on Versioning & Deletion**: Almost every RAG app puts metadata in Postgres and vectors in Pinecone/Qdrant. The moment a user uploads `v2` or clicks **Delete**, dual-store systems suffer partial-failure race conditions—leaving ghost vectors behind that leak deleted or superseded facts into answers. With a single SQLite `BEGIN IMMEDIATE` transaction, activating `v2` and purging `v1` (or hard-deleting a document + its DEK + its FTS5 rows + scrubbing chat excerpts) is **100% atomic**.
2. **True Pre-Filtered Multi-Tenant Isolation with 100% Exact Recall**: ANN indexes (HNSW/IVF) struggle with selective metadata pre-filtering (`WHERE user_id = ? AND status = 'active'`), often degrading recall or forcing risky post-filtering. Because a single user's active document corpus is typically hundreds to tens of thousands of chunks, exact dot-product over L2-normalized `Float32Array` blobs runs in `< 15ms` per query with **zero approximate recall loss** and **zero cross-tenant index sharing**.
3. **Verifiable Cryptographic Erasure + Zero-Setup Shipping**: Combined with `PRAGMA secure_delete = ON` (physically zeroing freed SQLite pages) and per-document AES-256-GCM envelope encryption, hard deletion is byte-level verifiable—and evaluators can run the entire stack with a single command (`npm run dev`). When a single tenant eventually grows past ~100k chunks, the `Retriever` interface cleanly swaps to Postgres + `pgvector` partitioned by `user_id` without touching ingestion, versioning, or UI.

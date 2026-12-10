import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type {
  DocumentDTO,
  DocumentVersionDTO,
  SecurityFlag,
  VersionDiffSummary,
  VersionStatus,
} from '@virallens/shared';
import type { AppDatabase } from '../db/database.js';
import type { AppConfig } from '../config/env.js';
import { float32ToBuffer, type AIProviders } from '../providers/index.js';
import {
  decryptBuffer,
  encryptBuffer,
  generateDocumentDek,
  secureShredDirectory,
  sha256Hex,
  unwrapDek,
  wrapDek,
} from '../security/crypto.js';
import { validateUploadedFile, type SupportedDocFormat } from '../ingestion/fileValidator.js';
import { parseDocumentBuffer } from '../ingestion/documentParser.js';
import { chunkParsedDocument } from '../ingestion/chunker.js';
import { computeVersionDiff } from '../ingestion/versionDiff.js';
import { generateDocumentBrief } from '../ingestion/documentBrief.js';

interface DocumentRow {
  id: string;
  user_id: string;
  canonical_name: string;
  display_name: string;
  wrapped_dek: string;
  current_version_id: string | null;
  created_at: string;
  updated_at: string;
}

interface VersionRow {
  id: string;
  document_id: string;
  user_id: string;
  version_number: number;
  file_name: string;
  mime_type: string;
  file_size: number;
  sha256_hash: string;
  storage_path: string;
  status: VersionStatus;
  progress_stage: string;
  progress_pct: number;
  page_count: number;
  table_count: number;
  chunk_count: number;
  summary: string | null;
  outline_json: string;
  suggested_questions_json: string;
  security_flags_json: string;
  diff_summary_json: string | null;
  error_message: string | null;
  embedding_model: string | null;
  embedding_dim: number | null;
  created_at: string;
  activated_at: string | null;
  superseded_at: string | null;
}

export interface UploadResult {
  document: DocumentDTO;
  version: DocumentVersionDTO;
  deduplicated: boolean;
  isNewVersion: boolean;
}

export interface DocumentProgressEvent {
  userId: string;
  documentId: string;
  versionId: string;
  status: VersionStatus;
  progressStage: string;
  progressPct: number;
  errorMessage?: string | null;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapVersionRow(row: VersionRow): DocumentVersionDTO {
  return {
    id: row.id,
    documentId: row.document_id,
    versionNumber: row.version_number,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSize: row.file_size,
    sha256Hash: row.sha256_hash,
    status: row.status,
    progressStage: row.progress_stage,
    progressPct: row.progress_pct,
    pageCount: row.page_count,
    tableCount: row.table_count,
    chunkCount: row.chunk_count,
    summary: row.summary,
    outline: safeParseJson<string[]>(row.outline_json, []),
    suggestedQuestions: safeParseJson<string[]>(row.suggested_questions_json, []),
    securityFlags: safeParseJson<SecurityFlag[]>(row.security_flags_json, []),
    diffSummary: safeParseJson<VersionDiffSummary | null>(row.diff_summary_json, null),
    errorMessage: row.error_message,
    embeddingModel: row.embedding_model,
    createdAt: row.created_at,
    activatedAt: row.activated_at,
    supersededAt: row.superseded_at,
  };
}

export class DocumentService {
  public readonly events = new EventEmitter();
  private readonly activeJobs = new Map<string, { controller: AbortController; promise: Promise<void> }>();
  private readonly deletedDocTombstones = new Set<string>();

  constructor(
    private readonly database: AppDatabase,
    private readonly config: AppConfig,
    private readonly providers: AIProviders,
  ) {
    this.events.setMaxListeners(100);
  }

  private emitProgress(event: DocumentProgressEvent): void {
    this.events.emit(`user:${event.userId}`, event);
  }

  private buildDocumentDTO(docRow: DocumentRow): DocumentDTO {
    const versions = this.database.db
      .prepare('SELECT * FROM document_versions WHERE document_id = ? AND user_id = ? ORDER BY version_number DESC')
      .all(docRow.id, docRow.user_id) as unknown as VersionRow[];

    const activeRow =
      versions.find((v) => v.id === docRow.current_version_id && v.status === 'active') ??
      versions.find((v) => v.status === 'active') ??
      null;
    const latestRow = versions[0] ?? null;

    const needsReindex = Boolean(
      activeRow &&
        activeRow.embedding_model &&
        (activeRow.embedding_model !== this.providers.embedding.model ||
          activeRow.embedding_dim !== this.providers.embedding.dimensions),
    );

    return {
      id: docRow.id,
      canonicalName: docRow.canonical_name,
      displayName: docRow.display_name,
      currentVersionId: docRow.current_version_id,
      activeVersion: activeRow ? mapVersionRow(activeRow) : null,
      latestVersion: latestRow ? mapVersionRow(latestRow) : null,
      versionCount: versions.length,
      needsReindex,
      createdAt: docRow.created_at,
      updatedAt: docRow.updated_at,
    };
  }

  public listDocuments(userId: string): DocumentDTO[] {
    const rows = this.database.db
      .prepare('SELECT * FROM documents WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId) as unknown as DocumentRow[];
    return rows.map((r) => this.buildDocumentDTO(r));
  }

  public getDocument(userId: string, documentId: string): { document: DocumentDTO; versions: DocumentVersionDTO[] } | null {
    const docRow = this.database.db
      .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as unknown as DocumentRow | undefined;
    if (!docRow) return null;

    const versions = this.database.db
      .prepare('SELECT * FROM document_versions WHERE document_id = ? AND user_id = ? ORDER BY version_number DESC')
      .all(documentId, userId) as unknown as VersionRow[];

    return {
      document: this.buildDocumentDTO(docRow),
      versions: versions.map(mapVersionRow),
    };
  }

  public async uploadDocument(params: {
    userId: string;
    buffer: Buffer;
    originalName: string;
    targetDocumentId?: string;
    forceReindex?: boolean;
    sync?: boolean;
  }): Promise<UploadResult> {
    const { userId, buffer, originalName, targetDocumentId, forceReindex, sync } = params;
    const validated = validateUploadedFile(buffer, originalName);
    const contentHash = sha256Hex(buffer);
    const now = new Date().toISOString();

    // Find existing document either by explicit targetDocumentId or canonical filename
    let existingDoc: DocumentRow | undefined;
    if (targetDocumentId) {
      existingDoc = this.database.db
        .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
        .get(targetDocumentId, userId) as unknown as DocumentRow | undefined;
      if (!existingDoc) {
        throw new Error('Target document not found');
      }
    } else {
      existingDoc = this.database.db
        .prepare('SELECT * FROM documents WHERE user_id = ? AND canonical_name = ?')
        .get(userId, validated.canonicalName) as unknown as DocumentRow | undefined;
    }

    // Deduplicate if identical SHA-256 is already active (unless forced)
    if (existingDoc && !forceReindex) {
      const activeVersion = this.database.db
        .prepare("SELECT * FROM document_versions WHERE document_id = ? AND status = 'active' LIMIT 1")
        .get(existingDoc.id) as unknown as VersionRow | undefined;
      if (activeVersion && activeVersion.sha256_hash === contentHash) {
        return {
          document: this.buildDocumentDTO(existingDoc),
          version: mapVersionRow(activeVersion),
          deduplicated: true,
          isNewVersion: false,
        };
      }
    }

    const isNewVersion = Boolean(existingDoc);
    const documentId = existingDoc ? existingDoc.id : crypto.randomUUID();
    const versionId = crypto.randomUUID();
    let dek: Buffer;
    let wrappedDek: string;

    if (existingDoc) {
      dek = unwrapDek(existingDoc.wrapped_dek, this.config.encryptionKey);
      wrappedDek = existingDoc.wrapped_dek;
    } else {
      dek = generateDocumentDek();
      wrappedDek = wrapDek(dek, this.config.encryptionKey);
    }

    // Encrypt raw file at rest with per-document AES-256-GCM DEK under UUID-only path
    const docUploadDir = path.join(this.config.uploadsDir, userId, documentId);
    await fs.mkdir(docUploadDir, { recursive: true });
    const storagePath = path.join(docUploadDir, `${versionId}.enc`);
    const encryptedPayload = encryptBuffer(buffer, dek);
    await fs.writeFile(storagePath, encryptedPayload);

    let nextVersionNumber = 1;
    this.database.transaction(() => {
      if (!existingDoc) {
        this.database.db
          .prepare(
            `INSERT INTO documents (id, user_id, canonical_name, display_name, wrapped_dek, current_version_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
          )
          .run(documentId, userId, validated.canonicalName, validated.sanitizedFileName, wrappedDek, now, now);
      } else {
        const maxRow = this.database.db
          .prepare('SELECT COALESCE(MAX(version_number), 0) as max_v FROM document_versions WHERE document_id = ?')
          .get(documentId) as { max_v: number };
        nextVersionNumber = maxRow.max_v + 1;
        this.database.db
          .prepare('UPDATE documents SET display_name = ?, updated_at = ? WHERE id = ?')
          .run(validated.sanitizedFileName, now, documentId);
      }

      this.database.db
        .prepare(
          `INSERT INTO document_versions (
            id, document_id, user_id, version_number, file_name, mime_type, file_size,
            sha256_hash, storage_path, status, progress_stage, progress_pct, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'queued', 5, ?)`,
        )
        .run(
          versionId,
          documentId,
          userId,
          nextVersionNumber,
          validated.sanitizedFileName,
          validated.mimeType,
          buffer.length,
          contentHash,
          storagePath,
          now,
        );
    });

    this.deletedDocTombstones.delete(documentId);

    const jobPromise = this.scheduleIngestion({
      userId,
      documentId,
      versionId,
      versionNumber: nextVersionNumber,
      fileName: validated.sanitizedFileName,
      format: validated.format,
      buffer,
    });

    if (sync) {
      await jobPromise;
    }

    const updatedDoc = this.database.db
      .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as unknown as DocumentRow;
    const updatedVersion = this.database.db
      .prepare('SELECT * FROM document_versions WHERE id = ? AND user_id = ?')
      .get(versionId, userId) as unknown as VersionRow;

    return {
      document: this.buildDocumentDTO(updatedDoc),
      version: mapVersionRow(updatedVersion),
      deduplicated: false,
      isNewVersion,
    };
  }

  /**
   * Re-indexes the current active version with the currently active embedding model.
   */
  public async reindexDocument(userId: string, documentId: string): Promise<DocumentDTO> {
    const docRow = this.database.db
      .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as unknown as DocumentRow | undefined;
    if (!docRow || !docRow.current_version_id) {
      throw new Error('Document not found');
    }
    const verRow = this.database.db
      .prepare('SELECT * FROM document_versions WHERE id = ? AND user_id = ?')
      .get(docRow.current_version_id, userId) as unknown as VersionRow | undefined;
    if (!verRow) {
      throw new Error('Active version not found');
    }

    const dek = unwrapDek(docRow.wrapped_dek, this.config.encryptionKey);
    const encData = await fs.readFile(verRow.storage_path);
    const plainBuffer = decryptBuffer(encData, dek);

    const result = await this.uploadDocument({
      userId,
      buffer: plainBuffer,
      originalName: verRow.file_name,
      targetDocumentId: documentId,
      forceReindex: true,
    });
    return result.document;
  }

  private scheduleIngestion(params: {
    userId: string;
    documentId: string;
    versionId: string;
    versionNumber: number;
    fileName: string;
    format: SupportedDocFormat;
    buffer: Buffer;
  }): Promise<void> {
    // Cancel any existing in-flight job for the same document
    const existing = this.activeJobs.get(params.documentId);
    if (existing) {
      existing.controller.abort();
    }

    const controller = new AbortController();
    const promise = this.runIngestionJob(params, controller.signal).finally(() => {
      const curr = this.activeJobs.get(params.documentId);
      if (curr?.controller === controller) {
        this.activeJobs.delete(params.documentId);
      }
    });

    this.activeJobs.set(params.documentId, { controller, promise });
    return promise;
  }

  private updateVersionProgress(
    userId: string,
    documentId: string,
    versionId: string,
    status: VersionStatus,
    stage: string,
    pct: number,
    errorMessage: string | null = null,
  ): void {
    if (this.deletedDocTombstones.has(documentId)) return;
    this.database.db
      .prepare(
        `UPDATE document_versions
         SET status = ?, progress_stage = ?, progress_pct = ?, error_message = ?
         WHERE id = ? AND user_id = ?`,
      )
      .run(status, stage, pct, errorMessage, versionId, userId);

    this.emitProgress({
      userId,
      documentId,
      versionId,
      status,
      progressStage: stage,
      progressPct: pct,
      errorMessage,
    });
  }

  private async runIngestionJob(
    params: {
      userId: string;
      documentId: string;
      versionId: string;
      versionNumber: number;
      fileName: string;
      format: SupportedDocFormat;
      buffer: Buffer;
    },
    signal: AbortSignal,
  ): Promise<void> {
    const { userId, documentId, versionId, versionNumber, fileName, format, buffer } = params;

    try {
      if (signal.aborted || this.deletedDocTombstones.has(documentId)) return;
      this.updateVersionProgress(userId, documentId, versionId, 'processing', 'parsing', 15);

      const parsed = await parseDocumentBuffer(
        buffer,
        format,
        (page, total) => {
          const pct = 15 + Math.round((page / Math.max(1, total)) * 25);
          this.updateVersionProgress(
            userId,
            documentId,
            versionId,
            'processing',
            `parsing page ${page}/${total}`,
            pct,
          );
        },
        signal,
      );

      if (signal.aborted || this.deletedDocTombstones.has(documentId)) return;
      this.updateVersionProgress(userId, documentId, versionId, 'processing', 'chunking', 45);

      const chunks = chunkParsedDocument(parsed, fileName, versionNumber);
      if (chunks.length === 0) {
        throw new Error(
          'No extractable text was found in this file. If this is a scanned PDF, please run OCR first.',
        );
      }

      if (signal.aborted || this.deletedDocTombstones.has(documentId)) return;
      this.updateVersionProgress(
        userId,
        documentId,
        versionId,
        'processing',
        `embedding ${chunks.length} chunks`,
        55,
      );

      // Embed in batches so progress updates smoothly for large PDFs
      const embeddings: Float32Array[] = [];
      const batchSize = 24;
      for (let i = 0; i < chunks.length; i += batchSize) {
        if (signal.aborted || this.deletedDocTombstones.has(documentId)) return;
        const batchTexts = chunks.slice(i, i + batchSize).map((c) => c.contextualText);
        const batchVecs = await this.providers.embedding.embed(batchTexts, signal);
        embeddings.push(...batchVecs);
        const pct = 55 + Math.round(((i + batchTexts.length) / chunks.length) * 30);
        this.updateVersionProgress(
          userId,
          documentId,
          versionId,
          'processing',
          `embedding ${Math.min(i + batchTexts.length, chunks.length)}/${chunks.length}`,
          pct,
        );
      }

      if (signal.aborted || this.deletedDocTombstones.has(documentId)) return;
      this.updateVersionProgress(userId, documentId, versionId, 'processing', 'summarizing', 88);

      const brief = await generateDocumentBrief(
        this.providers.chat,
        fileName,
        parsed.rawTextSample,
        parsed.pageCount,
        parsed.tableCount,
        parsed.outline,
        signal,
      );

      if (signal.aborted || this.deletedDocTombstones.has(documentId)) return;

      // Atomic Version Cutover Transaction:
      // 1. Verify document still exists (abort-race safety)
      // 2. Compute v(n-1) -> v(n) structural diff
      // 3. Purge all previous versions' chunks & FTS5 rows so stale data can NEVER be retrieved
      // 4. Mark previous active version as superseded
      // 5. Insert new chunks + FTS5 rows and activate new version
      const now = new Date().toISOString();
      this.database.transaction(() => {
        const docStillExists = this.database.db
          .prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?')
          .get(documentId, userId);
        if (!docStillExists || this.deletedDocTombstones.has(documentId)) {
          return;
        }

        const prevActive = this.database.db
          .prepare(
            "SELECT version_number, page_count, table_count, chunk_count, outline_json FROM document_versions WHERE document_id = ? AND status = 'active' ORDER BY version_number DESC LIMIT 1",
          )
          .get(documentId) as
          | {
              version_number: number;
              page_count: number;
              table_count: number;
              chunk_count: number;
              outline_json: string;
            }
          | undefined;

        const diffSummary = prevActive
          ? computeVersionDiff(
              {
                versionNumber: prevActive.version_number,
                pageCount: prevActive.page_count,
                tableCount: prevActive.table_count,
                chunkCount: prevActive.chunk_count,
                outline: safeParseJson<string[]>(prevActive.outline_json, []),
              },
              {
                versionNumber,
                pageCount: parsed.pageCount,
                tableCount: parsed.tableCount,
                chunkCount: chunks.length,
                outline: parsed.outline,
              },
            )
          : null;

        // Physically purge superseded versions from FTS5 and chunks table
        this.database.db
          .prepare(
            'DELETE FROM chunks_fts WHERE rowid IN (SELECT rowid FROM chunks WHERE document_id = ? AND version_id != ?)',
          )
          .run(documentId, versionId);
        this.database.db
          .prepare('DELETE FROM chunks WHERE document_id = ? AND version_id != ?')
          .run(documentId, versionId);

        this.database.db
          .prepare(
            `UPDATE document_versions
             SET status = 'superseded', superseded_at = ?
             WHERE document_id = ? AND id != ? AND status = 'active'`,
          )
          .run(now, documentId, versionId);

        const insertChunk = this.database.db.prepare(
          `INSERT INTO chunks (
            id, version_id, document_id, user_id, chunk_index, parent_section_id,
            content, contextual_text, page_start, page_end, section_heading,
            is_table, token_count, injection_risk, embedding, embedding_model, embedding_dim
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const insertFts = this.database.db.prepare(
          'INSERT INTO chunks_fts (rowid, contextual_text) VALUES (?, ?)',
        );

        const actualDim = embeddings[0]?.length ?? this.providers.embedding.dimensions;
        for (let i = 0; i < chunks.length; i++) {
          const chunk = chunks[i];
          const vecBuf = float32ToBuffer(embeddings[i]);
          const res = insertChunk.run(
            chunk.id,
            versionId,
            documentId,
            userId,
            chunk.chunkIndex,
            chunk.parentSectionId,
            chunk.content,
            chunk.contextualText,
            chunk.pageStart,
            chunk.pageEnd,
            chunk.sectionHeading,
            chunk.isTable ? 1 : 0,
            chunk.tokenCount,
            chunk.injectionRisk,
            vecBuf,
            this.providers.embedding.model,
            actualDim,
          );
          insertFts.run(Number(res.lastInsertRowid), chunk.contextualText);
        }

        this.database.db
          .prepare(
            `UPDATE document_versions
             SET status = 'active',
                 progress_stage = 'ready',
                 progress_pct = 100,
                 page_count = ?,
                 table_count = ?,
                 chunk_count = ?,
                 summary = ?,
                 outline_json = ?,
                 suggested_questions_json = ?,
                 security_flags_json = ?,
                 diff_summary_json = ?,
                 error_message = NULL,
                 embedding_model = ?,
                 embedding_dim = ?,
                 activated_at = ?
             WHERE id = ? AND user_id = ?`,
          )
          .run(
            parsed.pageCount,
            parsed.tableCount,
            chunks.length,
            brief.summary,
            JSON.stringify(parsed.outline),
            JSON.stringify(brief.suggestedQuestions),
            JSON.stringify(parsed.securityFlags),
            diffSummary ? JSON.stringify(diffSummary) : null,
            this.providers.embedding.model,
            actualDim,
            now,
            versionId,
            userId,
          );

        this.database.db
          .prepare('UPDATE documents SET current_version_id = ?, updated_at = ? WHERE id = ?')
          .run(versionId, now, documentId);
      });

      if (!this.deletedDocTombstones.has(documentId)) {
        this.emitProgress({
          userId,
          documentId,
          versionId,
          status: 'active',
          progressStage: 'ready',
          progressPct: 100,
        });
      }
    } catch (err: unknown) {
      if (signal.aborted || this.deletedDocTombstones.has(documentId)) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Document ingestion failed';
      this.updateVersionProgress(userId, documentId, versionId, 'failed', 'failed', 0, message);
    }
  }

  /**
   * True Hard Delete + Cryptographic Shredding + Abort-Safe Cascade Purge:
   * - Aborts any in-flight ingestion job
   * - Deletes FTS5 rows, chunks/embeddings, versions, and document row (destroying wrapped DEK with PRAGMA secure_delete = ON)
   * - Scrubs verbatim excerpts from historical chat citations
   * - Flushes WAL so zeroed pages are persisted to disk
   * - Overwrites & removes all encrypted files on disk
   */
  public async deleteDocument(userId: string, documentId: string): Promise<boolean> {
    const docRow = this.database.db
      .prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId);
    if (!docRow) return false;

    this.deletedDocTombstones.add(documentId);

    const running = this.activeJobs.get(documentId);
    if (running) {
      running.controller.abort();
      await running.promise.catch(() => {});
    }

    this.database.transaction(() => {
      this.database.db
        .prepare(
          'DELETE FROM chunks_fts WHERE rowid IN (SELECT rowid FROM chunks WHERE document_id = ? AND user_id = ?)',
        )
        .run(documentId, userId);

      this.database.db
        .prepare('DELETE FROM chunks WHERE document_id = ? AND user_id = ?')
        .run(documentId, userId);

      // Scrub deleted document excerpts from historical chat citations so zero text survives
      this.database.db
        .prepare(
          `UPDATE message_citations
           SET excerpt = '', source_deleted = 1, document_id = NULL, version_id = NULL
           WHERE document_id = ? AND user_id = ?`,
        )
        .run(documentId, userId);

      this.database.db
        .prepare('DELETE FROM document_versions WHERE document_id = ? AND user_id = ?')
        .run(documentId, userId);

      // Destroying the document row destroys wrapped_dek (zeroed on disk via PRAGMA secure_delete = ON)
      this.database.db
        .prepare('DELETE FROM documents WHERE id = ? AND user_id = ?')
        .run(documentId, userId);
    });

    this.database.flushSecureDeletes();

    const docDir = path.join(this.config.uploadsDir, userId, documentId);
    await secureShredDirectory(docDir);

    return true;
  }

  /**
   * Hard-deletes an entire user account and 100% of their documents, files, vectors, FTS entries, and chat history.
   */
  public async deleteUserAccount(userId: string): Promise<void> {
    const docRows = this.database.db
      .prepare('SELECT id FROM documents WHERE user_id = ?')
      .all(userId) as Array<{ id: string }>;

    for (const row of docRows) {
      this.deletedDocTombstones.add(row.id);
      const running = this.activeJobs.get(row.id);
      if (running) {
        running.controller.abort();
        await running.promise.catch(() => {});
      }
    }

    this.database.transaction(() => {
      this.database.db
        .prepare('DELETE FROM chunks_fts WHERE rowid IN (SELECT rowid FROM chunks WHERE user_id = ?)')
        .run(userId);
      this.database.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    });

    this.database.flushSecureDeletes();

    const userDir = path.join(this.config.uploadsDir, userId);
    await secureShredDirectory(userDir);
  }

  public async downloadVersionFile(
    userId: string,
    documentId: string,
    versionId?: string,
  ): Promise<{ buffer: Buffer; fileName: string; mimeType: string } | null> {
    const docRow = this.database.db
      .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as unknown as DocumentRow | undefined;
    if (!docRow) return null;

    const targetVersionId = versionId || docRow.current_version_id;
    if (!targetVersionId) return null;

    const verRow = this.database.db
      .prepare('SELECT * FROM document_versions WHERE id = ? AND document_id = ? AND user_id = ?')
      .get(targetVersionId, documentId, userId) as unknown as VersionRow | undefined;
    if (!verRow) return null;

    const dek = unwrapDek(docRow.wrapped_dek, this.config.encryptionKey);
    const encData = await fs.readFile(verRow.storage_path);
    const plainBuffer = decryptBuffer(encData, dek);

    return {
      buffer: plainBuffer,
      fileName: verRow.file_name,
      mimeType: verRow.mime_type,
    };
  }

  /**
   * Helper for tests to wait until a document's active ingestion job completes.
   */
  public async waitForDocument(documentId: string): Promise<void> {
    const job = this.activeJobs.get(documentId);
    if (job) {
      await job.promise;
    }
  }
}

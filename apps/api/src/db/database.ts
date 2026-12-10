import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class AppDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;
  public readonly secureDeleteEnabled: boolean;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.configurePragmas();
    this.migrate();

    const row = this.db.prepare('PRAGMA secure_delete').get() as { secure_delete: number } | undefined;
    this.secureDeleteEnabled = row?.secure_delete === 1;
  }

  private configurePragmas(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA synchronous = NORMAL;
      PRAGMA secure_delete = ON;
      PRAGMA busy_timeout = 5000;
    `);
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        canonical_name TEXT NOT NULL,
        display_name TEXT NOT NULL,
        wrapped_dek TEXT NOT NULL,
        current_version_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, canonical_name)
      );
      CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS document_versions (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        sha256_hash TEXT NOT NULL,
        storage_path TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('queued','processing','active','superseded','failed')),
        progress_stage TEXT NOT NULL DEFAULT 'queued',
        progress_pct INTEGER NOT NULL DEFAULT 0,
        page_count INTEGER NOT NULL DEFAULT 0,
        table_count INTEGER NOT NULL DEFAULT 0,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        summary TEXT,
        outline_json TEXT NOT NULL DEFAULT '[]',
        suggested_questions_json TEXT NOT NULL DEFAULT '[]',
        security_flags_json TEXT NOT NULL DEFAULT '[]',
        diff_summary_json TEXT,
        error_message TEXT,
        embedding_model TEXT,
        embedding_dim INTEGER,
        created_at TEXT NOT NULL,
        activated_at TEXT,
        superseded_at TEXT,
        UNIQUE(document_id, version_number)
      );
      CREATE INDEX IF NOT EXISTS idx_versions_user_status ON document_versions(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_versions_doc ON document_versions(document_id, version_number DESC);

      CREATE TABLE IF NOT EXISTS chunks (
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        version_id TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        chunk_index INTEGER NOT NULL,
        parent_section_id TEXT NOT NULL,
        content TEXT NOT NULL,
        contextual_text TEXT NOT NULL,
        page_start INTEGER NOT NULL,
        page_end INTEGER NOT NULL,
        section_heading TEXT,
        is_table INTEGER NOT NULL DEFAULT 0,
        token_count INTEGER NOT NULL DEFAULT 0,
        injection_risk TEXT NOT NULL DEFAULT 'none',
        embedding BLOB,
        embedding_model TEXT,
        embedding_dim INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_chunks_user_version ON chunks(user_id, version_id, chunk_index);
      CREATE INDEX IF NOT EXISTS idx_chunks_parent ON chunks(version_id, parent_section_id, chunk_index);

      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
        contextual_text,
        tokenize = 'porter unicode61'
      );

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        scope_document_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('user','assistant')),
        content TEXT NOT NULL,
        confidence TEXT,
        retrieval_stats_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS message_citations (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        citation_index INTEGER NOT NULL,
        document_id TEXT,
        version_id TEXT,
        document_name TEXT NOT NULL,
        version_number INTEGER NOT NULL,
        page_start INTEGER NOT NULL,
        page_end INTEGER NOT NULL,
        section_heading TEXT,
        is_table INTEGER NOT NULL DEFAULT 0,
        excerpt TEXT NOT NULL,
        score REAL NOT NULL,
        dense_score REAL,
        lexical_score REAL,
        source_deleted INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_citations_msg ON message_citations(message_id, citation_index ASC);
      CREATE INDEX IF NOT EXISTS idx_citations_doc ON message_citations(document_id);
    `);
  }

  public transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if connection already rolled back
      }
      throw err;
    }
  }

  /**
   * Forces WAL checkpoint + incremental cleanup so zeroed pages are flushed to the main DB file.
   */
  public flushSecureDeletes(): void {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Non-fatal if another reader holds WAL
    }
  }

  public close(): void {
    this.db.close();
  }
}

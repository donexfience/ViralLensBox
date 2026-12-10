import crypto from 'node:crypto';
import type {
  CitationDTO,
  ConversationDTO,
  GroundingConfidence,
  MessageDTO,
  RetrievalStatsDTO,
} from '@virallens/shared';
import type { AppDatabase } from '../db/database.js';
import type { AppConfig } from '../config/env.js';
import type { AIProviders } from '../providers/index.js';
import { executeRagTurn } from '../rag/pipeline.js';

interface ConversationRow {
  id: string;
  user_id: string;
  title: string;
  scope_document_ids_json: string;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  confidence: GroundingConfidence | null;
  retrieval_stats_json: string | null;
  created_at: string;
}

interface CitationRow {
  id: string;
  message_id: string;
  citation_index: number;
  document_id: string | null;
  version_id: string | null;
  document_name: string;
  version_number: number;
  page_start: number;
  page_end: number;
  section_heading: string | null;
  is_table: number;
  excerpt: string;
  score: number;
  dense_score: number | null;
  lexical_score: number | null;
  source_deleted: number;
  version_status: string | null;
  current_version_number: number | null;
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class ChatService {
  constructor(
    private readonly database: AppDatabase,
    private readonly config: AppConfig,
    private readonly providers: AIProviders,
  ) {}

  private mapConversation(row: ConversationRow): ConversationDTO {
    return {
      id: row.id,
      title: row.title,
      scopeDocumentIds: safeJson<string[]>(row.scope_document_ids_json, []),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public listConversations(userId: string): ConversationDTO[] {
    const rows = this.database.db
      .prepare('SELECT * FROM conversations WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId) as unknown as ConversationRow[];
    return rows.map((r) => this.mapConversation(r));
  }

  public createConversation(
    userId: string,
    title?: string,
    scopeDocumentIds: string[] = [],
  ): ConversationDTO {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const safeTitle = (title?.trim() || 'New Chat').slice(0, 140);

    // Filter scopeDocumentIds to ONLY documents actually owned by userId
    const validScope = this.filterOwnedDocumentIds(userId, scopeDocumentIds);

    this.database.db
      .prepare(
        `INSERT INTO conversations (id, user_id, title, scope_document_ids_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, userId, safeTitle, JSON.stringify(validScope), now, now);

    return {
      id,
      title: safeTitle,
      scopeDocumentIds: validScope,
      createdAt: now,
      updatedAt: now,
    };
  }

  public updateConversationScope(
    userId: string,
    conversationId: string,
    scopeDocumentIds: string[],
    title?: string,
  ): ConversationDTO | null {
    const existing = this.database.db
      .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
      .get(conversationId, userId) as unknown as ConversationRow | undefined;
    if (!existing) return null;

    const validScope = this.filterOwnedDocumentIds(userId, scopeDocumentIds);
    const nextTitle = title?.trim() ? title.trim().slice(0, 140) : existing.title;
    const now = new Date().toISOString();

    this.database.db
      .prepare(
        'UPDATE conversations SET title = ?, scope_document_ids_json = ?, updated_at = ? WHERE id = ? AND user_id = ?',
      )
      .run(nextTitle, JSON.stringify(validScope), now, conversationId, userId);

    return {
      id: conversationId,
      title: nextTitle,
      scopeDocumentIds: validScope,
      createdAt: existing.created_at,
      updatedAt: now,
    };
  }

  public deleteConversation(userId: string, conversationId: string): boolean {
    const res = this.database.db
      .prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?')
      .run(conversationId, userId);
    return Number(res.changes) > 0;
  }

  public getConversationMessages(userId: string, conversationId: string): MessageDTO[] | null {
    const conv = this.database.db
      .prepare('SELECT id FROM conversations WHERE id = ? AND user_id = ?')
      .get(conversationId, userId);
    if (!conv) return null;

    const msgRows = this.database.db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC')
      .all(conversationId, userId) as unknown as MessageRow[];

    if (msgRows.length === 0) return [];

    // Join citations with current version status so superseded citations automatically warn the user
    const citRows = this.database.db
      .prepare(
        `SELECT mc.*,
                dv.status AS version_status,
                cur_dv.version_number AS current_version_number
         FROM message_citations mc
         JOIN messages m ON m.id = mc.message_id
         LEFT JOIN document_versions dv ON dv.id = mc.version_id
         LEFT JOIN documents d ON d.id = mc.document_id
         LEFT JOIN document_versions cur_dv ON cur_dv.id = d.current_version_id
         WHERE m.conversation_id = ? AND mc.user_id = ?
         ORDER BY mc.citation_index ASC`,
      )
      .all(conversationId, userId) as unknown as CitationRow[];

    const citationsByMsg = new Map<string, CitationDTO[]>();
    for (const c of citRows) {
      const list = citationsByMsg.get(c.message_id) ?? [];
      const sourceDeleted = c.source_deleted === 1 || (!c.document_id && c.excerpt === '');
      const isSuperseded =
        !sourceDeleted &&
        (c.version_status === 'superseded' ||
          (c.current_version_number !== null && c.current_version_number > c.version_number));

      list.push({
        id: c.id,
        citationIndex: c.citation_index,
        documentId: c.document_id,
        versionId: c.version_id,
        documentName: c.document_name,
        versionNumber: c.version_number,
        pageStart: c.page_start,
        pageEnd: c.page_end,
        sectionHeading: c.section_heading,
        isTable: c.is_table === 1,
        excerpt: sourceDeleted ? '' : c.excerpt,
        score: c.score,
        denseScore: c.dense_score,
        lexicalScore: c.lexical_score,
        sourceDeleted,
        isSuperseded,
        currentVersionNumber: c.current_version_number,
      });
      citationsByMsg.set(c.message_id, list);
    }

    return msgRows.map((m) => ({
      id: m.id,
      conversationId: m.conversation_id,
      role: m.role,
      content: m.content,
      confidence: m.confidence,
      citations: citationsByMsg.get(m.id) ?? [],
      retrievalStats: safeJson<RetrievalStatsDTO | null>(m.retrieval_stats_json, null),
      createdAt: m.created_at,
    }));
  }

  public async sendMessage(params: {
    userId: string;
    conversationId: string;
    content: string;
    scopeDocumentIds?: string[];
    onStatus?: (stage: string) => void;
    onToken?: (delta: string) => void;
    onReplace?: (content: string) => void;
    signal?: AbortSignal;
  }): Promise<MessageDTO | null> {
    const { userId, conversationId, content, scopeDocumentIds, onStatus, onToken, onReplace, signal } =
      params;

    const conv = this.database.db
      .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
      .get(conversationId, userId) as unknown as ConversationRow | undefined;
    if (!conv) return null;

    const effectiveScope =
      scopeDocumentIds !== undefined
        ? this.filterOwnedDocumentIds(userId, scopeDocumentIds)
        : safeJson<string[]>(conv.scope_document_ids_json, []);

    // Load recent conversation history BEFORE inserting the new user message
    const historyRows = this.database.db
      .prepare(
        'SELECT role, content FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 6',
      )
      .all(conversationId, userId) as Array<{ role: 'user' | 'assistant'; content: string }>;
    const recentHistory = historyRows.reverse();

    const userMsgId = crypto.randomUUID();
    const userNow = new Date().toISOString();

    // Auto-title new conversations from the first user prompt
    const shouldAutoTitle = conv.title === 'New Chat' && recentHistory.length === 0;
    const autoTitle = shouldAutoTitle ? content.trim().slice(0, 72) : conv.title;

    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO messages (id, conversation_id, user_id, role, content, created_at)
           VALUES (?, ?, ?, 'user', ?, ?)`,
        )
        .run(userMsgId, conversationId, userId, content, userNow);

      this.database.db
        .prepare(
          'UPDATE conversations SET title = ?, scope_document_ids_json = ?, updated_at = ? WHERE id = ?',
        )
        .run(autoTitle, JSON.stringify(effectiveScope), userNow, conversationId);
    });

    const ragResult = await executeRagTurn({
      database: this.database,
      config: this.config,
      providers: this.providers,
      userId,
      question: content,
      scopeDocumentIds: effectiveScope,
      recentHistory,
      onStatus,
      onToken,
      onReplace,
      signal,
    });

    const assistantMsgId = crypto.randomUUID();
    const assistantNow = new Date().toISOString();
    const savedCitations: CitationDTO[] = [];

    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO messages (id, conversation_id, user_id, role, content, confidence, retrieval_stats_json, created_at)
           VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?)`,
        )
        .run(
          assistantMsgId,
          conversationId,
          userId,
          ragResult.content,
          ragResult.confidence,
          JSON.stringify(ragResult.retrievalStats),
          assistantNow,
        );

      const insertCit = this.database.db.prepare(
        `INSERT INTO message_citations (
          id, message_id, user_id, citation_index, document_id, version_id,
          document_name, version_number, page_start, page_end, section_heading,
          is_table, excerpt, score, dense_score, lexical_score, source_deleted
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      );

      for (const cit of ragResult.citations) {
        const citId = crypto.randomUUID();
        insertCit.run(
          citId,
          assistantMsgId,
          userId,
          cit.citationIndex,
          cit.documentId,
          cit.versionId,
          cit.documentName,
          cit.versionNumber,
          cit.pageStart,
          cit.pageEnd,
          cit.sectionHeading,
          cit.isTable ? 1 : 0,
          cit.excerpt,
          cit.score,
          cit.denseScore,
          cit.lexicalScore,
        );
        savedCitations.push({
          id: citId,
          ...cit,
          sourceDeleted: false,
          isSuperseded: false,
          currentVersionNumber: cit.versionNumber,
        });
      }

      this.database.db
        .prepare('UPDATE conversations SET updated_at = ? WHERE id = ?')
        .run(assistantNow, conversationId);
    });

    return {
      id: assistantMsgId,
      conversationId,
      role: 'assistant',
      content: ragResult.content,
      confidence: ragResult.confidence,
      citations: savedCitations,
      retrievalStats: ragResult.retrievalStats,
      createdAt: assistantNow,
    };
  }

  private filterOwnedDocumentIds(userId: string, candidateIds: string[]): string[] {
    if (!candidateIds || candidateIds.length === 0) return [];
    const unique = Array.from(new Set(candidateIds));
    const placeholders = unique.map(() => '?').join(', ');
    const rows = this.database.db
      .prepare(`SELECT id FROM documents WHERE user_id = ? AND id IN (${placeholders})`)
      .all(userId, ...unique) as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }
}

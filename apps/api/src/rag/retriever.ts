import type { AppDatabase } from '../db/database.js';
import type { AppConfig } from '../config/env.js';
import { bufferToFloat32, dotProduct, type EmbeddingProvider } from '../providers/index.js';

export interface RetrievedChunk {
  chunkId: string;
  rowid: number;
  documentId: string;
  versionId: string;
  documentName: string;
  versionNumber: number;
  chunkIndex: number;
  parentSectionId: string;
  pageStart: number;
  pageEnd: number;
  sectionHeading: string | null;
  isTable: boolean;
  content: string;
  expandedContent: string;
  injectionRisk: 'none' | 'low' | 'high';
  denseScore: number;
  lexicalScore: number;
  rrfScore: number;
}

export interface RetrievalOutput {
  chunks: RetrievedChunk[];
  candidatesDense: number;
  candidatesLexical: number;
  expandedSiblings: number;
  topCosineScore: number;
  hasActiveDocuments: boolean;
}

interface ActiveChunkRow {
  rowid: number;
  id: string;
  version_id: string;
  document_id: string;
  document_name: string;
  version_number: number;
  chunk_index: number;
  parent_section_id: string;
  content: string;
  page_start: number;
  page_end: number;
  section_heading: string | null;
  is_table: number;
  injection_risk: 'none' | 'low' | 'high';
  embedding: Uint8Array | null;
  embedding_dim: number | null;
}

const STOP_WORDS = new Set([
  'a', 'an', 'am', 'as', 'at', 'be', 'by', 'do', 'go', 'he', 'if', 'in', 'is', 'it',
  'me', 'my', 'no', 'of', 'ok', 'on', 'or', 'so', 'to', 'up', 'us', 'we',
  'all', 'and', 'any', 'are', 'but', 'can', 'did', 'for', 'get', 'had', 'has', 'her',
  'him', 'his', 'how', 'its', 'let', 'may', 'new', 'not', 'now', 'one', 'our', 'out',
  'own', 'per', 'say', 'see', 'she', 'the', 'too', 'two', 'use', 'was', 'way', 'who',
  'why', 'yes', 'yet', 'you',
  'with', 'that', 'this', 'from', 'were', 'have', 'what', 'which', 'when', 'where',
  'will', 'shall', 'does', 'into', 'about', 'tell', 'give', 'show', 'list', 'please',
  'could', 'would', 'should', 'your', 'their', 'there', 'these', 'those', 'been',
  'being', 'than', 'then', 'them', 'they', 'some', 'such', 'more', 'most', 'very',
  'much', 'also', 'just', 'only', 'over', 'under', 'after', 'before', 'between',
]);

/**
 * Safely tokenizes user query for SQLite FTS5 MATCH without allowing operator injection.
 * Keeps tokens >= 3 chars (or any token containing digits like "v2" or "30") and strips stop words.
 */
export function buildSafeFtsQuery(rawQuery: string): string | null {
  const tokens = rawQuery
    .toLowerCase()
    .replace(/[^a-z0-9\s.-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((t) => (t.length >= 3 || /\d/.test(t)) && !STOP_WORDS.has(t))
    .slice(0, 14);

  if (tokens.length === 0) return null;
  // Quote every token so FTS5 never interprets words like "not", "or", "near", or dots as syntax
  return tokens.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
}

export async function retrieveHybridChunks(params: {
  database: AppDatabase;
  config: AppConfig;
  embeddingProvider: EmbeddingProvider;
  userId: string;
  query: string;
  scopeDocumentIds?: string[];
  signal?: AbortSignal;
}): Promise<RetrievalOutput> {
  const { database, config, embeddingProvider, userId, query, scopeDocumentIds, signal } = params;

  const hasScope = Array.isArray(scopeDocumentIds) && scopeDocumentIds.length > 0;
  const scopePlaceholders = hasScope ? scopeDocumentIds!.map(() => '?').join(', ') : '';
  const scopeClause = hasScope ? ` AND c.document_id IN (${scopePlaceholders})` : '';
  const baseArgs: (string | number)[] = hasScope ? [userId, ...scopeDocumentIds!] : [userId];

  // STRICT TENANT + ACTIVE-VERSION PRE-FILTERING (never global search + post-filter!)
  const activeRows = database.db
    .prepare(
      `SELECT c.rowid, c.id, c.version_id, c.document_id, d.display_name AS document_name,
              dv.version_number, c.chunk_index, c.parent_section_id, c.content,
              c.page_start, c.page_end, c.section_heading, c.is_table, c.injection_risk,
              c.embedding, c.embedding_dim
       FROM chunks c
       JOIN document_versions dv ON dv.id = c.version_id
       JOIN documents d ON d.id = c.document_id
       WHERE c.user_id = ? AND dv.user_id = ? AND dv.status = 'active'${scopeClause}`,
    )
    .all(userId, ...baseArgs) as unknown as ActiveChunkRow[];

  if (activeRows.length === 0) {
    return {
      chunks: [],
      candidatesDense: 0,
      candidatesLexical: 0,
      expandedSiblings: 0,
      topCosineScore: 0,
      hasActiveDocuments: false,
    };
  }

  // 1. Dense Semantic Search (Exact Cosine Similarity over L2-normalized vectors)
  const [queryVec] = await embeddingProvider.embed([query], signal);
  const vectorByRowId = new Map<number, Float32Array>();
  const denseScored: Array<{ row: ActiveChunkRow; score: number }> = [];

  for (const row of activeRows) {
    if (!row.embedding || row.embedding_dim !== queryVec.length) continue;
    const vec = bufferToFloat32(row.embedding);
    vectorByRowId.set(row.rowid, vec);
    const sim = dotProduct(queryVec, vec);
    denseScored.push({ row, score: sim });
  }
  denseScored.sort((a, b) => b.score - a.score);
  const topDense = denseScored.slice(0, 30);
  const topCosineScore = topDense[0]?.score ?? 0;

  // 2. Sparse Lexical Search (SQLite FTS5 BM25, tenant + active-version pre-filtered)
  const ftsQuery = buildSafeFtsQuery(query);
  const lexicalByRowId = new Map<number, { rank: number; score: number }>();

  if (ftsQuery) {
    try {
      const ftsRows = database.db
        .prepare(
          `SELECT c.rowid, bm25(chunks_fts) AS bm25_raw
           FROM chunks_fts
           JOIN chunks c ON c.rowid = chunks_fts.rowid
           JOIN document_versions dv ON dv.id = c.version_id
           WHERE chunks_fts MATCH ?
             AND c.user_id = ?
             AND dv.user_id = ?
             AND dv.status = 'active'${scopeClause}
           ORDER BY bm25_raw ASC
           LIMIT 30`,
        )
        .all(ftsQuery, userId, ...baseArgs) as Array<{ rowid: number; bm25_raw: number }>;

      ftsRows.forEach((r, idx) => {
        // SQLite bm25() returns negative scores (more negative = stronger match)
        lexicalByRowId.set(r.rowid, {
          rank: idx + 1,
          score: Math.abs(r.bm25_raw),
        });
      });
    } catch {
      // Fall back gracefully to dense-only if an unusual query string triggers FTS syntax error
    }
  }

  // 3. Reciprocal Rank Fusion (RRF, k = 60)
  const RRF_K = 60;
  const rowById = new Map<number, ActiveChunkRow>();
  for (const r of activeRows) rowById.set(r.rowid, r);

  const denseRankMap = new Map<number, { rank: number; score: number }>();
  topDense.forEach((d, idx) => {
    denseRankMap.set(d.row.rowid, { rank: idx + 1, score: d.score });
  });

  const candidateIds = new Set<number>([...denseRankMap.keys(), ...lexicalByRowId.keys()]);
  const fused: Array<{
    row: ActiveChunkRow;
    denseScore: number;
    lexicalScore: number;
    rrfScore: number;
  }> = [];

  for (const rowid of candidateIds) {
    const row = rowById.get(rowid);
    if (!row) continue;
    const dInfo = denseRankMap.get(rowid);
    const lInfo = lexicalByRowId.get(rowid);

    const dContrib = dInfo ? 1 / (RRF_K + dInfo.rank) : 0;
    const lContrib = lInfo ? 1 / (RRF_K + lInfo.rank) : 0;
    // Slight boost if both dense AND lexical agree on the same chunk
    const agreementBoost = dInfo && lInfo ? 0.004 : 0;

    fused.push({
      row,
      denseScore: dInfo?.score ?? 0,
      lexicalScore: lInfo?.score ?? 0,
      rrfScore: dContrib + lContrib + agreementBoost,
    });
  }

  fused.sort((a, b) => b.rrfScore - a.rrfScore);

  // 4. Maximal Marginal Relevance (MMR) Diversity Reranking
  const targetK = Math.min(config.ragTopK, fused.length);
  const lambda = config.ragMmrLambda;
  const maxRrf = fused[0]?.rrfScore || 1;
  const pool = fused.slice(0, Math.min(24, fused.length));
  const selected: typeof fused = [];
  const chosenSet = new Set<number>();

  while (selected.length < targetK && chosenSet.size < pool.length) {
    let bestIdx = -1;
    let bestMmr = -Infinity;

    for (let i = 0; i < pool.length; i++) {
      if (chosenSet.has(i)) continue;
      const cand = pool[i];
      const normRel = cand.rrfScore / maxRrf;
      const candVec = vectorByRowId.get(cand.row.rowid);

      let maxSimToSelected = 0;
      if (candVec && selected.length > 0) {
        for (const s of selected) {
          const sVec = vectorByRowId.get(s.row.rowid);
          if (sVec) {
            const sim = dotProduct(candVec, sVec);
            if (sim > maxSimToSelected) maxSimToSelected = sim;
          }
        }
      }

      const mmrScore = lambda * normRel - (1 - lambda) * maxSimToSelected;
      if (mmrScore > bestMmr) {
        bestMmr = mmrScore;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;
    chosenSet.add(bestIdx);
    selected.push(pool[bestIdx]);
  }

  // 5. Parent-Document ("Small-to-Big") Neighbor Window Expansion
  // Expand top 3 non-table chunks with adjacent sibling chunk from same parent_section_id
  const selectedChunkIds = new Set(selected.map((s) => s.row.id));
  let expandedSiblings = 0;

  const siblingQuery = database.db.prepare(
    `SELECT id, chunk_index, content
     FROM chunks
     WHERE user_id = ? AND version_id = ? AND parent_section_id = ?
       AND chunk_index IN (?, ?)
     ORDER BY chunk_index ASC`,
  );

  const chunks: RetrievedChunk[] = selected.map((item, idx) => {
    let expandedContent = item.row.content;

    if (idx < 3 && item.row.is_table === 0) {
      const siblings = siblingQuery.all(
        userId,
        item.row.version_id,
        item.row.parent_section_id,
        item.row.chunk_index - 1,
        item.row.chunk_index + 1,
      ) as Array<{ id: string; chunk_index: number; content: string }>;

      const before: string[] = [];
      const after: string[] = [];
      for (const sib of siblings) {
        if (selectedChunkIds.has(sib.id)) continue;
        if (sib.content.length > 900) continue;
        if (sib.chunk_index < item.row.chunk_index) {
          before.push(sib.content);
          expandedSiblings++;
        } else {
          after.push(sib.content);
          expandedSiblings++;
        }
      }
      if (before.length > 0 || after.length > 0) {
        expandedContent = [...before, item.row.content, ...after].join('\n\n');
      }
    }

    return {
      chunkId: item.row.id,
      rowid: item.row.rowid,
      documentId: item.row.document_id,
      versionId: item.row.version_id,
      documentName: item.row.document_name,
      versionNumber: item.row.version_number,
      chunkIndex: item.row.chunk_index,
      parentSectionId: item.row.parent_section_id,
      pageStart: item.row.page_start,
      pageEnd: item.row.page_end,
      sectionHeading: item.row.section_heading,
      isTable: item.row.is_table === 1,
      content: item.row.content,
      expandedContent,
      injectionRisk: item.row.injection_risk,
      denseScore: item.denseScore,
      lexicalScore: item.lexicalScore,
      rrfScore: item.rrfScore,
    };
  });

  return {
    chunks,
    candidatesDense: topDense.length,
    candidatesLexical: lexicalByRowId.size,
    expandedSiblings,
    topCosineScore,
    hasActiveDocuments: true,
  };
}

import crypto from 'node:crypto';
import type { ParsedDocument } from './pdfParser.js';
import { classifyChunkInjectionRisk } from './injectionScanner.js';

export interface DocumentChunkDraft {
  id: string;
  chunkIndex: number;
  parentSectionId: string;
  content: string;
  contextualText: string;
  pageStart: number;
  pageEnd: number;
  sectionHeading: string | null;
  isTable: boolean;
  tokenCount: number;
  injectionRisk: 'none' | 'low' | 'high';
}

const TARGET_PROSE_TOKENS = 320;
const OVERLAP_PROSE_TOKENS = 50;
const MAX_TABLE_TOKENS = 820;

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function buildContextualPrefix(
  documentName: string,
  versionNumber: number,
  pageStart: number,
  pageEnd: number,
  sectionHeading: string | null,
): string {
  const pageLabel = pageStart === pageEnd ? `Page ${pageStart}` : `Pages ${pageStart}-${pageEnd}`;
  const sectionPart = sectionHeading ? ` | Section: ${sectionHeading}` : '';
  return `[Document: ${documentName} | Version: v${versionNumber} | ${pageLabel}${sectionPart}]`;
}

function splitLongProse(text: string, maxTokens: number, overlapTokens: number): string[] {
  if (estimateTokens(text) <= maxTokens) return [text];

  // Split by sentence boundaries first
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z0-9"([])/).filter((s) => s.trim().length > 0);
  const chunks: string[] = [];
  let current: string[] = [];
  let currentTokens = 0;

  for (const sentence of sentences) {
    const sTokens = estimateTokens(sentence);
    if (sTokens > maxTokens) {
      // Hard word-level fallback for extraordinarily long sentences
      if (current.length > 0) {
        chunks.push(current.join(' ').trim());
        current = [];
        currentTokens = 0;
      }
      const words = sentence.split(/\s+/);
      let piece: string[] = [];
      for (const w of words) {
        piece.push(w);
        if (estimateTokens(piece.join(' ')) >= maxTokens) {
          chunks.push(piece.join(' ').trim());
          piece = piece.slice(-Math.max(8, Math.floor(overlapTokens / 2)));
        }
      }
      if (piece.length > 0) {
        current = [piece.join(' ').trim()];
        currentTokens = estimateTokens(current[0]);
      }
      continue;
    }

    if (currentTokens + sTokens > maxTokens && current.length > 0) {
      chunks.push(current.join(' ').trim());
      // Keep trailing overlap sentences
      const overlap: string[] = [];
      let ovTokens = 0;
      for (let i = current.length - 1; i >= 0; i--) {
        const t = estimateTokens(current[i]);
        if (ovTokens + t > overlapTokens) break;
        overlap.unshift(current[i]);
        ovTokens += t;
      }
      current = [...overlap, sentence];
      currentTokens = ovTokens + sTokens;
    } else {
      current.push(sentence);
      currentTokens += sTokens;
    }
  }

  if (current.length > 0) {
    chunks.push(current.join(' ').trim());
  }

  return chunks;
}

/**
 * Splits large Markdown tables strictly on row boundaries, repeating the header + separator
 * at the top of every chunk and carrying 1-row overlap for continuity.
 */
function splitMarkdownTable(markdownTable: string, maxTokens: number): string[] {
  if (estimateTokens(markdownTable) <= maxTokens) return [markdownTable];

  const lines = markdownTable.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length <= 3) return [markdownTable];

  const headerLine = lines[0];
  const sepLine = lines[1];
  const dataRows = lines.slice(2);
  const headerTokens = estimateTokens(`${headerLine}\n${sepLine}`);

  const results: string[] = [];
  let bucket: string[] = [];
  let bucketTokens = headerTokens;

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowTokens = estimateTokens(row);
    if (bucket.length > 0 && bucketTokens + rowTokens > maxTokens) {
      results.push([headerLine, sepLine, ...bucket].join('\n'));
      // Carry last row as 1-row overlap if it fits comfortably
      const prevRow = bucket[bucket.length - 1];
      bucket = estimateTokens(prevRow) < maxTokens * 0.3 ? [prevRow, row] : [row];
      bucketTokens = headerTokens + bucket.reduce((acc, r) => acc + estimateTokens(r), 0);
    } else {
      bucket.push(row);
      bucketTokens += rowTokens;
    }
  }

  if (bucket.length > 0) {
    results.push([headerLine, sepLine, ...bucket].join('\n'));
  }

  return results;
}

/**
 * Structure- and Table-Aware Hierarchical Chunker:
 * - Preserves heading breadcrumbs & assigns parentSectionId for Parent-Document expansion
 * - Keeps tables atomic or splits strictly on row boundaries with repeated headers
 * - Injects Contextual Retrieval metadata prefixes before embedding/FTS indexing
 */
export function chunkParsedDocument(
  parsed: ParsedDocument,
  documentName: string,
  versionNumber: number,
): DocumentChunkDraft[] {
  const drafts: DocumentChunkDraft[] = [];
  const headingStack: Array<{ level: number; text: string }> = [];
  let parentSectionId = crypto.randomUUID();

  let proseBuffer: string[] = [];
  let prosePageStart = 1;
  let prosePageEnd = 1;

  const currentBreadcrumb = (): string | null => {
    if (headingStack.length === 0) return null;
    return headingStack.map((h) => h.text).join(' > ').slice(0, 180);
  };

  const emitChunk = (content: string, pageStart: number, pageEnd: number, isTable: boolean) => {
    const trimmed = content.trim();
    if (!trimmed) return;
    const sectionHeading = currentBreadcrumb();
    const prefix = buildContextualPrefix(documentName, versionNumber, pageStart, pageEnd, sectionHeading);
    const contextualText = `${prefix}\n\n${trimmed}`;

    drafts.push({
      id: crypto.randomUUID(),
      chunkIndex: drafts.length,
      parentSectionId,
      content: trimmed,
      contextualText,
      pageStart,
      pageEnd,
      sectionHeading,
      isTable,
      tokenCount: estimateTokens(trimmed),
      injectionRisk: classifyChunkInjectionRisk(trimmed),
    });
  };

  const flushProse = () => {
    if (proseBuffer.length === 0) return;
    const combined = proseBuffer.join('\n\n');
    const pieces = splitLongProse(combined, TARGET_PROSE_TOKENS, OVERLAP_PROSE_TOKENS);
    for (const piece of pieces) {
      emitChunk(piece, prosePageStart, prosePageEnd, false);
    }
    proseBuffer = [];
  };

  for (const block of parsed.blocks) {
    if (block.type === 'heading') {
      flushProse();
      const level = block.headingLevel ?? 2;
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, text: block.text.trim() });
      parentSectionId = crypto.randomUUID();
      continue;
    }

    if (block.type === 'table') {
      flushProse();
      const tableChunks = splitMarkdownTable(block.text, MAX_TABLE_TOKENS);
      for (const tc of tableChunks) {
        emitChunk(tc, block.pageStart, block.pageEnd, true);
      }
      continue;
    }

    // Paragraph block
    if (proseBuffer.length === 0) {
      prosePageStart = block.pageStart;
      prosePageEnd = block.pageEnd;
    } else {
      prosePageEnd = Math.max(prosePageEnd, block.pageEnd);
    }
    proseBuffer.push(block.text);

    if (estimateTokens(proseBuffer.join('\n\n')) >= TARGET_PROSE_TOKENS) {
      flushProse();
    }
  }

  flushProse();
  return drafts;
}

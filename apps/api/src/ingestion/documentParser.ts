import mammoth from 'mammoth';
import type { SupportedDocFormat } from './fileValidator.js';
import { parsePdfBuffer, type ParsedBlock, type ParsedDocument } from './pdfParser.js';
import { deduplicateSecurityFlags, scanTextForInjections } from './injectionScanner.js';

export type { ParsedBlock, ParsedDocument };

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function stripHtmlTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function htmlTableToMarkdown(tableHtml: string): { markdown: string; headers: string[] } {
  const rowMatches = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  const rows: string[][] = [];
  for (const rm of rowMatches) {
    const cellMatches = [...rm[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)];
    const cells = cellMatches.map((cm) => stripHtmlTags(cm[1]).replace(/\|/g, '\\|'));
    if (cells.length > 0) rows.push(cells);
  }
  if (rows.length === 0) return { markdown: '', headers: [] };

  const colCount = Math.max(...rows.map((r) => r.length));
  const padded = rows.map((r) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push('');
    return copy;
  });
  const headers = padded[0];
  const sep = headers.map(() => '---');
  const lines = [
    `| ${headers.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...padded.slice(1).map((r) => `| ${r.join(' | ')} |`),
  ];
  return { markdown: lines.join('\n'), headers };
}

async function parseDocxBuffer(buffer: Buffer): Promise<ParsedDocument> {
  const result = await mammoth.convertToHtml({ buffer });
  const html = result.value || '';

  const blocks: ParsedBlock[] = [];
  const outline: string[] = [];
  let tableCount = 0;

  // Tokenize top-level headings, tables, paragraphs, and lists in document order
  const tokenRegex = /<(h[1-6]|table|p|ul|ol)[^>]*>[\s\S]*?<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const raw = match[0];

    if (tag.startsWith('h')) {
      const text = stripHtmlTags(raw);
      if (text) {
        blocks.push({
          type: 'heading',
          text,
          pageStart: 1,
          pageEnd: 1,
          headingLevel: Number(tag[1]) || 2,
        });
        if (outline.length < 40) outline.push(text);
      }
    } else if (tag === 'table') {
      const { markdown, headers } = htmlTableToMarkdown(raw);
      if (markdown) {
        tableCount++;
        blocks.push({
          type: 'table',
          text: markdown,
          pageStart: 1,
          pageEnd: 1,
          tableHeaders: headers,
        });
      }
    } else if (tag === 'ul' || tag === 'ol') {
      const items = [...raw.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)]
        .map((m) => `- ${stripHtmlTags(m[1])}`)
        .filter((s) => s.length > 2);
      if (items.length > 0) {
        blocks.push({
          type: 'paragraph',
          text: items.join('\n'),
          pageStart: 1,
          pageEnd: 1,
        });
      }
    } else {
      const text = stripHtmlTags(raw);
      if (text) {
        blocks.push({
          type: 'paragraph',
          text,
          pageStart: 1,
          pageEnd: 1,
        });
      }
    }
  }

  const fullText = blocks.map((b) => b.text).join('\n\n');
  const securityFlags = deduplicateSecurityFlags(scanTextForInjections(fullText, 1));
  const estPages = Math.max(1, Math.ceil(fullText.length / 2600));

  return {
    blocks,
    pageCount: estPages,
    tableCount,
    outline,
    securityFlags,
    rawTextSample: fullText.slice(0, 4000),
  };
}

function parseCsvRows(csvText: string): string[][] {
  const delimiter = csvText.includes('\t') && !csvText.includes(',') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function parseCsvBuffer(buffer: Buffer): ParsedDocument {
  const text = buffer.toString('utf8');
  const rows = parseCsvRows(text);
  const blocks: ParsedBlock[] = [];
  let tableCount = 0;

  if (rows.length > 0) {
    const colCount = Math.max(...rows.map((r) => r.length));
    const normalized = rows.map((r) => {
      const out = r.map((c) => c.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim());
      while (out.length < colCount) out.push('');
      return out;
    });
    const headers = normalized[0];
    const sep = headers.map(() => '---');
    const md = [
      `| ${headers.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...normalized.slice(1).map((r) => `| ${r.join(' | ')} |`),
    ].join('\n');
    tableCount = 1;
    blocks.push({
      type: 'table',
      text: md,
      pageStart: 1,
      pageEnd: 1,
      tableHeaders: headers,
    });
  }

  return {
    blocks,
    pageCount: 1,
    tableCount,
    outline: ['Data Table'],
    securityFlags: deduplicateSecurityFlags(scanTextForInjections(text, 1)),
    rawTextSample: text.slice(0, 4000),
  };
}

function parseMarkdownOrTextBuffer(buffer: Buffer): ParsedDocument {
  const text = buffer.toString('utf8').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const blocks: ParsedBlock[] = [];
  const outline: string[] = [];
  let tableCount = 0;

  let i = 0;
  let para: string[] = [];

  const flushPara = () => {
    const joined = para.join('\n').trim();
    if (joined) {
      blocks.push({ type: 'paragraph', text: joined, pageStart: 1, pageEnd: 1 });
    }
    para = [];
  };

  while (i < lines.length) {
    const line = lines[i];

    // Markdown heading
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      flushPara();
      const headingText = headingMatch[2].trim();
      blocks.push({
        type: 'heading',
        text: headingText,
        pageStart: 1,
        pageEnd: 1,
        headingLevel: headingMatch[1].length,
      });
      if (outline.length < 40) outline.push(headingText);
      i++;
      continue;
    }

    // Markdown table block
    if (
      line.trim().startsWith('|') &&
      i + 1 < lines.length &&
      /^\s*\|[\s:-]+\|/.test(lines[i + 1])
    ) {
      flushPara();
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i++;
      }
      const headers = tableLines[0]
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean);
      tableCount++;
      blocks.push({
        type: 'table',
        text: tableLines.join('\n'),
        pageStart: 1,
        pageEnd: 1,
        tableHeaders: headers,
      });
      continue;
    }

    if (line.trim() === '') {
      flushPara();
    } else {
      para.push(line);
    }
    i++;
  }
  flushPara();

  const estPages = Math.max(1, Math.ceil(text.length / 2800));
  return {
    blocks,
    pageCount: estPages,
    tableCount,
    outline,
    securityFlags: deduplicateSecurityFlags(scanTextForInjections(text, 1)),
    rawTextSample: text.slice(0, 4000),
  };
}

export async function parseDocumentBuffer(
  buffer: Buffer,
  format: SupportedDocFormat,
  onProgress?: (page: number, totalPages: number) => void,
  signal?: AbortSignal,
): Promise<ParsedDocument> {
  switch (format) {
    case 'pdf':
      return parsePdfBuffer(buffer, onProgress, signal);
    case 'docx':
      return parseDocxBuffer(buffer);
    case 'csv':
      return parseCsvBuffer(buffer);
    case 'md':
    case 'txt':
      return parseMarkdownOrTextBuffer(buffer);
  }
}

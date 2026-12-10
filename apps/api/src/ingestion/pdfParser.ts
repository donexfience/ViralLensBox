import type { SecurityFlag } from '@virallens/shared';
import { deduplicateSecurityFlags, scanTextForInjections } from './injectionScanner.js';

export interface ParsedBlock {
  type: 'heading' | 'paragraph' | 'table';
  text: string;
  pageStart: number;
  pageEnd: number;
  headingLevel?: number;
  tableHeaders?: string[];
}

export interface ParsedDocument {
  blocks: ParsedBlock[];
  pageCount: number;
  tableCount: number;
  outline: string[];
  securityFlags: SecurityFlag[];
  rawTextSample: string;
}

interface TextRun {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontName: string;
}

interface VisualCell {
  text: string;
  xStart: number;
  xEnd: number;
}

interface VisualRow {
  y: number;
  height: number;
  fontName: string;
  cells: VisualCell[];
  fullText: string;
}

function median(values: number[]): number {
  if (values.length === 0) return 11;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function normalizeHeaderFooterLine(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\bpage\s+\d+(\s+of\s+\d+)?\b/gi, 'page #')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ');
}

function escapeMdCell(cell: string): string {
  return cell.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function buildMarkdownTable(rows: string[][]): { markdown: string; headers: string[] } {
  if (rows.length === 0) return { markdown: '', headers: [] };
  const colCount = Math.max(...rows.map((r) => r.length));
  const padded = rows.map((r) => {
    const out = r.map(escapeMdCell);
    while (out.length < colCount) out.push('');
    return out;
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

function looksLikeHeading(text: string, height: number, medianHeight: number, fontName: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 140) return false;
  if (trimmed.endsWith('.') && trimmed.length > 60) return false;

  const isLarge = height >= medianHeight * 1.18;
  const isBold = /bold|black|heavy|semibold|demi/i.test(fontName);
  const isNumberedSection =
    /^(ARTICLE|SECTION|CHAPTER|SCHEDULE|EXHIBIT|APPENDIX)\s+[IVX0-9A-Z]+/i.test(trimmed) ||
    /^\d+(\.\d+){0,3}\.?\s+[A-Z][A-Za-z0-9\s,&/-]{2,}$/.test(trimmed);

  return isLarge || (isBold && trimmed.length <= 90) || (isNumberedSection && trimmed.length <= 100);
}

/**
 * Clusters consecutive multi-cell rows into aligned column buckets and emits a Markdown table.
 */
function alignTableRows(tableRows: VisualRow[], medianHeight: number): { markdown: string; headers: string[] } {
  // Collect all cell xStart positions to discover column anchors
  const xStarts: number[] = [];
  for (const r of tableRows) {
    for (const c of r.cells) {
      xStarts.push(c.xStart);
    }
  }
  xStarts.sort((a, b) => a - b);

  const colTolerance = Math.max(16, medianHeight * 1.8);
  const colAnchors: number[] = [];
  for (const x of xStarts) {
    const last = colAnchors[colAnchors.length - 1];
    if (last === undefined || x - last > colTolerance) {
      colAnchors.push(x);
    } else {
      // Running blend of cluster anchor
      colAnchors[colAnchors.length - 1] = last * 0.7 + x * 0.3;
    }
  }

  const grid: string[][] = [];
  for (const row of tableRows) {
    const slots = new Array<string>(colAnchors.length).fill('');
    for (const cell of row.cells) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let i = 0; i < colAnchors.length; i++) {
        const d = Math.abs(cell.xStart - colAnchors[i]);
        if (d < bestDist) {
          bestDist = d;
          bestCol = i;
        }
      }
      slots[bestCol] = slots[bestCol] ? `${slots[bestCol]} ${cell.text}` : cell.text;
    }
    grid.push(slots);
  }

  // Prune completely empty columns
  const nonEmptyCols: number[] = [];
  for (let c = 0; c < colAnchors.length; c++) {
    if (grid.some((r) => r[c].trim().length > 0)) {
      nonEmptyCols.push(c);
    }
  }

  const compactGrid = grid.map((r) => nonEmptyCols.map((c) => r[c]));
  return buildMarkdownTable(compactGrid);
}

/**
 * Coordinate-aware PDF parser using pdfjs-dist:
 * - Detects hidden microscopic / off-page text (prompt-injection forensics)
 * - Strips repeating page headers/footers
 * - Reconstructs 2D aligned tables as GFM Markdown
 * - Stitches multi-page tables carrying forward column headers
 * - Detects scanned/image-only PDFs with near-zero extractable text
 */
export async function parsePdfBuffer(
  buffer: Buffer,
  onProgress?: (page: number, totalPages: number) => void,
  signal?: AbortSignal,
): Promise<ParsedDocument> {
  // Dynamically import pdfjs legacy Node build
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const securityFlags: SecurityFlag[] = [];
  const pageVisualRows: VisualRow[][] = [];
  const allHeights: number[] = [];
  let totalExtractedChars = 0;

  try {
    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      if (signal?.aborted) {
        throw new Error('Ingestion aborted');
      }
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.0 });
      const textContent = await page.getTextContent();

      const runs: TextRun[] = [];
      for (const rawItem of textContent.items) {
        if (!('str' in rawItem) || typeof rawItem.str !== 'string') continue;
        const text = rawItem.str;
        if (!text.trim()) continue;

        const tx = rawItem.transform; // [scaleX, skewY, skewX, scaleY, x, y]
        const x = tx[4];
        const y = tx[5];
        const height = Math.abs(rawItem.height || tx[3] || tx[0] || 10);
        const width = Math.abs(rawItem.width || text.length * height * 0.5);
        const fontName = rawItem.fontName || '';

        // Forensics: microscopic text (< 2.2pt)
        if (height > 0 && height < 2.2 && text.trim().length >= 4) {
          securityFlags.push({
            code: 'HIDDEN_MICRO_TEXT',
            severity: 'high',
            message: `Microscopic hidden text (${height.toFixed(1)}pt) detected on page ${pageNum}.`,
            page: pageNum,
            sample: text.trim().slice(0, 100),
          });
        }

        // Forensics: off-page text outside visible viewport
        if (x < -25 || x > viewport.width + 25 || y < -25 || y > viewport.height + 25) {
          securityFlags.push({
            code: 'OFF_PAGE_TEXT',
            severity: 'high',
            message: `Off-page hidden text detected outside page ${pageNum} boundaries.`,
            page: pageNum,
            sample: text.trim().slice(0, 100),
          });
        }

        allHeights.push(height);
        totalExtractedChars += text.trim().length;
        runs.push({ str: text, x, y, width, height, fontName });
      }

      // Sort top-to-bottom (higher PDF Y first), then left-to-right (lower X first)
      runs.sort((a, b) => {
        const yDiff = b.y - a.y;
        if (Math.abs(yDiff) > Math.max(2.5, Math.min(a.height, b.height) * 0.45)) {
          return yDiff;
        }
        return a.x - b.x;
      });

      // Cluster into visual rows
      const rows: VisualRow[] = [];
      for (const run of runs) {
        const yTol = Math.max(2.5, run.height * 0.45);
        const existing = rows.find((r) => Math.abs(r.y - run.y) <= yTol);
        if (!existing) {
          rows.push({
            y: run.y,
            height: run.height,
            fontName: run.fontName,
            cells: [{ text: run.str.trim(), xStart: run.x, xEnd: run.x + run.width }],
            fullText: run.str.trim(),
          });
        } else {
          // Decide whether this run continues the previous cell or starts a new column cell
          const sortedCells = existing.cells;
          const prev = sortedCells[sortedCells.length - 1];
          const gap = run.x - prev.xEnd;
          const colGapThreshold = Math.max(12, run.height * 1.45);

          if (gap > colGapThreshold) {
            sortedCells.push({ text: run.str.trim(), xStart: run.x, xEnd: run.x + run.width });
          } else {
            const joiner = gap > run.height * 0.12 && !prev.text.endsWith('-') ? ' ' : '';
            prev.text = `${prev.text}${joiner}${run.str.trim()}`;
            prev.xEnd = Math.max(prev.xEnd, run.x + run.width);
          }
          existing.height = Math.max(existing.height, run.height);
        }
      }

      for (const row of rows) {
        row.cells.sort((a, b) => a.xStart - b.xStart);
        row.fullText = row.cells.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim();
      }

      pageVisualRows.push(rows);
      onProgress?.(pageNum, pageCount);
    }
  } finally {
    await pdf.destroy().catch(() => {});
  }

  // Scanned PDF detection
  if (pageCount > 0 && totalExtractedChars / pageCount < 30) {
    securityFlags.push({
      code: 'SCANNED_LOW_TEXT',
      severity: 'medium',
      message: `Very little selectable text detected (${totalExtractedChars} chars across ${pageCount} pages). This PDF may be scanned/image-only and require OCR before indexing.`,
    });
  }

  // Detect repeating headers/footers across pages (for >= 3 pages)
  const repeatedBoilerplate = new Set<string>();
  if (pageCount >= 3) {
    const counts = new Map<string, number>();
    for (const rows of pageVisualRows) {
      const candidates = [rows[0], rows[rows.length - 1]].filter(Boolean);
      const seenOnPage = new Set<string>();
      for (const row of candidates) {
        const norm = normalizeHeaderFooterLine(row.fullText);
        if (norm.length >= 3 && norm.length <= 120 && !seenOnPage.has(norm)) {
          seenOnPage.add(norm);
          counts.set(norm, (counts.get(norm) ?? 0) + 1);
        }
      }
    }
    for (const [norm, count] of counts.entries()) {
      if (count >= Math.ceil(pageCount * 0.5)) {
        repeatedBoilerplate.add(norm);
      }
    }
  }

  const medianHeight = median(allHeights);
  const blocks: ParsedBlock[] = [];
  const outline: string[] = [];
  let tableCount = 0;

  for (let pIdx = 0; pIdx < pageVisualRows.length; pIdx++) {
    const pageNum = pIdx + 1;
    const rawRows = pageVisualRows[pIdx];
    const rows = rawRows.filter((row, idx) => {
      if ((idx === 0 || idx === rawRows.length - 1) && repeatedBoilerplate.has(normalizeHeaderFooterLine(row.fullText))) {
        return false;
      }
      return row.fullText.length > 0;
    });

    // Scan full page text for prompt injection patterns
    const pageText = rows.map((r) => r.fullText).join('\n');
    securityFlags.push(...scanTextForInjections(pageText, pageNum));

    let i = 0;
    let paragraphLines: string[] = [];

    const flushParagraph = () => {
      if (paragraphLines.length > 0) {
        blocks.push({
          type: 'paragraph',
          text: paragraphLines.join(' ').replace(/\s+/g, ' ').trim(),
          pageStart: pageNum,
          pageEnd: pageNum,
        });
        paragraphLines = [];
      }
    };

    while (i < rows.length) {
      // Detect multi-column table region: >= 2 consecutive rows with >= 2 visual cells
      if (rows[i].cells.length >= 2 && i + 1 < rows.length && rows[i + 1].cells.length >= 2) {
        flushParagraph();
        const tableRows: VisualRow[] = [];
        while (i < rows.length && rows[i].cells.length >= 2) {
          tableRows.push(rows[i]);
          i++;
        }

        const { markdown, headers } = alignTableRows(tableRows, medianHeight);
        if (markdown) {
          // Check multi-page table continuity with previous block
          const prevBlock = blocks[blocks.length - 1];
          if (
            prevBlock &&
            prevBlock.type === 'table' &&
            prevBlock.pageEnd === pageNum - 1 &&
            prevBlock.tableHeaders &&
            prevBlock.tableHeaders.length === headers.length
          ) {
            // Stitch rows onto previous table block if headers differ (continuation without repeated header)
            const mdLines = markdown.split('\n');
            const sameHeader =
              prevBlock.tableHeaders.map((h) => h.toLowerCase()).join('|') ===
              headers.map((h) => h.toLowerCase()).join('|');
            const dataLines = sameHeader ? mdLines.slice(2) : [mdLines[0], ...mdLines.slice(2)];
            prevBlock.text = `${prevBlock.text}\n${dataLines.join('\n')}`;
            prevBlock.pageEnd = pageNum;
          } else {
            tableCount++;
            blocks.push({
              type: 'table',
              text: markdown,
              pageStart: pageNum,
              pageEnd: pageNum,
              tableHeaders: headers,
            });
          }
        }
        continue;
      }

      const row = rows[i];
      if (looksLikeHeading(row.fullText, row.height, medianHeight, row.fontName)) {
        flushParagraph();
        const level = row.height >= medianHeight * 1.4 ? 1 : 2;
        blocks.push({
          type: 'heading',
          text: row.fullText,
          pageStart: pageNum,
          pageEnd: pageNum,
          headingLevel: level,
        });
        if (outline.length < 40) {
          outline.push(row.fullText);
        }
        i++;
        continue;
      }

      // Paragraph continuation vs break (vertical gap)
      if (paragraphLines.length > 0 && i > 0) {
        const verticalGap = Math.abs(rows[i - 1].y - row.y);
        if (verticalGap > medianHeight * 1.9) {
          flushParagraph();
        }
      }
      paragraphLines.push(row.fullText);
      i++;
    }
    flushParagraph();
  }

  const rawTextSample = blocks
    .slice(0, 15)
    .map((b) => b.text)
    .join('\n\n')
    .slice(0, 4000);

  return {
    blocks,
    pageCount,
    tableCount,
    outline,
    securityFlags: deduplicateSecurityFlags(securityFlags),
    rawTextSample,
  };
}

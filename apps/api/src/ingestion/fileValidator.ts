import path from 'node:path';

export type SupportedDocFormat = 'pdf' | 'docx' | 'csv' | 'md' | 'txt';

export interface ValidatedFile {
  format: SupportedDocFormat;
  mimeType: string;
  sanitizedFileName: string;
  canonicalName: string;
}

const MIME_BY_FORMAT: Record<SupportedDocFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  csv: 'text/csv',
  md: 'text/markdown',
  txt: 'text/plain',
};

export function sanitizeFileName(rawName: string): string {
  const base = path.basename(rawName || 'untitled.txt');
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 180) || 'untitled.txt';
}

export function normalizeCanonicalName(fileName: string): string {
  return sanitizeFileName(fileName).toLowerCase();
}

function isLikelyUtf8Text(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  let nonPrintable = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) return false; // NUL byte -> binary
    if (b < 9 || (b > 13 && b < 32)) {
      nonPrintable++;
    }
  }
  return sample.length === 0 || nonPrintable / sample.length < 0.05;
}

/**
 * Validates file type using magic bytes rather than trusting client-supplied MIME headers.
 */
export function validateUploadedFile(buffer: Buffer, originalName: string): ValidatedFile {
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded file is empty');
  }

  const sanitizedFileName = sanitizeFileName(originalName);
  const ext = path.extname(sanitizedFileName).toLowerCase();

  // Check PDF magic bytes: "%PDF-"
  const isPdfMagic =
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d;

  if (isPdfMagic) {
    return {
      format: 'pdf',
      mimeType: MIME_BY_FORMAT.pdf,
      sanitizedFileName,
      canonicalName: normalizeCanonicalName(sanitizedFileName),
    };
  }

  // Check ZIP/OOXML magic bytes for DOCX: "PK\x03\x04" + "word/" marker
  const isZipMagic =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;

  if (isZipMagic && (ext === '.docx' || buffer.includes(Buffer.from('word/')))) {
    return {
      format: 'docx',
      mimeType: MIME_BY_FORMAT.docx,
      sanitizedFileName,
      canonicalName: normalizeCanonicalName(sanitizedFileName),
    };
  }

  // Text-based formats (.csv, .md, .txt)
  if (['.csv', '.tsv', '.md', '.markdown', '.txt'].includes(ext)) {
    if (!isLikelyUtf8Text(buffer)) {
      throw new Error(`File "${sanitizedFileName}" appears to be binary and does not match its ${ext} extension`);
    }
    const format: SupportedDocFormat =
      ext === '.csv' || ext === '.tsv'
        ? 'csv'
        : ext === '.md' || ext === '.markdown'
          ? 'md'
          : 'txt';
    return {
      format,
      mimeType: MIME_BY_FORMAT[format],
      sanitizedFileName,
      canonicalName: normalizeCanonicalName(sanitizedFileName),
    };
  }

  // Fallback for plain text without extension if valid UTF-8
  if (!ext && isLikelyUtf8Text(buffer)) {
    return {
      format: 'txt',
      mimeType: MIME_BY_FORMAT.txt,
      sanitizedFileName: `${sanitizedFileName}.txt`,
      canonicalName: normalizeCanonicalName(`${sanitizedFileName}.txt`),
    };
  }

  throw new Error(
    `Unsupported or mismatched file type for "${sanitizedFileName}". Supported formats: PDF, DOCX, CSV, Markdown, and plain text.`,
  );
}

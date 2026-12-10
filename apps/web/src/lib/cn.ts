import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { SecurityFlag } from '@virallens/shared';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatFriendlyDate(iso: string): string {
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function friendlySafetyCopy(flag: SecurityFlag): { title: string; detail: string } {
  switch (flag.code) {
    case 'HIDDEN_MICRO_TEXT':
      return {
        title: 'Tiny hidden text spotted',
        detail: `We found unusually tiny text${flag.page ? ` on page ${flag.page}` : ''}. We keep it isolated so it can’t affect your answers.`,
      };
    case 'OFF_PAGE_TEXT':
      return {
        title: 'Hidden off-page text spotted',
        detail: `Text was placed outside the visible page area${flag.page ? ` on page ${flag.page}` : ''}. It is safely isolated from instructions.`,
      };
    case 'PROMPT_INJECTION_PATTERN':
      return {
        title: 'Unusual instruction-like wording',
        detail: `This file contains command-style text${flag.page ? ` on page ${flag.page}` : ''}. ViralLens treats all file text as passive content only.`,
      };
    case 'MARKDOWN_EXFIL_LINK':
      return {
        title: 'External tracking link blocked',
        detail: 'An embedded external image link was detected and automatically blocked for your privacy.',
      };
    case 'SCANNED_LOW_TEXT':
      return {
        title: 'Looks like a scanned file',
        detail: 'Very little selectable text was found. Scanned image-only PDFs may need text recognition before searching.',
      };
  }
}

export function friendlyMatchStrength(score: number | null): string {
  if (score === null) return 'Relevant match';
  if (score >= 0.65) return 'Strong match';
  if (score >= 0.42) return 'Good match';
  return 'Related passage';
}

import type { VersionDiffSummary } from '@virallens/shared';

export interface VersionStatsSnapshot {
  versionNumber: number;
  pageCount: number;
  tableCount: number;
  chunkCount: number;
  outline: string[];
}

export function computeVersionDiff(
  prev: VersionStatsSnapshot,
  next: VersionStatsSnapshot,
): VersionDiffSummary {
  const prevSet = new Set(prev.outline.map((s) => s.trim().toLowerCase()));
  const nextSet = new Set(next.outline.map((s) => s.trim().toLowerCase()));

  const sectionsAdded = next.outline
    .filter((s) => !prevSet.has(s.trim().toLowerCase()))
    .slice(0, 8);
  const sectionsRemoved = prev.outline
    .filter((s) => !nextSet.has(s.trim().toLowerCase()))
    .slice(0, 8);

  const pageDelta = next.pageCount - prev.pageCount;
  const tableDelta = next.tableCount - prev.tableCount;
  const chunkDelta = next.chunkCount - prev.chunkCount;

  const parts: string[] = [];
  if (pageDelta !== 0) {
    parts.push(`${pageDelta > 0 ? '+' : ''}${pageDelta} page${Math.abs(pageDelta) === 1 ? '' : 's'}`);
  }
  if (tableDelta !== 0) {
    parts.push(`${tableDelta > 0 ? '+' : ''}${tableDelta} table${Math.abs(tableDelta) === 1 ? '' : 's'}`);
  }
  if (sectionsAdded.length > 0) {
    parts.push(`${sectionsAdded.length} new section${sectionsAdded.length === 1 ? '' : 's'}`);
  }
  if (sectionsRemoved.length > 0) {
    parts.push(`${sectionsRemoved.length} removed section${sectionsRemoved.length === 1 ? '' : 's'}`);
  }
  if (parts.length === 0) {
    parts.push(
      chunkDelta !== 0
        ? `Content updated (${chunkDelta > 0 ? '+' : ''}${chunkDelta} chunks)`
        : 'Content updated with same structure',
    );
  }

  return {
    previousVersionNumber: prev.versionNumber,
    pageDelta,
    tableDelta,
    chunkDelta,
    sectionsAdded,
    sectionsRemoved,
    summary: `Replaced v${prev.versionNumber}: ${parts.join(', ')}.`,
  };
}

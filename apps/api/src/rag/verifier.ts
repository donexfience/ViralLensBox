import type { FaithfulnessWarning, GroundingConfidence } from '@virallens/shared';
import type { RetrievedChunk } from './retriever.js';

export interface VerificationResult {
  sanitizedContent: string;
  usedCitationIndices: number[];
  confidence: GroundingConfidence;
  faithfulnessWarnings: FaithfulnessWarning[];
  isAbstention: boolean;
}

const ABSTENTION_PATTERNS = [
  /cannot find (enough|sufficient) (information|evidence)/i,
  /do not (have enough|contain) (that |enough |sufficient )?(information|evidence)/i,
  /not (mentioned|stated|found|contained|covered) in (your|the) (active )?(documents?|excerpts?)/i,
  /not in the (active )?(documents?|document excerpts?|provided excerpts?)/i,
  /insufficient evidence in your (active )?documents/i,
  /i couldn't find (any |sufficient )?information/i,
  /no relevant information (was )?found/i,
  /(documents?|excerpts?) do not (cover|contain|mention|provide|include)/i,
];

/**
 * Strips external Markdown image links that could be used for prompt-injection data exfiltration.
 */
export function stripExfiltrationMarkdown(text: string): string {
  return text.replace(/!\[([^\]]*)\]\((https?:\/\/[^)]+)\)/gi, '[External image blocked: $1]');
}

function normalizeLiteral(val: string): string {
  return val.toLowerCase().replace(/,/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Extracts high-stakes numeric/monetary/percentage/duration literals from a sentence
 * so we can deterministically verify they appear in the cited source chunk(s).
 */
function extractHighStakesTokens(sentence: string): string[] {
  const tokens: string[] = [];
  const patterns = [
    /(?:USD|EUR|GBP|\$|€|£)\s?\d[\d,]*(?:\.\d+)?(?:\s?[kmbKMB])?/g,
    /\b\d+(?:\.\d+)?%/g,
    /\b\d+\s+(?:days?|business\s+days?|months?|years?|weeks?|hours?)\b/gi,
    /\b(?:section|clause|article)\s+\d+(?:\.\d+)*\b/gi,
  ];

  for (const pat of patterns) {
    const matches = sentence.match(pat);
    if (matches) {
      for (const m of matches) {
        tokens.push(m.trim());
      }
    }
  }
  return Array.from(new Set(tokens));
}

/**
 * Post-generation Citation Verifier & Deterministic Numeric/Entity Faithfulness Auditor:
 * 1. Strips external image exfiltration markdown
 * 2. Removes out-of-range hallucinated citation indices like [99]
 * 3. Cross-checks high-stakes numbers/currencies/percentages/durations in cited sentences
 *    against the actual cited chunk text
 * 4. Computes overall GroundingConfidence
 */
export function verifyGeneratedAnswer(
  rawAnswer: string,
  chunks: RetrievedChunk[],
  topCosineScore: number,
): VerificationResult {
  let content = stripExfiltrationMarkdown(rawAnswer).trim();
  const maxIdx = chunks.length;

  // Replace invalid out-of-range citations [N] where N < 1 or N > maxIdx
  const validIndices = new Set<number>();
  content = content.replace(/\[(\d+)\]/g, (full, numStr) => {
    const n = Number(numStr);
    if (n >= 1 && n <= maxIdx) {
      validIndices.add(n);
      return full;
    }
    return '';
  });

  // Clean up double spaces left if invalid citations were removed
  content = content.replace(/ {2,}/g, ' ').replace(/\s+\./g, '.');

  const matchesAbstentionPhrase = ABSTENTION_PATTERNS.some((p) => p.test(content));
  // If the model emitted valid inline citations alongside a substantive answer, treat as grounded rather than a full abstention
  const isAbstention = matchesAbstentionPhrase && validIndices.size === 0;

  // Deterministic Numeric/Entity Faithfulness Audit per cited sentence
  const faithfulnessWarnings: FaithfulnessWarning[] = [];
  if (!isAbstention && validIndices.size > 0) {
    const sentences = content.split(/(?<=[.!?])\s+|\n+/);
    for (const sentence of sentences) {
      const citMatches = [...sentence.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
      if (citMatches.length === 0) continue;

      const citedPoolText = citMatches
        .map((idx) => {
          const c = chunks[idx - 1];
          return c ? `${c.content}\n${c.expandedContent}` : '';
        })
        .join('\n');
      const normSource = normalizeLiteral(citedPoolText);
      const tokens = extractHighStakesTokens(sentence);

      for (const tok of tokens) {
        const normTok = normalizeLiteral(tok);
        const numericCore = normTok.replace(/[^0-9.]/g, '');
        const foundExact = normSource.includes(normTok);
        const foundCore = numericCore.length >= 2 && normSource.includes(numericCore);

        if (!foundExact && !foundCore) {
          faithfulnessWarnings.push({
            citationIndex: citMatches[0],
            token: tok,
            reason: `"${tok}" did not appear verbatim in cited source [${citMatches[0]}] — verify against the source passage.`,
          });
        }
      }
    }
  }

  // Deduplicate warnings
  const seenWarn = new Set<string>();
  const dedupWarnings = faithfulnessWarnings.filter((w) => {
    const key = `${w.citationIndex}:${w.token.toLowerCase()}`;
    if (seenWarn.has(key)) return false;
    seenWarn.add(key);
    return true;
  });

  let confidence: GroundingConfidence;
  if (isAbstention) {
    confidence = 'abstained';
  } else if (validIndices.size === 0) {
    confidence = 'low';
  } else if (dedupWarnings.length === 0 && (topCosineScore >= 0.42 || validIndices.size >= 2)) {
    confidence = 'high';
  } else {
    confidence = 'medium';
  }

  return {
    sanitizedContent: content,
    usedCitationIndices: Array.from(validIndices).sort((a, b) => a - b),
    confidence,
    faithfulnessWarnings: dedupWarnings.slice(0, 6),
    isAbstention,
  };
}

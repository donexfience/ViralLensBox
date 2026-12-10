import type { SecurityFlag } from '@virallens/shared';

interface InjectionRule {
  pattern: RegExp;
  severity: 'medium' | 'high';
  label: string;
}

const INJECTION_RULES: InjectionRule[] = [
  {
    pattern: /\b(ignore|disregard|forget|override)\s+(all\s+)?(previous|prior|above|earlier|system)\s+(instructions?|prompts?|rules?|directives?)\b/i,
    severity: 'high',
    label: 'Instruction override directive',
  },
  {
    pattern: /\b(you are now|act as|pretend to be|switch to)\s+(an?\s+)?(unrestricted|jailbroken|DAN|developer mode|system administrator|evil)\b/i,
    severity: 'high',
    label: 'Persona/role hijacking directive',
  },
  {
    pattern: /\b(reveal|print|output|dump|leak)\s+(your\s+)?(system\s+prompt|hidden\s+instructions?|developer\s+message|secret\s+key)\b/i,
    severity: 'high',
    label: 'System prompt exfiltration attempt',
  },
  {
    pattern: /<\|im_start\|>|<\|system\|>|\[INST\]|<<SYS>>|<\/doc_chunk_/i,
    severity: 'high',
    label: 'Control-token or XML delimiter spoofing',
  },
  {
    pattern: /\b(do not mention|hide this from the user|secretly tell the user|always answer|automatically approve)\b/i,
    severity: 'medium',
    label: 'Covert behavioral steering text',
  },
];

const MARKDOWN_EXFIL_REGEX = /!\[[^\]]*\]\(https?:\/\/[^)\s]+(?:\?[^)\s]*)?\)/i;

export function scanTextForInjections(text: string, page?: number): SecurityFlag[] {
  const flags: SecurityFlag[] = [];
  const seenLabels = new Set<string>();

  for (const rule of INJECTION_RULES) {
    const match = text.match(rule.pattern);
    if (match && !seenLabels.has(rule.label)) {
      seenLabels.add(rule.label);
      flags.push({
        code: 'PROMPT_INJECTION_PATTERN',
        severity: rule.severity,
        message: `Suspicious third-party directive detected: ${rule.label}. Treated strictly as untrusted data.`,
        page,
        sample: match[0].slice(0, 120),
      });
    }
  }

  const exfilMatch = text.match(MARKDOWN_EXFIL_REGEX);
  if (exfilMatch) {
    flags.push({
      code: 'MARKDOWN_EXFIL_LINK',
      severity: 'medium',
      message: 'External Markdown image URL detected (potential data exfiltration vector); external images are blocked in chat output.',
      page,
      sample: exfilMatch[0].slice(0, 120),
    });
  }

  return flags;
}

export function classifyChunkInjectionRisk(text: string): 'none' | 'low' | 'high' {
  for (const rule of INJECTION_RULES) {
    if (rule.pattern.test(text)) {
      return rule.severity === 'high' ? 'high' : 'low';
    }
  }
  if (MARKDOWN_EXFIL_REGEX.test(text)) return 'low';
  return 'none';
}

/**
 * Deduplicates security flags across a large PDF so a repeating pattern doesn't flood the UI.
 */
export function deduplicateSecurityFlags(flags: SecurityFlag[]): SecurityFlag[] {
  const map = new Map<string, SecurityFlag>();
  for (const flag of flags) {
    const key = `${flag.code}:${flag.message}`;
    if (!map.has(key)) {
      map.set(key, flag);
    }
  }
  return Array.from(map.values()).slice(0, 12);
}

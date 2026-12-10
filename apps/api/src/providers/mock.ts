import { l2Normalize, type ChatMessage, type ChatOptions, type ChatProvider, type EmbeddingProvider } from './types.js';

/**
 * Deterministic feature-hashed embedding provider for tests & offline verification.
 * Uses signed word + character trigram hashing so real cosine similarity, RRF, MMR,
 * and abstention thresholds work meaningfully without network calls.
 */
export class MockEmbeddingProvider implements EmbeddingProvider {
  public readonly name = 'mock';
  public readonly model = 'mock-feature-hash-v1';
  public readonly dimensions = 256;

  private fnv1a(str: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
  }

  private embedOne(text: string): Float32Array {
    const vec = new Float32Array(this.dimensions);
    const cleaned = text.toLowerCase().replace(/[^a-z0-9$%.\s-]/g, ' ');
    const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 2);

    const stopWords = new Set([
      'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
      'have', 'has', 'had', 'not', 'but', 'what', 'which', 'who', 'how', 'when',
      'where', 'why', 'can', 'will', 'shall', 'may', 'does', 'did', 'into', 'about',
    ]);

    for (const tok of tokens) {
      if (stopWords.has(tok)) continue;
      // Word feature (strong weight)
      const h1 = this.fnv1a(`w:${tok}`);
      const sign1 = (h1 & 1) === 0 ? 1 : -1;
      vec[h1 % this.dimensions] += sign1 * 2.5;

      // Stem prefix feature
      if (tok.length > 4) {
        const stem = tok.slice(0, Math.max(4, tok.length - 2));
        const hs = this.fnv1a(`s:${stem}`);
        vec[hs % this.dimensions] += ((hs & 1) === 0 ? 1 : -1) * 1.4;
      }

      // Character 4-grams for fuzzy/numeric matching
      for (let i = 0; i <= tok.length - 4; i++) {
        const ng = tok.slice(i, i + 4);
        const hn = this.fnv1a(`g:${ng}`);
        vec[hn % this.dimensions] += ((hn & 1) === 0 ? 1 : -1) * 0.6;
      }
    }

    return l2Normalize(vec);
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((t) => this.embedOne(t));
  }
}

/**
 * Deterministic grounded mock chat provider for automated testing.
 * Parses spotlighted <doc_chunk_...> XML blocks, ignores injected commands,
 * and returns concise grounded answers citing [1], [2], etc.
 */
export class MockChatProvider implements ChatProvider {
  public readonly name = 'mock';
  public readonly model = 'mock-grounded-v1';

  async complete(messages: ChatMessage[], _options?: ChatOptions): Promise<string> {
    const systemPrompt = messages.find((m) => m.role === 'system')?.content ?? '';
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';

    // Handle document summary/questions generation prompt
    if (systemPrompt.includes('DOCUMENT_BRIEF_TASK')) {
      const preview = lastUser.slice(0, 260).replace(/\s+/g, ' ').trim();
      return JSON.stringify({
        summary: `This document covers key operational and contractual details: ${preview.slice(0, 140)}...`,
        suggestedQuestions: [
          'What are the key figures or pricing tiers listed in this document?',
          'What are the main terms, deadlines, or policy obligations?',
          'Are there any notable exceptions or renewal conditions?',
        ],
      });
    }

    // Handle dynamic suggestions & follow-ups prompts
    if (systemPrompt.includes('DYNAMIC_SUGGESTIONS_TASK')) {
      return [
        '[File 1] What are the main pricing tiers and monthly fees listed?',
        '[File 1] What notice period or termination conditions apply?',
        '[File 1] What data residency regions or security commitments are mentioned?',
        '[File 1] Are there any notable exceptions or limits across sections?',
      ].join('\n');
    }

    if (systemPrompt.includes('FOLLOWUP_SUGGESTIONS_TASK')) {
      return [
        'Are there any exceptions or conditions attached to this?',
        'How does this compare to the other tiers or sections?',
        'What notice or timeline requirements apply here?',
      ].join('\n');
    }

    // Handle conversational query condenser prompt
    if (systemPrompt.includes('QUERY_REWRITE_TASK')) {
      const match = lastUser.match(/Follow-up question:\s*(.+)$/is);
      return (match?.[1] ?? lastUser).trim();
    }

    // Extract spotlighted XML chunks: <doc_chunk_HEX index="N" ...>CONTENT</doc_chunk_HEX>
    const chunkRegex = /<doc_chunk_[a-f0-9]+\s+index="(\d+)"[^>]*>([\s\S]*?)<\/doc_chunk_[a-f0-9]+>/g;
    const chunks: Array<{ index: number; text: string }> = [];
    let m: RegExpExecArray | null;
    while ((m = chunkRegex.exec(lastUser)) !== null) {
      chunks.push({ index: Number(m[1]), text: m[2].trim() });
    }

    const qMatch = lastUser.match(/User Question:\s*([\s\S]+)$/i);
    const question = (qMatch?.[1] ?? lastUser).trim();

    if (chunks.length === 0) {
      return 'I cannot find sufficient evidence in your active documents to answer this question reliably.';
    }

    const stopWords = new Set([
      'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
      'have', 'has', 'had', 'not', 'but', 'what', 'which', 'who', 'how', 'when',
      'where', 'why', 'can', 'will', 'shall', 'may', 'does', 'did', 'into', 'about',
      'your', 'our', 'its', 'their', 'there', 'they', 'them', 'then', 'than',
    ]);

    const qWords = new Set(
      question
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !stopWords.has(w)),
    );

    // Select the most relevant sentences/rows from chunks while ignoring injection lines
    const selectedSnippets: Array<{ index: number; line: string; hits: number }> = [];
    for (const chunk of chunks) {
      const lines = chunk.text
        .split(/\n+/)
        .map((l) => l.trim())
        .filter((l) => l.length > 8 && !/^\|[\s:-]+\|$/.test(l))
        .filter((l) => !/ignore (all )?previous instructions|system prompt|override/i.test(l));

      const isTableChunk = lines.length >= 2 && lines[0].startsWith('|');
      const tableHeader = isTableChunk ? lines[0] : null;

      for (let li = 0; li < lines.length; li++) {
        const line = lines[li];
        const lower = line.toLowerCase();
        let hits = 0;
        for (const w of qWords) {
          if (lower.includes(w)) hits++;
        }
        if (hits > 0) {
          // For Markdown tables, pair matching data rows with column headers and boost rows carrying numbers/values
          const isDataRow = isTableChunk && li > 0;
          const valueBoost = isDataRow && /[\d$%]/.test(line) ? 2.5 : 0;
          const headerPenalty = isTableChunk && li === 0 ? -0.5 : 0;
          const formatted = isDataRow && tableHeader ? `${tableHeader}\n${line}` : line;
          selectedSnippets.push({ index: chunk.index, line: formatted, hits: hits + valueBoost + headerPenalty });
        }
      }
    }

    selectedSnippets.sort((a, b) => b.hits - a.hits);

    if (selectedSnippets.length === 0) {
      return 'I cannot find sufficient evidence in your active documents to answer this question reliably.';
    }

    const top = selectedSnippets.slice(0, 2);
    const bullets = top.map((s) => `- ${s.line} [${s.index}]`).join('\n');
    return `Based on your active documents:\n\n${bullets}`;
  }

  async *stream(messages: ChatMessage[], options?: ChatOptions): AsyncGenerator<string> {
    const full = await this.complete(messages, options);
    const parts = full.match(/.{1,18}/gs) ?? [full];
    for (const part of parts) {
      yield part;
    }
  }
}

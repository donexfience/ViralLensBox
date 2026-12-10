import { l2Normalize, type ChatMessage, type ChatOptions, type ChatProvider, type EmbeddingProvider } from './types.js';

function toGeminiPayload(messages: ChatMessage[], options: ChatOptions) {
  const systemMsg = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  return {
    ...(systemMsg ? { systemInstruction: { parts: [{ text: systemMsg }] } } : {}),
    contents,
    generationConfig: {
      temperature: options.temperature ?? 0.1,
      maxOutputTokens: options.maxTokens ?? 1400,
    },
  };
}

export class GeminiChatProvider implements ChatProvider {
  public readonly name = 'gemini';
  public readonly model: string;
  private readonly apiKey: string;

  constructor(apiKey: string, model: string) {
    this.apiKey = apiKey;
    this.model = model;
  }

  async complete(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(toGeminiPayload(messages, options)),
      signal: options.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini chat failed (${res.status}): ${errText.slice(0, 300)}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return (
      data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('') ?? ''
    );
  }

  async *stream(messages: ChatMessage[], options: ChatOptions = {}): AsyncGenerator<string> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(toGeminiPayload(messages, options)),
      signal: options.signal,
    });
    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini stream failed (${res.status}): ${errText.slice(0, 300)}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload) continue;
        try {
          const json = JSON.parse(payload) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
          if (text) yield text;
        } catch {
          // Ignore incomplete chunk
        }
      }
    }
  }
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  public readonly name = 'gemini';
  public readonly model: string;
  public readonly dimensions = 768;
  private readonly apiKey: string;

  constructor(apiKey: string, model: string) {
    this.apiKey = apiKey;
    this.model = model;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const results: Float32Array[] = [];
    const batchSize = 50;
    const modelPath = this.model.startsWith('models/') ? this.model : `models/${this.model}`;

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const url = `https://generativelanguage.googleapis.com/v1beta/${modelPath}:batchEmbedContents?key=${encodeURIComponent(this.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: batch.map((text) => ({
            model: modelPath,
            content: { parts: [{ text }] },
          })),
        }),
        signal,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Gemini embedding failed (${res.status}): ${errText.slice(0, 300)}`);
      }
      const data = (await res.json()) as {
        embeddings: Array<{ values: number[] }>;
      };
      for (const item of data.embeddings) {
        results.push(l2Normalize(item.values));
      }
    }
    return results;
  }
}

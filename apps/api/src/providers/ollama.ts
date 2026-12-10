import { l2Normalize, type ChatMessage, type ChatOptions, type ChatProvider, type EmbeddingProvider } from './types.js';

export async function discoverOllamaModels(baseUrl: string): Promise<{
  chatModel: string;
  embedModel: string;
}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      return { chatModel: 'llama3.2:1b', embedModel: 'nomic-embed-text' };
    }
    const data = (await res.json()) as { models?: Array<{ name: string }> };
    const names = (data.models ?? []).map((m) => m.name);

    const embedModel =
      names.find((n) => /embed|bge|mxbai|snowflake/i.test(n)) ?? 'nomic-embed-text';
    const chatModel =
      names.find((n) => !/embed|bge|mxbai|snowflake/i.test(n)) ?? 'llama3.2:1b';

    return { chatModel, embedModel };
  } catch {
    return { chatModel: 'llama3.2:1b', embedModel: 'nomic-embed-text' };
  }
}

export class OllamaChatProvider implements ChatProvider {
  public readonly name = 'ollama';
  public readonly model: string;
  private readonly baseUrl: string;

  constructor(baseUrl: string, model: string) {
    this.baseUrl = baseUrl;
    this.model = model;
  }

  async complete(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          messages,
          stream: false,
          options: {
            temperature: options.temperature ?? 0.1,
            num_predict: options.maxTokens ?? 1200,
          },
        }),
        signal: options.signal,
      });
    } catch {
      throw new Error(
        `Cannot reach Ollama at ${this.baseUrl}. Start Ollama ("ollama serve") or set OPENAI_API_KEY / GEMINI_API_KEY / ANTHROPIC_API_KEY in .env.`,
      );
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Ollama chat failed (${res.status}): ${errText.slice(0, 300)}`);
    }
    const data = (await res.json()) as { message?: { content?: string } };
    return data.message?.content ?? '';
  }

  async *stream(messages: ChatMessage[], options: ChatOptions = {}): AsyncGenerator<string> {
    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        messages,
        stream: true,
        options: {
          temperature: options.temperature ?? 0.1,
          num_predict: options.maxTokens ?? 1200,
        },
      }),
      signal: options.signal,
    });
    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Ollama stream failed (${res.status}): ${errText.slice(0, 300)}`);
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
        if (!trimmed) continue;
        try {
          const json = JSON.parse(trimmed) as { message?: { content?: string }; done?: boolean };
          if (json.message?.content) {
            yield json.message.content;
          }
          if (json.done) return;
        } catch {
          // Ignore malformed chunk
        }
      }
    }
  }
}

export class OllamaEmbeddingProvider implements EmbeddingProvider {
  public readonly name = 'ollama';
  public readonly model: string;
  public readonly dimensions: number;
  private readonly baseUrl: string;

  constructor(baseUrl: string, model: string) {
    this.baseUrl = baseUrl;
    this.model = model;
    this.dimensions = model.includes('mxbai-embed-large') ? 1024 : 768;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const results: Float32Array[] = [];
    const batchSize = 32;

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      let res: Response;
      try {
        res = await fetch(`${this.baseUrl}/api/embed`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: this.model,
            input: batch,
          }),
          signal,
        });
      } catch {
        throw new Error(
          `Cannot reach Ollama at ${this.baseUrl} for embeddings. Start Ollama ("ollama serve") or set OPENAI_API_KEY / GEMINI_API_KEY in .env.`,
        );
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Ollama embed failed (${res.status}): ${errText.slice(0, 300)}`);
      }
      const data = (await res.json()) as { embeddings: number[][] };
      for (const vec of data.embeddings) {
        results.push(l2Normalize(vec));
      }
    }
    return results;
  }
}

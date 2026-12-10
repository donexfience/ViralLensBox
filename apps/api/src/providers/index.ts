import type { AppConfig } from '../config/env.js';
import type { AIProviders, ChatProvider, EmbeddingProvider } from './types.js';
import { OpenAIChatProvider, OpenAIEmbeddingProvider } from './openai.js';
import { GeminiChatProvider, GeminiEmbeddingProvider } from './gemini.js';
import { AnthropicChatProvider } from './anthropic.js';
import { discoverOllamaModels, OllamaChatProvider, OllamaEmbeddingProvider } from './ollama.js';
import { MockChatProvider, MockEmbeddingProvider } from './mock.js';

export * from './types.js';

export async function createAIProviders(config: AppConfig): Promise<AIProviders> {
  const ollamaModels =
    config.llmProvider === 'ollama' ||
    config.embeddingProvider === 'ollama' ||
    (config.llmProvider === 'auto' && !config.openaiApiKey && !config.geminiApiKey && !config.anthropicApiKey) ||
    (config.embeddingProvider === 'auto' && !config.openaiApiKey && !config.geminiApiKey)
      ? await discoverOllamaModels(config.ollamaBaseUrl)
      : { chatModel: 'llama3.2:1b', embedModel: 'nomic-embed-text' };

  const chat = resolveChatProvider(config, ollamaModels.chatModel);
  const embedding = resolveEmbeddingProvider(config, ollamaModels.embedModel);

  return { chat, embedding };
}

function resolveChatProvider(config: AppConfig, discoveredOllamaChat: string): ChatProvider {
  const requested = config.llmProvider;

  if (requested === 'mock') return new MockChatProvider();
  if (requested === 'openai') {
    if (!config.openaiApiKey) throw new Error('LLM_PROVIDER=openai requires OPENAI_API_KEY');
    return new OpenAIChatProvider(config.openaiApiKey, config.openaiChatModel);
  }
  if (requested === 'gemini') {
    if (!config.geminiApiKey) throw new Error('LLM_PROVIDER=gemini requires GEMINI_API_KEY');
    return new GeminiChatProvider(config.geminiApiKey, config.geminiChatModel);
  }
  if (requested === 'anthropic') {
    if (!config.anthropicApiKey) throw new Error('LLM_PROVIDER=anthropic requires ANTHROPIC_API_KEY');
    return new AnthropicChatProvider(config.anthropicApiKey, config.anthropicChatModel);
  }
  if (requested === 'ollama') {
    return new OllamaChatProvider(config.ollamaBaseUrl, config.ollamaChatModel || discoveredOllamaChat);
  }

  // Auto-detect priority: OpenAI -> Gemini -> Anthropic -> Ollama
  if (config.openaiApiKey) return new OpenAIChatProvider(config.openaiApiKey, config.openaiChatModel);
  if (config.geminiApiKey) return new GeminiChatProvider(config.geminiApiKey, config.geminiChatModel);
  if (config.anthropicApiKey) return new AnthropicChatProvider(config.anthropicApiKey, config.anthropicChatModel);
  return new OllamaChatProvider(config.ollamaBaseUrl, config.ollamaChatModel || discoveredOllamaChat);
}

function resolveEmbeddingProvider(config: AppConfig, discoveredOllamaEmbed: string): EmbeddingProvider {
  const requested = config.embeddingProvider;

  if (requested === 'mock') return new MockEmbeddingProvider();
  if (requested === 'openai') {
    if (!config.openaiApiKey) throw new Error('EMBEDDING_PROVIDER=openai requires OPENAI_API_KEY');
    return new OpenAIEmbeddingProvider(config.openaiApiKey, config.openaiEmbedModel);
  }
  if (requested === 'gemini') {
    if (!config.geminiApiKey) throw new Error('EMBEDDING_PROVIDER=gemini requires GEMINI_API_KEY');
    return new GeminiEmbeddingProvider(config.geminiApiKey, config.geminiEmbedModel);
  }
  if (requested === 'ollama') {
    return new OllamaEmbeddingProvider(config.ollamaBaseUrl, config.ollamaEmbedModel || discoveredOllamaEmbed);
  }

  // Auto-detect priority: OpenAI -> Gemini -> Ollama
  if (config.openaiApiKey) return new OpenAIEmbeddingProvider(config.openaiApiKey, config.openaiEmbedModel);
  if (config.geminiApiKey) return new GeminiEmbeddingProvider(config.geminiApiKey, config.geminiEmbedModel);
  return new OllamaEmbeddingProvider(config.ollamaBaseUrl, config.ollamaEmbedModel || discoveredOllamaEmbed);
}

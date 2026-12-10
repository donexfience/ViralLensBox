import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load root .env then local .env (without overriding existing process.env)
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  JWT_SECRET: z.string().optional(),
  ENCRYPTION_KEY: z.string().optional(),
  DATA_DIR: z.string().default('./data'),
  MAX_UPLOAD_MB: z.coerce.number().min(1).max(100).default(25),

  LLM_PROVIDER: z.enum(['auto', 'openai', 'gemini', 'anthropic', 'ollama', 'mock']).default('auto'),
  EMBEDDING_PROVIDER: z.enum(['auto', 'openai', 'gemini', 'ollama', 'mock']).default('auto'),

  OPENAI_API_KEY: z.string().optional(),
  OPENAI_CHAT_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_EMBED_MODEL: z.string().default('text-embedding-3-small'),

  GEMINI_API_KEY: z.string().optional(),
  GEMINI_CHAT_MODEL: z.string().default('gemini-2.5-flash'),
  GEMINI_EMBED_MODEL: z.string().default('text-embedding-004'),

  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_CHAT_MODEL: z.string().default('claude-3-5-haiku-latest'),

  OLLAMA_BASE_URL: z.string().default('http://127.0.0.1:11434'),
  OLLAMA_CHAT_MODEL: z.string().optional(),
  OLLAMA_EMBED_MODEL: z.string().default('nomic-embed-text'),

  RAG_TOP_K: z.coerce.number().int().min(1).max(20).default(8),
  RAG_MIN_COSINE: z.coerce.number().min(0).max(1).default(0.25),
  RAG_MMR_LAMBDA: z.coerce.number().min(0).max(1).default(0.72),
});

export interface AppConfig {
  nodeEnv: 'development' | 'production' | 'test';
  port: number;
  corsOrigins: string[];
  jwtSecret: string;
  encryptionKey: Buffer;
  dataDir: string;
  dbPath: string;
  uploadsDir: string;
  maxUploadBytes: number;
  llmProvider: 'auto' | 'openai' | 'gemini' | 'anthropic' | 'ollama' | 'mock';
  embeddingProvider: 'auto' | 'openai' | 'gemini' | 'ollama' | 'mock';
  openaiApiKey?: string;
  openaiChatModel: string;
  openaiEmbedModel: string;
  geminiApiKey?: string;
  geminiChatModel: string;
  geminiEmbedModel: string;
  anthropicApiKey?: string;
  anthropicChatModel: string;
  ollamaBaseUrl: string;
  ollamaChatModel?: string;
  ollamaEmbedModel: string;
  ragTopK: number;
  ragMinCosine: number;
  ragMmrLambda: number;
}

function deriveKey32(raw: string): Buffer {
  // If 64 hex chars, decode directly; otherwise SHA-256 derive 32 bytes
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function loadOrCreateDevSecrets(dataDir: string): { jwtSecret: string; encryptionKeyHex: string } {
  fs.mkdirSync(dataDir, { recursive: true });
  const keyFile = path.join(dataDir, '.dev-keys.json');
  if (fs.existsSync(keyFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
      if (parsed.jwtSecret && parsed.encryptionKeyHex) {
        return parsed;
      }
    } catch {
      // Regenerate if corrupt
    }
  }
  const generated = {
    jwtSecret: crypto.randomBytes(32).toString('hex'),
    encryptionKeyHex: crypto.randomBytes(32).toString('hex'),
  };
  fs.writeFileSync(keyFile, JSON.stringify(generated, null, 2), { mode: 0o600 });
  return generated;
}

export function loadConfig(overrides: Partial<Record<string, string>> = {}): AppConfig {
  const merged = { ...process.env, ...overrides };
  const parsed = envSchema.parse(merged);

  // Resolve DATA_DIR relative to repo root if running inside apps/api
  const baseDir = fs.existsSync(path.resolve(process.cwd(), '../../package.json'))
    ? path.resolve(process.cwd(), '../..')
    : process.cwd();
  const dataDir = path.isAbsolute(parsed.DATA_DIR)
    ? parsed.DATA_DIR
    : path.resolve(baseDir, parsed.DATA_DIR);

  let jwtSecret = parsed.JWT_SECRET?.trim() || '';
  let encryptionKeyRaw = parsed.ENCRYPTION_KEY?.trim() || '';

  if (parsed.NODE_ENV === 'production') {
    if (!jwtSecret || jwtSecret.length < 32) {
      throw new Error('JWT_SECRET must be set (min 32 chars) in production');
    }
    if (!encryptionKeyRaw || encryptionKeyRaw.length < 32) {
      throw new Error('ENCRYPTION_KEY must be set (min 32 chars) in production');
    }
  } else if (!jwtSecret || !encryptionKeyRaw) {
    const devSecrets = loadOrCreateDevSecrets(dataDir);
    if (!jwtSecret) jwtSecret = devSecrets.jwtSecret;
    if (!encryptionKeyRaw) encryptionKeyRaw = devSecrets.encryptionKeyHex;
  }

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    corsOrigins: parsed.CORS_ORIGIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    jwtSecret,
    encryptionKey: deriveKey32(encryptionKeyRaw),
    dataDir,
    dbPath: path.join(dataDir, 'virallens.sqlite'),
    uploadsDir: path.join(dataDir, 'uploads'),
    maxUploadBytes: parsed.MAX_UPLOAD_MB * 1024 * 1024,
    llmProvider: parsed.LLM_PROVIDER,
    embeddingProvider: parsed.EMBEDDING_PROVIDER,
    openaiApiKey: parsed.OPENAI_API_KEY?.trim() || undefined,
    openaiChatModel: parsed.OPENAI_CHAT_MODEL,
    openaiEmbedModel: parsed.OPENAI_EMBED_MODEL,
    geminiApiKey: parsed.GEMINI_API_KEY?.trim() || undefined,
    geminiChatModel: parsed.GEMINI_CHAT_MODEL,
    geminiEmbedModel: parsed.GEMINI_EMBED_MODEL,
    anthropicApiKey: parsed.ANTHROPIC_API_KEY?.trim() || undefined,
    anthropicChatModel: parsed.ANTHROPIC_CHAT_MODEL,
    ollamaBaseUrl: parsed.OLLAMA_BASE_URL.replace(/\/$/, ''),
    ollamaChatModel: parsed.OLLAMA_CHAT_MODEL?.trim() || undefined,
    ollamaEmbedModel: parsed.OLLAMA_EMBED_MODEL,
    ragTopK: parsed.RAG_TOP_K,
    ragMinCosine: parsed.RAG_MIN_COSINE,
    ragMmrLambda: parsed.RAG_MMR_LAMBDA,
  };
}

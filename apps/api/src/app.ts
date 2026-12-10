import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import type { SystemHealthDTO } from '@virallens/shared';
import type { AppConfig } from './config/env.js';
import { AppDatabase } from './db/database.js';
import { createAIProviders, type AIProviders } from './providers/index.js';
import { createCsrfMiddleware } from './middleware/auth.js';
import { DocumentService } from './services/documentService.js';
import { ChatService } from './services/chatService.js';
import { createAuthRouter } from './routes/auth.js';
import { createDocumentsRouter } from './routes/documents.js';
import { createChatRouter } from './routes/chat.js';

export interface AppContext {
  app: Express;
  config: AppConfig;
  database: AppDatabase;
  providers: AIProviders;
  documentService: DocumentService;
  chatService: ChatService;
  close: () => void;
}

export async function createApp(
  config: AppConfig,
  overrides?: { providers?: AIProviders },
): Promise<AppContext> {
  const database = new AppDatabase(config.dbPath);
  const providers = overrides?.providers ?? (await createAIProviders(config));
  const documentService = new DocumentService(database, config, providers);
  const chatService = new ChatService(database, config, providers);

  const app = express();
  app.disable('x-powered-by');
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || config.corsOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error('Origin not allowed by CORS'));
        }
      },
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(createCsrfMiddleware(config));

  app.get('/api/health', (_req, res) => {
    const payload: SystemHealthDTO = {
      status: 'ok',
      llmProvider: providers.chat.name,
      llmModel: providers.chat.model,
      embeddingProvider: providers.embedding.name,
      embeddingModel: providers.embedding.model,
      embeddingDim: providers.embedding.dimensions,
      secureDeleteEnabled: database.secureDeleteEnabled,
      envelopeEncryptionEnabled: true,
    };
    res.json(payload);
  });

  app.use('/api', createAuthRouter(database, config, documentService));
  app.use('/api', createDocumentsRouter(database, config, documentService));
  app.use('/api', createChatRouter(database, config, chatService, providers));

  // Unified error handler (including Multer upload size errors)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: `File exceeds the maximum allowed size (${Math.round(config.maxUploadBytes / (1024 * 1024))} MB).`,
        });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ error: message });
  });

  return {
    app,
    config,
    database,
    providers,
    documentService,
    chatService,
    close: () => database.close(),
  };
}

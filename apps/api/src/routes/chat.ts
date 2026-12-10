import { Router } from 'express';
import { z } from 'zod';
import {
  createConversationSchema,
  sendMessageSchema,
  type ChatStreamEvent,
} from '@virallens/shared';
import type { AppDatabase } from '../db/database.js';
import type { AppConfig } from '../config/env.js';
import type { AIProviders } from '../providers/index.js';
import type { ChatService } from '../services/chatService.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import {
  generateDynamicWorkspaceSuggestions,
  generateFollowUpSuggestions,
} from '../ingestion/documentBrief.js';

const suggestionsSchema = z.object({
  scopeDocumentIds: z.array(z.string().uuid()).optional(),
  avoidQuestions: z.array(z.string().max(200)).max(12).optional(),
});

export function createChatRouter(
  database: AppDatabase,
  config: AppConfig,
  chatService: ChatService,
  providers: AIProviders,
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(database, config);

  router.post('/suggestions', requireAuth, async (req, res) => {
    const parsed = suggestionsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid suggestion parameters' });
      return;
    }

    try {
      const suggestions = await generateDynamicWorkspaceSuggestions({
        database,
        chatProvider: providers.chat,
        userId: req.user!.id,
        scopeDocumentIds: parsed.data.scopeDocumentIds,
        avoidQuestions: parsed.data.avoidQuestions,
      });
      res.json({ suggestions });
    } catch {
      res.json({ suggestions: [] });
    }
  });

  router.use('/conversations', requireAuth);

  router.get('/conversations', (req, res) => {
    const conversations = chatService.listConversations(req.user!.id);
    res.json({ conversations });
  });

  router.post('/conversations', (req, res) => {
    const parsed = createConversationSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }
    const conversation = chatService.createConversation(
      req.user!.id,
      parsed.data.title,
      parsed.data.scopeDocumentIds ?? [],
    );
    res.status(201).json({ conversation });
  });

  router.patch('/conversations/:id', (req, res) => {
    const parsed = createConversationSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }
    const updated = chatService.updateConversationScope(
      req.user!.id,
      String(req.params.id),
      parsed.data.scopeDocumentIds ?? [],
      parsed.data.title,
    );
    if (!updated) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    res.json({ conversation: updated });
  });

  router.delete('/conversations/:id', (req, res) => {
    const deleted = chatService.deleteConversation(req.user!.id, String(req.params.id));
    if (!deleted) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    res.json({ deleted: true });
  });

  router.get('/conversations/:id/messages', (req, res) => {
    const messages = chatService.getConversationMessages(req.user!.id, String(req.params.id));
    if (!messages) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    res.json({ messages });
  });

  router.post('/conversations/:id/followups', async (req, res) => {
    const messages = chatService.getConversationMessages(req.user!.id, String(req.params.id));
    if (!messages) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (!lastAssistant || !lastUser || lastAssistant.confidence === 'abstained') {
      res.json({ followUps: [] });
      return;
    }

    try {
      const followUps = await generateFollowUpSuggestions({
        chatProvider: providers.chat,
        question: lastUser.content,
        answer: lastAssistant.content,
        sourceSnippets: lastAssistant.citations
          .filter((c) => !c.sourceDeleted && c.excerpt)
          .map((c) => `${c.documentName}: ${c.excerpt.slice(0, 220)}`),
      });
      res.json({ followUps });
    } catch {
      res.json({ followUps: [] });
    }
  });

  router.post('/conversations/:id/messages', async (req, res) => {
    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid message' });
      return;
    }

    const wantsStream =
      req.query.stream === '1' ||
      req.headers.accept?.includes('text/event-stream');

    if (!wantsStream) {
      try {
        const message = await chatService.sendMessage({
          userId: req.user!.id,
          conversationId: String(req.params.id),
          content: parsed.data.content,
          scopeDocumentIds: parsed.data.scopeDocumentIds,
        });
        if (!message) {
          res.status(404).json({ error: 'Conversation not found' });
          return;
        }
        res.status(201).json({ message });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Chat generation failed';
        res.status(500).json({ error: msg });
      }
      return;
    }

    // Streaming SSE response
    // IMPORTANT: Listen to res.on('close'), NOT req.on('close'), because on POST requests
    // Node.js emits req 'close' as soon as the request body finishes reading!
    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (event: ChatStreamEvent) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };

    try {
      const message = await chatService.sendMessage({
        userId: req.user!.id,
        conversationId: String(req.params.id),
        content: parsed.data.content,
        scopeDocumentIds: parsed.data.scopeDocumentIds,
        onStatus: (stage) => writeEvent({ type: 'status', stage }),
        onToken: (delta) => writeEvent({ type: 'token', delta }),
        onReplace: (content) => writeEvent({ type: 'replace', content }),
        signal: abortController.signal,
      });

      if (!message) {
        writeEvent({ type: 'error', error: 'Conversation not found' });
      } else {
        writeEvent({ type: 'done', message });
      }
    } catch (err: unknown) {
      if (!abortController.signal.aborted) {
        const msg = err instanceof Error ? err.message : 'Failed to generate answer';
        writeEvent({ type: 'error', error: msg });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  return router;
}

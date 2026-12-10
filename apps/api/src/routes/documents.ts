import { Router } from 'express';
import multer from 'multer';
import type { AppDatabase } from '../db/database.js';
import type { AppConfig } from '../config/env.js';
import type { DocumentProgressEvent, DocumentService } from '../services/documentService.js';
import { createAuthMiddleware } from '../middleware/auth.js';

export function createDocumentsRouter(
  database: AppDatabase,
  config: AppConfig,
  documentService: DocumentService,
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(database, config);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
    },
  });

  router.use('/documents', requireAuth);

  router.get('/documents', (req, res) => {
    const documents = documentService.listDocuments(req.user!.id);
    res.json({ documents });
  });

  // Live SSE progress updates for the authenticated user's document ingestion jobs
  router.get('/documents/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const userId = req.user!.id;
    const listener = (event: DocumentProgressEvent) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    documentService.events.on(`user:${userId}`, listener);
    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 20000);

    res.on('close', () => {
      clearInterval(heartbeat);
      documentService.events.off(`user:${userId}`, listener);
    });
  });

  router.post('/documents/upload', upload.single('file'), async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please attach a file under form field "file"' });
      return;
    }

    try {
      const targetDocumentId =
        typeof req.body?.documentId === 'string' && req.body.documentId.trim()
          ? req.body.documentId.trim()
          : undefined;
      const forceReindex = req.body?.force === 'true' || req.body?.force === true;
      const sync = req.query.sync === 'true' || req.body?.sync === 'true';

      const result = await documentService.uploadDocument({
        userId: req.user!.id,
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        targetDocumentId,
        forceReindex,
        sync,
      });

      res.status(result.deduplicated ? 200 : 202).json(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Upload failed';
      const status = message.includes('not found') ? 404 : 400;
      res.status(status).json({ error: message });
    }
  });

  router.post('/documents/:id/versions', upload.single('file'), async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please attach a file under form field "file"' });
      return;
    }

    try {
      const sync = req.query.sync === 'true' || req.body?.sync === 'true';
      const result = await documentService.uploadDocument({
        userId: req.user!.id,
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        targetDocumentId: String(req.params.id),
        forceReindex: req.body?.force === 'true',
        sync,
      });

      res.status(result.deduplicated ? 200 : 202).json(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Version upload failed';
      const status = message.includes('not found') ? 404 : 400;
      res.status(status).json({ error: message });
    }
  });

  router.get('/documents/:id', (req, res) => {
    const details = documentService.getDocument(req.user!.id, String(req.params.id));
    if (!details) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.json(details);
  });

  router.post('/documents/:id/reindex', async (req, res) => {
    try {
      const doc = await documentService.reindexDocument(req.user!.id, String(req.params.id));
      res.status(202).json({ document: doc });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Re-index failed';
      res.status(message.includes('not found') ? 404 : 400).json({ error: message });
    }
  });

  router.get('/documents/:id/download', async (req, res) => {
    try {
      const versionId =
        typeof req.query.versionId === 'string' && req.query.versionId.trim()
          ? req.query.versionId.trim()
          : undefined;

      const file = await documentService.downloadVersionFile(
        req.user!.id,
        String(req.params.id),
        versionId,
      );
      if (!file) {
        res.status(404).json({ error: 'Document not found' });
        return;
      }

      const inline = req.query.inline === '1' && file.mimeType === 'application/pdf';
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename="${file.fileName.replace(/"/g, '')}"`,
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(file.buffer);
    } catch {
      res.status(500).json({ error: 'Failed to retrieve file' });
    }
  });

  router.delete('/documents/:id', async (req, res) => {
    const deleted = await documentService.deleteDocument(req.user!.id, String(req.params.id));
    if (!deleted) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.json({ deleted: true });
  });

  return router;
}

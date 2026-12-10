import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { loginSchema, signupSchema } from '@virallens/shared';
import type { AppDatabase } from '../db/database.js';
import type { AppConfig } from '../config/env.js';
import type { DocumentService } from '../services/documentService.js';
import { hashPassword, signSessionToken, verifyPassword } from '../security/crypto.js';
import {
  clearSessionCookie,
  createAuthMiddleware,
  setSessionCookie,
} from '../middleware/auth.js';

export function createAuthRouter(
  database: AppDatabase,
  config: AppConfig,
  documentService: DocumentService,
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(database, config);

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: config.nodeEnv === 'test' ? 1000 : 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again shortly.' },
  });

  router.post('/auth/signup', authLimiter, async (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const { name, password } = parsed.data;

    const existing = database.db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }

    const userId = crypto.randomUUID();
    const passwordHash = await hashPassword(password);
    const createdAt = new Date().toISOString();

    database.db
      .prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(userId, email, name, passwordHash, createdAt);

    const token = signSessionToken(userId, email, config.jwtSecret);
    setSessionCookie(res, token, config);

    res.status(201).json({
      user: { id: userId, email, name, createdAt },
    });
  });

  router.post('/auth/login', authLimiter, async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const { password } = parsed.data;

    const userRow = database.db
      .prepare('SELECT id, email, name, password_hash, created_at FROM users WHERE email = ?')
      .get(email) as
      | { id: string; email: string; name: string; password_hash: string; created_at: string }
      | undefined;

    if (!userRow) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const valid = await verifyPassword(password, userRow.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const token = signSessionToken(userRow.id, userRow.email, config.jwtSecret);
    setSessionCookie(res, token, config);

    res.json({
      user: {
        id: userRow.id,
        email: userRow.email,
        name: userRow.name,
        createdAt: userRow.created_at,
      },
    });
  });

  router.post('/auth/logout', (_req, res) => {
    clearSessionCookie(res, config);
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  router.delete('/account', requireAuth, async (req, res) => {
    const userId = req.user!.id;
    await documentService.deleteUserAccount(userId);
    clearSessionCookie(res, config);
    res.json({ deleted: true });
  });

  return router;
}

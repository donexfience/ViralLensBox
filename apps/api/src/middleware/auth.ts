import type { Request, Response, NextFunction } from 'express';
import type { AppDatabase } from '../db/database.js';
import type { AppConfig } from '../config/env.js';
import { verifySessionToken } from '../security/crypto.js';

export const SESSION_COOKIE_NAME = 'vl_session';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export function setSessionCookie(res: Response, token: string, config: AppConfig): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.nodeEnv === 'production',
    path: '/',
    maxAge: 1000 * 60 * 60 * 24 * 7, // 7 days
  });
}

export function clearSessionCookie(res: Response, config: AppConfig): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.nodeEnv === 'production',
    path: '/',
  });
}

export function createAuthMiddleware(database: AppDatabase, config: AppConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    let token: string | undefined = req.cookies?.[SESSION_COOKIE_NAME];
    if (!token) {
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        token = authHeader.slice(7).trim();
      }
    }

    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const payload = verifySessionToken(token, config.jwtSecret);
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }

    const row = database.db
      .prepare('SELECT id, email, name, created_at FROM users WHERE id = ?')
      .get(payload.sub) as
      | { id: string; email: string; name: string; created_at: string }
      | undefined;

    if (!row) {
      clearSessionCookie(res, config);
      res.status(401).json({ error: 'Account no longer exists' });
      return;
    }

    req.user = {
      id: row.id,
      email: row.email,
      name: row.name,
      createdAt: row.created_at,
    };
    next();
  };
}

/**
 * Origin-based CSRF protection for cookie-authenticated state-changing requests.
 */
export function createCsrfMiddleware(config: AppConfig) {
  const allowedOrigins = new Set(config.corsOrigins);
  return (req: Request, res: Response, next: NextFunction): void => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      next();
      return;
    }
    const origin = req.headers.origin;
    if (!origin) {
      // Same-origin non-browser or server-to-server call (e.g., Next.js proxy or tests)
      next();
      return;
    }
    if (allowedOrigins.has(origin)) {
      next();
      return;
    }
    res.status(403).json({ error: 'Cross-site request blocked by CSRF policy' });
  };
}

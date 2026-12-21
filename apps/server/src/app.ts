import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { env } from './config/env.js';
import { createRequireAuth } from './middleware/auth.js';
import { PostgresAuthRepository, type AuthRepository } from './repositories/authRepo.js';
import { createEvalRouter } from './routes/eval.js';

export interface AppDependencies {
  authRepo?: AuthRepository;
}

export function createApp(deps: AppDependencies = {}): express.Express {
  const authRepo = deps.authRepo ?? new PostgresAuthRepository();
  const requireAuth = createRequireAuth(authRepo);

  const app = express();
  app.use(cors({ origin: env.corsOrigin, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'twiggy-server',
      timestamp: new Date().toISOString(),
    });
  });

  // Automated test harness contract (Phase 0)
  app.use('/api/eval', createEvalRouter(authRepo));

  // Lightweight authenticated check (also useful to verify eval tokens right away)
  app.get('/api/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found', message: 'Route not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[server error]', err);
    res.status(500).json({
      error: 'internal_error',
      message: 'An unexpected error occurred.',
    });
  });

  return app;
}

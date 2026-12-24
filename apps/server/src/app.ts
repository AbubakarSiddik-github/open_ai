import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { env } from './config/env.js';
import {
  PostgresGenieRepository,
  type GenieRepository,
} from './genie/repository.js';
import {
  PostgresGuardrailLogger,
  type GuardrailEventLogger,
} from './guardrails/logger.js';
import { isAppError } from './lib/errors.js';
import { createMcpRouter } from './mcp/router.js';
import { createOptionalAuth, createRequireAuth } from './middleware/auth.js';
import { PostgresAuthRepository, type AuthRepository } from './repositories/authRepo.js';
import {
  PostgresCommerceRepository,
  type CommerceRepository,
} from './repositories/commerceRepo.js';
import { createAuthRouter } from './routes/auth.js';
import { createCartRouter } from './routes/cart.js';
import { createEvalRouter } from './routes/eval.js';
import { createGenieRouter } from './routes/genie.js';
import { createOrdersRouter } from './routes/orders.js';
import { createProfileRouter } from './routes/profile.js';
import { createRestaurantsRouter } from './routes/restaurants.js';
import { CommerceService } from './services/commerceService.js';
import { OrderSimulator } from './services/orderSimulator.js';

export interface AppDependencies {
  authRepo?: AuthRepository;
  commerceRepo?: CommerceRepository;
  genieRepo?: GenieRepository;
  guardrailLogger?: GuardrailEventLogger;
  orderStepSeconds?: number;
  getMcpUrl?: () => string;
}

export interface ServerContext {
  app: express.Express;
  authRepo: AuthRepository;
  commerceRepo: CommerceRepository;
  commerceService: CommerceService;
  genieRepo: GenieRepository;
  guardrailLogger: GuardrailEventLogger;
  simulator: OrderSimulator;
}

export function createServerContext(deps: AppDependencies = {}): ServerContext {
  const authRepo = deps.authRepo ?? new PostgresAuthRepository();
  const commerceRepo = deps.commerceRepo ?? new PostgresCommerceRepository();
  const genieRepo = deps.genieRepo ?? new PostgresGenieRepository();
  const guardrailLogger = deps.guardrailLogger ?? new PostgresGuardrailLogger();
  const simulator = new OrderSimulator(commerceRepo, deps.orderStepSeconds ?? env.orderStepSeconds);
  const commerceService = new CommerceService(commerceRepo, simulator, guardrailLogger);

  const requireAuth = createRequireAuth(authRepo);
  const optionalAuth = createOptionalAuth(authRepo);

  const allowedOrigins = env.corsOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const app = express();
  const isOriginAllowed = (origin: string): boolean =>
    allowedOrigins.includes('*') || allowedOrigins.includes(origin);

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !isOriginAllowed(origin) && req.method === 'OPTIONS') {
      res.status(403).json({
        error: 'cors_not_allowed',
        message: 'Origin not allowed.',
      });
      return;
    }
    next();
  });
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow server-to-server / curl / MCP Inspector requests with no Origin header
        if (!origin) return callback(null, true);
        if (isOriginAllowed(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true,
      exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id'],
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'twiggy-server',
      timestamp: new Date().toISOString(),
    });
  });

  // Automated test harness contract
  app.use('/api/eval', createEvalRouter(authRepo));

  // M1: Auth & Profile
  app.use('/api/auth', createAuthRouter(authRepo, requireAuth));
  app.use('/api/profile', createProfileRouter(authRepo, requireAuth));
  app.get('/api/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // M2: Commerce API
  app.use('/api/restaurants', createRestaurantsRouter(commerceService, optionalAuth));
  app.use('/api/cart', createCartRouter(commerceService, requireAuth, genieRepo));
  app.use('/api/orders', createOrdersRouter(commerceService, simulator, requireAuth));

  // M3: Remote Streamable HTTP MCP Server (stateless, per-user Bearer auth)
  app.use('/mcp', createMcpRouter(authRepo, commerceService, guardrailLogger));

  // M4 + G1: Genie streaming web agent (connects to /mcp with caller's bearer token)
  app.use(
    '/api/genie',
    createGenieRouter({
      genieRepo,
      commerceService,
      guardrailLogger,
      requireAuth,
      getMcpUrl: deps.getMcpUrl,
    })
  );

  // M5: Guardrail audit events endpoint (per-user, for debugging & evals)
  app.get('/api/guardrails/events', requireAuth, async (req, res, next) => {
    try {
      const events = guardrailLogger.listRecent
        ? await guardrailLogger.listRecent(req.user!.id, 100)
        : [];
      res.json({ events });
    } catch (err) {
      next(err);
    }
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found', message: 'Route not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (isAppError(err) && err.statusCode < 500) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
      return;
    }

    console.error('[server error]', err);
    res.status(500).json({
      error: 'internal_error',
      message: 'An unexpected error occurred.',
    });
  });

  return { app, authRepo, commerceRepo, commerceService, genieRepo, guardrailLogger, simulator };
}

export function createApp(deps: AppDependencies = {}): express.Express {
  return createServerContext(deps).app;
}

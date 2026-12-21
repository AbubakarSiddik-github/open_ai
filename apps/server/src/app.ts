import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { env } from './config/env.js';
import { isAppError } from './lib/errors.js';
import { createOptionalAuth, createRequireAuth } from './middleware/auth.js';
import { PostgresAuthRepository, type AuthRepository } from './repositories/authRepo.js';
import {
  PostgresCommerceRepository,
  type CommerceRepository,
} from './repositories/commerceRepo.js';
import { createAuthRouter } from './routes/auth.js';
import { createCartRouter } from './routes/cart.js';
import { createEvalRouter } from './routes/eval.js';
import { createOrdersRouter } from './routes/orders.js';
import { createProfileRouter } from './routes/profile.js';
import { createRestaurantsRouter } from './routes/restaurants.js';
import { CommerceService } from './services/commerceService.js';
import { OrderSimulator } from './services/orderSimulator.js';

export interface AppDependencies {
  authRepo?: AuthRepository;
  commerceRepo?: CommerceRepository;
  orderStepSeconds?: number;
}

export interface ServerContext {
  app: express.Express;
  authRepo: AuthRepository;
  commerceRepo: CommerceRepository;
  commerceService: CommerceService;
  simulator: OrderSimulator;
}

export function createServerContext(deps: AppDependencies = {}): ServerContext {
  const authRepo = deps.authRepo ?? new PostgresAuthRepository();
  const commerceRepo = deps.commerceRepo ?? new PostgresCommerceRepository();
  const simulator = new OrderSimulator(commerceRepo, deps.orderStepSeconds ?? env.orderStepSeconds);
  const commerceService = new CommerceService(commerceRepo, simulator);

  const requireAuth = createRequireAuth(authRepo);
  const optionalAuth = createOptionalAuth(authRepo);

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
  app.use('/api/cart', createCartRouter(commerceService, requireAuth));
  app.use('/api/orders', createOrdersRouter(commerceService, simulator, requireAuth));

  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found', message: 'Route not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (isAppError(err)) {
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

  return { app, authRepo, commerceRepo, commerceService, simulator };
}

export function createApp(deps: AppDependencies = {}): express.Express {
  return createServerContext(deps).app;
}

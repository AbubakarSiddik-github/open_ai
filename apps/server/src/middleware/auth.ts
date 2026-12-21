import type { NextFunction, Request, Response } from 'express';
import { extractBearerToken } from '../lib/tokens.js';
import type { AuthRepository } from '../repositories/authRepo.js';
import type { AuthUser } from '../types/domain.js';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      bearerToken?: string;
    }
  }
}

export function createRequireAuth(authRepo: AuthRepository) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      if (!token) {
        res.status(401).json({
          error: 'unauthorized',
          message: 'Missing Authorization: Bearer <token> header.',
        });
        return;
      }

      const user = await authRepo.findUserByToken(token);
      if (!user) {
        res.status(401).json({
          error: 'unauthorized',
          message: 'Invalid or expired bearer token.',
        });
        return;
      }

      req.user = user;
      req.bearerToken = token;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function createOptionalAuth(authRepo: AuthRepository) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      if (token) {
        const user = await authRepo.findUserByToken(token);
        if (user) {
          req.user = user;
          req.bearerToken = token;
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

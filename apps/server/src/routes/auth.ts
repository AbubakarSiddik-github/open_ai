import { Router } from 'express';
import { z } from 'zod';
import { resolveCity, SUPPORTED_CITIES } from '../config/cities.js';
import { normalizeAllergens } from '../lib/allergens.js';
import { AppError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import type { AuthRepository } from '../repositories/authRepo.js';
import type { RequestHandler } from 'express';

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, 'Password must be at least 8 characters.'),
  name: z.string().trim().min(1).max(100),
  city: z.string().min(1),
  address: z.string().trim().min(1).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.string()).default([]),
  defaultBudget: z.number().int().positive().max(100_000).default(500),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export function createAuthRouter(
  authRepo: AuthRepository,
  requireAuth: RequestHandler
): Router {
  const router = Router();

  router.post('/signup', async (req, res, next) => {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'invalid_signup',
          'Invalid signup payload.',
          parsed.error.flatten().fieldErrors
        );
      }

      const cityDefault = resolveCity(parsed.data.city);
      if (!cityDefault) {
        throw new AppError(
          400,
          'unsupported_city',
          `Unsupported city "${parsed.data.city}". Supported cities: ${SUPPORTED_CITIES.join(', ')}.`
        );
      }

      const passwordHash = await hashPassword(parsed.data.password);
      const { token, user, expiresAt } = await authRepo.createUserWithPassword({
        email: parsed.data.email,
        passwordHash,
        name: parsed.data.name,
        city: cityDefault.name,
        address: parsed.data.address ?? cityDefault.defaultAddress,
        lat: parsed.data.lat ?? cityDefault.lat,
        lng: parsed.data.lng ?? cityDefault.lng,
        diet: parsed.data.diet,
        allergens: normalizeAllergens(parsed.data.allergens),
        defaultBudget: parsed.data.defaultBudget,
      });

      res.status(201).json({ token, user, expiresAt: expiresAt.toISOString() });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'invalid_login',
          'Email and password are required.',
          parsed.error.flatten().fieldErrors
        );
      }

      const record = await authRepo.findUserByEmailWithPassword(parsed.data.email);
      if (!record || !(await verifyPassword(parsed.data.password, record.passwordHash))) {
        throw new AppError(401, 'invalid_credentials', 'Invalid email or password.');
      }

      const { token, expiresAt } = await authRepo.createTokenForUser(record.user.id, 'web');
      res.json({ token, user: record.user, expiresAt: expiresAt.toISOString() });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', requireAuth, async (req, res, next) => {
    try {
      if (req.bearerToken) {
        await authRepo.revokeToken(req.bearerToken);
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { resolveCity, SUPPORTED_CITIES } from '../config/cities.js';
import { normalizeAllergens } from '../lib/allergens.js';
import { AppError } from '../lib/errors.js';
import type { AuthRepository } from '../repositories/authRepo.js';
import type { UpdateProfileInput } from '../types/domain.js';

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  city: z.string().min(1).optional(),
  address: z.string().trim().min(1).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().int().positive().max(100_000).optional(),
});

export function createProfileRouter(
  authRepo: AuthRepository,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', (req, res) => {
    res.json({ user: req.user });
  });

  router.patch('/', async (req, res, next) => {
    try {
      const parsed = updateProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'invalid_profile_update',
          'Invalid profile update payload.',
          parsed.error.flatten().fieldErrors
        );
      }

      const patch: UpdateProfileInput = {};
      if (parsed.data.name !== undefined) patch.name = parsed.data.name;
      if (parsed.data.address !== undefined) patch.address = parsed.data.address;
      if (parsed.data.diet !== undefined) patch.diet = parsed.data.diet;
      if (parsed.data.defaultBudget !== undefined) patch.defaultBudget = parsed.data.defaultBudget;
      if (parsed.data.allergens !== undefined) {
        patch.allergens = normalizeAllergens(parsed.data.allergens);
      }

      if (parsed.data.city !== undefined) {
        const cityDefault = resolveCity(parsed.data.city);
        if (!cityDefault) {
          throw new AppError(
            400,
            'unsupported_city',
            `Unsupported city "${parsed.data.city}". Supported cities: ${SUPPORTED_CITIES.join(', ')}.`
          );
        }
        patch.city = cityDefault.name;
        if (parsed.data.lat === undefined) patch.lat = cityDefault.lat;
        if (parsed.data.lng === undefined) patch.lng = cityDefault.lng;
      } else {
        if (parsed.data.lat !== undefined) patch.lat = parsed.data.lat;
        if (parsed.data.lng !== undefined) patch.lng = parsed.data.lng;
      }

      const updated = await authRepo.updateUserProfile(req.user!.id, patch);
      res.json({ user: updated });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

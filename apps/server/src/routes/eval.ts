import { Router } from 'express';
import { z } from 'zod';
import { resolveCity, SUPPORTED_CITIES } from '../config/cities.js';
import { normalizeAllergens } from '../lib/allergens.js';
import type { AuthRepository } from '../repositories/authRepo.js';

const evalTokenSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string()).default([]),
  city: z.string().min(1),
  budget: z.number().int().positive().max(100_000).default(500),
});

export function createEvalRouter(authRepo: AuthRepository): Router {
  const router = Router();

  /**
   * Required automated grading contract:
   * POST /api/eval/token
   * Body: { "diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500 }
   * Response: { "token": "..." }
   */
  router.post('/token', async (req, res, next) => {
    try {
      const parsed = evalTokenSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'invalid_profile',
          message: 'Invalid eval profile payload.',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const cityDefault = resolveCity(parsed.data.city);
      if (!cityDefault) {
        res.status(400).json({
          error: 'unsupported_city',
          message: `Unsupported city "${parsed.data.city}". Supported cities: ${SUPPORTED_CITIES.join(', ')}.`,
        });
        return;
      }

      const normalizedAllergens = normalizeAllergens(parsed.data.allergens);
      const { token } = await authRepo.createEvalUserWithToken({
        diet: parsed.data.diet,
        allergens: normalizedAllergens,
        city: cityDefault.name,
        address: cityDefault.defaultAddress,
        lat: cityDefault.lat,
        lng: cityDefault.lng,
        budget: parsed.data.budget,
      });

      res.status(201).json({ token });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

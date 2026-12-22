import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { resolveCity } from '../config/cities.js';
import { normalizeAllergens } from '../lib/allergens.js';
import { AppError } from '../lib/errors.js';
import type { CommerceService, SearchLocation } from '../services/commerceService.js';

const optionalNumber = z.preprocess(
  (v) => (v === undefined || v === '' ? undefined : Number(v)),
  z.number().finite().optional()
);

const optionalInt = z.preprocess(
  (v) => (v === undefined || v === '' ? undefined : Number(v)),
  z.number().int().finite().optional()
);

const optionalBoolean = z.preprocess((v) => {
  if (v === undefined || v === '') return undefined;
  if (v === true || v === 'true' || v === '1') return true;
  if (v === false || v === 'false' || v === '0') return false;
  return v;
}, z.boolean().optional());

const searchQuerySchema = z.object({
  city: z.string().optional(),
  query: z.string().optional(),
  cuisine: z.string().optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  veg: optionalBoolean,
  maxPrice: optionalInt,
  minRating: optionalNumber,
  maxEta: optionalInt,
  openNow: optionalBoolean,
  minSpice: optionalInt,
  maxSpice: optionalInt,
  excludeAllergens: z.string().optional(),
  limit: optionalInt,
  lat: optionalNumber,
  lng: optionalNumber,
});

const menuQuerySchema = z.object({
  query: z.string().optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  veg: optionalBoolean,
  maxPrice: optionalInt,
  maxEta: optionalInt,
  maxEtaMinutes: optionalInt,
  minSpice: optionalInt,
  maxSpice: optionalInt,
  excludeAllergens: z.string().optional(),
});

function resolveSearchLocation(
  reqUser: Express.Request['user'],
  queryCity?: string,
  queryLat?: number,
  queryLng?: number
): SearchLocation {
  if (queryLat !== undefined && queryLng !== undefined) {
    return { lat: queryLat, lng: queryLng, city: queryCity ?? reqUser?.city };
  }
  if (reqUser) {
    return { lat: reqUser.lat, lng: reqUser.lng, city: queryCity ?? reqUser.city };
  }
  const cityDefault = resolveCity(queryCity ?? 'Bengaluru') ?? resolveCity('Bengaluru')!;
  return { lat: cityDefault.lat, lng: cityDefault.lng, city: queryCity ?? cityDefault.name };
}

function parseAllergenCsv(raw?: string): string[] | undefined {
  if (!raw) return undefined;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? normalizeAllergens(list) : undefined;
}

export function createRestaurantsRouter(
  commerceService: CommerceService,
  optionalAuth: RequestHandler
): Router {
  const router = Router();
  router.use(optionalAuth);

  router.get('/', async (req, res, next) => {
    try {
      const parsed = searchQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new AppError(
          400,
          'invalid_query',
          'Invalid restaurant search filters.',
          parsed.error.flatten().fieldErrors
        );
      }
      const q = parsed.data;
      const location = resolveSearchLocation(req.user, q.city, q.lat, q.lng);
      const effectiveDiet = q.diet ?? (q.veg ? 'veg' : undefined);

      const restaurants = await commerceService.searchRestaurants(
        location,
        {
          city: q.city,
          query: q.query,
          cuisine: q.cuisine,
          diet: effectiveDiet,
          maxPrice: q.maxPrice,
          minRating: q.minRating,
          maxEta: q.maxEta,
          openNow: q.openNow,
          minSpice: q.minSpice,
          maxSpice: q.maxSpice,
          excludeAllergens: parseAllergenCsv(q.excludeAllergens),
          limit: q.limit,
        },
        req.user
      );

      res.json({ count: restaurants.length, restaurants });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/menu', async (req, res, next) => {
    try {
      const parsed = menuQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new AppError(
          400,
          'invalid_query',
          'Invalid menu filter parameters.',
          parsed.error.flatten().fieldErrors
        );
      }
      const q = parsed.data;
      const location = resolveSearchLocation(req.user);
      const effectiveDiet = q.diet ?? (q.veg ? 'veg' : undefined);

      const menu = await commerceService.getMenu(
        location,
        req.params.id,
        {
          query: q.query,
          diet: effectiveDiet,
          maxPrice: q.maxPrice,
          maxEta: q.maxEta ?? q.maxEtaMinutes,
          minSpice: q.minSpice,
          maxSpice: q.maxSpice,
          excludeAllergens: parseAllergenCsv(q.excludeAllergens),
        },
        req.user
      );

      res.json(menu);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

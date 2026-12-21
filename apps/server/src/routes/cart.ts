import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import type { CommerceService } from '../services/commerceService.js';

const addItemSchema = z.object({
  dishId: z.string().trim().min(1),
  quantity: z.number().int().min(1).max(50).default(1),
  replaceCart: z.boolean().optional().default(false),
});

const updateItemSchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

export function createCartRouter(
  commerceService: CommerceService,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req, res, next) => {
    try {
      const cart = await commerceService.viewCart(req.user!);
      res.json({ cart });
    } catch (err) {
      next(err);
    }
  });

  router.post('/items', async (req, res, next) => {
    try {
      const parsed = addItemSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'invalid_cart_item',
          'Invalid cart item payload.',
          parsed.error.flatten().fieldErrors
        );
      }
      const cart = await commerceService.addToCart(
        req.user!,
        parsed.data.dishId,
        parsed.data.quantity,
        parsed.data.replaceCart
      );
      res.status(201).json({ cart });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/items/:dishId', async (req, res, next) => {
    try {
      const parsed = updateItemSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'invalid_quantity',
          'Quantity must be an integer between 0 and 50.',
          parsed.error.flatten().fieldErrors
        );
      }
      const cart = await commerceService.updateCartItem(
        req.user!,
        req.params.dishId,
        parsed.data.quantity
      );
      res.json({ cart });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/items/:dishId', async (req, res, next) => {
    try {
      const cart = await commerceService.removeCartItem(req.user!, req.params.dishId);
      res.json({ cart });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/', async (req, res, next) => {
    try {
      const cart = await commerceService.clearCart(req.user!);
      res.json({ cart });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

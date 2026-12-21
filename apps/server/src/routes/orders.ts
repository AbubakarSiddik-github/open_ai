import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import type { CommerceService } from '../services/commerceService.js';
import type { OrderSimulator } from '../services/orderSimulator.js';

const placeOrderSchema = z.object({
  confirmationId: z.string().trim().min(1),
  acknowledgeHighValue: z.boolean().optional(),
  highValueConfirmed: z.boolean().optional(),
});

const cancelOrderSchema = z
  .object({
    reason: z.string().trim().max(250).optional(),
  })
  .optional();

export function createOrdersRouter(
  commerceService: CommerceService,
  simulator: OrderSimulator,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  router.use(requireAuth);

  router.post('/preview', async (req, res, next) => {
    try {
      const preview = await commerceService.previewOrder(req.user!);
      res.json({ preview });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const parsed = placeOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'invalid_order_request',
          'A valid confirmationId from preview_order is required.',
          parsed.error.flatten().fieldErrors
        );
      }
      const order = await commerceService.placeOrder(
        req.user!,
        parsed.data.confirmationId,
        Boolean(parsed.data.acknowledgeHighValue ?? parsed.data.highValueConfirmed)
      );
      res.status(201).json({ order });
    } catch (err) {
      next(err);
    }
  });

  router.get('/', async (req, res, next) => {
    try {
      const orders = await commerceService.listOrders(req.user!);
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  });

  // Server-Sent Events live status stream for G3
  router.get('/:id/stream', async (req, res, next) => {
    try {
      const order = await commerceService.getOrder(req.user!, req.params.id);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const send = (data: unknown) => {
        res.write(`data: ${JSON.stringify(data)}\n\n`);
      };

      send(order);

      if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
        res.end();
        return;
      }

      const unsubscribe = simulator.subscribe(order.id, (updated) => {
        send(updated);
        if (updated.status === 'DELIVERED' || updated.status === 'CANCELLED') {
          unsubscribe();
          res.end();
        }
      });

      const heartbeat = setInterval(() => {
        res.write(': ping\n\n');
      }, 15_000);
      heartbeat.unref();

      req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const order = await commerceService.getOrder(req.user!, req.params.id);
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/cancel', async (req, res, next) => {
    try {
      const parsed = cancelOrderSchema.safeParse(req.body);
      const order = await commerceService.cancelOrder(
        req.user!,
        req.params.id,
        parsed.success ? parsed.data?.reason : undefined
      );
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

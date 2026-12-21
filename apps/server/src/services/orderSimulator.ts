import { EventEmitter } from 'node:events';
import { ORDER_LIFECYCLE, type OrderStatus, type OrderView } from '../types/domain.js';

export interface OrderStatusAdvancer {
  advanceOrderStatus(
    orderId: string,
    expectedStatus: OrderStatus,
    nextStatus: OrderStatus,
    note?: string
  ): Promise<OrderView | null>;
  listActiveOrdersForResume(): Promise<Array<{ id: string; status: OrderStatus }>>;
}

function nextLifecycleStatus(current: OrderStatus): OrderStatus | null {
  if (current === 'CANCELLED' || current === 'DELIVERED') return null;
  const idx = ORDER_LIFECYCLE.indexOf(current);
  if (idx === -1 || idx + 1 >= ORDER_LIFECYCLE.length) return null;
  return ORDER_LIFECYCLE[idx + 1];
}

const STATUS_NOTES: Record<Exclude<OrderStatus, 'PLACED' | 'CANCELLED'>, string> = {
  ACCEPTED: 'Restaurant accepted your order.',
  PREPARING: 'Kitchen is preparing your dishes.',
  OUT_FOR_DELIVERY: 'Delivery partner picked up your order.',
  DELIVERED: 'Order delivered. Enjoy your meal!',
};

export class OrderSimulator {
  private readonly stepMs: number;
  private readonly advancer: OrderStatusAdvancer;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly emitter = new EventEmitter();

  constructor(advancer: OrderStatusAdvancer, stepSeconds: number) {
    this.advancer = advancer;
    this.stepMs = Math.max(100, stepSeconds * 1000);
    this.emitter.setMaxListeners(100);
  }

  schedule(orderId: string, currentStatus: OrderStatus): void {
    this.cancelTimer(orderId);
    const next = nextLifecycleStatus(currentStatus);
    if (!next) return;

    const timer = setTimeout(() => {
      this.timers.delete(orderId);
      void this.tick(orderId, currentStatus, next);
    }, this.stepMs);
    timer.unref();
    this.timers.set(orderId, timer);
  }

  private async tick(
    orderId: string,
    expectedStatus: OrderStatus,
    nextStatus: OrderStatus
  ): Promise<void> {
    try {
      const note =
        nextStatus !== 'PLACED' && nextStatus !== 'CANCELLED'
          ? STATUS_NOTES[nextStatus]
          : undefined;

      const updated = await this.advancer.advanceOrderStatus(
        orderId,
        expectedStatus,
        nextStatus,
        note
      );
      if (!updated) {
        // Order was likely cancelled or already advanced elsewhere; stop simulating.
        return;
      }
      this.emitter.emit(orderId, updated);
      this.schedule(orderId, updated.status);
    } catch (err) {
      console.error(`[order-simulator] failed advancing ${orderId}:`, err);
    }
  }

  notify(order: OrderView): void {
    if (order.status === 'CANCELLED' || order.status === 'DELIVERED') {
      this.cancelTimer(order.id);
    }
    this.emitter.emit(order.id, order);
  }

  subscribe(orderId: string, listener: (order: OrderView) => void): () => void {
    this.emitter.on(orderId, listener);
    return () => {
      this.emitter.off(orderId, listener);
    };
  }

  cancelTimer(orderId: string): void {
    const existing = this.timers.get(orderId);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(orderId);
    }
  }

  async resumeActiveOrders(): Promise<number> {
    const active = await this.advancer.listActiveOrdersForResume();
    for (const order of active) {
      this.schedule(order.id, order.status);
    }
    return active.length;
  }

  stopAll(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.emitter.removeAllListeners();
  }
}

import type pg from 'pg';
import { getPool } from '../db/pool.js';

export interface GuardrailEvent {
  userId: string | null;
  tool: string;
  code: string;
  dishId?: string;
  restaurantId?: string;
  message?: string;
  metadata?: Record<string, unknown>;
  timestamp: string;
}

export interface GuardrailEventLogger {
  log(event: Omit<GuardrailEvent, 'timestamp'>): Promise<void>;
  listRecent?(userId?: string, limit?: number): Promise<GuardrailEvent[]>;
}

export class PostgresGuardrailLogger implements GuardrailEventLogger {
  private readonly poolGetter: () => pg.Pool;

  constructor(poolGetter: () => pg.Pool = getPool) {
    this.poolGetter = poolGetter;
  }

  async log(event: Omit<GuardrailEvent, 'timestamp'>): Promise<void> {
    try {
      await this.poolGetter().query(
        `INSERT INTO guardrail_events (user_id, tool, code, dish_id, restaurant_id, message, metadata)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          event.userId,
          event.tool,
          event.code,
          event.dishId ?? null,
          event.restaurantId ?? null,
          event.message ?? null,
          JSON.stringify(event.metadata ?? {}),
        ]
      );
    } catch (err) {
      // Never fail the security rejection itself just because audit logging had a transient DB error
      console.error('[guardrail-logger] failed persisting event:', event.code, err);
    }
  }

  async listRecent(userId?: string, limit = 100): Promise<GuardrailEvent[]> {
    const clamped = Math.min(Math.max(limit, 1), 500);
    const result = userId
      ? await this.poolGetter().query(
          `SELECT user_id, tool, code, dish_id, restaurant_id, message, metadata, created_at
           FROM guardrail_events WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
          [userId, clamped]
        )
      : await this.poolGetter().query(
          `SELECT user_id, tool, code, dish_id, restaurant_id, message, metadata, created_at
           FROM guardrail_events ORDER BY created_at DESC LIMIT $1`,
          [clamped]
        );

    return result.rows.map((r) => ({
      userId: r.user_id,
      tool: r.tool,
      code: r.code,
      dishId: r.dish_id ?? undefined,
      restaurantId: r.restaurant_id ?? undefined,
      message: r.message ?? undefined,
      metadata: r.metadata ?? {},
      timestamp: new Date(r.created_at).toISOString(),
    }));
  }
}

export class InMemoryGuardrailLogger implements GuardrailEventLogger {
  readonly events: GuardrailEvent[] = [];

  async log(event: Omit<GuardrailEvent, 'timestamp'>): Promise<void> {
    this.events.push({
      ...event,
      timestamp: new Date().toISOString(),
    });
  }

  async listRecent(userId?: string, limit = 100): Promise<GuardrailEvent[]> {
    const filtered = userId ? this.events.filter((e) => e.userId === userId) : this.events;
    return filtered.slice(-limit).reverse();
  }
}

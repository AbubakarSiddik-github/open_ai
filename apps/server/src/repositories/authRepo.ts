import crypto from 'node:crypto';
import type pg from 'pg';
import { env } from '../config/env.js';
import { getPool } from '../db/pool.js';
import { generateOpaqueToken, hashToken } from '../lib/tokens.js';
import type { AuthUser, CreateEvalUserInput, CreatedTokenResult, DietType } from '../types/domain.js';

export interface AuthRepository {
  createEvalUserWithToken(input: CreateEvalUserInput): Promise<CreatedTokenResult>;
  findUserByToken(rawToken: string): Promise<AuthUser | null>;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  default_budget: number;
  is_eval_user: boolean;
}

function mapUserRow(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: row.allergens ?? [],
    defaultBudget: row.default_budget,
    isEvalUser: row.is_eval_user,
  };
}

export class PostgresAuthRepository implements AuthRepository {
  private readonly poolGetter: () => pg.Pool;

  constructor(poolGetter: () => pg.Pool = getPool) {
    this.poolGetter = poolGetter;
  }

  async createEvalUserWithToken(input: CreateEvalUserInput): Promise<CreatedTokenResult> {
    const pool = this.poolGetter();
    const client = await pool.connect();

    const shortId = crypto.randomUUID().slice(0, 8);
    const email = `eval_${crypto.randomUUID()}@twiggy.local`;
    const name = `Eval User ${shortId}`;
    const rawToken = generateOpaqueToken('twg_eval');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + env.evalTokenTtlHours * 60 * 60 * 1000);

    try {
      await client.query('BEGIN');

      const userResult = await client.query<UserRow>(
        `INSERT INTO users (email, password_hash, name, city, address, lat, lng, diet, allergens, default_budget, is_eval_user)
         VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8::text[], $9, true)
         RETURNING id, email, name, city, address, lat, lng, diet, allergens, default_budget, is_eval_user`,
        [
          email,
          name,
          input.city,
          input.address,
          input.lat,
          input.lng,
          input.diet,
          input.allergens,
          input.budget,
        ]
      );
      const user = mapUserRow(userResult.rows[0]);

      await client.query(
        `INSERT INTO auth_tokens (user_id, token_hash, label, expires_at)
         VALUES ($1, $2, 'eval', $3)`,
        [user.id, tokenHash, expiresAt.toISOString()]
      );

      await client.query('COMMIT');

      return { token: rawToken, user, expiresAt };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async findUserByToken(rawToken: string): Promise<AuthUser | null> {
    const pool = this.poolGetter();
    const tokenHash = hashToken(rawToken);

    const result = await pool.query<UserRow>(
      `SELECT u.id, u.email, u.name, u.city, u.address, u.lat, u.lng,
              u.diet, u.allergens, u.default_budget, u.is_eval_user
       FROM auth_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1
         AND t.revoked_at IS NULL
         AND t.expires_at > now()
       LIMIT 1`,
      [tokenHash]
    );

    return result.rows[0] ? mapUserRow(result.rows[0]) : null;
  }
}

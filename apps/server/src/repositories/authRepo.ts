import crypto from 'node:crypto';
import type pg from 'pg';
import { env } from '../config/env.js';
import { getPool } from '../db/pool.js';
import { AppError } from '../lib/errors.js';
import { generateOpaqueToken, hashToken } from '../lib/tokens.js';
import type {
  AuthUser,
  CreatedTokenResult,
  CreateEvalUserInput,
  CreatePasswordUserInput,
  DietType,
  UpdateProfileInput,
} from '../types/domain.js';

export interface AuthUserWithPassword {
  user: AuthUser;
  passwordHash: string | null;
}

export interface AuthRepository {
  createEvalUserWithToken(input: CreateEvalUserInput): Promise<CreatedTokenResult>;
  createUserWithPassword(input: CreatePasswordUserInput): Promise<CreatedTokenResult>;
  findUserByEmailWithPassword(email: string): Promise<AuthUserWithPassword | null>;
  createTokenForUser(userId: string, label?: string): Promise<{ token: string; expiresAt: Date }>;
  revokeToken(rawToken: string): Promise<boolean>;
  findUserByToken(rawToken: string): Promise<AuthUser | null>;
  updateUserProfile(userId: string, patch: UpdateProfileInput): Promise<AuthUser>;
}

interface UserRow {
  id: string;
  email: string;
  password_hash?: string | null;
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

const USER_COLUMNS =
  'id, email, name, city, address, lat, lng, diet, allergens, default_budget, is_eval_user';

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
         RETURNING ${USER_COLUMNS}`,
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

  async createUserWithPassword(input: CreatePasswordUserInput): Promise<CreatedTokenResult> {
    const pool = this.poolGetter();
    const client = await pool.connect();
    const normalizedEmail = input.email.trim().toLowerCase();
    const rawToken = generateOpaqueToken('twg');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + env.tokenTtlHours * 60 * 60 * 1000);

    try {
      await client.query('BEGIN');

      const userResult = await client.query<UserRow>(
        `INSERT INTO users (email, password_hash, name, city, address, lat, lng, diet, allergens, default_budget, is_eval_user)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::text[], $10, false)
         RETURNING ${USER_COLUMNS}`,
        [
          normalizedEmail,
          input.passwordHash,
          input.name,
          input.city,
          input.address,
          input.lat,
          input.lng,
          input.diet,
          input.allergens,
          input.defaultBudget,
        ]
      );
      const user = mapUserRow(userResult.rows[0]);

      await client.query(
        `INSERT INTO auth_tokens (user_id, token_hash, label, expires_at)
         VALUES ($1, $2, 'web', $3)`,
        [user.id, tokenHash, expiresAt.toISOString()]
      );

      await client.query('COMMIT');
      return { token: rawToken, user, expiresAt };
    } catch (err) {
      await client.query('ROLLBACK');
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === '23505') {
        throw new AppError(409, 'email_exists', 'An account with this email already exists.');
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async findUserByEmailWithPassword(email: string): Promise<AuthUserWithPassword | null> {
    const pool = this.poolGetter();
    const result = await pool.query<UserRow>(
      `SELECT ${USER_COLUMNS}, password_hash
       FROM users
       WHERE email = $1
       LIMIT 1`,
      [email.trim().toLowerCase()]
    );
    const row = result.rows[0];
    if (!row) return null;
    return { user: mapUserRow(row), passwordHash: row.password_hash ?? null };
  }

  async createTokenForUser(
    userId: string,
    label = 'web'
  ): Promise<{ token: string; expiresAt: Date }> {
    const pool = this.poolGetter();
    const rawToken = generateOpaqueToken('twg');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + env.tokenTtlHours * 60 * 60 * 1000);

    await pool.query(
      `INSERT INTO auth_tokens (user_id, token_hash, label, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [userId, tokenHash, label, expiresAt.toISOString()]
    );
    return { token: rawToken, expiresAt };
  }

  async revokeToken(rawToken: string): Promise<boolean> {
    const pool = this.poolGetter();
    const tokenHash = hashToken(rawToken);
    const result = await pool.query(
      `UPDATE auth_tokens
       SET revoked_at = now()
       WHERE token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash]
    );
    return (result.rowCount ?? 0) > 0;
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

  async updateUserProfile(userId: string, patch: UpdateProfileInput): Promise<AuthUser> {
    const pool = this.poolGetter();
    const fields: string[] = [];
    const values: unknown[] = [];

    const addField = (column: string, value: unknown, cast = ''): void => {
      values.push(value);
      fields.push(`${column} = $${values.length}${cast}`);
    };

    if (patch.name !== undefined) addField('name', patch.name);
    if (patch.city !== undefined) addField('city', patch.city);
    if (patch.address !== undefined) addField('address', patch.address);
    if (patch.lat !== undefined) addField('lat', patch.lat);
    if (patch.lng !== undefined) addField('lng', patch.lng);
    if (patch.diet !== undefined) addField('diet', patch.diet);
    if (patch.allergens !== undefined) addField('allergens', patch.allergens, '::text[]');
    if (patch.defaultBudget !== undefined) addField('default_budget', patch.defaultBudget);

    if (fields.length === 0) {
      const existing = await pool.query<UserRow>(
        `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`,
        [userId]
      );
      if (!existing.rows[0]) throw new AppError(404, 'user_not_found', 'User not found.');
      return mapUserRow(existing.rows[0]);
    }

    values.push(userId);
    const result = await pool.query<UserRow>(
      `UPDATE users
       SET ${fields.join(', ')}
       WHERE id = $${values.length}
       RETURNING ${USER_COLUMNS}`,
      values
    );

    if (!result.rows[0]) {
      throw new AppError(404, 'user_not_found', 'User not found.');
    }
    return mapUserRow(result.rows[0]);
  }
}

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { generateOpaqueToken, hashToken } from '../src/lib/tokens.js';
import type { AuthRepository, AuthUserWithPassword } from '../src/repositories/authRepo.js';
import type {
  AuthUser,
  CreatedTokenResult,
  CreateEvalUserInput,
  CreatePasswordUserInput,
  UpdateProfileInput,
} from '../src/types/domain.js';

class InMemoryAuthRepo implements AuthRepository {
  private readonly usersById = new Map<string, { user: AuthUser; passwordHash: string | null }>();
  private readonly tokenToUserId = new Map<string, string>();

  async createEvalUserWithToken(input: CreateEvalUserInput): Promise<CreatedTokenResult> {
    const token = generateOpaqueToken('twg_eval');
    const user: AuthUser = {
      id: crypto.randomUUID(),
      email: `eval_${crypto.randomUUID()}@twiggy.local`,
      name: 'Eval User',
      city: input.city,
      address: input.address,
      lat: input.lat,
      lng: input.lng,
      diet: input.diet,
      allergens: input.allergens,
      defaultBudget: input.budget,
      isEvalUser: true,
    };
    this.usersById.set(user.id, { user, passwordHash: null });
    this.tokenToUserId.set(hashToken(token), user.id);
    return { token, user, expiresAt: new Date(Date.now() + 3600_000) };
  }

  async createUserWithPassword(input: CreatePasswordUserInput): Promise<CreatedTokenResult> {
    const user: AuthUser = {
      id: crypto.randomUUID(),
      email: input.email.toLowerCase(),
      name: input.name,
      city: input.city,
      address: input.address,
      lat: input.lat,
      lng: input.lng,
      diet: input.diet,
      allergens: input.allergens,
      defaultBudget: input.defaultBudget,
      isEvalUser: false,
    };
    this.usersById.set(user.id, { user, passwordHash: input.passwordHash });
    const token = generateOpaqueToken('twg');
    this.tokenToUserId.set(hashToken(token), user.id);
    return { token, user, expiresAt: new Date(Date.now() + 3600_000) };
  }

  async findUserByEmailWithPassword(email: string): Promise<AuthUserWithPassword | null> {
    const lower = email.toLowerCase();
    for (const entry of this.usersById.values()) {
      if (entry.user.email === lower) return entry;
    }
    return null;
  }

  async createTokenForUser(userId: string): Promise<{ token: string; expiresAt: Date }> {
    const token = generateOpaqueToken('twg');
    this.tokenToUserId.set(hashToken(token), userId);
    return { token, expiresAt: new Date(Date.now() + 3600_000) };
  }

  async revokeToken(rawToken: string): Promise<boolean> {
    return this.tokenToUserId.delete(hashToken(rawToken));
  }

  async findUserByToken(rawToken: string): Promise<AuthUser | null> {
    const userId = this.tokenToUserId.get(hashToken(rawToken));
    return userId ? (this.usersById.get(userId)?.user ?? null) : null;
  }

  async updateUserProfile(userId: string, patch: UpdateProfileInput): Promise<AuthUser> {
    const entry = this.usersById.get(userId);
    if (!entry) throw new Error('not found');
    const updated: AuthUser = { ...entry.user, ...patch };
    entry.user = updated;
    return updated;
  }
}

async function withServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = createApp({ authRepo: new InMemoryAuthRepo() });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('POST /api/eval/token', () => {
  it('creates an isolated user for each supported diet and normalizes allergens', async () => {
    await withServer(async (baseUrl) => {
      const diets = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
      const tokens = new Set<string>();

      for (const diet of diets) {
        const res = await fetch(`${baseUrl}/api/eval/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            diet,
            allergens: ['Peanuts', 'tree nuts'],
            city: 'Bengaluru',
            budget: 500,
          }),
        });
        assert.equal(res.status, 201);
        const body = (await res.json()) as { token: string };
        assert.ok(typeof body.token === 'string' && body.token.length > 20);
        assert.equal(tokens.has(body.token), false);
        tokens.add(body.token);

        const meRes = await fetch(`${baseUrl}/api/me`, {
          headers: { Authorization: `Bearer ${body.token}` },
        });
        assert.equal(meRes.status, 200);
        const me = (await meRes.json()) as { user: AuthUser };
        assert.equal(me.user.diet, diet);
        assert.equal(me.user.city, 'Bengaluru');
        assert.deepEqual(me.user.allergens, ['peanut', 'tree_nut']);
        assert.equal(me.user.defaultBudget, 500);
        assert.equal(me.user.isEvalUser, true);
      }
    });
  });

  it('rejects invalid diet, unsupported city, and missing/bad bearer tokens', async () => {
    await withServer(async (baseUrl) => {
      const badDiet = await fetch(`${baseUrl}/api/eval/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ diet: 'keto', allergens: [], city: 'Mumbai', budget: 500 }),
      });
      assert.equal(badDiet.status, 400);

      const badCity = await fetch(`${baseUrl}/api/eval/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Atlantis', budget: 500 }),
      });
      assert.equal(badCity.status, 400);

      const noAuth = await fetch(`${baseUrl}/api/me`);
      assert.equal(noAuth.status, 401);

      const wrongAuth = await fetch(`${baseUrl}/api/me`, {
        headers: { Authorization: 'Bearer invalid_token' },
      });
      assert.equal(wrongAuth.status, 401);
    });
  });
});

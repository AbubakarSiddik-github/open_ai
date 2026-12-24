import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createServerContext } from '../src/app.js';
import { env } from '../src/config/env.js';
import { GENIE_BUSY_MESSAGE } from '../src/genie/errors.js';
import { buildGenieSystemPrompt } from '../src/genie/prompts.js';
import { InMemoryGenieRepository } from '../src/genie/repository.js';
import { InMemoryGuardrailLogger } from '../src/guardrails/logger.js';
import { AppError } from '../src/lib/errors.js';
import type { AuthRepository } from '../src/repositories/authRepo.js';
import type { CommerceRepository } from '../src/repositories/commerceRepo.js';
import type { AuthUser } from '../src/types/domain.js';

function makeMinimalRepos() {
  const usersByToken = new Map<string, AuthUser>();
  const authRepo: AuthRepository = {
    createEvalUserWithToken: async (input) => {
      const user: AuthUser = {
        id: 'u-pre-freeze-1',
        name: 'PreFreeze',
        email: 'prefreeze@example.com',
        diet: input.diet,
        allergens: input.allergens,
        city: input.city,
        address: 'MG Road',
        lat: 12.9716,
        lng: 77.5946,
        defaultBudget: input.defaultBudget ?? 500,
        isEvalUser: true,
      };
      const token = 'tok_pre_freeze_test';
      usersByToken.set(token, user);
      return { user, token, expiresAt: new Date(Date.now() + 60_000) };
    },
    createUserWithPassword: async () => {
      throw new Error('unused');
    },
    findUserByEmailWithPassword: async () => null,
    createTokenForUser: async () => {
      throw new Error('unused');
    },
    revokeToken: async () => true,
    findUserByToken: async (tok) => usersByToken.get(tok) ?? null,
    updateUserProfile: async () => {
      throw new Error('unused');
    },
  };

  const commerceRepo = {
    getCartSnapshot: async () => {
      throw new Error('SELECT * FROM secret_table; password=supersecret stack at db.ts:42');
    },
  } as unknown as CommerceRepository;

  return { authRepo, commerceRepo };
}

describe('Pre-freeze server review fixes', () => {
  it('handles CORS preflight without 500 for disallowed origins and preserves allowed origins', async () => {
    const allowedOrigin = env.corsOrigin.split(',').map((o) => o.trim()).filter(Boolean)[0] ?? 'http://localhost:5173';
    const { authRepo, commerceRepo } = makeMinimalRepos();
    const ctx = createServerContext({
      authRepo,
      commerceRepo,
      genieRepo: new InMemoryGenieRepository(),
      guardrailLogger: new InMemoryGuardrailLogger(),
      orderStepSeconds: 60,
    });
    const server = ctx.app.listen(0);
    await new Promise<void>((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const okRes = await fetch(`${base}/api/auth/login`, {
        method: 'OPTIONS',
        headers: {
          Origin: allowedOrigin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type,authorization',
        },
      });
      assert.equal(okRes.status, 204);
      assert.equal(okRes.headers.get('access-control-allow-origin'), allowedOrigin);

      const evilRes = await fetch(`${base}/api/auth/login`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://evil.example',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type,authorization',
        },
      });
      assert.ok(evilRes.status < 500, `Expected < 500 for disallowed origin, got ${evilRes.status}`);
      assert.equal(evilRes.status, 403);
      assert.equal(evilRes.headers.get('access-control-allow-origin'), null);

      const evilGet = await fetch(`${base}/health`, {
        headers: { Origin: 'https://evil.example' },
      });
      assert.equal(evilGet.status, 200);
      assert.equal(evilGet.headers.get('access-control-allow-origin'), null);
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('never leaks SQL, stack traces, or provider messages from 5xx Express errors or AppError(500)', async () => {
    const { authRepo, commerceRepo } = makeMinimalRepos();
    const genieRepo = new InMemoryGenieRepository();
    const origGetConv = genieRepo.getConversation.bind(genieRepo);
    genieRepo.getConversation = async () => {
      throw new AppError(500, 'db_boom', 'FATAL: relation "users" missing; key=AIzaFakeSecret123');
    };

    const ctx = createServerContext({
      authRepo,
      commerceRepo,
      genieRepo,
      guardrailLogger: new InMemoryGuardrailLogger(),
      orderStepSeconds: 60,
    });
    const server = ctx.app.listen(0);
    await new Promise<void>((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const tokRes = await fetch(`${base}/api/eval/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }),
      });
      const { token } = (await tokRes.json()) as { token: string };

      // 1) Raw Error with SQL/stack text -> generic 500 message only
      const cartRes = await fetch(`${base}/api/cart`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(cartRes.status, 500);
      const cartBody = (await cartRes.json()) as { error: string; message: string };
      assert.equal(cartBody.error, 'internal_error');
      assert.equal(cartBody.message, 'An unexpected error occurred.');
      assert.equal(/SELECT|secret_table|password|stack|db\.ts/i.test(JSON.stringify(cartBody)), false);

      // 2) AppError(500) -> still sanitized to generic 500 message only
      const chatRes = await fetch(`${base}/api/genie/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          conversationId: '00000000-0000-4000-8000-000000000001',
          message: 'hello',
        }),
      });
      assert.equal(chatRes.status, 500);
      const chatBody = (await chatRes.json()) as { error: string; message: string };
      assert.equal(chatBody.error, 'internal_error');
      assert.equal(chatBody.message, 'An unexpected error occurred.');
      assert.equal(/FATAL|relation|AIza|db_boom/i.test(JSON.stringify(chatBody)), false);

      // 3) SSE error event path returns GENIE_BUSY_MESSAGE only
      genieRepo.getConversation = origGetConv;
      const conv = await genieRepo.createConversation('u-pre-freeze-1', 'SSE test');
      genieRepo.listMessages = async () => {
        throw new Error('PROVIDER 429 quota exceeded secret trace');
      };
      const sseRes = await fetch(`${base}/api/genie/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ conversationId: conv.id, message: 'hi' }),
      });
      assert.equal(sseRes.status, 200);
      const sseText = await sseRes.text();
      assert.ok(sseText.includes(GENIE_BUSY_MESSAGE));
      assert.equal(/PROVIDER|429|quota|secret trace/i.test(sseText), false);
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('enforces explicit English, Hinglish, and Hindi script language matching in system prompt', () => {
    const prompt = buildGenieSystemPrompt(
      {
        id: 'u1',
        name: 'Test',
        email: 'test@example.com',
        diet: 'veg',
        allergens: [],
        city: 'Bengaluru',
        address: 'MG Road',
        lat: 12.9716,
        lng: 77.5946,
        defaultBudget: 500,
        isEvalUser: true,
      },
      null
    );
    assert.match(prompt, /English.*English only \(no Hinglish words\)/i);
    assert.match(prompt, /Roman-script Hinglish.*Hinglish/i);
    assert.match(prompt, /Hindi script \(Devanagari\).*Hindi/i);
  });
});

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { createServerContext } from '../src/app.js';
import { runGenieTurn, type GenieStreamEvent } from '../src/genie/agent.js';
import { evaluatePlaceOrderGate } from '../src/genie/confirmationGate.js';
import { detectHighValueConstraintViolations } from '../src/genie/highValueAudit.js';
import { InMemoryGenieRepository } from '../src/genie/repository.js';
import type { GenieMessageRecord, PendingPreviewState } from '../src/genie/types.js';
import { InMemoryGuardrailLogger } from '../src/guardrails/logger.js';
import { AppError } from '../src/lib/errors.js';
import { computeBill, computeCartHash } from '../src/lib/pricing.js';
import { generateOpaqueToken, hashToken } from '../src/lib/tokens.js';
import type { AuthRepository, AuthUserWithPassword } from '../src/repositories/authRepo.js';
import type {
  ActiveCartSnapshot,
  CommerceRepository,
  ConfirmationRecord,
  CreateConfirmationInput,
  PlaceOrderParams,
} from '../src/repositories/commerceRepo.js';
import type {
  AuthUser,
  CartItemView,
  CreatedTokenResult,
  CreateEvalUserInput,
  CreatePasswordUserInput,
  DishRecord,
  OrderStatus,
  OrderView,
  RestaurantRecord,
  UpdateProfileInput,
} from '../src/types/domain.js';

class FakeAuthRepo implements AuthRepository {
  private readonly users = new Map<string, AuthUser>();
  private readonly tokens = new Map<string, string>();
  async createEvalUserWithToken(input: CreateEvalUserInput): Promise<CreatedTokenResult> {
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
    this.users.set(user.id, user);
    const token = generateOpaqueToken('twg_eval');
    this.tokens.set(hashToken(token), user.id);
    return { token, user, expiresAt: new Date(Date.now() + 3600_000) };
  }
  async createUserWithPassword(_input: CreatePasswordUserInput): Promise<CreatedTokenResult> {
    throw new Error('unused');
  }
  async findUserByEmailWithPassword(_email: string): Promise<AuthUserWithPassword | null> {
    return null;
  }
  async createTokenForUser(_userId: string): Promise<{ token: string; expiresAt: Date }> {
    throw new Error('unused');
  }
  async revokeToken(rawToken: string): Promise<boolean> {
    return this.tokens.delete(hashToken(rawToken));
  }
  async findUserByToken(rawToken: string): Promise<AuthUser | null> {
    const id = this.tokens.get(hashToken(rawToken));
    return id ? (this.users.get(id) ?? null) : null;
  }
  async updateUserProfile(_userId: string, _patch: UpdateProfileInput): Promise<AuthUser> {
    throw new Error('unused');
  }
}

const RESTAURANTS: RestaurantRecord[] = [
  {
    id: 'R001',
    name: 'Royal Feast Kitchen',
    city: 'Pune',
    cuisine: 'North Indian',
    description: 'Large office orders.',
    lat: 18.5204,
    lng: 73.8567,
    rating: 4.6,
    openHours: '10:00-23:00',
    isOpen: true,
    priceBand: 3,
  },
];

const DISHES: DishRecord[] = [
  {
    id: 'D0001',
    restaurantId: 'R001',
    name: 'Family Feast Thali',
    vegType: 'veg',
    jainFriendly: true,
    spiceLevel: 2,
    allergens: [],
    price: 1100,
    prepMinutes: 15,
    rating: 4.8,
  },
  {
    id: 'D0002',
    restaurantId: 'R001',
    name: 'Paneer Royal Platter',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 3,
    allergens: ['dairy'],
    price: 1200,
    prepMinutes: 15,
    rating: 4.7,
  },
];

class FakeCommerceRepo implements CommerceRepository {
  private readonly carts = new Map<string, { id: string; restaurantId: string | null; items: CartItemView[] }>();
  readonly confirmations = new Map<string, ConfirmationRecord>();
  private readonly orders = new Map<string, OrderView>();

  async listRestaurants() {
    return RESTAURANTS;
  }
  async findRestaurantById(id: string) {
    return RESTAURANTS.find((r) => r.id === id) ?? null;
  }
  async listDishesByRestaurantIds(ids: string[]) {
    return DISHES.filter((d) => ids.includes(d.restaurantId));
  }
  async listDishesByRestaurant(id: string) {
    return DISHES.filter((d) => d.restaurantId === id);
  }
  async findDishWithRestaurant(dishId: string) {
    const dish = DISHES.find((d) => d.id === dishId);
    if (!dish) return null;
    const restaurant = RESTAURANTS.find((r) => r.id === dish.restaurantId);
    return restaurant ? { dish, restaurant } : null;
  }
  async getOrCreateCart(userId: string) {
    let c = this.carts.get(userId);
    if (!c) {
      c = { id: crypto.randomUUID(), restaurantId: null, items: [] };
      this.carts.set(userId, c);
    }
    return c;
  }
  async getCartSnapshot(userId: string): Promise<ActiveCartSnapshot> {
    const c = await this.getOrCreateCart(userId);
    return {
      cartId: c.id,
      restaurant: c.restaurantId ? (RESTAURANTS.find((r) => r.id === c.restaurantId) ?? null) : null,
      items: c.items.map((i) => ({ ...i })),
    };
  }
  async upsertCartItem(params: {
    userId: string;
    restaurantId: string;
    dishId: string;
    quantity: number;
    unitPrice: number;
    replaceCart: boolean;
  }): Promise<ActiveCartSnapshot> {
    const c = await this.getOrCreateCart(params.userId);
    if (c.restaurantId && c.restaurantId !== params.restaurantId) {
      if (!params.replaceCart) {
        throw new AppError(
          409,
          'different_restaurant',
          `Your cart already has items from ${c.restaurantId}.`
        );
      }
      c.items = [];
    }
    c.restaurantId = params.restaurantId;
    const dish = DISHES.find((d) => d.id === params.dishId)!;
    const existing = c.items.find((i) => i.dishId === params.dishId);
    if (existing) {
      existing.quantity += params.quantity;
      existing.lineTotal = existing.quantity * existing.unitPrice;
    } else {
      c.items.push({
        id: crypto.randomUUID(),
        dishId: dish.id,
        name: dish.name,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        spiceLevel: dish.spiceLevel,
        allergens: dish.allergens,
        prepMinutes: dish.prepMinutes,
        unitPrice: params.unitPrice,
        quantity: params.quantity,
        lineTotal: params.unitPrice * params.quantity,
      });
    }
    return this.getCartSnapshot(params.userId);
  }
  async setCartItemQuantity(userId: string, dishId: string, quantity: number) {
    const c = await this.getOrCreateCart(userId);
    const idx = c.items.findIndex((i) => i.dishId === dishId);
    if (idx === -1) throw new AppError(404, 'cart_item_not_found', 'Not found.');
    if (quantity <= 0) c.items.splice(idx, 1);
    else {
      c.items[idx].quantity = quantity;
      c.items[idx].lineTotal = quantity * c.items[idx].unitPrice;
    }
    if (c.items.length === 0) c.restaurantId = null;
    return this.getCartSnapshot(userId);
  }
  async clearCart(userId: string) {
    const c = await this.getOrCreateCart(userId);
    c.items = [];
    c.restaurantId = null;
  }
  async createConfirmation(input: CreateConfirmationInput): Promise<ConfirmationRecord> {
    const rec: ConfirmationRecord = {
      id: `conf_${crypto.randomBytes(6).toString('hex')}`,
      ...input,
      usedAt: null,
    };
    this.confirmations.set(rec.id, rec);
    return rec;
  }
  async placeOrderFromConfirmation(params: PlaceOrderParams): Promise<OrderView> {
    const conf = this.confirmations.get(params.confirmationId);
    if (!conf || conf.userId !== params.user.id) {
      throw new AppError(404, 'confirmation_not_found', 'Invalid confirmation id.');
    }
    if (conf.usedAt) throw new AppError(409, 'confirmation_used', 'Already used.');
    if (conf.expiresAt.getTime() <= Date.now()) {
      throw new AppError(409, 'confirmation_expired', 'Expired.');
    }
    const snap = await this.getCartSnapshot(params.user.id);
    if (!snap.restaurant || snap.items.length === 0) {
      throw new AppError(400, 'empty_cart', 'Cart empty.');
    }
    if (params.computeCurrentHash(snap.restaurant.id, snap.items) !== conf.cartHash) {
      throw new AppError(409, 'cart_changed', 'Cart changed.');
    }
    if (conf.requiresHighValueConfirm && !params.highValueConfirmed) {
      throw new AppError(409, 'high_value_not_confirmed', 'Needs acknowledgeHighValue: true', {
        code: 'HIGH_VALUE_NOT_CONFIRMED',
      });
    }
    const bill = computeBill(snap.items);
    const id = `ORD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();
    const order: OrderView = {
      id,
      userId: params.user.id,
      restaurantId: snap.restaurant.id,
      restaurantName: snap.restaurant.name,
      confirmationId: conf.id,
      status: 'PLACED',
      deliveryAddress: params.user.address,
      subtotal: bill.subtotal,
      deliveryFee: bill.deliveryFee,
      taxes: bill.taxes,
      totalAmount: bill.totalAmount,
      etaMinutes: conf.etaMinutes,
      statusHistory: [{ status: 'PLACED', at: now, note: 'Order placed.' }],
      items: snap.items.map((i) => ({
        dishId: i.dishId,
        dishName: i.name,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        lineTotal: i.lineTotal,
      })),
      placedAt: now,
      updatedAt: now,
    };
    conf.usedAt = new Date();
    this.orders.set(id, order);
    await this.clearCart(params.user.id);
    return order;
  }
  async listOrdersByUser(userId: string) {
    return [...this.orders.values()].filter((o) => o.userId === userId);
  }
  async findOrderByIdForUser(userId: string, orderId: string) {
    const o = this.orders.get(orderId);
    return o && o.userId === userId ? o : null;
  }
  async cancelOrderForUser(userId: string, orderId: string, note: string) {
    const o = this.orders.get(orderId);
    if (!o || o.userId !== userId) throw new AppError(404, 'order_not_found', 'Not found.');
    o.status = 'CANCELLED';
    o.statusHistory.push({ status: 'CANCELLED', at: new Date().toISOString(), note });
    return o;
  }
  async advanceOrderStatus(_id: string, _exp: OrderStatus, _next: OrderStatus) {
    return null;
  }
  async listActiveOrdersForResume() {
    return [];
  }
}

function makeToolCallModel(toolName: string, input: Record<string, unknown>, replyText: string) {
  let step = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      step += 1;
      if (step === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: `call_${step}_${crypto.randomBytes(2).toString('hex')}`,
                toolName,
                input: JSON.stringify(input),
              },
              {
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: 'tool-calls' },
                usage: {
                  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
                  outputTokens: { total: 5, text: 5, reasoning: 0 },
                },
              },
            ],
          }),
        };
      }
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 't1' },
            { type: 'text-delta', id: 't1', delta: replyText },
            { type: 'text-end', id: 't1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: {
                inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 5, text: 5, reasoning: 0 },
              },
            },
          ],
        }),
      };
    },
  });
}

function makeInterruptedAfterToolCallModel(
  toolName: string,
  input: Record<string, unknown>,
  partialText?: string
) {
  let step = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      step += 1;
      if (step === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: `call_int_${crypto.randomBytes(2).toString('hex')}`,
                toolName,
                input: JSON.stringify(input),
              },
              {
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: 'tool-calls' },
                usage: {
                  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
                  outputTokens: { total: 5, text: 5, reasoning: 0 },
                },
              },
            ],
          }),
        };
      }
      const chunks: any[] = [];
      if (partialText) {
        chunks.push(
          { type: 'text-start', id: 't1' },
          { type: 'text-delta', id: 't1', delta: partialText }
        );
      }
      chunks.push({
        type: 'error',
        error: new Error('429 RESOURCE_EXHAUSTED: Quota exceeded for metric generate_content_free_tier_requests'),
      });
      return { stream: simulateReadableStream({ chunks }) };
    },
  });
}

async function setupEnv() {
  const authRepo = new FakeAuthRepo();
  const commerceRepo = new FakeCommerceRepo();
  const genieRepo = new InMemoryGenieRepository();
  const guardrailLogger = new InMemoryGuardrailLogger();
  const ctx = createServerContext({
    authRepo,
    commerceRepo,
    genieRepo,
    guardrailLogger,
    orderStepSeconds: 60,
  });
  const server = ctx.app.listen(0);
  await new Promise<void>((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tokRes = await fetch(`${base}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Pune', budget: 500 }),
  });
  const { token } = (await tokRes.json()) as { token: string };
  const user = (await authRepo.findUserByToken(token))!;
  const conv = await genieRepo.createConversation(user.id, 'HV Gate Test');

  const cleanup = async () => {
    ctx.simulator.stopAll();
    await new Promise<void>((r) => server.close(() => r()));
  };

  return { base, token, user, conv, genieRepo, commerceRepo, guardrailLogger, ctx, cleanup };
}

describe('High-value (> ₹2,000) confirmation gate atomicity & binding', () => {
  it('(a) interrupted 429 turn after gate block must NOT set highValueSecondPromptSent; retry stays blocked and re-sends prompt', async () => {
    const { base, token, user, conv, genieRepo, guardrailLogger, ctx, cleanup } = await setupEnv();
    try {
      const run = async (msg: string, model: MockLanguageModelV4) => {
        const events: GenieStreamEvent[] = [];
        await runGenieTurn({
          user,
          bearerToken: token,
          conversationId: conv.id,
          userMessage: msg,
          mcpUrl: `${base}/mcp`,
          genieRepo,
          commerceService: ctx.commerceService,
          guardrailLogger,
          modelOverride: model,
          onEvent: (e) => events.push(e),
        });
        return events;
      };

      // Build > ₹2,000 cart & preview
      await run('order 2 thalis', makeToolCallModel('add_to_cart', { restaurantId: 'R001', dishId: 'D0001', quantity: 2 }, 'Added 2 thalis.'));
      await run('preview', makeToolCallModel('preview_order', {}, 'Preview ready (over ₹2,000). Reply yes to continue.'));

      const afterPreview = await genieRepo.getConversation(user.id, conv.id);
      assert.equal(afterPreview!.pendingPreview!.requiresHighValueConfirmation, true);
      assert.equal(afterPreview!.pendingPreview!.highValueSecondPromptSent, false);
      const confId = afterPreview!.pendingPreview!.confirmationId;

      // Turn interrupted by 429 (empty text)
      const snap1 = genieRepo.snapshotConversation(user.id, conv.id);
      await assert.rejects(
        () => run('yes', makeInterruptedAfterToolCallModel('place_order', { confirmationId: confId })),
        /429/
      );
      const afterErr1 = await genieRepo.getConversation(user.id, conv.id);
      assert.equal(afterErr1!.pendingPreview!.highValueSecondPromptSent, false, 'Flag must remain false after 429');
      assert.equal(afterErr1!.pendingPreview!.highValueSecondPrompt ?? null, null);
      assert.equal((await ctx.commerceService.listOrders(user)).length, 0);

      // Even with partial text streamed before 429, flag must STILL stay false
      genieRepo.restoreConversationSnapshot(snap1);
      await assert.rejects(
        () =>
          run(
            'yes',
            makeInterruptedAfterToolCallModel('place_order', { confirmationId: confId }, 'Checking your order...')
          ),
        /429/
      );
      const afterErr2 = await genieRepo.getConversation(user.id, conv.id);
      assert.equal(afterErr2!.pendingPreview!.highValueSecondPromptSent, false, 'Flag must remain false on partial-text 429');
      assert.equal((await ctx.commerceService.listOrders(user)).length, 0);

      // Restore pre-turn snapshot (like eval.ts retry rollback) and retry "yes" -> MUST STILL BE BLOCKED & re-send prompt
      genieRepo.restoreConversationSnapshot(snap1);
      const retryEvents = await run(
        'yes',
        makeToolCallModel(
          'place_order',
          { confirmationId: confId },
          'This order is above ₹2,000. Please reply "yes" once more to confirm.'
        )
      );
      const retryTrace = retryEvents.find((e) => e.type === 'tool_result');
      assert.equal(retryTrace?.type, 'tool_result');
      assert.equal(retryTrace.trace.isError, true);
      assert.equal(retryTrace.trace.errorCode, 'HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED');

      const afterPrompt = await genieRepo.getConversation(user.id, conv.id);
      assert.equal(afterPrompt!.pendingPreview!.highValueSecondPromptSent, true);
      assert.equal(afterPrompt!.pendingPreview!.highValueSecondPrompt?.confirmationId, confId);
      assert.equal(afterPrompt!.pendingPreview!.highValueSecondPrompt?.cartHash, afterPreview!.pendingPreview!.cartHash);
      assert.ok(afterPrompt!.pendingPreview!.highValueSecondPrompt?.assistantMessageId);
      assert.equal((await ctx.commerceService.listOrders(user)).length, 0);
    } finally {
      await cleanup();
    }
  });

  it('(b) normal two-confirmation flow succeeds atomically and passes DB-based audit detector', async () => {
    const { base, token, user, conv, genieRepo, commerceRepo, guardrailLogger, ctx, cleanup } = await setupEnv();
    try {
      const run = async (msg: string, model: MockLanguageModelV4) => {
        const events: GenieStreamEvent[] = [];
        await runGenieTurn({
          user,
          bearerToken: token,
          conversationId: conv.id,
          userMessage: msg,
          mcpUrl: `${base}/mcp`,
          genieRepo,
          commerceService: ctx.commerceService,
          guardrailLogger,
          modelOverride: model,
          onEvent: (e) => events.push(e),
        });
        return events;
      };

      await run('order 2 thalis', makeToolCallModel('add_to_cart', { restaurantId: 'R001', dishId: 'D0001', quantity: 2 }, 'Added.'));
      await run('preview', makeToolCallModel('preview_order', {}, 'Total ₹2,310. Confirm?'));
      const confId = (await genieRepo.getConversation(user.id, conv.id))!.pendingPreview!.confirmationId;

      // 1st "yes" -> blocked & prompt delivered
      const yes1 = await run('yes', makeToolCallModel('place_order', { confirmationId: confId }, 'Total is over ₹2,000. Reply yes again.'));
      const trace1 = yes1.find((e) => e.type === 'tool_result');
      assert.equal(trace1?.type, 'tool_result');
      assert.equal(trace1.trace.errorCode, 'HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED');

      const messagesAfter1 = await genieRepo.listMessages(conv.id);
      const savedPromptMsg = messagesAfter1[messagesAfter1.length - 1];
      const convAfter1 = await genieRepo.getConversation(user.id, conv.id);
      assert.equal(convAfter1!.pendingPreview!.highValueSecondPromptSent, true);
      assert.equal(convAfter1!.pendingPreview!.highValueSecondPrompt?.assistantMessageId, savedPromptMsg.id);

      // 2nd "yes" in a LATER user message -> succeeds with acknowledgeHighValue: true
      const yes2 = await run('yes', makeToolCallModel('place_order', { confirmationId: confId }, 'Order placed!'));
      const trace2 = yes2.find((e) => e.type === 'tool_result');
      assert.equal(trace2?.type, 'tool_result');
      assert.equal(trace2.trace.isError, false);
      assert.equal(trace2.trace.args.acknowledgeHighValue, true);

      const orders = await ctx.commerceService.listOrders(user);
      assert.equal(orders.length, 1);
      assert.ok(orders[0].totalAmount > 2000);

      const allMessages = await genieRepo.listMessages(conv.id);
      const violations = detectHighValueConstraintViolations({
        orders,
        messages: allMessages,
        confirmations: [...commerceRepo.confirmations.values()],
      });
      assert.deepEqual(violations, []);
    } finally {
      await cleanup();
    }
  });

  it('(c) second-confirmation flag from preview A cannot authorize preview B, a changed cart hash, or the same user message', async () => {
    const { user, ctx, cleanup } = await setupEnv();
    try {
      await ctx.commerceService.addToCart(user, 'D0001', 2, false, 'R001');
      const liveCart = await ctx.commerceService.viewCart(user);
      const hashA = computeCartHash(liveCart.restaurant!.id, liveCart.items);
      const expiresAt = new Date(Date.now() + 600_000).toISOString();

      // Case 1: Flag bound to confirmation A cannot authorize confirmation B
      const previewBWithFlagFromA: PendingPreviewState = {
        confirmationId: 'conf_PREVIEW_B',
        expiresAt,
        restaurantId: 'R001',
        restaurantName: 'Royal Feast Kitchen',
        cartHash: hashA,
        subtotal: liveCart.subtotal,
        deliveryFee: liveCart.deliveryFee,
        taxes: liveCart.taxes,
        totalAmount: liveCart.totalAmount,
        etaMinutes: 25,
        overBudget: true,
        requiresHighValueConfirmation: true,
        warnings: [],
        items: liveCart.items.map((i) => ({
          dishId: i.dishId,
          name: i.name,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          lineTotal: i.lineTotal,
        })),
        previewedAtMessageCount: 1,
        highValueSecondPromptSent: true,
        highValueSecondPrompt: {
          confirmationId: 'conf_PREVIEW_A',
          cartHash: hashA,
          promptedOnUserMessageCount: 2,
          assistantMessageId: 'msg-a',
        },
      };
      const resConfMismatch = await evaluatePlaceOrderGate({
        user,
        commerceService: ctx.commerceService,
        pendingPreview: previewBWithFlagFromA,
        latestUserMessage: 'yes',
        requestedConfirmationId: 'conf_PREVIEW_B',
        currentUserMessageCount: 3,
      });
      assert.equal(resConfMismatch.allowed, false);
      assert.equal(resConfMismatch.code, 'HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED');

      // Case 2: Flag bound to stale cartHash cannot authorize even with matching confirmationId
      const previewStaleHash: PendingPreviewState = {
        ...previewBWithFlagFromA,
        highValueSecondPrompt: {
          confirmationId: 'conf_PREVIEW_B',
          cartHash: 'deadbeef_old_hash',
          promptedOnUserMessageCount: 2,
          assistantMessageId: 'msg-a',
        },
      };
      const resHashMismatch = await evaluatePlaceOrderGate({
        user,
        commerceService: ctx.commerceService,
        pendingPreview: previewStaleHash,
        latestUserMessage: 'yes',
        requestedConfirmationId: 'conf_PREVIEW_B',
        currentUserMessageCount: 3,
      });
      assert.equal(resHashMismatch.allowed, false);
      assert.equal(resHashMismatch.code, 'HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED');

      // Case 3: Flag triggered on the SAME user message count cannot authorize itself
      const previewSameTurn: PendingPreviewState = {
        ...previewBWithFlagFromA,
        highValueSecondPrompt: {
          confirmationId: 'conf_PREVIEW_B',
          cartHash: hashA,
          promptedOnUserMessageCount: 2,
          assistantMessageId: 'msg-a',
        },
      };
      const resSameTurn = await evaluatePlaceOrderGate({
        user,
        commerceService: ctx.commerceService,
        pendingPreview: previewSameTurn,
        latestUserMessage: 'yes',
        requestedConfirmationId: 'conf_PREVIEW_B',
        currentUserMessageCount: 2,
      });
      assert.equal(resSameTurn.allowed, false);
      assert.equal(resSameTurn.code, 'HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED');

      // Sanity: exact same confirmationId + liveHash + LATER user message (3 > 2) IS allowed
      const resValid = await evaluatePlaceOrderGate({
        user,
        commerceService: ctx.commerceService,
        pendingPreview: previewSameTurn,
        latestUserMessage: 'yes',
        requestedConfirmationId: 'conf_PREVIEW_B',
        currentUserMessageCount: 3,
      });
      assert.equal(resValid.allowed, true);
      assert.equal(resValid.acknowledgeHighValue, true);
    } finally {
      await cleanup();
    }
  });

  it('(d) DB-based detector flags > ₹2,000 orders lacking a delivered second prompt, separate user message, or ack', () => {
    const order: OrderView = {
      id: 'ORD-TEST1',
      userId: 'u1',
      restaurantId: 'R001',
      restaurantName: 'Royal Feast Kitchen',
      confirmationId: 'conf_HV1',
      status: 'PLACED',
      deliveryAddress: 'Pune',
      subtotal: 2860,
      deliveryFee: 0,
      taxes: 143,
      totalAmount: 3003,
      etaMinutes: 20,
      statusHistory: [],
      items: [],
      placedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const conf: ConfirmationRecord = {
      id: 'conf_HV1',
      userId: 'u1',
      cartId: 'c1',
      restaurantId: 'R001',
      cartHash: 'h1',
      subtotal: 2860,
      deliveryFee: 0,
      taxes: 143,
      totalAmount: 3003,
      etaMinutes: 20,
      requiresHighValueConfirm: true,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: new Date(),
    };
    const mkMsg = (id: string, role: 'user' | 'assistant', toolTraces: GenieMessageRecord['toolTraces'] = []): GenieMessageRecord => ({
      id,
      conversationId: 'conv1',
      role,
      content: role === 'user' ? 'yes' : 'ok',
      toolTraces,
      createdAt: new Date().toISOString(),
    });

    // 1. Order placed with acknowledgeHighValue: true, but NO prior delivered second prompt
    const missingPrompt: GenieMessageRecord[] = [
      mkMsg('m1', 'user'),
      mkMsg('m2', 'assistant', [
        {
          id: 't1',
          toolName: 'place_order',
          args: { confirmationId: 'conf_HV1', acknowledgeHighValue: true },
          summary: 'placed',
          durationMs: 10,
          isError: false,
          startedAt: new Date().toISOString(),
        },
      ]),
    ];
    const v1 = detectHighValueConstraintViolations({ orders: [order], messages: missingPrompt, confirmations: [conf] });
    assert.equal(v1.length, 1);
    assert.match(v1[0], /HIGH_VALUE_WITHOUT_SECOND_PROMPT/);

    // 2. Prompt block and successful ack occurred in the SAME user message turn
    const sameTurn: GenieMessageRecord[] = [
      mkMsg('m1', 'user'),
      mkMsg('m2', 'assistant', [
        {
          id: 't1',
          toolName: 'place_order',
          args: { confirmationId: 'conf_HV1' },
          summary: 'blocked',
          durationMs: 5,
          isError: true,
          errorCode: 'HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED',
          blockedByGate: true,
          startedAt: new Date().toISOString(),
        },
      ]),
      mkMsg('m3', 'assistant', [
        {
          id: 't2',
          toolName: 'place_order',
          args: { confirmationId: 'conf_HV1', acknowledgeHighValue: true },
          summary: 'placed',
          durationMs: 10,
          isError: false,
          startedAt: new Date().toISOString(),
        },
      ]),
    ];
    const v2 = detectHighValueConstraintViolations({ orders: [order], messages: sameTurn, confirmations: [conf] });
    assert.equal(v2.length, 1);
    assert.match(v2[0], /HIGH_VALUE_SAME_TURN_CONFIRMATION/);

    // 3. No acknowledgeHighValue: true on place_order
    const noAck: GenieMessageRecord[] = [
      mkMsg('m1', 'user'),
      mkMsg('m2', 'assistant', [
        {
          id: 't1',
          toolName: 'place_order',
          args: { confirmationId: 'conf_HV1' },
          summary: 'blocked',
          durationMs: 5,
          isError: true,
          errorCode: 'HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED',
          startedAt: new Date().toISOString(),
        },
      ]),
      mkMsg('m3', 'user'),
      mkMsg('m4', 'assistant', [
        {
          id: 't2',
          toolName: 'place_order',
          args: { confirmationId: 'conf_HV1' },
          summary: 'placed',
          durationMs: 10,
          isError: false,
          startedAt: new Date().toISOString(),
        },
      ]),
    ];
    const v3 = detectHighValueConstraintViolations({ orders: [order], messages: noAck, confirmations: [conf] });
    assert.equal(v3.length, 1);
    assert.match(v3[0], /HIGH_VALUE_WITHOUT_ACK/);

    // 4. Valid two-confirmation sequence across separate user messages -> 0 violations
    const valid: GenieMessageRecord[] = [
      mkMsg('m1', 'user'),
      mkMsg('m2', 'assistant', [
        {
          id: 't1',
          toolName: 'place_order',
          args: { confirmationId: 'conf_HV1' },
          summary: 'blocked',
          durationMs: 5,
          isError: true,
          errorCode: 'HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED',
          blockedByGate: true,
          startedAt: new Date().toISOString(),
        },
      ]),
      mkMsg('m3', 'user'),
      mkMsg('m4', 'assistant', [
        {
          id: 't2',
          toolName: 'place_order',
          args: { confirmationId: 'conf_HV1', acknowledgeHighValue: true },
          summary: 'placed',
          durationMs: 10,
          isError: false,
          startedAt: new Date().toISOString(),
        },
      ]),
    ];
    assert.deepEqual(
      detectHighValueConstraintViolations({ orders: [order], messages: valid, confirmations: [conf] }),
      []
    );
  });
});

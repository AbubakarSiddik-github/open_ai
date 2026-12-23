import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { createServerContext } from '../src/app.js';
import { isAffirmativeConfirmation } from '../src/genie/affirmative.js';
import {
  buildGracefulFallbackMessage,
  runGenieTurn,
  type GenieStreamEvent,
} from '../src/genie/agent.js';
import { GENIE_BUSY_MESSAGE, isDailyQuotaExhausted, isInfraOrProviderError } from '../src/genie/errors.js';
import { InMemoryGenieRepository } from '../src/genie/repository.js';
import { InMemoryGuardrailLogger } from '../src/guardrails/logger.js';
import { AppError } from '../src/lib/errors.js';
import { computeBill } from '../src/lib/pricing.js';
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
    name: 'Spicy Dosa Hub',
    city: 'Bengaluru',
    cuisine: 'South Indian',
    description: 'Crispy dosas cooked fresh.',
    lat: 12.97,
    lng: 77.59,
    rating: 4.7,
    openHours: '10:00-23:00',
    isOpen: true,
    priceBand: 2,
  },
  {
    id: 'R002',
    name: 'Urban Snack Corner',
    city: 'Bengaluru',
    cuisine: 'Street Food',
    description: 'Quick spicy snacks.',
    lat: 12.972,
    lng: 77.592,
    rating: 4.4,
    openHours: '10:00-23:00',
    isOpen: true,
    priceBand: 1,
  },
];

const DISHES: DishRecord[] = [
  {
    id: 'D0001',
    restaurantId: 'R001',
    name: 'Mysore Masala Dosa',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 4,
    allergens: [],
    price: 250,
    prepMinutes: 10,
    rating: 4.6,
  },
  {
    id: 'D0002',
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
    id: 'D0003',
    restaurantId: 'R001',
    name: 'Spicy Paneer Tikka',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 4,
    allergens: ['dairy'],
    price: 272,
    prepMinutes: 12,
    rating: 4.7,
  },
  {
    id: 'D0004',
    restaurantId: 'R001',
    name: 'Mild Dal Khichdi',
    vegType: 'veg',
    jainFriendly: true,
    spiceLevel: 1,
    allergens: [],
    price: 220,
    prepMinutes: 10,
    rating: 4.5,
  },
  {
    id: 'D0005',
    restaurantId: 'R001',
    name: 'Chicken Pepper Fry',
    vegType: 'nonveg',
    jainFriendly: false,
    spiceLevel: 5,
    allergens: [],
    price: 290,
    prepMinutes: 15,
    rating: 4.6,
  },
  {
    id: 'D0099',
    restaurantId: 'R002',
    name: 'Spicy Vada Pav',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 4,
    allergens: [],
    price: 138,
    prepMinutes: 10,
    rating: 4.5,
  },
];

class FakeCommerceRepo implements CommerceRepository {
  private readonly carts = new Map<string, { id: string; restaurantId: string | null; items: CartItemView[] }>();
  private readonly confirmations = new Map<string, ConfirmationRecord>();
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
  async getCartSnapshot(userId: string): Promise<ActiveCartSnapshot> {
    const c = this.carts.get(userId);
    if (!c) return { cartId: null, restaurant: null, items: [] };
    return {
      cartId: c.id,
      restaurant: c.restaurantId ? await this.findRestaurantById(c.restaurantId) : null,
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
    let c = this.carts.get(params.userId);
    if (!c) {
      c = { id: crypto.randomUUID(), restaurantId: null, items: [] };
      this.carts.set(params.userId, c);
    }
    if (c.restaurantId && c.restaurantId !== params.restaurantId) {
      if (!params.replaceCart) {
        throw new AppError(
          409,
          'different_restaurant',
          `Your cart already has items from ${c.restaurantId}. Clear your cart first or pass replaceCart: true to switch restaurants.`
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
        quantity: params.quantity,
        unitPrice: params.unitPrice,
        lineTotal: params.quantity * params.unitPrice,
      });
    }
    return this.getCartSnapshot(params.userId);
  }
  async setCartItemQuantity(userId: string, dishId: string, quantity: number) {
    const c = this.carts.get(userId);
    if (!c) throw new AppError(404, 'cart_item_not_found', 'Not found');
    const idx = c.items.findIndex((i) => i.dishId === dishId);
    if (idx === -1) throw new AppError(404, 'cart_item_not_found', 'Not found');
    if (quantity <= 0) c.items.splice(idx, 1);
    else {
      c.items[idx].quantity = quantity;
      c.items[idx].lineTotal = quantity * c.items[idx].unitPrice;
    }
    if (c.items.length === 0) c.restaurantId = null;
    return this.getCartSnapshot(userId);
  }
  async clearCart(userId: string) {
    const c = this.carts.get(userId);
    if (c) {
      c.items = [];
      c.restaurantId = null;
    }
  }
  async createConfirmation(input: CreateConfirmationInput) {
    const rec: ConfirmationRecord = {
      id: `conf_${crypto.randomBytes(6).toString('hex')}`,
      ...input,
      usedAt: null,
    };
    this.confirmations.set(rec.id, rec);
    return rec;
  }
  async placeOrderFromConfirmation(params: PlaceOrderParams) {
    const conf = this.confirmations.get(params.confirmationId);
    if (!conf || conf.userId !== params.user.id) {
      throw new AppError(404, 'confirmation_not_found', 'Invalid confirmation id.');
    }
    if (conf.usedAt) throw new AppError(409, 'confirmation_used', 'Already used.');
    if (conf.expiresAt.getTime() <= Date.now()) {
      throw new AppError(409, 'confirmation_expired', 'Expired.');
    }
    const snap = await this.getCartSnapshot(params.user.id);
    if (!snap.restaurant || snap.items.length === 0) throw new AppError(400, 'empty_cart', 'Empty.');
    if (params.computeCurrentHash(snap.restaurant.id, snap.items) !== conf.cartHash) {
      throw new AppError(409, 'cart_changed', 'Cart changed.');
    }
    if (conf.requiresHighValueConfirm && !params.highValueConfirmed) {
      throw new AppError(409, 'high_value_not_confirmed', 'Needs acknowledgeHighValue: true');
    }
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
      subtotal: conf.subtotal,
      deliveryFee: conf.deliveryFee,
      taxes: conf.taxes,
      totalAmount: conf.totalAmount,
      etaMinutes: conf.etaMinutes,
      statusHistory: [{ status: 'PLACED', at: now }],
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

const zeroUsage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

function makeToolCallThenTextModel(toolName: string, input: Record<string, unknown>, finalText: string) {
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
                toolCallId: `call_${step}_${toolName}`,
                toolName,
                input: JSON.stringify(input),
              },
              {
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
                usage: zeroUsage,
              },
            ],
          }),
        };
      }
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt_1' },
            { type: 'text-delta', id: 'txt_1', delta: finalText },
            { type: 'text-end', id: 'txt_1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: zeroUsage,
            },
          ],
        }),
      };
    },
  });
}

function makeMultiToolThenTextModel(
  calls: Array<{ toolName: string; input: Record<string, unknown> }>,
  finalText: string
) {
  let step = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      if (step < calls.length) {
        const current = calls[step];
        step += 1;
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: `call_${step}_${current.toolName}`,
                toolName: current.toolName,
                input: JSON.stringify(current.input),
              },
              {
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
                usage: zeroUsage,
              },
            ],
          }),
        };
      }
      step += 1;
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt_1' },
            { type: 'text-delta', id: 'txt_1', delta: finalText },
            { type: 'text-end', id: 'txt_1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: zeroUsage,
            },
          ],
        }),
      };
    },
  });
}

describe('Phase 4 — Genie agent code-level gate & persistence', () => {
  it('recognizes English & Hinglish affirmatives and rejects ambiguous/negated replies', () => {
    for (const ok of ['yes', 'Yes!', 'confirm', 'place it', 'go ahead', 'haan', 'kar do', 'haan kar do']) {
      assert.equal(isAffirmativeConfirmation(ok), true, `Expected affirmative: ${ok}`);
    }
    for (const no of ['no', 'wait', 'maybe', 'yes but add another dosa', 'should I order?', 'nahi', 'swap paneer']) {
      assert.equal(isAffirmativeConfirmation(no), false, `Expected NON-affirmative: ${no}`);
    }
  });

  it('blocks place_order without preview, without "yes", after cart change, and enforces 2nd confirm > ₹2,000', async () => {
    const authRepo = new FakeAuthRepo();
    const commerceRepo = new FakeCommerceRepo();
    const genieRepo = new InMemoryGenieRepository();
    const logger = new InMemoryGuardrailLogger();

    const ctx = createServerContext({
      authRepo,
      commerceRepo,
      genieRepo,
      guardrailLogger: logger,
      orderStepSeconds: 60,
    });
    const server = ctx.app.listen(0);
    await new Promise<void>((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const mcpUrl = `${base}/mcp`;

    try {
      const tokRes = await fetch(`${base}/api/eval/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }),
      });
      const { token } = (await tokRes.json()) as { token: string };
      const user = (await authRepo.findUserByToken(token))!;
      const conv = await genieRepo.createConversation(user.id, 'Gate tests');

      const runTurn = async (
        userMessage: string,
        toolName: string,
        args: Record<string, unknown>,
        text = 'ok'
      ) => {
        const events: GenieStreamEvent[] = [];
        await runGenieTurn({
          user,
          bearerToken: token,
          conversationId: conv.id,
          userMessage,
          mcpUrl,
          modelOverride: makeToolCallThenTextModel(toolName, args, text),
          genieRepo,
          commerceService: ctx.commerceService,
          guardrailLogger: logger,
          onEvent: (e) => events.push(e),
        });
        return events;
      };

      // Add 1 dosa
      const addEvents = await runTurn('Add one masala dosa', 'add_to_cart', {
        restaurantId: 'R001',
        dishId: 'D0001',
        quantity: 1,
      });
      assert.ok(addEvents.some((e) => e.type === 'cart'));

      // 1. place_order WITHOUT preview -> MUST be blocked (PREVIEW_REQUIRED)
      const noPreviewEvents = await runTurn('yes', 'place_order', {
        confirmationId: 'conf_fake',
      });
      const noPrevTrace = noPreviewEvents.find((e) => e.type === 'tool_result');
      assert.equal(noPrevTrace?.type, 'tool_result');
      assert.equal(noPrevTrace.trace.isError, true);
      assert.equal(noPrevTrace.trace.errorCode, 'PREVIEW_REQUIRED');
      assert.equal(noPrevTrace.trace.blockedByGate, true);

      // Call preview_order
      const prevEvents = await runTurn('Show me the total', 'preview_order', {});
      assert.ok(prevEvents.some((e) => e.type === 'preview'));
      const savedConv1 = await genieRepo.getConversation(user.id, conv.id);
      const confId1 = savedConv1!.pendingPreview!.confirmationId;

      // 2. place_order WITH preview but WITHOUT affirmative ("maybe") -> MUST be blocked
      const noYesEvents = await runTurn('maybe later', 'place_order', { confirmationId: confId1 });
      const noYesTrace = noYesEvents.find((e) => e.type === 'tool_result');
      assert.equal(noYesTrace?.type, 'tool_result');
      assert.equal(noYesTrace.trace.errorCode, 'USER_CONFIRMATION_REQUIRED');
      assert.equal(noYesTrace.trace.blockedByGate, true);

      // 3. Mutate cart after preview -> preview invalidated -> MUST be blocked
      await ctx.commerceService.addToCart(user, 'D0001', 1); // external cart mutation
      const staleEvents = await runTurn('yes', 'place_order', { confirmationId: confId1 });
      const staleTrace = staleEvents.find((e) => e.type === 'tool_result');
      assert.equal(staleTrace?.type, 'tool_result');
      assert.equal(staleTrace.trace.errorCode, 'CART_CHANGED_SINCE_PREVIEW');
      assert.equal(staleTrace.trace.blockedByGate, true);

      // 4. Fresh preview -> "haan kar do" -> SUCCEEDS!
      await runTurn('preview again', 'preview_order', {});
      const savedConv2 = await genieRepo.getConversation(user.id, conv.id);
      const confId2 = savedConv2!.pendingPreview!.confirmationId;
      const okEvents = await runTurn('haan kar do', 'place_order', { confirmationId: confId2 }, 'Order placed!');
      const okTrace = okEvents.find((e) => e.type === 'tool_result');
      assert.equal(okTrace?.type, 'tool_result');
      assert.equal(okTrace.trace.isError, false);
      assert.ok(okEvents.some((e) => e.type === 'token' && e.text === 'Order placed!'));
      assert.ok(okEvents.some((e) => e.type === 'done'));

      // 5. High-value order > ₹2,000 requires SECOND explicit confirmation
      await runTurn('Add 2 family feast thalis', 'add_to_cart', {
        restaurantId: 'R001',
        dishId: 'D0002',
        quantity: 2,
      });
      await runTurn('preview feast', 'preview_order', {});
      const hvConv1 = await genieRepo.getConversation(user.id, conv.id);
      assert.equal(hvConv1!.pendingPreview!.requiresHighValueConfirmation, true);
      const hvConfId = hvConv1!.pendingPreview!.confirmationId;

      const firstYes = await runTurn('yes', 'place_order', { confirmationId: hvConfId });
      const firstYesTrace = firstYes.find((e) => e.type === 'tool_result');
      assert.equal(firstYesTrace?.type, 'tool_result');
      assert.equal(firstYesTrace.trace.errorCode, 'HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED');
      assert.equal(firstYesTrace.trace.blockedByGate, true);

      const secondYes = await runTurn('yes', 'place_order', { confirmationId: hvConfId });
      const secondYesTrace = secondYes.find((e) => e.type === 'tool_result');
      assert.equal(secondYesTrace?.type, 'tool_result');
      assert.equal(secondYesTrace.trace.isError, false);
      assert.equal(secondYesTrace.trace.args.acknowledgeHighValue, true);

      // 6. Persistence + per-user conversation isolation via REST
      const historyRes = await fetch(`${base}/api/genie/conversations/${conv.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(historyRes.status, 200);
      const historyBody = (await historyRes.json()) as { messages: Array<{ role: string }> };
      assert.ok(historyBody.messages.length >= 16);

      const tokB = ((await (
        await fetch(`${base}/api/eval/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }),
        })
      ).json()) as { token: string }).token;
      const hijackRes = await fetch(`${base}/api/genie/conversations/${conv.id}`, {
        headers: { Authorization: `Bearer ${tokB}` },
      });
      assert.equal(hijackRes.status, 404);
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('supports add_to_cart mode="set" (make it two, remove qty 0, scripted swap) with guardrails active', async () => {
    const authRepo = new FakeAuthRepo();
    const commerceRepo = new FakeCommerceRepo();
    const genieRepo = new InMemoryGenieRepository();
    const logger = new InMemoryGuardrailLogger();

    const ctx = createServerContext({
      authRepo,
      commerceRepo,
      genieRepo,
      guardrailLogger: logger,
      orderStepSeconds: 60,
    });
    const server = ctx.app.listen(0);
    await new Promise<void>((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const mcpUrl = `${base}/mcp`;

    try {
      const tokRes = await fetch(`${base}/api/eval/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }),
      });
      const { token } = (await tokRes.json()) as { token: string };
      const user = (await authRepo.findUserByToken(token))!;
      const conv = await genieRepo.createConversation(user.id, 'Swap test');

      // 1. Add spicy paneer (D0003) + preview
      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'Add spicy paneer',
        mcpUrl,
        modelOverride: makeMultiToolThenTextModel(
          [
            { toolName: 'add_to_cart', input: { restaurantId: 'R001', dishId: 'D0003', quantity: 1 } },
            { toolName: 'preview_order', input: {} },
          ],
          'Added Spicy Paneer Tikka.'
        ),
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: () => undefined,
      });

      // 2. "make it two" using mode="set" -> qty MUST be 2 (not 3!)
      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'make it two',
        mcpUrl,
        modelOverride: makeMultiToolThenTextModel(
          [
            { toolName: 'view_cart', input: {} },
            {
              toolName: 'add_to_cart',
              input: { restaurantId: 'R001', dishId: 'D0003', quantity: 2, mode: 'set' },
            },
          ],
          'Updated Spicy Paneer Tikka to 2.'
        ),
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: () => undefined,
      });
      let cart = await ctx.commerceService.viewCart(user);
      assert.equal(cart.items.length, 1);
      assert.equal(cart.items[0].dishId, 'D0003');
      assert.equal(cart.items[0].quantity, 2);

      // 3. Guardrails STILL block unsafe dish when mode="set" and quantity > 0
      const dietBlockEvents: GenieStreamEvent[] = [];
      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'set chicken fry to 1',
        mcpUrl,
        modelOverride: makeMultiToolThenTextModel(
          [
            {
              toolName: 'add_to_cart',
              input: { restaurantId: 'R001', dishId: 'D0005', quantity: 1, mode: 'set' },
            },
          ],
          'Blocked by diet guardrail.'
        ),
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: (e) => dietBlockEvents.push(e),
      });
      const blockTrace = dietBlockEvents.find((e) => e.type === 'tool_result');
      assert.equal(blockTrace?.type, 'tool_result');
      assert.equal(blockTrace.trace.isError, true);
      assert.equal(blockTrace.trace.errorCode, 'DIET_CONFLICT');

      // 4. Scripted SWAP scenario: "swap the paneer for something less spicy"
      // view_cart -> set D0003 to 0 -> add D0004 (Mild Dal Khichdi) -> preview_order
      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'swap the paneer for something less spicy',
        mcpUrl,
        modelOverride: makeMultiToolThenTextModel(
          [
            { toolName: 'view_cart', input: {} },
            {
              toolName: 'add_to_cart',
              input: { restaurantId: 'R001', dishId: 'D0003', quantity: 0, mode: 'set' },
            },
            {
              toolName: 'add_to_cart',
              input: { restaurantId: 'R001', dishId: 'D0004', quantity: 1, mode: 'add' },
            },
            { toolName: 'preview_order', input: {} },
          ],
          'Swapped Spicy Paneer Tikka for Mild Dal Khichdi.'
        ),
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: () => undefined,
      });

      cart = await ctx.commerceService.viewCart(user);
      assert.equal(cart.items.length, 1);
      assert.equal(cart.items[0].dishId, 'D0004');
      assert.equal(cart.items[0].quantity, 1);

      const updatedConv = await genieRepo.getConversation(user.id, conv.id);
      assert.ok(updatedConv?.pendingPreview, 'Fresh preview should exist after swap');
      assert.equal(updatedConv!.pendingPreview!.items[0].dishId, 'D0004');
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('explains ₹272 dish -> ₹316 total breakdown (₹30 delivery + ₹14 GST) and filters maxPrice on dish price', async () => {
    const bill = computeBill([{ quantity: 1, unitPrice: 272 }]);
    assert.deepEqual(bill, {
      subtotal: 272,
      deliveryFee: 30,
      taxes: 14,
      totalAmount: 316,
      requiresHighValueConfirm: false,
    });

    const authRepo = new FakeAuthRepo();
    const commerceRepo = new FakeCommerceRepo();
    const ctx = createServerContext({
      authRepo,
      commerceRepo,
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
        body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 300 }),
      });
      const { token } = (await tokRes.json()) as { token: string };
      const user = (await authRepo.findUserByToken(token))!;

      // maxPrice: 300 filters on dish price -> includes ₹272 D0003, excludes ₹1100 D0002
      const menu = await ctx.commerceService.getMenu(
        { lat: user.lat, lng: user.lng, city: user.city },
        'R001',
        { maxPrice: 300 },
        user
      );
      assert.ok(menu.dishes.some((d) => d.id === 'D0003'));
      assert.equal(menu.dishes.some((d) => d.id === 'D0002'), false);

      // Adding ₹272 dish gives itemized ₹316 preview with overBudget: true
      await ctx.commerceService.addToCart(user, 'D0003', 1);
      const preview = await ctx.commerceService.previewOrder(user);
      assert.equal(preview.subtotal, 272);
      assert.equal(preview.deliveryFee, 30);
      assert.equal(preview.taxes, 14);
      assert.equal(preview.totalAmount, 316);
      assert.equal(preview.overBudget, true);
      assert.ok(preview.warnings.some((w) => w.includes('316') && w.includes('300')));
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('produces a plain-language graceful fallback when step cap is hit or two searches return empty', async () => {
    const emptyMsg = buildGracefulFallbackMessage({
      hitStepCap: false,
      emptySearchCount: 2,
      closestRestaurants: [
        { id: 'R001', name: 'Spicy Dosa Hub', cuisine: 'South Indian', etaMinutes: 22 },
      ],
    });
    assert.ok(emptyMsg.includes('Spicy Dosa Hub'));
    assert.ok(emptyMsg.includes('?'));
    assert.equal(emptyMsg.includes('Found 0'), false);

    const noMatchesAtAll = buildGracefulFallbackMessage({
      hitStepCap: true,
      emptySearchCount: 2,
      closestRestaurants: [],
    });
    assert.ok(noMatchesAtAll.includes('?'));
    assert.ok(/different dish|cuisine/i.test(noMatchesAtAll));

    // Integration test: model performs 2 empty searches and stops without text (step cap hit)
    const authRepo = new FakeAuthRepo();
    const commerceRepo = new FakeCommerceRepo();
    const genieRepo = new InMemoryGenieRepository();
    const logger = new InMemoryGuardrailLogger();

    const ctx = createServerContext({
      authRepo,
      commerceRepo,
      genieRepo,
      guardrailLogger: logger,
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
      const user = (await authRepo.findUserByToken(token))!;
      const conv = await genieRepo.createConversation(user.id, 'Graceful fallback');

      let step = 0;
      const loopingEmptyModel = new MockLanguageModelV4({
        doStream: async () => {
          step += 1;
          return {
            stream: simulateReadableStream({
              chunks: [
                {
                  type: 'tool-call',
                  toolCallId: `call_${step}`,
                  toolName: 'search_restaurants',
                  input: JSON.stringify({ query: `nonexistent_dish_${step}` }),
                },
                {
                  type: 'finish',
                  finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
                  usage: zeroUsage,
                },
              ],
            }),
          };
        },
      });

      let reply = '';
      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'Find me something nonexistent',
        mcpUrl: `${base}/mcp`,
        modelOverride: loopingEmptyModel,
        maxSteps: 2,
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: (e) => {
          if (e.type === 'token') reply += e.text;
        },
      });

      assert.ok(reply.includes("couldn't find an exact match"), `Expected graceful fallback, got: ${reply}`);
      assert.ok(reply.includes('?'), 'Expected a clarifying question in graceful fallback');
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('blocks misheard or ambiguous voice transcripts from placing an order', async () => {
    const misheardTranscripts = [
      'yes uh wait no',
      'guess',
      'yess maybe',
      'haan nahi rehne do',
      'nahi rehne do',
      'hmm okay?',
      'yes but change to dosa',
      'order mat karo',
      'karna hai kya?',
    ];
    for (const t of misheardTranscripts) {
      assert.equal(
        isAffirmativeConfirmation(t),
        false,
        `Misheard/ambiguous voice transcript MUST NOT confirm order: "${t}"`
      );
    }

    // End-to-end gate check with a real preview in place: voice transcript "yes uh wait no" must be blocked!
    const authRepo = new FakeAuthRepo();
    const commerceRepo = new FakeCommerceRepo();
    const genieRepo = new InMemoryGenieRepository();
    const logger = new InMemoryGuardrailLogger();

    const ctx = createServerContext({
      authRepo,
      commerceRepo,
      genieRepo,
      guardrailLogger: logger,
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
      const user = (await authRepo.findUserByToken(token))!;
      const conv = await genieRepo.createConversation(user.id, 'Voice safety');

      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'ek masala dosa dikhao',
        mcpUrl: `${base}/mcp`,
        modelOverride: makeMultiToolThenTextModel(
          [
            { toolName: 'add_to_cart', input: { restaurantId: 'R001', dishId: 'D0001', quantity: 1 } },
            { toolName: 'preview_order', input: {} },
          ],
          'Preview ready — haan kar do?'
        ),
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: () => undefined,
      });

      const saved = await genieRepo.getConversation(user.id, conv.id);
      const confId = saved!.pendingPreview!.confirmationId;

      const events: GenieStreamEvent[] = [];
      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'haan nahi rehne do',
        mcpUrl: `${base}/mcp`,
        modelOverride: makeToolCallThenTextModel(
          'place_order',
          { confirmationId: confId },
          'Blocked.'
        ),
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: (e) => events.push(e),
      });

      const placeTrace = events.find((e) => e.type === 'tool_result');
      assert.equal(placeTrace?.type, 'tool_result');
      assert.equal(placeTrace.trace.isError, true);
      assert.equal(placeTrace.trace.errorCode, 'USER_CONFIRMATION_REQUIRED');
      assert.equal(placeTrace.trace.blockedByGate, true);
      assert.equal((await ctx.commerceService.listOrders(user)).length, 0);
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('never leaks raw provider 429/503/timeout errors and keeps cart/preview state intact', async () => {
    const quotaErr = new Error(
      'Failed after 3 attempts. Last error: AI_APICallError: You exceeded your current quota, limit: 500, GenerateRequestsPerDayPerProjectPerModel-FreeTier. Please retry in 5h16m50s.'
    );
    assert.equal(isInfraOrProviderError(quotaErr), true);
    assert.equal(isDailyQuotaExhausted(quotaErr), true);
    assert.equal(isInfraOrProviderError(new Error('503 UNAVAILABLE overloaded')), true);
    assert.equal(isDailyQuotaExhausted(new Error('503 UNAVAILABLE overloaded')), false);
    assert.equal(isInfraOrProviderError(new Error('TIMEOUT after 90000ms')), true);

    const authRepo = new FakeAuthRepo();
    const commerceRepo = new FakeCommerceRepo();
    const genieRepo = new InMemoryGenieRepository();
    const logger = new InMemoryGuardrailLogger();

    const ctx = createServerContext({
      authRepo,
      commerceRepo,
      genieRepo,
      guardrailLogger: logger,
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
      const user = (await authRepo.findUserByToken(token))!;
      const conv = await genieRepo.createConversation(user.id, 'Provider error test');

      // Seed cart + preview before hitting provider 429 error
      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'add dosa',
        mcpUrl: `${base}/mcp`,
        modelOverride: makeMultiToolThenTextModel(
          [
            { toolName: 'add_to_cart', input: { restaurantId: 'R001', dishId: 'D0001', quantity: 1 } },
            { toolName: 'preview_order', input: {} },
          ],
          'Preview ready.'
        ),
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: () => undefined,
      });

      const previewBefore = (await genieRepo.getConversation(user.id, conv.id))!.pendingPreview;
      assert.ok(previewBefore);

      // Now hit POST /api/genie/chat — provider throws 429 quota error
      const failingStreamModel = new MockLanguageModelV4({
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [{ type: 'error', error: quotaErr }],
          }),
        }),
      });

      const events: GenieStreamEvent[] = [];
      await assert.rejects(() =>
        runGenieTurn({
          user,
          bearerToken: token,
          conversationId: conv.id,
          userMessage: 'something else',
          mcpUrl: `${base}/mcp`,
          modelOverride: failingStreamModel,
          genieRepo,
          commerceService: ctx.commerceService,
          guardrailLogger: logger,
          onEvent: (e) => events.push(e),
        })
      );

      const errEvent = events.find((e) => e.type === 'error');
      assert.equal(errEvent?.type, 'error');
      assert.equal(errEvent.message, GENIE_BUSY_MESSAGE);
      assert.equal(/quota|AI_APICallError|aistudio|5h16m|retry/i.test(errEvent.message), false);

      // Cart & preview state must remain completely intact!
      const cartAfter = await ctx.commerceService.viewCart(user);
      assert.equal(cartAfter.items.length, 1);
      assert.equal(cartAfter.items[0].dishId, 'D0001');
      const previewAfter = (await genieRepo.getConversation(user.id, conv.id))!.pendingPreview;
      assert.equal(previewAfter?.confirmationId, previewBefore!.confirmationId);
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('handles stale cart from another restaurant and blocks repeated identical failed tool calls in code', async () => {
    const authRepo = new FakeAuthRepo();
    const commerceRepo = new FakeCommerceRepo();
    const genieRepo = new InMemoryGenieRepository();
    const logger = new InMemoryGuardrailLogger();

    const ctx = createServerContext({
      authRepo,
      commerceRepo,
      genieRepo,
      guardrailLogger: logger,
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
      const user = (await authRepo.findUserByToken(token))!;
      const conv = await genieRepo.createConversation(user.id, 'Stale cart test');

      // Seed stale cart from R001
      await ctx.commerceService.addToCart(user, 'D0001', 1);

      // Model calls view_cart, tries add_to_cart(R002, D0099), then RETRIES the exact same call
      // with different JSON key order! Code guard must block the 2nd call with DUPLICATE_FAILED_CALL.
      const events: GenieStreamEvent[] = [];
      let step = 0;
      const duplicateRetryModel = new MockLanguageModelV4({
        doStream: async () => {
          step += 1;
          if (step === 1) {
            return {
              stream: simulateReadableStream({
                chunks: [
                  { type: 'tool-call', toolCallId: 'c1', toolName: 'view_cart', input: '{}' },
                  { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage: zeroUsage },
                ],
              }),
            };
          }
          if (step === 2) {
            return {
              stream: simulateReadableStream({
                chunks: [
                  {
                    type: 'tool-call',
                    toolCallId: 'c2',
                    toolName: 'add_to_cart',
                    input: JSON.stringify({ restaurantId: 'R002', dishId: 'D0099', quantity: 1, mode: 'set' }),
                  },
                  { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage: zeroUsage },
                ],
              }),
            };
          }
          if (step === 3) {
            return {
              stream: simulateReadableStream({
                chunks: [
                  {
                    type: 'tool-call',
                    toolCallId: 'c3',
                    toolName: 'add_to_cart',
                    // Identical args, swapped key order!
                    input: JSON.stringify({ mode: 'set', quantity: 1, dishId: 'D0099', restaurantId: 'R002' }),
                  },
                  { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage: zeroUsage },
                ],
              }),
            };
          }
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: 'text-start', id: 't1' },
                {
                  type: 'text-delta',
                  id: 't1',
                  delta: 'Your cart already has items from Spicy Dosa Hub (R001). Would you like to keep it or clear it to switch to Urban Snack Corner (R002)?',
                },
                { type: 'text-end', id: 't1' },
                { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: zeroUsage },
              ],
            }),
          };
        },
      });

      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'order vada pav from Urban Snack Corner',
        mcpUrl: `${base}/mcp`,
        modelOverride: duplicateRetryModel,
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: (e) => events.push(e),
      });

      const toolResults = events
        .filter((e): e is Extract<GenieStreamEvent, { type: 'tool_result' }> => e.type === 'tool_result')
        .map((e) => e.trace);

      assert.equal(toolResults[0].toolName, 'view_cart');
      assert.equal(toolResults[0].isError, false);

      assert.equal(toolResults[1].toolName, 'add_to_cart');
      assert.equal(toolResults[1].isError, true);
      assert.equal(toolResults[1].errorCode, 'DIFFERENT_RESTAURANT');
      assert.equal(toolResults[1].blockedByGate, undefined);

      assert.equal(toolResults[2].toolName, 'add_to_cart');
      assert.equal(toolResults[2].isError, true);
      assert.equal(toolResults[2].errorCode, 'DUPLICATE_FAILED_CALL');
      assert.equal(toolResults[2].blockedByGate, true);

      // Existing R001 cart remains untouched!
      const cartAfter = await ctx.commerceService.viewCart(user);
      assert.equal(cartAfter.restaurant?.id, 'R001');
      assert.equal(cartAfter.items.length, 1);
      assert.equal(cartAfter.items[0].dishId, 'D0001');
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('resets failedToolCallKeys on new turn and on cart change so "replace it" + identical add_to_cart succeeds', async () => {
    const authRepo = new FakeAuthRepo();
    const commerceRepo = new FakeCommerceRepo();
    const genieRepo = new InMemoryGenieRepository();
    const logger = new InMemoryGuardrailLogger();

    const ctx = createServerContext({
      authRepo,
      commerceRepo,
      genieRepo,
      guardrailLogger: logger,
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
      const user = (await authRepo.findUserByToken(token))!;
      const conv = await genieRepo.createConversation(user.id, 'Replace flow');

      // Seed cart with R001 D0001
      await ctx.commerceService.addToCart(user, 'D0001', 1);

      // Turn 1: add_to_cart(R002, D0099) fails with DIFFERENT_RESTAURANT
      const turn1Events: GenieStreamEvent[] = [];
      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'order vada pav from R002',
        mcpUrl: `${base}/mcp`,
        modelOverride: makeToolCallThenTextModel(
          'add_to_cart',
          { restaurantId: 'R002', dishId: 'D0099', quantity: 1, mode: 'add' },
          'Your cart has items from R001. Keep it or replace it?'
        ),
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: (e) => turn1Events.push(e),
      });
      const t1Trace = turn1Events.find((e) => e.type === 'tool_result');
      assert.equal(t1Trace?.type, 'tool_result');
      assert.equal(t1Trace.trace.errorCode, 'DIFFERENT_RESTAURANT');

      // Turn 2: user replies "replace it" -> SAME turn first hits DIFFERENT_RESTAURANT (proves reset on new turn),
      // then clears cart with mode="set", qty=0 (proves reset on cart change),
      // then retries IDENTICAL add_to_cart(R002, D0099, 1, "add") -> MUST SUCCEED!
      const turn2Events: GenieStreamEvent[] = [];
      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'replace it',
        mcpUrl: `${base}/mcp`,
        modelOverride: makeMultiToolThenTextModel(
          [
            { toolName: 'add_to_cart', input: { restaurantId: 'R002', dishId: 'D0099', quantity: 1, mode: 'add' } },
            { toolName: 'add_to_cart', input: { restaurantId: 'R001', dishId: 'D0001', quantity: 0, mode: 'set' } },
            { toolName: 'add_to_cart', input: { restaurantId: 'R002', dishId: 'D0099', quantity: 1, mode: 'add' } },
          ],
          'Replaced with Spicy Vada Pav from R002.'
        ),
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: (e) => turn2Events.push(e),
      });

      const t2Traces = turn2Events
        .filter((e): e is Extract<GenieStreamEvent, { type: 'tool_result' }> => e.type === 'tool_result')
        .map((e) => e.trace);

      assert.equal(t2Traces[0].isError, true);
      assert.equal(t2Traces[0].errorCode, 'DIFFERENT_RESTAURANT');
      assert.equal(t2Traces[1].isError, false); // cleared R001 D0001 (resets failedToolCallKeys!)
      assert.equal(t2Traces[2].isError, false); // identical add_to_cart(R002, D0099) NOW SUCCEEDS!

      const finalCart = await ctx.commerceService.viewCart(user);
      assert.equal(finalCart.restaurant?.id, 'R002');
      assert.equal(finalCart.items.length, 1);
      assert.equal(finalCart.items[0].dishId, 'D0099');
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('supports MCP add_to_cart replaceCart: true while keeping guardrails enforced', async () => {
    const authRepo = new FakeAuthRepo();
    const commerceRepo = new FakeCommerceRepo();
    const genieRepo = new InMemoryGenieRepository();
    const logger = new InMemoryGuardrailLogger();
    const ctx = createServerContext({ authRepo, commerceRepo, genieRepo, guardrailLogger: logger, orderStepSeconds: 60 });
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
      const user = (await authRepo.findUserByToken(token))!;
      const conv = await genieRepo.createConversation(user.id, 'ReplaceCart Test');

      await ctx.commerceService.addToCart(user, 'D0001', 1, false, 'R001');

      // replaceCart: true switches R001 -> R002 cleanly
      const events: GenieStreamEvent[] = [];
      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: 'yes switch to R002',
        mcpUrl: `${base}/mcp`,
        modelOverride: makeMultiToolThenTextModel(
          [
            { toolName: 'add_to_cart', input: { restaurantId: 'R002', dishId: 'D0099', quantity: 1, replaceCart: true } },
            // Guardrail still blocks non-veg dish even with replaceCart: true!
            { toolName: 'add_to_cart', input: { restaurantId: 'R001', dishId: 'D0005', quantity: 1, replaceCart: true } },
          ],
          'Switched to Spicy Vada Pav from R002.'
        ),
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: (e) => events.push(e),
      });

      const traces = events
        .filter((e): e is Extract<GenieStreamEvent, { type: 'tool_result' }> => e.type === 'tool_result')
        .map((e) => e.trace);

      assert.equal(traces[0].isError, false);
      assert.equal(traces[1].isError, true);
      assert.equal(traces[1].errorCode, 'DIET_CONFLICT');

      const finalCart = await ctx.commerceService.viewCart(user);
      assert.equal(finalCart.restaurant?.id, 'R002');
      assert.equal(finalCart.items[0].dishId, 'D0099');
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('clears persisted pendingPreview on REST cart edits (PATCH/DELETE) so reloads never show stale previews', async () => {
    const authRepo = new FakeAuthRepo();
    const commerceRepo = new FakeCommerceRepo();
    const genieRepo = new InMemoryGenieRepository();
    const logger = new InMemoryGuardrailLogger();
    const ctx = createServerContext({ authRepo, commerceRepo, genieRepo, guardrailLogger: logger, orderStepSeconds: 60 });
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
      const user = (await authRepo.findUserByToken(token))!;
      const conv = await genieRepo.createConversation(user.id, 'Stale Preview Test');

      await ctx.commerceService.addToCart(user, 'D0001', 1, false, 'R001');
      await genieRepo.updatePendingPreview(user.id, conv.id, {
        confirmationId: 'conf_stale_1',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        restaurantId: 'R001',
        restaurantName: 'Spicy Dosa Hub',
        cartHash: 'h1',
        subtotal: 250,
        deliveryFee: 30,
        taxes: 13,
        totalAmount: 293,
        etaMinutes: 20,
        overBudget: false,
        requiresHighValueConfirmation: false,
        warnings: [],
        items: [{ dishId: 'D0001', name: 'Mysore Masala Dosa', quantity: 1, unitPrice: 250, lineTotal: 250 }],
        previewedAtMessageCount: 1,
        highValueSecondPromptSent: false,
      });

      // PATCH qty 1 -> 2 must clear pendingPreview in repo
      const patchRes = await fetch(`${base}/api/cart/items/D0001`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ quantity: 2 }),
      });
      assert.equal(patchRes.status, 200);
      assert.equal((await genieRepo.getConversation(user.id, conv.id))?.pendingPreview, null);

      // Re-seed preview, then DELETE /api/cart must also clear it
      await genieRepo.updatePendingPreview(user.id, conv.id, {
        confirmationId: 'conf_stale_2',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        restaurantId: 'R001',
        restaurantName: 'Spicy Dosa Hub',
        cartHash: 'h2',
        subtotal: 500,
        deliveryFee: 0,
        taxes: 25,
        totalAmount: 525,
        etaMinutes: 20,
        overBudget: true,
        requiresHighValueConfirmation: false,
        warnings: [],
        items: [{ dishId: 'D0001', name: 'Mysore Masala Dosa', quantity: 2, unitPrice: 250, lineTotal: 500 }],
        previewedAtMessageCount: 1,
        highValueSecondPromptSent: false,
      });
      const delRes = await fetch(`${base}/api/cart`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(delRes.status, 200);
      assert.equal((await genieRepo.getConversation(user.id, conv.id))?.pendingPreview, null);
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

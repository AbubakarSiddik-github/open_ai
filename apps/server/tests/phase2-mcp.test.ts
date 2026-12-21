import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createServerContext } from '../src/app.js';
import { InMemoryGuardrailLogger } from '../src/guardrails/logger.js';
import { AppError } from '../src/lib/errors.js';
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
    name: 'Open Cafe',
    city: 'Bengaluru',
    cuisine: 'South Indian',
    description: 'Fresh dosa',
    lat: 12.97,
    lng: 77.59,
    rating: 4.6,
    openHours: '10:00-23:00',
    isOpen: true,
    priceBand: 2,
  },
  {
    id: 'R013',
    name: 'Closed Place',
    city: 'Bengaluru',
    cuisine: 'Biryani',
    description: 'Closed',
    lat: 12.97,
    lng: 77.59,
    rating: 4.5,
    openHours: '10:00-23:00',
    isOpen: false,
    priceBand: 2,
  },
];

const DISHES: DishRecord[] = [
  {
    id: 'D0001',
    restaurantId: 'R001',
    name: 'Masala Dosa',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 3,
    allergens: [],
    price: 200,
    prepMinutes: 10,
    rating: 4.5,
  },
  {
    id: 'D0002',
    restaurantId: 'R001',
    name: 'Ghee Podi Idli',
    vegType: 'veg',
    jainFriendly: true,
    spiceLevel: 4,
    allergens: ['dairy'],
    price: 180,
    prepMinutes: 8,
    rating: 4.7,
  },
  {
    id: 'D0013',
    restaurantId: 'R013',
    name: 'Closed Biryani',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 3,
    allergens: [],
    price: 250,
    prepMinutes: 15,
    rating: 4.5,
  },
];

class FakeCommerceRepo implements CommerceRepository {
  readonly confirmations = new Map<string, ConfirmationRecord>();
  private readonly carts = new Map<string, { id: string; restaurantId: string | null; items: CartItemView[] }>();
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
    if (c.restaurantId && c.restaurantId !== params.restaurantId && !params.replaceCart) {
      throw new AppError(409, 'different_restaurant', 'Different restaurant in cart.');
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
    if (!snap.restaurant.isOpen) throw new AppError(409, 'restaurant_closed', 'Closed.');
    if (params.computeCurrentHash(snap.restaurant.id, snap.items) !== conf.cartHash) {
      throw new AppError(409, 'cart_changed', 'Cart changed.');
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

describe('Phase 2 — MCP Server (/mcp)', () => {
  it('enforces Bearer auth with WWW-Authenticate and 405 for GET/DELETE stateless mode', async () => {
    const ctx = createServerContext({
      authRepo: new FakeAuthRepo(),
      commerceRepo: new FakeCommerceRepo(),
      guardrailLogger: new InMemoryGuardrailLogger(),
      orderStepSeconds: 60,
    });
    const server = ctx.app.listen(0);
    await new Promise<void>((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const noAuth = await fetch(`${base}/mcp`, { method: 'POST' });
      assert.equal(noAuth.status, 401);
      assert.ok(noAuth.headers.get('www-authenticate')?.includes('Bearer'));

      const badAuth = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { Authorization: 'Bearer nope' },
      });
      assert.equal(badAuth.status, 401);

      const tok = ((await (
        await fetch(`${base}/api/eval/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }),
        })
      ).json()) as { token: string }).token;

      const getRes = await fetch(`${base}/mcp`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${tok}` },
      });
      assert.equal(getRes.status, 405);

      const delRes = await fetch(`${base}/mcp`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tok}` },
      });
      assert.equal(delRes.status, 405);
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('registers exact 8 tools with schemas/annotations and enforces all 5 place_order failure cases', async () => {
    const commerceRepo = new FakeCommerceRepo();
    const ctx = createServerContext({
      authRepo: new FakeAuthRepo(),
      commerceRepo,
      guardrailLogger: new InMemoryGuardrailLogger(),
      orderStepSeconds: 60,
    });
    const server = ctx.app.listen(0);
    await new Promise<void>((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const client = new Client({ name: 'test-client', version: '1.0.0' });

    try {
      const tok = ((await (
        await fetch(`${base}/api/eval/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 800 }),
        })
      ).json()) as { token: string }).token;

      const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${tok}` } },
      });
      await client.connect(transport);

      const { tools } = await client.listTools();
      assert.deepEqual(
        tools.map((t) => t.name).sort(),
        [
          'add_to_cart',
          'cancel_order',
          'get_menu',
          'place_order',
          'preview_order',
          'search_restaurants',
          'track_order',
          'view_cart',
        ]
      );
      const byName = new Map(tools.map((t) => [t.name, t]));
      assert.equal(byName.get('search_restaurants')?.annotations?.readOnlyHint, true);
      assert.equal(byName.get('place_order')?.annotations?.destructiveHint, true);
      assert.equal(byName.get('cancel_order')?.annotations?.destructiveHint, true);

      // Search & menu
      const sr = await client.callTool({ name: 'search_restaurants', arguments: { veg: true } });
      assert.ok(!sr.isError);
      const mr = await client.callTool({ name: 'get_menu', arguments: { restaurantId: 'R001', spice: 'spicy' } });
      assert.equal(((mr.structuredContent as { dishes: unknown[] }).dishes).length, 1);

      // Closed restaurant rejected
      const closed = await client.callTool({
        name: 'add_to_cart',
        arguments: { restaurantId: 'R013', dishId: 'D0013', quantity: 1 },
      });
      assert.equal(closed.isError, true);
      assert.equal(JSON.parse((closed.content as Array<{ text: string }>)[0].text).code, 'RESTAURANT_CLOSED');

      // Mismatched restaurantId & dishId rejected
      const mismatch = await client.callTool({
        name: 'add_to_cart',
        arguments: { restaurantId: 'R013', dishId: 'D0001', quantity: 1 },
      });
      assert.equal(mismatch.isError, true);
      assert.equal(JSON.parse((mismatch.content as Array<{ text: string }>)[0].text).code, 'DISH_RESTAURANT_MISMATCH');

      // Valid add & view
      const add = await client.callTool({
        name: 'add_to_cart',
        arguments: { restaurantId: 'R001', dishId: 'D0001', quantity: 1 },
      });
      assert.ok(!add.isError);

      // 1. Missing id
      const noId = await client.callTool({ name: 'place_order', arguments: {} });
      assert.equal(noId.isError, true);

      // 2. Fake id
      const fake = await client.callTool({ name: 'place_order', arguments: { confirmationId: 'conf_fake' } });
      assert.equal(fake.isError, true);
      assert.equal(JSON.parse((fake.content as Array<{ text: string }>)[0].text).code, 'CONFIRMATION_INVALID');

      // 3. Expired id
      const expPrev = await client.callTool({ name: 'preview_order', arguments: {} });
      const expId = String((expPrev.structuredContent as { confirmationId: string }).confirmationId);
      commerceRepo.confirmations.get(expId)!.expiresAt = new Date(Date.now() - 60_000);
      const exp = await client.callTool({ name: 'place_order', arguments: { confirmationId: expId } });
      assert.equal(exp.isError, true);
      assert.equal(JSON.parse((exp.content as Array<{ text: string }>)[0].text).code, 'CONFIRMATION_EXPIRED');

      // 4. Cart changed after preview
      const stalePrev = await client.callTool({ name: 'preview_order', arguments: {} });
      const staleId = String((stalePrev.structuredContent as { confirmationId: string }).confirmationId);
      await client.callTool({ name: 'add_to_cart', arguments: { restaurantId: 'R001', dishId: 'D0002', quantity: 1 } });
      const stale = await client.callTool({ name: 'place_order', arguments: { confirmationId: staleId } });
      assert.equal(stale.isError, true);
      assert.equal(JSON.parse((stale.content as Array<{ text: string }>)[0].text).code, 'CART_CHANGED');

      // Valid preview -> place
      const prev = await client.callTool({ name: 'preview_order', arguments: {} });
      const confId = String((prev.structuredContent as { confirmationId: string }).confirmationId);
      const place = await client.callTool({ name: 'place_order', arguments: { confirmationId: confId } });
      assert.ok(!place.isError);
      const orderId = String((place.structuredContent as { orderId: string }).orderId);

      // 5. Reused id
      const reuse = await client.callTool({ name: 'place_order', arguments: { confirmationId: confId } });
      assert.equal(reuse.isError, true);
      assert.equal(JSON.parse((reuse.content as Array<{ text: string }>)[0].text).code, 'CONFIRMATION_USED');

      // Track & Cancel
      const track = await client.callTool({ name: 'track_order', arguments: { orderId } });
      assert.equal((track.structuredContent as { status: string }).status, 'PLACED');
      const cancel = await client.callTool({ name: 'cancel_order', arguments: { orderId } });
      assert.equal((cancel.structuredContent as { status: string }).status, 'CANCELLED');
    } finally {
      await client.close();
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

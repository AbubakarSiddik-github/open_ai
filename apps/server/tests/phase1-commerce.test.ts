import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createServerContext } from '../src/app.js';
import { InMemoryGuardrailLogger } from '../src/guardrails/logger.js';
import { AppError } from '../src/lib/errors.js';
import { estimateEtaMinutes, haversineKm } from '../src/lib/geo.js';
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
  private readonly users = new Map<string, { user: AuthUser; passwordHash: string | null }>();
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
    this.users.set(user.id, { user, passwordHash: null });
    const token = generateOpaqueToken('twg_eval');
    this.tokens.set(hashToken(token), user.id);
    return { token, user, expiresAt: new Date(Date.now() + 3600_000) };
  }

  async createUserWithPassword(input: CreatePasswordUserInput): Promise<CreatedTokenResult> {
    const lower = input.email.toLowerCase();
    for (const u of this.users.values()) {
      if (u.user.email === lower) {
        throw new AppError(409, 'email_exists', 'An account with this email already exists.');
      }
    }
    const user: AuthUser = {
      id: crypto.randomUUID(),
      email: lower,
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
    this.users.set(user.id, { user, passwordHash: input.passwordHash });
    const token = generateOpaqueToken('twg');
    this.tokens.set(hashToken(token), user.id);
    return { token, user, expiresAt: new Date(Date.now() + 3600_000) };
  }

  async findUserByEmailWithPassword(email: string): Promise<AuthUserWithPassword | null> {
    const lower = email.toLowerCase();
    for (const u of this.users.values()) {
      if (u.user.email === lower) return u;
    }
    return null;
  }

  async createTokenForUser(userId: string): Promise<{ token: string; expiresAt: Date }> {
    const token = generateOpaqueToken('twg');
    this.tokens.set(hashToken(token), userId);
    return { token, expiresAt: new Date(Date.now() + 3600_000) };
  }

  async revokeToken(rawToken: string): Promise<boolean> {
    return this.tokens.delete(hashToken(rawToken));
  }

  async findUserByToken(rawToken: string): Promise<AuthUser | null> {
    const id = this.tokens.get(hashToken(rawToken));
    return id ? (this.users.get(id)?.user ?? null) : null;
  }

  async updateUserProfile(userId: string, patch: UpdateProfileInput): Promise<AuthUser> {
    const entry = this.users.get(userId);
    if (!entry) throw new AppError(404, 'user_not_found', 'User not found.');
    entry.user = { ...entry.user, ...patch };
    return entry.user;
  }
}

const RESTAURANTS: RestaurantRecord[] = [
  {
    id: 'R001',
    name: 'Near South Cafe',
    city: 'Bengaluru',
    cuisine: 'South Indian',
    description: 'Fresh south Indian food.',
    lat: 12.9716,
    lng: 77.5946,
    rating: 4.7,
    openHours: '10:00-23:00',
    isOpen: true,
    priceBand: 2,
  },
  {
    id: 'R002',
    name: 'Far North Kitchen',
    city: 'Bengaluru',
    cuisine: 'North Indian',
    description: 'Far away kitchen.',
    lat: 13.15,
    lng: 77.75,
    rating: 4.2,
    openHours: '10:00-23:00',
    isOpen: true,
    priceBand: 3,
  },
  {
    id: 'R013',
    name: 'Closed Spice',
    city: 'Bengaluru',
    cuisine: 'Biryani',
    description: 'Currently closed.',
    lat: 12.97,
    lng: 77.59,
    rating: 4.9,
    openHours: '10:00-23:00',
    isOpen: false,
    priceBand: 2,
  },
];

const DISHES: DishRecord[] = [
  {
    id: 'D0001',
    restaurantId: 'R001',
    name: 'Jain Idli Sambar',
    vegType: 'veg',
    jainFriendly: true,
    spiceLevel: 1,
    allergens: [],
    price: 180,
    prepMinutes: 10,
    rating: 4.6,
  },
  {
    id: 'D0002',
    restaurantId: 'R001',
    name: 'Spicy Paneer Dosa',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 4,
    allergens: ['dairy'],
    price: 250,
    prepMinutes: 12,
    rating: 4.8,
  },
  {
    id: 'D0003',
    restaurantId: 'R001',
    name: 'Chicken Chettinad',
    vegType: 'nonveg',
    jainFriendly: false,
    spiceLevel: 4,
    allergens: [],
    price: 380,
    prepMinutes: 15,
    rating: 4.5,
  },
  {
    id: 'D0004',
    restaurantId: 'R002',
    name: 'Paneer Biryani',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 3,
    allergens: ['dairy'],
    price: 260,
    prepMinutes: 20,
    rating: 4.2,
  },
  {
    id: 'D0013',
    restaurantId: 'R013',
    name: 'Closed Biryani',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 3,
    allergens: [],
    price: 220,
    prepMinutes: 15,
    rating: 4.9,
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
    const restaurant = c.restaurantId ? (await this.findRestaurantById(c.restaurantId)) : null;
    return { cartId: c.id, restaurant, items: c.items.map((i) => ({ ...i })) };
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
        throw new AppError(409, 'different_restaurant', 'Different restaurant in cart.');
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
    const idx = c.items.findIndex((i) => i.dishId === dishId || i.id === dishId);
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
    if (!snap.restaurant.isOpen) throw new AppError(409, 'restaurant_closed', 'Closed.');
    if (params.computeCurrentHash(snap.restaurant.id, snap.items) !== conf.cartHash) {
      throw new AppError(409, 'cart_changed', 'Cart changed.');
    }
    if (conf.requiresHighValueConfirm && !params.highValueConfirmed) {
      throw new AppError(409, 'high_value_confirmation_required', 'Needs explicit confirm.');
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
    if (!['PLACED', 'ACCEPTED', 'PREPARING'].includes(o.status)) {
      throw new AppError(409, 'cannot_cancel', 'Cannot cancel now.');
    }
    o.status = 'CANCELLED';
    o.statusHistory.push({ status: 'CANCELLED', at: new Date().toISOString(), note });
    return o;
  }
  async advanceOrderStatus(
    orderId: string,
    expectedStatus: OrderStatus,
    nextStatus: OrderStatus,
    note?: string
  ) {
    const o = this.orders.get(orderId);
    if (!o || o.status !== expectedStatus) return null;
    o.status = nextStatus;
    o.statusHistory.push({ status: nextStatus, at: new Date().toISOString(), ...(note ? { note } : {}) });
    return { ...o, statusHistory: [...o.statusHistory] };
  }
  async listActiveOrdersForResume() {
    return [];
  }
}

async function withServer(
  run: (baseUrl: string) => Promise<void>,
  orderStepSeconds = 0.1
): Promise<void> {
  const ctx = createServerContext({
    authRepo: new FakeAuthRepo(),
    commerceRepo: new FakeCommerceRepo(),
    guardrailLogger: new InMemoryGuardrailLogger(),
    orderStepSeconds,
  });
  const server = ctx.app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    ctx.simulator.stopAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Phase 1 — Auth, Profile & Commerce API', () => {
  it('computes Haversine distance and ETA accurately', () => {
    const d = haversineKm(12.96801, 77.5871, 12.9716, 77.5946);
    assert.ok(d > 0.7 && d < 1.2, `Expected ~0.9km, got ${d}`);
    const eta = estimateEtaMinutes(10, d);
    assert.equal(eta, 14); // 10 min prep + min 4 min travel
  });

  it('handles signup, duplicate email, login, profile update, and logout revocation', async () => {
    await withServer(async (base) => {
      const signup = await fetch(`${base}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'alice@example.com',
          password: 'password123',
          name: 'Alice',
          city: 'Bengaluru',
          diet: 'veg',
          allergens: ['peanuts'],
          defaultBudget: 400,
        }),
      });
      assert.equal(signup.status, 201);
      const { token } = (await signup.json()) as { token: string };

      const dup = await fetch(`${base}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'alice@example.com',
          password: 'password123',
          name: 'Alice 2',
          city: 'Mumbai',
        }),
      });
      assert.equal(dup.status, 409);

      const badLogin = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'alice@example.com', password: 'wrong' }),
      });
      assert.equal(badLogin.status, 401);

      const patch = await fetch(`${base}/api/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ city: 'Mumbai', diet: 'jain', allergens: ['Dairy'], defaultBudget: 700 }),
      });
      assert.equal(patch.status, 200);
      const updated = (await patch.json()) as { user: AuthUser };
      assert.equal(updated.user.city, 'Mumbai');
      assert.equal(updated.user.diet, 'jain');
      assert.deepEqual(updated.user.allergens, ['dairy']);
      assert.equal(updated.user.defaultBudget, 700);

      const logout = await fetch(`${base}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(logout.status, 200);

      const afterLogout = await fetch(`${base}/api/profile`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(afterLogout.status, 401);
    });
  });

  it('filters restaurants by diet, rating, price, ETA, openNow and blocks closed restaurants', async () => {
    await withServer(async (base) => {
      const tokRes = await fetch(`${base}/api/eval/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ diet: 'jain', allergens: [], city: 'Bengaluru', budget: 500 }),
      });
      const { token } = (await tokRes.json()) as { token: string };
      const auth = { Authorization: `Bearer ${token}` };

      const search = await fetch(`${base}/api/restaurants?diet=jain&maxEta=25&openNow=true`, {
        headers: auth,
      });
      assert.equal(search.status, 200);
      const body = (await search.json()) as { restaurants: Array<{ id: string; etaMinutes: number }> };
      assert.deepEqual(
        body.restaurants.map((r) => r.id),
        ['R001']
      );

      // Closed restaurant R013 must reject add_to_cart
      const closed = await fetch(`${base}/api/cart/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({ dishId: 'D0013', quantity: 1 }),
      });
      assert.equal(closed.status, 409);
      const closedBody = (await closed.json()) as { error: string };
      assert.equal(closedBody.error, 'restaurant_closed');
    });
  });

  it('enforces confirmation flow, high-value gate, per-user isolation, and lifecycle simulator', async () => {
    await withServer(async (base) => {
      const tokA = ((await (
        await fetch(`${base}/api/eval/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }),
        })
      ).json()) as { token: string }).token;
      const tokB = ((await (
        await fetch(`${base}/api/eval/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }),
        })
      ).json()) as { token: string }).token;

      const authA = { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` };
      const authB = { 'Content-Type': 'application/json', Authorization: `Bearer ${tokB}` };

      // Add high-value order (> ₹2000): 9 × ₹250 = ₹2250
      const add = await fetch(`${base}/api/cart/items`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ dishId: 'D0002', quantity: 9 }),
      });
      assert.equal(add.status, 201);

      const previewRes = await fetch(`${base}/api/orders/preview`, {
        method: 'POST',
        headers: authA,
      });
      assert.equal(previewRes.status, 200);
      const { preview } = (await previewRes.json()) as {
        preview: { confirmationId: string; requiresHighValueConfirm: boolean };
      };
      assert.equal(preview.requiresHighValueConfirm, true);

      // User B cannot use User A's confirmation id
      const hijack = await fetch(`${base}/api/orders`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({ confirmationId: preview.confirmationId, highValueConfirmed: true }),
      });
      assert.equal(hijack.status, 404);

      // Without highValueConfirmed, must reject
      const missingHigh = await fetch(`${base}/api/orders`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ confirmationId: preview.confirmationId }),
      });
      assert.equal(missingHigh.status, 409);

      // Changing cart invalidates confirmation id
      await fetch(`${base}/api/cart/items/D0002`, {
        method: 'PATCH',
        headers: authA,
        body: JSON.stringify({ quantity: 2 }),
      });
      const stale = await fetch(`${base}/api/orders`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ confirmationId: preview.confirmationId, highValueConfirmed: true }),
      });
      assert.equal(stale.status, 409);

      // Re-preview and place order
      const preview2 = ((await (
        await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: authA })
      ).json()) as { preview: { confirmationId: string } }).preview;

      const place = await fetch(`${base}/api/orders`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ confirmationId: preview2.confirmationId }),
      });
      assert.equal(place.status, 201);
      const { order } = (await place.json()) as { order: OrderView };
      assert.equal(order.status, 'PLACED');

      // Replay confirmation must fail
      const replay = await fetch(`${base}/api/orders`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ confirmationId: preview2.confirmationId }),
      });
      assert.equal(replay.status, 409);

      // User B cannot read User A's order
      const readB = await fetch(`${base}/api/orders/${order.id}`, { headers: authB });
      assert.equal(readB.status, 404);

      // Wait for simulator to advance through full lifecycle (4 steps × 100ms + buffer)
      await new Promise((r) => setTimeout(r, 700));
      const finalRes = await fetch(`${base}/api/orders/${order.id}`, { headers: authA });
      const finalBody = (await finalRes.json()) as { order: OrderView };
      assert.equal(finalBody.order.status, 'DELIVERED');
      assert.deepEqual(
        finalBody.order.statusHistory.map((h) => h.status),
        ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
      );

      // Cannot cancel delivered order
      const badCancel = await fetch(`${base}/api/orders/${order.id}/cancel`, {
        method: 'POST',
        headers: authA,
      });
      assert.equal(badCancel.status, 409);
    }, 0.1);
  });

  it('cancels an active order and stops simulator progression', async () => {
    await withServer(async (base) => {
      const token = ((await (
        await fetch(`${base}/api/eval/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }),
        })
      ).json()) as { token: string }).token;
      const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

      await fetch(`${base}/api/cart/items`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ dishId: 'D0001', quantity: 1 }),
      });
      const preview = ((await (
        await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: auth })
      ).json()) as { preview: { confirmationId: string } }).preview;
      const { order } = (await (
        await fetch(`${base}/api/orders`, {
          method: 'POST',
          headers: auth,
          body: JSON.stringify({ confirmationId: preview.confirmationId }),
        })
      ).json()) as { order: OrderView };

      const cancelRes = await fetch(`${base}/api/orders/${order.id}/cancel`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ reason: 'Changed my mind' }),
      });
      assert.equal(cancelRes.status, 200);
      const cancelled = (await cancelRes.json()) as { order: OrderView };
      assert.equal(cancelled.order.status, 'CANCELLED');

      await new Promise((r) => setTimeout(r, 350));
      const check = (await (
        await fetch(`${base}/api/orders/${order.id}`, { headers: auth })
      ).json()) as { order: OrderView };
      assert.equal(check.order.status, 'CANCELLED');
    }, 0.1);
  });
});

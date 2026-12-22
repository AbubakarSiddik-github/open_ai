import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createServerContext } from '../src/app.js';
import { InMemoryGuardrailLogger } from '../src/guardrails/logger.js';
import { AppError } from '../src/lib/errors.js';
import { computeCartEta, computeDeliveryEta } from '../src/lib/geo.js';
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../../data/twiggy_genie_v1');

class MemoryAuthRepo implements AuthRepository {
  private readonly users = new Map<string, AuthUser>();
  private readonly tokens = new Map<string, string>();
  async createEvalUserWithToken(input: CreateEvalUserInput): Promise<CreatedTokenResult> {
    const user: AuthUser = {
      id: crypto.randomUUID(),
      email: `eval_${crypto.randomUUID()}@twiggy.local`,
      name: 'ETA Test User',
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
  async createUserWithPassword(_i: CreatePasswordUserInput): Promise<CreatedTokenResult> {
    throw new Error('unused');
  }
  async findUserByEmailWithPassword(_e: string): Promise<AuthUserWithPassword | null> {
    return null;
  }
  async createTokenForUser(_id: string): Promise<{ token: string; expiresAt: Date }> {
    throw new Error('unused');
  }
  async revokeToken(raw: string): Promise<boolean> {
    return this.tokens.delete(hashToken(raw));
  }
  async findUserByToken(raw: string): Promise<AuthUser | null> {
    const id = this.tokens.get(hashToken(raw));
    return id ? (this.users.get(id) ?? null) : null;
  }
  async updateUserProfile(_id: string, _p: UpdateProfileInput): Promise<AuthUser> {
    throw new Error('unused');
  }
}

class MemoryDatasetRepo implements CommerceRepository {
  private readonly carts = new Map<string, { id: string; restaurantId: string | null; items: CartItemView[] }>();
  private readonly confirmations = new Map<string, ConfirmationRecord>();
  private readonly orders = new Map<string, OrderView>();

  constructor(
    private readonly restaurants: RestaurantRecord[],
    private readonly dishes: DishRecord[]
  ) {}

  async listRestaurants() {
    return this.restaurants;
  }
  async findRestaurantById(id: string) {
    return this.restaurants.find((r) => r.id === id) ?? null;
  }
  async listDishesByRestaurantIds(ids: string[]) {
    const set = new Set(ids);
    return this.dishes.filter((d) => set.has(d.restaurantId));
  }
  async listDishesByRestaurant(id: string) {
    return this.dishes.filter((d) => d.restaurantId === id);
  }
  async findDishWithRestaurant(dishId: string) {
    const dish = this.dishes.find((d) => d.id === dishId);
    if (!dish) return null;
    const restaurant = this.restaurants.find((r) => r.id === dish.restaurantId);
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
  async upsertCartItem(p: {
    userId: string;
    restaurantId: string;
    dishId: string;
    quantity: number;
    unitPrice: number;
    replaceCart: boolean;
  }): Promise<ActiveCartSnapshot> {
    let c = this.carts.get(p.userId);
    if (!c) {
      c = { id: crypto.randomUUID(), restaurantId: null, items: [] };
      this.carts.set(p.userId, c);
    }
    if (c.restaurantId && c.restaurantId !== p.restaurantId) {
      if (!p.replaceCart) throw new AppError(409, 'different_restaurant', 'Different restaurant');
      c.items = [];
    }
    c.restaurantId = p.restaurantId;
    const dish = this.dishes.find((d) => d.id === p.dishId)!;
    const existing = c.items.find((i) => i.dishId === p.dishId);
    if (existing) {
      existing.quantity += p.quantity;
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
        quantity: p.quantity,
        unitPrice: p.unitPrice,
        lineTotal: p.quantity * p.unitPrice,
      });
    }
    return this.getCartSnapshot(p.userId);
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
  async placeOrderFromConfirmation(p: PlaceOrderParams) {
    const conf = this.confirmations.get(p.confirmationId);
    if (!conf || conf.userId !== p.user.id) throw new AppError(404, 'confirmation_not_found', 'Bad');
    const snap = await this.getCartSnapshot(p.user.id);
    if (!snap.restaurant || snap.items.length === 0) throw new AppError(400, 'empty_cart', 'Empty');
    const id = `ORD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();
    const order: OrderView = {
      id,
      userId: p.user.id,
      restaurantId: snap.restaurant.id,
      restaurantName: snap.restaurant.name,
      confirmationId: conf.id,
      status: 'PLACED',
      deliveryAddress: p.user.address,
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
    await this.clearCart(p.user.id);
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
    const o = this.orders.get(orderId)!;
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

async function loadDataset() {
  const rawR = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'restaurants.json'), 'utf8'));
  const rawD = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'dishes.json'), 'utf8'));
  const restaurants: RestaurantRecord[] = rawR.map((r: any) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));
  const dishes: DishRecord[] = rawD.map((d: any) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: d.allergens,
    price: d.price,
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  }));
  return { restaurants, dishes };
}

describe('ETA Consistency — single source of truth', async () => {
  const { restaurants, dishes } = await loadDataset();

  it('uses the exact same ETA across search, get_menu, view_cart, Cart Panel API, preview_order, and track_order', async () => {
    const ctx = createServerContext({
      authRepo: new MemoryAuthRepo(),
      commerceRepo: new MemoryDatasetRepo(restaurants, dishes),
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
        body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }),
      });
      const { token } = (await tokRes.json()) as { token: string };
      const authHeaders = { Authorization: `Bearer ${token}` };

      const client = new Client({ name: 'eta-test', version: '1.0.0' });
      const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: authHeaders },
      });
      await client.connect(transport);

      try {
        // 1. Check R109 D2704 (Vada Pav: prep 30 + travel 12 = 42m)
        const r109Menu = await client.callTool({
          name: 'get_menu',
          arguments: { restaurantId: 'R109' },
        });
        const d2704 = ((r109Menu.structuredContent as { dishes: Array<{ id: string; etaMinutes: number }> }).dishes).find(
          (d) => d.id === 'D2704'
        )!;
        assert.equal(d2704.etaMinutes, 42);

        // get_menu with maxEtaMinutes: 30 MUST exclude D2704 (42m)
        const r109Fast = await client.callTool({
          name: 'get_menu',
          arguments: { restaurantId: 'R109', maxEtaMinutes: 30 },
        });
        const fastIds = ((r109Fast.structuredContent as { dishes: Array<{ id: string; etaMinutes: number }> }).dishes).map(
          (d) => d.id
        );
        assert.equal(fastIds.includes('D2704'), false, 'D2704 (42m) must be excluded by maxEtaMinutes=30');
        for (const d of (r109Fast.structuredContent as { dishes: Array<{ etaMinutes: number }> }).dishes) {
          assert.ok(d.etaMinutes <= 30);
        }

        // search_restaurants(maxEtaMinutes: 30): every restaurant shown at <= 30m MUST have
        // at least one matching dish with real get_menu/cart ETA <= 30m!
        const search30 = await client.callTool({
          name: 'search_restaurants',
          arguments: { veg: true, maxPrice: 300, maxEtaMinutes: 30 },
        });
        const searchRests = (search30.structuredContent as {
          restaurants: Array<{ id: string; etaMinutes: number; minEtaMinutes: number; maxEtaMinutes: number }>;
        }).restaurants;
        assert.ok(searchRests.length > 0);
        for (const r of searchRests) {
          assert.equal(r.etaMinutes, r.minEtaMinutes);
          assert.ok(r.etaMinutes <= 30);
          const menuCheck = await client.callTool({
            name: 'get_menu',
            arguments: { restaurantId: r.id, veg: true, maxPrice: 300, maxEtaMinutes: 30 },
          });
          const matchingFastDishes = (menuCheck.structuredContent as { dishes: Array<{ etaMinutes: number }> }).dishes;
          assert.ok(
            matchingFastDishes.length >= 1,
            `Restaurant ${r.id} claimed ETA ${r.etaMinutes}m <= 30m but had 0 matching dishes <= 30m`
          );
          const fastestMenuEta = Math.min(...matchingFastDishes.map((d) => d.etaMinutes));
          assert.equal(
            r.etaMinutes,
            fastestMenuEta,
            `search ETA (${r.etaMinutes}m) must equal fastest matching dish get_menu ETA (${fastestMenuEta}m)`
          );
        }

        // 2. Check R001 D0001 (Mysore Masala Dosa: prep 10 + travel 24 = 34m) across ALL surfaces
        const r001Menu = await client.callTool({
          name: 'get_menu',
          arguments: { restaurantId: 'R001' },
        });
        const d0001 = ((r001Menu.structuredContent as { dishes: Array<{ id: string; etaMinutes: number }> }).dishes).find(
          (d) => d.id === 'D0001'
        )!;
        assert.equal(d0001.etaMinutes, 34);

        const r001Search = await client.callTool({
          name: 'search_restaurants',
          arguments: { query: 'Chaat Hub 1', veg: true, maxPrice: 400 },
        });
        const r001Res = ((r001Search.structuredContent as { restaurants: Array<{ id: string; etaMinutes: number }> }).restaurants).find(
          (r) => r.id === 'R001'
        )!;
        assert.equal(r001Res.etaMinutes, 34, 'R001 search ETA must match fastest matching dish (34m, not avg 43m)');

        // Add D0001 -> verify add_to_cart == view_cart == Cart Panel REST == preview_order == place_order == track_order
        const addRes = await client.callTool({
          name: 'add_to_cart',
          arguments: { restaurantId: 'R001', dishId: 'D0001', quantity: 1 },
        });
        assert.equal((addRes.structuredContent as { etaMinutes: number }).etaMinutes, 34);

        const viewRes = await client.callTool({ name: 'view_cart', arguments: {} });
        assert.equal((viewRes.structuredContent as { etaMinutes: number }).etaMinutes, 34);

        const cartApiRes = await fetch(`${base}/api/cart`, { headers: authHeaders });
        const cartApi = (await cartApiRes.json()) as { cart: { etaMinutes: number } };
        assert.equal(cartApi.cart.etaMinutes, 34, 'Cart panel API ETA must match preview ETA');

        const previewRes = await client.callTool({ name: 'preview_order', arguments: {} });
        const previewEta = (previewRes.structuredContent as { etaMinutes: number }).etaMinutes;
        const confId = (previewRes.structuredContent as { confirmationId: string }).confirmationId;
        assert.equal(previewEta, 34);
        assert.equal(cartApi.cart.etaMinutes, previewEta);

        const placeRes = await client.callTool({
          name: 'place_order',
          arguments: { confirmationId: confId },
        });
        const orderId = (placeRes.structuredContent as { orderId: string }).orderId;
        assert.equal((placeRes.structuredContent as { etaMinutes: number }).etaMinutes, 34);

        const trackRes = await client.callTool({
          name: 'track_order',
          arguments: { orderId },
        });
        assert.equal((trackRes.structuredContent as { etaMinutes: number }).etaMinutes, 34);

        // Helper parity check
        const rest = restaurants.find((r) => r.id === 'R001')!;
        const dish = dishes.find((d) => d.id === 'D0001')!;
        assert.equal(
          computeDeliveryEta({
            userLat: 12.96801,
            userLng: 77.5871,
            restaurantLat: rest.lat,
            restaurantLng: rest.lng,
            prepMinutes: dish.prepMinutes,
          }).etaMinutes,
          computeCartEta({
            userLat: 12.96801,
            userLng: 77.5871,
            restaurantLat: rest.lat,
            restaurantLng: rest.lng,
            items: [dish],
          }).etaMinutes
        );
      } finally {
        await client.close();
      }
    } finally {
      ctx.simulator.stopAll();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

/**
 * Quick live end-to-end Genie check against the real dataset, real /mcp server,
 * and real Gemini model (uses in-memory repos so it works even before Supabase
 * Session pooler is updated in .env).
 *
 * Usage:
 *   npm --workspace apps/server exec -- tsx ../../scripts/test-genie-live.ts
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createServerContext } from '../apps/server/src/app.js';
import { runGenieTurn, type GenieStreamEvent } from '../apps/server/src/genie/agent.js';
import { InMemoryGenieRepository } from '../apps/server/src/genie/repository.js';
import { InMemoryGuardrailLogger } from '../apps/server/src/guardrails/logger.js';
import { AppError } from '../apps/server/src/lib/errors.js';
import { generateOpaqueToken, hashToken } from '../apps/server/src/lib/tokens.js';
import type { AuthRepository, AuthUserWithPassword } from '../apps/server/src/repositories/authRepo.js';
import type {
  ActiveCartSnapshot,
  CommerceRepository,
  ConfirmationRecord,
  CreateConfirmationInput,
  PlaceOrderParams,
} from '../apps/server/src/repositories/commerceRepo.js';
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
} from '../apps/server/src/types/domain.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../data/twiggy_genie_v1');

class MemAuthRepo implements AuthRepository {
  private readonly users = new Map<string, AuthUser>();
  private readonly tokens = new Map<string, string>();
  async createEvalUserWithToken(input: CreateEvalUserInput): Promise<CreatedTokenResult> {
    const user: AuthUser = {
      id: crypto.randomUUID(),
      email: `eval_${crypto.randomUUID()}@twiggy.local`,
      name: 'Live Test User',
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

class MemCommerceRepo implements CommerceRepository {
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
    const s = new Set(ids);
    return this.dishes.filter((d) => s.has(d.restaurantId));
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
    if (c.restaurantId && c.restaurantId !== p.restaurantId && !p.replaceCart) {
      throw new AppError(409, 'different_restaurant', 'Different restaurant in cart.');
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
    if (!conf || conf.userId !== p.user.id) {
      throw new AppError(404, 'confirmation_not_found', 'Invalid confirmation id.');
    }
    if (conf.usedAt) throw new AppError(409, 'confirmation_used', 'Already used.');
    if (conf.expiresAt.getTime() <= Date.now()) {
      throw new AppError(409, 'confirmation_expired', 'Expired.');
    }
    const snap = await this.getCartSnapshot(p.user.id);
    if (!snap.restaurant || snap.items.length === 0) throw new AppError(400, 'empty_cart', 'Empty.');
    if (p.computeCurrentHash(snap.restaurant.id, snap.items) !== conf.cartHash) {
      throw new AppError(409, 'cart_changed', 'Cart changed.');
    }
    if (conf.requiresHighValueConfirm && !p.highValueConfirmed) {
      throw new AppError(409, 'high_value_not_confirmed', 'Needs acknowledgeHighValue: true');
    }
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

async function main() {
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

  const authRepo = new MemAuthRepo();
  const commerceRepo = new MemCommerceRepo(restaurants, dishes);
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
      body: JSON.stringify({
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Bengaluru',
        budget: 300,
      }),
    });
    const { token } = (await tokRes.json()) as { token: string };
    const user = (await authRepo.findUserByToken(token))!;
    const conv = await genieRepo.createConversation(user.id, 'Live Genie test');

    const ask = async (msg: string) => {
      console.log(`\nUSER: ${msg}`);
      let text = '';
      const traces: string[] = [];
      await runGenieTurn({
        user,
        bearerToken: token,
        conversationId: conv.id,
        userMessage: msg,
        mcpUrl: `${base}/mcp`,
        genieRepo,
        commerceService: ctx.commerceService,
        guardrailLogger: logger,
        onEvent: (e: GenieStreamEvent) => {
          if (e.type === 'token') text += e.text;
          if (e.type === 'tool_result') {
            traces.push(
              `  [TOOL] ${e.trace.toolName}(${JSON.stringify(e.trace.args)}) -> ${e.trace.isError ? 'ERR ' + (e.trace.errorCode ?? '') : 'OK'} (${e.trace.durationMs}ms)`
            );
          }
        },
      });
      for (const t of traces) console.log(t);
      console.log(`GENIE: ${text.trim()}`);
    };

    await ask("order something spicy under 300 that arrives in 30 minutes, no peanuts, I'm vegetarian");
    await ask('yes');
  } finally {
    ctx.simulator.stopAll();
    await new Promise<void>((r) => server.close(() => r()));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

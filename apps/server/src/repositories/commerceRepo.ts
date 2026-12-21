import crypto from 'node:crypto';
import type pg from 'pg';
import { getPool } from '../db/pool.js';
import { AppError } from '../lib/errors.js';
import type { OrderStatusAdvancer } from '../services/orderSimulator.js';
import type {
  AuthUser,
  CartItemView,
  DishRecord,
  DishVegType,
  OrderItemView,
  OrderStatus,
  OrderView,
  RestaurantRecord,
  StatusHistoryEntry,
} from '../types/domain.js';

export interface ActiveCartSnapshot {
  cartId: string | null;
  restaurant: RestaurantRecord | null;
  items: CartItemView[];
}

export interface ConfirmationRecord {
  id: string;
  userId: string;
  cartId: string;
  restaurantId: string;
  cartHash: string;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  etaMinutes: number;
  requiresHighValueConfirm: boolean;
  expiresAt: Date;
  usedAt: Date | null;
}

export interface CreateConfirmationInput {
  userId: string;
  cartId: string;
  restaurantId: string;
  cartHash: string;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  etaMinutes: number;
  requiresHighValueConfirm: boolean;
  expiresAt: Date;
}

export interface PlaceOrderParams {
  user: AuthUser;
  confirmationId: string;
  highValueConfirmed: boolean;
  computeCurrentHash: (
    restaurantId: string,
    items: ReadonlyArray<{ dishId: string; quantity: number; unitPrice: number }>
  ) => string;
}

export interface CommerceRepository extends OrderStatusAdvancer {
  listRestaurants(): Promise<RestaurantRecord[]>;
  findRestaurantById(id: string): Promise<RestaurantRecord | null>;
  listDishesByRestaurantIds(restaurantIds: string[]): Promise<DishRecord[]>;
  listDishesByRestaurant(restaurantId: string): Promise<DishRecord[]>;
  findDishWithRestaurant(
    dishId: string
  ): Promise<{ dish: DishRecord; restaurant: RestaurantRecord } | null>;

  getCartSnapshot(userId: string): Promise<ActiveCartSnapshot>;
  upsertCartItem(params: {
    userId: string;
    restaurantId: string;
    dishId: string;
    quantity: number;
    unitPrice: number;
    replaceCart: boolean;
  }): Promise<ActiveCartSnapshot>;
  setCartItemQuantity(
    userId: string,
    dishId: string,
    quantity: number
  ): Promise<ActiveCartSnapshot>;
  clearCart(userId: string): Promise<void>;

  createConfirmation(input: CreateConfirmationInput): Promise<ConfirmationRecord>;
  placeOrderFromConfirmation(params: PlaceOrderParams): Promise<OrderView>;

  listOrdersByUser(userId: string): Promise<OrderView[]>;
  findOrderByIdForUser(userId: string, orderId: string): Promise<OrderView | null>;
  cancelOrderForUser(userId: string, orderId: string, note: string): Promise<OrderView>;
}

interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: string | number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: DishVegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: string | number;
}

interface CartJoinRow {
  cart_id: string;
  cart_restaurant_id: string | null;
  r_id: string | null;
  r_name: string | null;
  r_city: string | null;
  r_cuisine: string | null;
  r_description: string | null;
  r_lat: number | null;
  r_lng: number | null;
  r_rating: string | number | null;
  r_open_hours: string | null;
  r_is_open: boolean | null;
  r_price_band: number | null;
  item_id: string | null;
  dish_id: string | null;
  d_name: string | null;
  d_veg_type: DishVegType | null;
  d_jain_friendly: boolean | null;
  d_spice_level: number | null;
  d_allergens: string[] | null;
  d_prep_minutes: number | null;
  quantity: number | null;
  unit_price: number | null;
}

interface ConfirmationRow {
  id: string;
  user_id: string;
  cart_id: string;
  restaurant_id: string;
  cart_hash: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total_amount: number;
  eta_minutes: number;
  requires_high_value_confirm: boolean;
  expires_at: Date | string;
  used_at: Date | string | null;
}

interface OrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  confirmation_id: string;
  status: OrderStatus;
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total_amount: number;
  eta_minutes: number;
  status_history: StatusHistoryEntry[];
  placed_at: Date | string;
  updated_at: Date | string;
}

interface OrderItemRow {
  order_id: string;
  dish_id: string;
  dish_name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
}

function mapRestaurant(row: RestaurantRow): RestaurantRecord {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    lat: row.lat,
    lng: row.lng,
    rating: Number(row.rating),
    openHours: row.open_hours,
    isOpen: row.is_open,
    priceBand: row.price_band,
  };
}

function mapDish(row: DishRow): DishRecord {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    name: row.name,
    vegType: row.veg_type,
    jainFriendly: row.jain_friendly,
    spiceLevel: row.spice_level,
    allergens: row.allergens ?? [],
    price: row.price,
    prepMinutes: row.prep_minutes,
    rating: Number(row.rating),
  };
}

function mapConfirmation(row: ConfirmationRow): ConfirmationRecord {
  return {
    id: row.id,
    userId: row.user_id,
    cartId: row.cart_id,
    restaurantId: row.restaurant_id,
    cartHash: row.cart_hash,
    subtotal: row.subtotal,
    deliveryFee: row.delivery_fee,
    taxes: row.taxes,
    totalAmount: row.total_amount,
    etaMinutes: row.eta_minutes,
    requiresHighValueConfirm: row.requires_high_value_confirm,
    expiresAt: new Date(row.expires_at),
    usedAt: row.used_at ? new Date(row.used_at) : null,
  };
}

function mapOrder(row: OrderRow, items: OrderItemView[]): OrderView {
  return {
    id: row.id,
    userId: row.user_id,
    restaurantId: row.restaurant_id,
    restaurantName: row.restaurant_name,
    confirmationId: row.confirmation_id,
    status: row.status,
    deliveryAddress: row.delivery_address,
    subtotal: row.subtotal,
    deliveryFee: row.delivery_fee,
    taxes: row.taxes,
    totalAmount: row.total_amount,
    etaMinutes: row.eta_minutes,
    statusHistory: Array.isArray(row.status_history) ? row.status_history : [],
    items,
    placedAt: new Date(row.placed_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export class PostgresCommerceRepository implements CommerceRepository {
  private readonly poolGetter: () => pg.Pool;

  constructor(poolGetter: () => pg.Pool = getPool) {
    this.poolGetter = poolGetter;
  }

  async listRestaurants(): Promise<RestaurantRecord[]> {
    const result = await this.poolGetter().query<RestaurantRow>(
      `SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
       FROM restaurants
       ORDER BY id ASC`
    );
    return result.rows.map(mapRestaurant);
  }

  async findRestaurantById(id: string): Promise<RestaurantRecord | null> {
    const result = await this.poolGetter().query<RestaurantRow>(
      `SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
       FROM restaurants
       WHERE id = $1`,
      [id]
    );
    return result.rows[0] ? mapRestaurant(result.rows[0]) : null;
  }

  async listDishesByRestaurantIds(restaurantIds: string[]): Promise<DishRecord[]> {
    if (restaurantIds.length === 0) return [];
    const result = await this.poolGetter().query<DishRow>(
      `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
       FROM dishes
       WHERE restaurant_id = ANY($1::text[])
       ORDER BY id ASC`,
      [restaurantIds]
    );
    return result.rows.map(mapDish);
  }

  async listDishesByRestaurant(restaurantId: string): Promise<DishRecord[]> {
    const result = await this.poolGetter().query<DishRow>(
      `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
       FROM dishes
       WHERE restaurant_id = $1
       ORDER BY id ASC`,
      [restaurantId]
    );
    return result.rows.map(mapDish);
  }

  async findDishWithRestaurant(
    dishId: string
  ): Promise<{ dish: DishRecord; restaurant: RestaurantRecord } | null> {
    const result = await this.poolGetter().query<
      DishRow & {
        r_name: string;
        r_city: string;
        r_cuisine: string;
        r_description: string;
        r_lat: number;
        r_lng: number;
        r_rating: string | number;
        r_open_hours: string;
        r_is_open: boolean;
        r_price_band: number;
      }
    >(
      `SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level,
              d.allergens, d.price, d.prep_minutes, d.rating,
              r.name AS r_name, r.city AS r_city, r.cuisine AS r_cuisine,
              r.description AS r_description, r.lat AS r_lat, r.lng AS r_lng,
              r.rating AS r_rating, r.open_hours AS r_open_hours, r.is_open AS r_is_open,
              r.price_band AS r_price_band
       FROM dishes d
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE d.id = $1`,
      [dishId]
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      dish: mapDish(row),
      restaurant: {
        id: row.restaurant_id,
        name: row.r_name,
        city: row.r_city,
        cuisine: row.r_cuisine,
        description: row.r_description,
        lat: row.r_lat,
        lng: row.r_lng,
        rating: Number(row.r_rating),
        openHours: row.r_open_hours,
        isOpen: row.r_is_open,
        priceBand: row.r_price_band,
      },
    };
  }

  private async fetchCartSnapshotWithClient(
    client: pg.Pool | pg.PoolClient,
    userId: string
  ): Promise<ActiveCartSnapshot> {
    const result = await client.query<CartJoinRow>(
      `SELECT c.id AS cart_id, c.restaurant_id AS cart_restaurant_id,
              r.id AS r_id, r.name AS r_name, r.city AS r_city, r.cuisine AS r_cuisine,
              r.description AS r_description, r.lat AS r_lat, r.lng AS r_lng,
              r.rating AS r_rating, r.open_hours AS r_open_hours, r.is_open AS r_is_open,
              r.price_band AS r_price_band,
              ci.id AS item_id, ci.dish_id, d.name AS d_name, d.veg_type AS d_veg_type,
              d.jain_friendly AS d_jain_friendly, d.spice_level AS d_spice_level,
              d.allergens AS d_allergens, d.prep_minutes AS d_prep_minutes,
              ci.quantity, d.price AS unit_price
       FROM carts c
       LEFT JOIN restaurants r ON r.id = c.restaurant_id
       LEFT JOIN cart_items ci ON ci.cart_id = c.id
       LEFT JOIN dishes d ON d.id = ci.dish_id
       WHERE c.user_id = $1
       ORDER BY ci.created_at ASC, d.id ASC`,
      [userId]
    );

    if (result.rows.length === 0) {
      return { cartId: null, restaurant: null, items: [] };
    }

    const first = result.rows[0];
    const restaurant: RestaurantRecord | null = first.r_id
      ? {
          id: first.r_id,
          name: first.r_name!,
          city: first.r_city!,
          cuisine: first.r_cuisine!,
          description: first.r_description!,
          lat: first.r_lat!,
          lng: first.r_lng!,
          rating: Number(first.r_rating),
          openHours: first.r_open_hours!,
          isOpen: first.r_is_open!,
          priceBand: first.r_price_band!,
        }
      : null;

    const items: CartItemView[] = result.rows
      .filter((r) => r.item_id !== null && r.dish_id !== null)
      .map((r) => ({
        id: r.item_id!,
        dishId: r.dish_id!,
        name: r.d_name!,
        vegType: r.d_veg_type!,
        jainFriendly: Boolean(r.d_jain_friendly),
        spiceLevel: r.d_spice_level ?? 0,
        allergens: r.d_allergens ?? [],
        prepMinutes: r.d_prep_minutes ?? 0,
        quantity: r.quantity!,
        unitPrice: r.unit_price!,
        lineTotal: r.quantity! * r.unit_price!,
      }));

    return { cartId: first.cart_id, restaurant, items };
  }

  async getCartSnapshot(userId: string): Promise<ActiveCartSnapshot> {
    return this.fetchCartSnapshotWithClient(this.poolGetter(), userId);
  }

  async upsertCartItem(params: {
    userId: string;
    restaurantId: string;
    dishId: string;
    quantity: number;
    unitPrice: number;
    replaceCart: boolean;
  }): Promise<ActiveCartSnapshot> {
    const client = await this.poolGetter().connect();
    try {
      await client.query('BEGIN');

      await client.query(
        `INSERT INTO carts (user_id, restaurant_id)
         VALUES ($1, NULL)
         ON CONFLICT (user_id) DO NOTHING`,
        [params.userId]
      );

      const cartRes = await client.query<{ id: string; restaurant_id: string | null }>(
        `SELECT id, restaurant_id FROM carts WHERE user_id = $1 FOR UPDATE`,
        [params.userId]
      );
      const cart = cartRes.rows[0];

      if (cart.restaurant_id && cart.restaurant_id !== params.restaurantId) {
        if (!params.replaceCart) {
          throw new AppError(
            409,
            'different_restaurant',
            `Your cart already has items from ${cart.restaurant_id}. Clear your cart first or pass replaceCart: true to switch restaurants.`,
            { currentRestaurantId: cart.restaurant_id, requestedRestaurantId: params.restaurantId }
          );
        }
        await client.query(`DELETE FROM cart_items WHERE cart_id = $1`, [cart.id]);
      }

      await client.query(
        `UPDATE carts SET restaurant_id = $2, updated_at = now() WHERE id = $1`,
        [cart.id, params.restaurantId]
      );

      const existing = await client.query<{ quantity: number }>(
        `SELECT quantity FROM cart_items WHERE cart_id = $1 AND dish_id = $2 FOR UPDATE`,
        [cart.id, params.dishId]
      );
      const newQty = (existing.rows[0]?.quantity ?? 0) + params.quantity;
      if (newQty > 50) {
        throw new AppError(400, 'max_quantity_exceeded', 'Maximum quantity per dish is 50.');
      }

      await client.query(
        `INSERT INTO cart_items (cart_id, dish_id, quantity, unit_price)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (cart_id, dish_id) DO UPDATE SET
           quantity = $3,
           unit_price = $4,
           updated_at = now()`,
        [cart.id, params.dishId, newQty, params.unitPrice]
      );

      const snapshot = await this.fetchCartSnapshotWithClient(client, params.userId);
      await client.query('COMMIT');
      return snapshot;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async setCartItemQuantity(
    userId: string,
    dishId: string,
    quantity: number
  ): Promise<ActiveCartSnapshot> {
    const client = await this.poolGetter().connect();
    try {
      await client.query('BEGIN');

      const cartRes = await client.query<{ id: string }>(
        `SELECT id FROM carts WHERE user_id = $1 FOR UPDATE`,
        [userId]
      );
      const cart = cartRes.rows[0];
      if (!cart) {
        throw new AppError(404, 'cart_item_not_found', 'Item is not in your cart.');
      }

      if (quantity <= 0) {
        const del = await client.query(
          `DELETE FROM cart_items WHERE cart_id = $1 AND (dish_id = $2 OR id::text = $2)`,
          [cart.id, dishId]
        );
        if ((del.rowCount ?? 0) === 0) {
          throw new AppError(404, 'cart_item_not_found', 'Item is not in your cart.');
        }
      } else {
        const upd = await client.query(
          `UPDATE cart_items
           SET quantity = $3, updated_at = now()
           WHERE cart_id = $1 AND (dish_id = $2 OR id::text = $2)`,
          [cart.id, dishId, quantity]
        );
        if ((upd.rowCount ?? 0) === 0) {
          throw new AppError(404, 'cart_item_not_found', 'Item is not in your cart.');
        }
      }

      const remaining = await client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM cart_items WHERE cart_id = $1`,
        [cart.id]
      );
      if (Number(remaining.rows[0].cnt) === 0) {
        await client.query(
          `UPDATE carts SET restaurant_id = NULL, updated_at = now() WHERE id = $1`,
          [cart.id]
        );
      } else {
        await client.query(`UPDATE carts SET updated_at = now() WHERE id = $1`, [cart.id]);
      }

      const snapshot = await this.fetchCartSnapshotWithClient(client, userId);
      await client.query('COMMIT');
      return snapshot;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async clearCart(userId: string): Promise<void> {
    const client = await this.poolGetter().connect();
    try {
      await client.query('BEGIN');
      const cartRes = await client.query<{ id: string }>(
        `SELECT id FROM carts WHERE user_id = $1 FOR UPDATE`,
        [userId]
      );
      const cart = cartRes.rows[0];
      if (cart) {
        await client.query(`DELETE FROM cart_items WHERE cart_id = $1`, [cart.id]);
        await client.query(
          `UPDATE carts SET restaurant_id = NULL, updated_at = now() WHERE id = $1`,
          [cart.id]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async createConfirmation(input: CreateConfirmationInput): Promise<ConfirmationRecord> {
    const id = `conf_${crypto.randomBytes(12).toString('hex')}`;
    const result = await this.poolGetter().query<ConfirmationRow>(
      `INSERT INTO confirmations
         (id, user_id, cart_id, restaurant_id, cart_hash, subtotal, delivery_fee, taxes,
          total_amount, eta_minutes, requires_high_value_confirm, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        id,
        input.userId,
        input.cartId,
        input.restaurantId,
        input.cartHash,
        input.subtotal,
        input.deliveryFee,
        input.taxes,
        input.totalAmount,
        input.etaMinutes,
        input.requiresHighValueConfirm,
        input.expiresAt.toISOString(),
      ]
    );
    return mapConfirmation(result.rows[0]);
  }

  async placeOrderFromConfirmation(params: PlaceOrderParams): Promise<OrderView> {
    const client = await this.poolGetter().connect();
    try {
      await client.query('BEGIN');

      const confRes = await client.query<ConfirmationRow>(
        `SELECT * FROM confirmations WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [params.confirmationId, params.user.id]
      );
      if (!confRes.rows[0]) {
        throw new AppError(
          404,
          'confirmation_not_found',
          'Invalid confirmation id. Call preview_order first to get a valid confirmation id.'
        );
      }

      const conf = mapConfirmation(confRes.rows[0]);
      if (conf.usedAt) {
        throw new AppError(
          409,
          'confirmation_used',
          'This confirmation id has already been used. Call preview_order to create a new one.'
        );
      }
      if (conf.expiresAt.getTime() <= Date.now()) {
        throw new AppError(
          409,
          'confirmation_expired',
          'This confirmation id has expired. Call preview_order again.'
        );
      }

      const snapshot = await this.fetchCartSnapshotWithClient(client, params.user.id);
      if (!snapshot.cartId || !snapshot.restaurant || snapshot.items.length === 0) {
        throw new AppError(400, 'empty_cart', 'Your cart is empty.');
      }
      if (!snapshot.restaurant.isOpen) {
        throw new AppError(
          409,
          'restaurant_closed',
          `${snapshot.restaurant.name} is currently closed and cannot accept orders.`
        );
      }

      const currentHash = params.computeCurrentHash(snapshot.restaurant.id, snapshot.items);
      if (
        snapshot.restaurant.id !== conf.restaurantId ||
        currentHash !== conf.cartHash
      ) {
        throw new AppError(
          409,
          'cart_changed',
          'Your cart changed after preview_order. Please call preview_order again to confirm the updated order.'
        );
      }

      if (conf.requiresHighValueConfirm && !params.highValueConfirmed) {
        throw new AppError(
          409,
          'high_value_not_confirmed',
          `This order total (₹${conf.totalAmount}) exceeds ₹2,000. Explicit confirmation is required (acknowledgeHighValue: true).`,
          {
            code: 'HIGH_VALUE_NOT_CONFIRMED',
            totalAmount: conf.totalAmount,
            threshold: 2000,
            hint: 'Show the total to the user and get explicit approval before calling place_order with acknowledgeHighValue: true.',
          }
        );
      }

      const orderId = `ORD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const history: StatusHistoryEntry[] = [
        { status: 'PLACED', at: nowIso, note: 'Order placed successfully.' },
      ];

      const orderRes = await client.query<OrderRow>(
        `INSERT INTO orders
           (id, user_id, restaurant_id, confirmation_id, status, delivery_address,
            subtotal, delivery_fee, taxes, total_amount, eta_minutes, status_history)
         VALUES ($1, $2, $3, $4, 'PLACED', $5, $6, $7, $8, $9, $10, $11::jsonb)
         RETURNING id, user_id, restaurant_id, confirmation_id, status, delivery_address,
                   subtotal, delivery_fee, taxes, total_amount, eta_minutes, status_history,
                   placed_at, updated_at, $12::text AS restaurant_name`,
        [
          orderId,
          params.user.id,
          snapshot.restaurant.id,
          conf.id,
          params.user.address,
          conf.subtotal,
          conf.deliveryFee,
          conf.taxes,
          conf.totalAmount,
          conf.etaMinutes,
          JSON.stringify(history),
          snapshot.restaurant.name,
        ]
      );

      const orderItems: OrderItemView[] = [];
      for (const item of snapshot.items) {
        await client.query(
          `INSERT INTO order_items (order_id, dish_id, dish_name, quantity, unit_price, line_total)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [orderId, item.dishId, item.name, item.quantity, item.unitPrice, item.lineTotal]
        );
        orderItems.push({
          dishId: item.dishId,
          dishName: item.name,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          lineTotal: item.lineTotal,
        });
      }

      await client.query(`UPDATE confirmations SET used_at = now() WHERE id = $1`, [conf.id]);
      await client.query(`DELETE FROM cart_items WHERE cart_id = $1`, [snapshot.cartId]);
      await client.query(
        `UPDATE carts SET restaurant_id = NULL, updated_at = now() WHERE id = $1`,
        [snapshot.cartId]
      );

      await client.query('COMMIT');
      return mapOrder(orderRes.rows[0], orderItems);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private async fetchOrdersWithItems(
    whereSql: string,
    params: unknown[]
  ): Promise<OrderView[]> {
    const pool = this.poolGetter();
    const orderRes = await pool.query<OrderRow>(
      `SELECT o.id, o.user_id, o.restaurant_id, r.name AS restaurant_name, o.confirmation_id,
              o.status, o.delivery_address, o.subtotal, o.delivery_fee, o.taxes,
              o.total_amount, o.eta_minutes, o.status_history, o.placed_at, o.updated_at
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       ${whereSql}
       ORDER BY o.placed_at DESC`,
      params
    );

    if (orderRes.rows.length === 0) return [];

    const orderIds = orderRes.rows.map((r) => r.id);
    const itemsRes = await pool.query<OrderItemRow>(
      `SELECT order_id, dish_id, dish_name, quantity, unit_price, line_total
       FROM order_items
       WHERE order_id = ANY($1::text[])
       ORDER BY dish_id ASC`,
      [orderIds]
    );

    const itemsByOrder = new Map<string, OrderItemView[]>();
    for (const row of itemsRes.rows) {
      const list = itemsByOrder.get(row.order_id) ?? [];
      list.push({
        dishId: row.dish_id,
        dishName: row.dish_name,
        quantity: row.quantity,
        unitPrice: row.unit_price,
        lineTotal: row.line_total,
      });
      itemsByOrder.set(row.order_id, list);
    }

    return orderRes.rows.map((row) => mapOrder(row, itemsByOrder.get(row.id) ?? []));
  }

  async listOrdersByUser(userId: string): Promise<OrderView[]> {
    return this.fetchOrdersWithItems('WHERE o.user_id = $1', [userId]);
  }

  async findOrderByIdForUser(userId: string, orderId: string): Promise<OrderView | null> {
    const orders = await this.fetchOrdersWithItems('WHERE o.user_id = $1 AND o.id = $2', [
      userId,
      orderId,
    ]);
    return orders[0] ?? null;
  }

  async cancelOrderForUser(userId: string, orderId: string, note: string): Promise<OrderView> {
    const pool = this.poolGetter();
    const entry: StatusHistoryEntry = {
      status: 'CANCELLED',
      at: new Date().toISOString(),
      note,
    };

    const existingRes = await pool.query<{ status: OrderStatus }>(
      `SELECT status FROM orders WHERE id = $1 AND user_id = $2`,
      [orderId, userId]
    );
    if (!existingRes.rows[0]) {
      throw new AppError(404, 'order_not_found', 'Order not found.');
    }

    const updated = await pool.query(
      `UPDATE orders
       SET status = 'CANCELLED',
           status_history = status_history || $3::jsonb,
           updated_at = now()
       WHERE id = $1
         AND user_id = $2
         AND status IN ('PLACED', 'ACCEPTED', 'PREPARING')
       RETURNING id`,
      [orderId, userId, JSON.stringify([entry])]
    );

    if ((updated.rowCount ?? 0) === 0) {
      throw new AppError(
        409,
        'cannot_cancel',
        `Order ${orderId} cannot be cancelled because its status is ${existingRes.rows[0].status}.`
      );
    }

    const order = await this.findOrderByIdForUser(userId, orderId);
    return order!;
  }

  async advanceOrderStatus(
    orderId: string,
    expectedStatus: OrderStatus,
    nextStatus: OrderStatus,
    note?: string
  ): Promise<OrderView | null> {
    const entry: StatusHistoryEntry = {
      status: nextStatus,
      at: new Date().toISOString(),
      ...(note ? { note } : {}),
    };

    const result = await this.poolGetter().query<{ user_id: string }>(
      `UPDATE orders
       SET status = $3,
           status_history = status_history || $4::jsonb,
           updated_at = now()
       WHERE id = $1 AND status = $2
       RETURNING user_id`,
      [orderId, expectedStatus, nextStatus, JSON.stringify([entry])]
    );

    const row = result.rows[0];
    if (!row) return null;
    return this.findOrderByIdForUser(row.user_id, orderId);
  }

  async listActiveOrdersForResume(): Promise<Array<{ id: string; status: OrderStatus }>> {
    const result = await this.poolGetter().query<{ id: string; status: OrderStatus }>(
      `SELECT id, status
       FROM orders
       WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')`
    );
    return result.rows;
  }
}

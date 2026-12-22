import { env } from '../config/env.js';
import type { GuardrailEventLogger } from '../guardrails/logger.js';
import {
  assertDishSafeForUser,
  checkDishSafety,
  evaluateBudgetAndHighValue,
} from '../guardrails/policy.js';
import { normalizeAllergens } from '../lib/allergens.js';
import { isDishAllowedForDiet } from '../lib/diet.js';
import { AppError, isAppError } from '../lib/errors.js';
import { computeCartEta, computeDeliveryEta } from '../lib/geo.js';
import { computeBill, computeCartHash } from '../lib/pricing.js';
import type { ActiveCartSnapshot, CommerceRepository } from '../repositories/commerceRepo.js';
import type {
  AuthUser,
  CartView,
  DishRecord,
  MenuFilters,
  MenuResponse,
  OrderPreview,
  OrderView,
  RestaurantSearchFilters,
  RestaurantSearchResult,
} from '../types/domain.js';
import type { OrderSimulator } from './orderSimulator.js';

export interface SearchLocation {
  lat: number;
  lng: number;
  city?: string;
}

function dishMatchesFilters(
  dish: DishRecord,
  filters: {
    query?: string;
    diet?: RestaurantSearchFilters['diet'];
    maxPrice?: number;
    minSpice?: number;
    maxSpice?: number;
    excludeAllergens?: string[];
  },
  restaurantMatchesQuery = false
): boolean {
  if (filters.diet && !isDishAllowedForDiet(filters.diet, dish)) return false;
  if (filters.maxPrice !== undefined && dish.price > filters.maxPrice) return false;
  if (filters.minSpice !== undefined && dish.spiceLevel < filters.minSpice) return false;
  if (filters.maxSpice !== undefined && dish.spiceLevel > filters.maxSpice) return false;

  if (filters.excludeAllergens && filters.excludeAllergens.length > 0) {
    const blocked = new Set(normalizeAllergens(filters.excludeAllergens));
    if (dish.allergens.some((a) => blocked.has(a))) return false;
  }

  if (filters.query && !restaurantMatchesQuery) {
    const q = filters.query.trim().toLowerCase();
    if (q && !dish.name.toLowerCase().includes(q)) return false;
  }

  return true;
}

function formatCartView(snapshot: ActiveCartSnapshot, user: AuthUser): CartView {
  const bill = computeBill(snapshot.items);

  let restaurantWithGeo: CartView['restaurant'] = null;
  let etaMinutes: number | null = null;

  if (snapshot.restaurant) {
    const geo = computeCartEta({
      userLat: user.lat,
      userLng: user.lng,
      restaurantLat: snapshot.restaurant.lat,
      restaurantLng: snapshot.restaurant.lng,
      items: snapshot.items,
    });
    restaurantWithGeo = {
      ...snapshot.restaurant,
      distanceKm: geo.distanceKm,
      travelMinutes: geo.travelMinutes,
    };

    if (snapshot.items.length > 0) {
      etaMinutes = geo.etaMinutes;
    }
  }

  const itemCount = snapshot.items.reduce((sum, item) => sum + item.quantity, 0);

  return {
    cartId: snapshot.cartId,
    restaurant: restaurantWithGeo,
    items: snapshot.items,
    itemCount,
    subtotal: bill.subtotal,
    deliveryFee: bill.deliveryFee,
    taxes: bill.taxes,
    totalAmount: bill.totalAmount,
    etaMinutes,
    requiresHighValueConfirm: bill.requiresHighValueConfirm,
    exceedsUserBudget: bill.totalAmount > user.defaultBudget,
  };
}

export class CommerceService {
  private readonly repo: CommerceRepository;
  private readonly simulator: OrderSimulator;
  private readonly guardrailLogger?: GuardrailEventLogger;

  constructor(
    repo: CommerceRepository,
    simulator: OrderSimulator,
    guardrailLogger?: GuardrailEventLogger
  ) {
    this.repo = repo;
    this.simulator = simulator;
    this.guardrailLogger = guardrailLogger;
  }

  private async logBlocked(
    userId: string,
    tool: string,
    code: string,
    extra?: { dishId?: string; restaurantId?: string; message?: string; metadata?: Record<string, unknown> }
  ): Promise<void> {
    if (!this.guardrailLogger) return;
    await this.guardrailLogger.log({
      userId,
      tool,
      code,
      dishId: extra?.dishId,
      restaurantId: extra?.restaurantId,
      message: extra?.message,
      metadata: extra?.metadata,
    });
  }

  async findDishWithRestaurant(dishId: string) {
    return this.repo.findDishWithRestaurant(dishId);
  }

  async searchRestaurants(
    location: SearchLocation,
    filters: RestaurantSearchFilters = {},
    user?: AuthUser
  ): Promise<RestaurantSearchResult[]> {
    const allRestaurants = await this.repo.listRestaurants();
    const cityFilter =
      filters.city?.trim().toLowerCase() === 'all'
        ? undefined
        : (filters.city ?? location.city)?.trim().toLowerCase();
    const cuisineFilter = filters.cuisine?.trim().toLowerCase();
    const queryFilter = filters.query?.trim().toLowerCase();

    const candidateRestaurants = allRestaurants.filter((r) => {
      if (cityFilter && r.city.toLowerCase() !== cityFilter) return false;
      if (cuisineFilter && !r.cuisine.toLowerCase().includes(cuisineFilter)) return false;
      if (filters.minRating !== undefined && r.rating < filters.minRating) return false;
      if (filters.openNow && !r.isOpen) return false;
      return true;
    });

    const dishes = await this.repo.listDishesByRestaurantIds(
      candidateRestaurants.map((r) => r.id)
    );
    const dishesByRestaurant = new Map<string, DishRecord[]>();
    for (const dish of dishes) {
      const list = dishesByRestaurant.get(dish.restaurantId) ?? [];
      list.push(dish);
      dishesByRestaurant.set(dish.restaurantId, list);
    }

    const hasDishFilters =
      Boolean(filters.diet) ||
      filters.maxPrice !== undefined ||
      filters.minSpice !== undefined ||
      filters.maxSpice !== undefined ||
      (filters.excludeAllergens?.length ?? 0) > 0;

    const results: RestaurantSearchResult[] = [];
    for (const r of candidateRestaurants) {
      const restaurantDishes = dishesByRestaurant.get(r.id) ?? [];

      const restaurantMatchesQuery = Boolean(
        queryFilter &&
          (r.name.toLowerCase().includes(queryFilter) ||
            r.cuisine.toLowerCase().includes(queryFilter) ||
            r.description.toLowerCase().includes(queryFilter))
      );

      let matchedDishes = restaurantDishes.filter((d) =>
        dishMatchesFilters(
          d,
          {
            query: queryFilter,
            diet: filters.diet,
            maxPrice: filters.maxPrice,
            minSpice: filters.minSpice,
            maxSpice: filters.maxSpice,
            excludeAllergens: filters.excludeAllergens,
          },
          restaurantMatchesQuery
        )
      );

      if ((hasDishFilters || queryFilter) && matchedDishes.length === 0) {
        if (!(restaurantMatchesQuery && !hasDishFilters)) {
          continue;
        }
      }

      // Single source of truth: compute exact dish-level ETA via computeDeliveryEta().
      // Restaurant-level search ETA = minEtaMinutes (fastest matching dish), so any restaurant
      // shown at <= N min is guaranteed to have at least one matching dish with real ETA <= N min.
      const basePool = matchedDishes.length > 0 ? matchedDishes : restaurantDishes;
      const withEtas = basePool.map((d) => ({
        dish: d,
        eta: computeDeliveryEta({
          userLat: location.lat,
          userLng: location.lng,
          restaurantLat: r.lat,
          restaurantLng: r.lng,
          prepMinutes: d.prepMinutes,
        }),
      }));

      const etaFiltered =
        filters.maxEta !== undefined
          ? withEtas.filter((entry) => entry.eta.etaMinutes <= filters.maxEta!)
          : withEtas;

      if (filters.maxEta !== undefined && etaFiltered.length === 0) {
        continue;
      }

      const finalEntries = etaFiltered.length > 0 ? etaFiltered : withEtas;
      const poolForPrep = finalEntries.map((e) => e.dish);
      const baseGeo = computeDeliveryEta({
        userLat: location.lat,
        userLng: location.lng,
        restaurantLat: r.lat,
        restaurantLng: r.lng,
        prepMinutes: 0,
      });
      const distanceKm = baseGeo.distanceKm;
      const travelMinutes = baseGeo.travelMinutes;

      const avgPrepMinutes =
        poolForPrep.length > 0
          ? Math.round(poolForPrep.reduce((s, d) => s + d.prepMinutes, 0) / poolForPrep.length)
          : 15;
      const minEtaMinutes =
        finalEntries.length > 0
          ? Math.min(...finalEntries.map((e) => e.eta.etaMinutes))
          : computeDeliveryEta({
              userLat: location.lat,
              userLng: location.lng,
              restaurantLat: r.lat,
              restaurantLng: r.lng,
              prepMinutes: 15,
            }).etaMinutes;
      const maxEtaMinutes =
        finalEntries.length > 0
          ? Math.max(...finalEntries.map((e) => e.eta.etaMinutes))
          : minEtaMinutes;
      const etaMinutes = minEtaMinutes;

      matchedDishes = poolForPrep;

      const safeDishCount = user
        ? poolForPrep.filter((d) => checkDishSafety(user, d).safe).length
        : poolForPrep.length;

      let safeForUser = r.isOpen;
      let blockedReason: string | null = null;
      if (!r.isOpen) {
        safeForUser = false;
        blockedReason = 'RESTAURANT_CLOSED';
      } else if (user && poolForPrep.length > 0 && safeDishCount === 0) {
        safeForUser = false;
        blockedReason = 'No dishes match your diet and allergen profile.';
      }

      const minDishPrice =
        matchedDishes.length > 0 ? Math.min(...matchedDishes.map((d) => d.price)) : null;

      results.push({
        ...r,
        distanceKm,
        travelMinutes,
        avgPrepMinutes,
        minEtaMinutes,
        maxEtaMinutes,
        etaMinutes,
        minDishPrice,
        matchedDishCount: matchedDishes.length,
        safeDishCount,
        closed: !r.isOpen,
        safeForUser,
        blockedReason,
      });
    }

    results.sort((a, b) => {
      if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
      if (a.safeForUser !== b.safeForUser) return a.safeForUser ? -1 : 1;
      if (b.rating !== a.rating) return b.rating - a.rating;
      return a.etaMinutes - b.etaMinutes;
    });

    const limit = Math.min(Math.max(filters.limit ?? 25, 1), 120);
    return results.slice(0, limit);
  }

  async getMenu(
    location: SearchLocation,
    restaurantId: string,
    filters: MenuFilters = {},
    user?: AuthUser
  ): Promise<MenuResponse> {
    const restaurant = await this.repo.findRestaurantById(restaurantId);
    if (!restaurant) {
      throw new AppError(404, 'restaurant_not_found', `Restaurant ${restaurantId} not found.`);
    }

    const baseGeo = computeDeliveryEta({
      userLat: location.lat,
      userLng: location.lng,
      restaurantLat: restaurant.lat,
      restaurantLng: restaurant.lng,
      prepMinutes: 0,
    });
    const dishes = await this.repo.listDishesByRestaurant(restaurantId);

    const filtered = dishes
      .filter((d) => dishMatchesFilters(d, filters, false))
      .map((d) => {
        const eta = computeDeliveryEta({
          userLat: location.lat,
          userLng: location.lng,
          restaurantLat: restaurant.lat,
          restaurantLng: restaurant.lng,
          prepMinutes: d.prepMinutes,
        });
        const safety = user ? checkDishSafety(user, d) : { safe: true as const, blockedReason: null };
        const dishSafe = restaurant.isOpen && safety.safe;
        const blockedReason = !restaurant.isOpen
          ? 'RESTAURANT_CLOSED'
          : safety.blockedReason;
        return {
          ...d,
          distanceKm: eta.distanceKm,
          travelMinutes: eta.travelMinutes,
          etaMinutes: eta.etaMinutes,
          safeForUser: dishSafe,
          blockedReason,
        };
      })
      .filter((d) => (filters.maxEta !== undefined ? d.etaMinutes <= filters.maxEta : true));

    return {
      restaurant: {
        ...restaurant,
        distanceKm: baseGeo.distanceKm,
        travelMinutes: baseGeo.travelMinutes,
        closed: !restaurant.isOpen,
        safeForUser: restaurant.isOpen,
        blockedReason: restaurant.isOpen ? null : 'RESTAURANT_CLOSED',
      },
      dishes: filtered,
    };
  }

  async viewCart(user: AuthUser): Promise<CartView> {
    const snapshot = await this.repo.getCartSnapshot(user.id);
    return formatCartView(snapshot, user);
  }

  async addToCart(
    user: AuthUser,
    dishId: string,
    quantity: number,
    replaceCart = false,
    expectedRestaurantId?: string,
    mode: 'add' | 'set' = 'add'
  ): Promise<CartView> {
    if (mode === 'set' && quantity === 0) {
      if (expectedRestaurantId) {
        const found = await this.repo.findDishWithRestaurant(dishId);
        if (found && found.restaurant.id !== expectedRestaurantId) {
          throw new AppError(
            400,
            'dish_restaurant_mismatch',
            `Dish ${dishId} belongs to ${found.restaurant.id}, not ${expectedRestaurantId}.`
          );
        }
      }
      const snapshot = await this.repo.setCartItemQuantity(user.id, dishId, 0);
      return formatCartView(snapshot, user);
    }

    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      throw new AppError(
        400,
        'invalid_quantity',
        mode === 'set'
          ? 'Quantity must be an integer between 0 and 50 when mode is "set".'
          : 'Quantity must be an integer between 1 and 50 when mode is "add".'
      );
    }

    const found = await this.repo.findDishWithRestaurant(dishId);
    if (!found) {
      throw new AppError(404, 'dish_not_found', `Dish ${dishId} not found.`);
    }

    if (expectedRestaurantId && found.restaurant.id !== expectedRestaurantId) {
      await this.logBlocked(user.id, 'add_to_cart', 'DISH_RESTAURANT_MISMATCH', {
        dishId,
        restaurantId: expectedRestaurantId,
        message: `Dish ${dishId} belongs to ${found.restaurant.id}`,
      });
      throw new AppError(
        400,
        'dish_restaurant_mismatch',
        `Dish ${dishId} belongs to ${found.restaurant.id}, not ${expectedRestaurantId}.`
      );
    }

    if (!found.restaurant.isOpen) {
      const msg = `${found.restaurant.name} (${found.restaurant.id}) is currently closed and cannot take orders.`;
      await this.logBlocked(user.id, 'add_to_cart', 'RESTAURANT_CLOSED', {
        dishId,
        restaurantId: found.restaurant.id,
        message: msg,
      });
      throw new AppError(409, 'restaurant_closed', msg);
    }

    // M5 code-level guardrails: allergens + diet (cannot be bypassed by prompt or caller)
    try {
      assertDishSafeForUser(user, found.dish);
    } catch (err) {
      if (isAppError(err)) {
        await this.logBlocked(user.id, 'add_to_cart', err.code.toUpperCase(), {
          dishId: found.dish.id,
          restaurantId: found.restaurant.id,
          message: err.message,
          metadata:
            err.details && typeof err.details === 'object'
              ? (err.details as Record<string, unknown>)
              : undefined,
        });
      }
      throw err;
    }

    if (mode === 'set') {
      const current = await this.repo.getCartSnapshot(user.id);
      const alreadyInCart = current.items.some((i) => i.dishId === found.dish.id);
      if (alreadyInCart) {
        const snapshot = await this.repo.setCartItemQuantity(user.id, found.dish.id, quantity);
        return formatCartView(snapshot, user);
      }
    }

    const snapshot = await this.repo.upsertCartItem({
      userId: user.id,
      restaurantId: found.restaurant.id,
      dishId: found.dish.id,
      quantity,
      unitPrice: found.dish.price,
      replaceCart,
    });
    return formatCartView(snapshot, user);
  }

  async updateCartItem(user: AuthUser, dishId: string, quantity: number): Promise<CartView> {
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) {
      throw new AppError(400, 'invalid_quantity', 'Quantity must be an integer between 0 and 50.');
    }
    const snapshot = await this.repo.setCartItemQuantity(user.id, dishId, quantity);
    return formatCartView(snapshot, user);
  }

  async removeCartItem(user: AuthUser, dishId: string): Promise<CartView> {
    const snapshot = await this.repo.setCartItemQuantity(user.id, dishId, 0);
    return formatCartView(snapshot, user);
  }

  async clearCart(user: AuthUser): Promise<CartView> {
    await this.repo.clearCart(user.id);
    return this.viewCart(user);
  }

  async previewOrder(user: AuthUser): Promise<OrderPreview> {
    const snapshot = await this.repo.getCartSnapshot(user.id);
    if (!snapshot.cartId || !snapshot.restaurant || snapshot.items.length === 0) {
      throw new AppError(400, 'empty_cart', 'Add at least one dish to your cart before previewing.');
    }

    if (!snapshot.restaurant.isOpen) {
      const msg = `${snapshot.restaurant.name} (${snapshot.restaurant.id}) is currently closed and cannot take orders.`;
      await this.logBlocked(user.id, 'preview_order', 'RESTAURANT_CLOSED', {
        restaurantId: snapshot.restaurant.id,
        message: msg,
      });
      throw new AppError(409, 'restaurant_closed', msg);
    }

    // M5: Re-validate EVERY item in cart (profile may have changed after add_to_cart)
    for (const item of snapshot.items) {
      try {
        assertDishSafeForUser(user, item);
      } catch (err) {
        if (isAppError(err)) {
          await this.logBlocked(user.id, 'preview_order', err.code.toUpperCase(), {
            dishId: item.dishId,
            restaurantId: snapshot.restaurant.id,
            message: err.message,
            metadata:
              err.details && typeof err.details === 'object'
                ? (err.details as Record<string, unknown>)
                : undefined,
          });
        }
        throw err;
      }
    }

    const { etaMinutes } = computeCartEta({
      userLat: user.lat,
      userLng: user.lng,
      restaurantLat: snapshot.restaurant.lat,
      restaurantLng: snapshot.restaurant.lng,
      items: snapshot.items,
    });
    const bill = computeBill(snapshot.items);
    const budgetEval = evaluateBudgetAndHighValue(bill.totalAmount, user.defaultBudget);
    const cartHash = computeCartHash(snapshot.restaurant.id, snapshot.items);
    const expiresAt = new Date(Date.now() + env.confirmationTtlMinutes * 60 * 1000);

    const confirmation = await this.repo.createConfirmation({
      userId: user.id,
      cartId: snapshot.cartId,
      restaurantId: snapshot.restaurant.id,
      cartHash,
      subtotal: bill.subtotal,
      deliveryFee: bill.deliveryFee,
      taxes: bill.taxes,
      totalAmount: bill.totalAmount,
      etaMinutes,
      requiresHighValueConfirm: budgetEval.requiresHighValueConfirmation,
      expiresAt,
    });

    return {
      confirmationId: confirmation.id,
      expiresAt: confirmation.expiresAt.toISOString(),
      restaurant: snapshot.restaurant,
      items: snapshot.items,
      subtotal: bill.subtotal,
      deliveryFee: bill.deliveryFee,
      taxes: bill.taxes,
      totalAmount: bill.totalAmount,
      etaMinutes,
      overBudget: budgetEval.overBudget,
      requiresHighValueConfirmation: budgetEval.requiresHighValueConfirmation,
      requiresHighValueConfirm: budgetEval.requiresHighValueConfirmation,
      warnings: budgetEval.warnings,
    };
  }

  async placeOrder(
    user: AuthUser,
    confirmationId: string,
    acknowledgeHighValue = false
  ): Promise<OrderView> {
    if (!confirmationId || typeof confirmationId !== 'string') {
      throw new AppError(
        400,
        'confirmation_required',
        'A valid confirmationId from preview_order is required to place an order.'
      );
    }

    // Defense-in-depth: re-verify current cart items still respect user profile
    const snapshot = await this.repo.getCartSnapshot(user.id);
    if (snapshot.items.length > 0) {
      for (const item of snapshot.items) {
        try {
          assertDishSafeForUser(user, item);
        } catch (err) {
          if (isAppError(err)) {
            await this.logBlocked(user.id, 'place_order', err.code.toUpperCase(), {
              dishId: item.dishId,
              restaurantId: snapshot.restaurant?.id,
              message: err.message,
            });
          }
          throw err;
        }
      }
    }

    try {
      const order = await this.repo.placeOrderFromConfirmation({
        user,
        confirmationId,
        highValueConfirmed: acknowledgeHighValue,
        computeCurrentHash: computeCartHash,
      });

      this.simulator.schedule(order.id, order.status);
      return order;
    } catch (err) {
      if (isAppError(err)) {
        const mappedCode =
          err.code === 'high_value_not_confirmed'
            ? 'HIGH_VALUE_NOT_CONFIRMED'
            : err.code.toUpperCase();
        await this.logBlocked(user.id, 'place_order', mappedCode, {
          restaurantId: snapshot.restaurant?.id,
          message: err.message,
        });
      }
      throw err;
    }
  }

  async listOrders(user: AuthUser): Promise<OrderView[]> {
    return this.repo.listOrdersByUser(user.id);
  }

  async getOrder(user: AuthUser, orderId: string): Promise<OrderView> {
    const order = await this.repo.findOrderByIdForUser(user.id, orderId);
    if (!order) {
      throw new AppError(404, 'order_not_found', `Order ${orderId} not found.`);
    }
    return order;
  }

  async cancelOrder(user: AuthUser, orderId: string, reason?: string): Promise<OrderView> {
    const note = reason?.trim() || 'Cancelled by customer.';
    const order = await this.repo.cancelOrderForUser(user.id, orderId, note);
    this.simulator.notify(order);
    return order;
  }
}

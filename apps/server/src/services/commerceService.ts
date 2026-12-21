import { env } from '../config/env.js';
import { normalizeAllergens } from '../lib/allergens.js';
import { isDishAllowedForDiet } from '../lib/diet.js';
import { AppError } from '../lib/errors.js';
import { estimateEtaMinutes, estimateTravelMinutes, haversineKm } from '../lib/geo.js';
import { computeBill, computeCartHash, HIGH_VALUE_ORDER_THRESHOLD } from '../lib/pricing.js';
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
    const distanceKm = haversineKm(
      user.lat,
      user.lng,
      snapshot.restaurant.lat,
      snapshot.restaurant.lng
    );
    const travelMinutes = estimateTravelMinutes(distanceKm);
    restaurantWithGeo = { ...snapshot.restaurant, distanceKm, travelMinutes };

    if (snapshot.items.length > 0) {
      const maxPrep = Math.max(...snapshot.items.map((i) => i.prepMinutes));
      etaMinutes = maxPrep + travelMinutes;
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

  constructor(repo: CommerceRepository, simulator: OrderSimulator) {
    this.repo = repo;
    this.simulator = simulator;
  }

  async searchRestaurants(
    location: SearchLocation,
    filters: RestaurantSearchFilters = {}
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
      const distanceKm = haversineKm(location.lat, location.lng, r.lat, r.lng);
      const travelMinutes = estimateTravelMinutes(distanceKm);
      const restaurantDishes = dishesByRestaurant.get(r.id) ?? [];

      const restaurantMatchesQuery = Boolean(
        queryFilter &&
          (r.name.toLowerCase().includes(queryFilter) ||
            r.cuisine.toLowerCase().includes(queryFilter) ||
            r.description.toLowerCase().includes(queryFilter))
      );

      const matchedDishes = restaurantDishes.filter((d) =>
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

      // Enforce dish/query matching whenever a query or dish-level filter is present
      if ((hasDishFilters || queryFilter) && matchedDishes.length === 0) {
        if (!(restaurantMatchesQuery && !hasDishFilters)) {
          continue;
        }
      }

      const poolForPrep = matchedDishes.length > 0 ? matchedDishes : restaurantDishes;
      const avgPrepMinutes =
        poolForPrep.length > 0
          ? Math.round(poolForPrep.reduce((s, d) => s + d.prepMinutes, 0) / poolForPrep.length)
          : 15;
      const etaMinutes = avgPrepMinutes + travelMinutes;

      if (filters.maxEta !== undefined && etaMinutes > filters.maxEta) {
        continue;
      }

      const minDishPrice =
        matchedDishes.length > 0 ? Math.min(...matchedDishes.map((d) => d.price)) : null;

      results.push({
        ...r,
        distanceKm,
        travelMinutes,
        avgPrepMinutes,
        etaMinutes,
        minDishPrice,
        matchedDishCount: matchedDishes.length,
      });
    }

    results.sort((a, b) => {
      if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
      if (b.rating !== a.rating) return b.rating - a.rating;
      return a.etaMinutes - b.etaMinutes;
    });

    const limit = Math.min(Math.max(filters.limit ?? 25, 1), 120);
    return results.slice(0, limit);
  }

  async getMenu(
    location: SearchLocation,
    restaurantId: string,
    filters: MenuFilters = {}
  ): Promise<MenuResponse> {
    const restaurant = await this.repo.findRestaurantById(restaurantId);
    if (!restaurant) {
      throw new AppError(404, 'restaurant_not_found', `Restaurant ${restaurantId} not found.`);
    }

    const distanceKm = haversineKm(location.lat, location.lng, restaurant.lat, restaurant.lng);
    const travelMinutes = estimateTravelMinutes(distanceKm);
    const dishes = await this.repo.listDishesByRestaurant(restaurantId);

    const filtered = dishes
      .filter((d) => dishMatchesFilters(d, filters, false))
      .map((d) => ({
        ...d,
        distanceKm,
        travelMinutes,
        etaMinutes: estimateEtaMinutes(d.prepMinutes, distanceKm),
      }));

    return {
      restaurant: {
        ...restaurant,
        distanceKm,
        travelMinutes,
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
    replaceCart = false
  ): Promise<CartView> {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      throw new AppError(400, 'invalid_quantity', 'Quantity must be an integer between 1 and 50.');
    }

    const found = await this.repo.findDishWithRestaurant(dishId);
    if (!found) {
      throw new AppError(404, 'dish_not_found', `Dish ${dishId} not found.`);
    }

    if (!found.restaurant.isOpen) {
      throw new AppError(
        409,
        'restaurant_closed',
        `${found.restaurant.name} (${found.restaurant.id}) is currently closed and cannot take orders.`
      );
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
      throw new AppError(
        409,
        'restaurant_closed',
        `${snapshot.restaurant.name} (${snapshot.restaurant.id}) is currently closed and cannot take orders.`
      );
    }

    const distanceKm = haversineKm(
      user.lat,
      user.lng,
      snapshot.restaurant.lat,
      snapshot.restaurant.lng
    );
    const maxPrep = Math.max(...snapshot.items.map((i) => i.prepMinutes));
    const etaMinutes = estimateEtaMinutes(maxPrep, distanceKm);
    const bill = computeBill(snapshot.items);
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
      requiresHighValueConfirm: bill.requiresHighValueConfirm,
      expiresAt,
    });

    const warnings: string[] = [];
    if (bill.requiresHighValueConfirm) {
      warnings.push(
        `Order total ₹${bill.totalAmount} exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD}. Explicit re-confirmation is required before placing this order.`
      );
    }
    if (bill.totalAmount > user.defaultBudget) {
      warnings.push(
        `Order total ₹${bill.totalAmount} is above your default budget of ₹${user.defaultBudget}.`
      );
    }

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
      requiresHighValueConfirm: bill.requiresHighValueConfirm,
      warnings,
    };
  }

  async placeOrder(
    user: AuthUser,
    confirmationId: string,
    highValueConfirmed = false
  ): Promise<OrderView> {
    if (!confirmationId || typeof confirmationId !== 'string') {
      throw new AppError(
        400,
        'confirmation_required',
        'A valid confirmationId from preview_order is required to place an order.'
      );
    }

    const order = await this.repo.placeOrderFromConfirmation({
      user,
      confirmationId,
      highValueConfirmed,
      computeCurrentHash: computeCartHash,
    });

    this.simulator.schedule(order.id, order.status);
    return order;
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

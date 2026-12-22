export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type DishVegType = 'veg' | 'egg' | 'nonveg';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export const ORDER_LIFECYCLE: readonly Exclude<OrderStatus, 'CANCELLED'>[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const;

export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'PLACED',
  'ACCEPTED',
  'PREPARING',
]);

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  defaultBudget: number;
  isEvalUser: boolean;
}

export interface CreateEvalUserInput {
  diet: DietType;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  budget: number;
}

export interface CreatePasswordUserInput {
  email: string;
  passwordHash: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  defaultBudget: number;
}

export interface UpdateProfileInput {
  name?: string;
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  diet?: DietType;
  allergens?: string[];
  defaultBudget?: number;
}

export interface CreatedTokenResult {
  token: string;
  user: AuthUser;
  expiresAt: Date;
}

export interface RestaurantRecord {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface DishRecord {
  id: string;
  restaurantId: string;
  name: string;
  vegType: DishVegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface RestaurantSearchFilters {
  city?: string;
  query?: string;
  cuisine?: string;
  diet?: DietType;
  maxPrice?: number;
  minRating?: number;
  maxEta?: number;
  openNow?: boolean;
  minSpice?: number;
  maxSpice?: number;
  excludeAllergens?: string[];
  limit?: number;
}

export interface RestaurantSearchResult extends RestaurantRecord {
  distanceKm: number;
  travelMinutes: number;
  avgPrepMinutes: number;
  minEtaMinutes: number;
  maxEtaMinutes: number;
  etaMinutes: number;
  minDishPrice: number | null;
  matchedDishCount: number;
  safeDishCount: number;
  closed: boolean;
  safeForUser: boolean;
  blockedReason: string | null;
}

export interface MenuFilters {
  query?: string;
  diet?: DietType;
  maxPrice?: number;
  maxEta?: number;
  minSpice?: number;
  maxSpice?: number;
  excludeAllergens?: string[];
}

export interface MenuDishView extends DishRecord {
  etaMinutes: number;
  distanceKm: number;
  travelMinutes: number;
  safeForUser: boolean;
  blockedReason: string | null;
}

export interface MenuResponse {
  restaurant: RestaurantRecord & {
    distanceKm: number;
    travelMinutes: number;
    closed: boolean;
    safeForUser: boolean;
    blockedReason: string | null;
  };
  dishes: MenuDishView[];
}

export interface CartItemView {
  id: string;
  dishId: string;
  name: string;
  vegType: DishVegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  prepMinutes: number;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface CartView {
  cartId: string | null;
  restaurant: (RestaurantRecord & { distanceKm: number; travelMinutes: number }) | null;
  items: CartItemView[];
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  etaMinutes: number | null;
  requiresHighValueConfirm: boolean;
  exceedsUserBudget: boolean;
}

export interface OrderPreview {
  confirmationId: string;
  expiresAt: string;
  restaurant: RestaurantRecord;
  items: CartItemView[];
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  etaMinutes: number;
  overBudget: boolean;
  requiresHighValueConfirmation: boolean;
  requiresHighValueConfirm: boolean;
  warnings: string[];
}

export interface StatusHistoryEntry {
  status: OrderStatus;
  at: string;
  note?: string;
}

export interface OrderItemView {
  dishId: string;
  dishName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface OrderView {
  id: string;
  userId: string;
  restaurantId: string;
  restaurantName: string;
  confirmationId: string;
  status: OrderStatus;
  deliveryAddress: string;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  etaMinutes: number;
  statusHistory: StatusHistoryEntry[];
  items: OrderItemView[];
  placedAt: string;
  updatedAt: string;
}

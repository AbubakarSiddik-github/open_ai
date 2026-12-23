export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export interface UserProfile {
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

export interface CartItem {
  id: string;
  dishId: string;
  name: string;
  vegType: 'veg' | 'egg' | 'nonveg';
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
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpen: boolean;
    distanceKm: number;
    travelMinutes: number;
  } | null;
  items: CartItem[];
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  etaMinutes: number | null;
  requiresHighValueConfirm: boolean;
  exceedsUserBudget: boolean;
}

export interface ToolTraceEntry {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  summary: string;
  durationMs: number;
  isError: boolean;
  errorCode?: string;
  blockedByGate?: boolean;
  startedAt: string;
}

export interface PendingPreview {
  confirmationId: string;
  expiresAt: string;
  restaurantId: string;
  restaurantName: string;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  etaMinutes: number;
  overBudget: boolean;
  requiresHighValueConfirmation: boolean;
  highValueSecondPromptSent: boolean;
  warnings: string[];
  items: Array<{
    dishId: string;
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
}

export interface GenieConversation {
  id: string;
  title: string;
  pendingPreview: PendingPreview | null;
  createdAt: string;
  updatedAt: string;
}

export interface GenieMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolTraces: ToolTraceEntry[];
  createdAt: string;
  streaming?: boolean;
  errorMessage?: string;
}

export interface OrderView {
  id: string;
  restaurantId: string;
  restaurantName: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  deliveryAddress: string;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  etaMinutes: number;
  items: Array<{
    dishId: string;
    dishName: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  statusHistory: Array<{
    status: string;
    at: string;
    note?: string;
  }>;
  placedAt: string;
  updatedAt: string;
}

export type StreamEvent =
  | { type: 'meta'; conversationId: string; model: string }
  | { type: 'token'; text: string }
  | {
      type: 'tool_start';
      id: string;
      toolName: string;
      args: Record<string, unknown>;
      startedAt: string;
    }
  | { type: 'tool_result'; trace: ToolTraceEntry }
  | { type: 'cart'; cart: CartView }
  | { type: 'preview'; preview: PendingPreview | null }
  | {
      type: 'done';
      conversationId: string;
      messageId: string;
      content: string;
      toolTraces: ToolTraceEntry[];
      pendingPreview: PendingPreview | null;
    }
  | { type: 'error'; message: string };

export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'] as const;
export const ALLERGEN_OPTIONS = [
  'peanut',
  'tree_nut',
  'dairy',
  'gluten',
  'soy',
  'egg',
  'shellfish',
] as const;

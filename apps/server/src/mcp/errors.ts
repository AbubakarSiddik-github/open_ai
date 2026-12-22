import { isAppError } from '../lib/errors.js';

export interface McpErrorPayload {
  code: string;
  message: string;
  hint: string;
  dish?: string;
  dishId?: string;
  allergens?: string[];
}

const CODE_MAP: Record<string, { code: string; hint: string }> = {
  allergen_conflict: {
    code: 'ALLERGEN_CONFLICT',
    hint: 'Choose an alternative dish marked safeForUser: true that excludes the blocked allergen(s).',
  },
  allergen_data_unknown: {
    code: 'ALLERGEN_DATA_UNKNOWN',
    hint: 'Allergen data is missing for this dish. Choose a dish with verified allergen metadata marked safeForUser: true.',
  },
  diet_conflict: {
    code: 'DIET_CONFLICT',
    hint: 'Choose a dish marked safeForUser: true that matches the user diet.',
  },
  high_value_not_confirmed: {
    code: 'HIGH_VALUE_NOT_CONFIRMED',
    hint: 'This order exceeds ₹2,000. Ask the user to confirm explicitly, then call place_order with acknowledgeHighValue: true.',
  },
  high_value_confirmation_required: {
    code: 'HIGH_VALUE_NOT_CONFIRMED',
    hint: 'This order exceeds ₹2,000. Ask the user to confirm explicitly, then call place_order with acknowledgeHighValue: true.',
  },
  confirmation_required: {
    code: 'CONFIRMATION_REQUIRED',
    hint: 'Call preview_order first to obtain a confirmationId, then pass it to place_order.',
  },
  confirmation_not_found: {
    code: 'CONFIRMATION_INVALID',
    hint: 'Verify the confirmationId belongs to this user or call preview_order to generate a new one.',
  },
  confirmation_expired: {
    code: 'CONFIRMATION_EXPIRED',
    hint: 'Call preview_order again to receive a fresh unexpired confirmationId.',
  },
  confirmation_used: {
    code: 'CONFIRMATION_USED',
    hint: 'Confirmation IDs are single-use. Call preview_order for a new order.',
  },
  cart_changed: {
    code: 'CART_CHANGED',
    hint: 'Your cart changed after preview_order. Call preview_order again to confirm the updated cart.',
  },
  restaurant_closed: {
    code: 'RESTAURANT_CLOSED',
    hint: 'Search for an open restaurant (isOpen: true) instead.',
  },
  different_restaurant: {
    code: 'DIFFERENT_RESTAURANT',
    hint: 'Ask the user ONE question: keep the existing cart or clear it to switch restaurants. Do NOT retry this call.',
  },
  dish_restaurant_mismatch: {
    code: 'DISH_RESTAURANT_MISMATCH',
    hint: 'Check get_menu for the restaurant and pass the matching restaurantId and dishId.',
  },
  dish_not_found: {
    code: 'NOT_FOUND',
    hint: 'Call get_menu to list valid dish IDs for the restaurant.',
  },
  restaurant_not_found: {
    code: 'NOT_FOUND',
    hint: 'Call search_restaurants to list valid restaurant IDs.',
  },
  order_not_found: {
    code: 'NOT_FOUND',
    hint: 'Check the orderId returned by place_order.',
  },
  cart_item_not_found: {
    code: 'NOT_FOUND',
    hint: 'Call view_cart to inspect items currently in the cart.',
  },
  empty_cart: {
    code: 'EMPTY_CART',
    hint: 'Add at least one dish using add_to_cart before previewing an order.',
  },
  cannot_cancel: {
    code: 'CANNOT_CANCEL',
    hint: 'Orders can only be cancelled while PLACED, ACCEPTED, or PREPARING.',
  },
  invalid_quantity: {
    code: 'INVALID_INPUT',
    hint: 'Pass an integer quantity between 1 and 50 for mode="add", or 0 and 50 for mode="set" (0 removes the item).',
  },
  max_quantity_exceeded: {
    code: 'INVALID_INPUT',
    hint: 'Maximum quantity per dish is 50.',
  },
};

export function toMcpErrorResult(err: unknown): {
  isError: true;
  content: Array<{ type: 'text'; text: string }>;
} {
  let payload: McpErrorPayload;

  if (isAppError(err)) {
    const mapped = CODE_MAP[err.code];
    const details =
      err.details && typeof err.details === 'object'
        ? (err.details as Record<string, unknown>)
        : undefined;

    payload = {
      code: mapped?.code ?? err.code.toUpperCase(),
      ...(typeof details?.dish === 'string' ? { dish: details.dish } : {}),
      ...(typeof details?.dishId === 'string' ? { dishId: details.dishId } : {}),
      ...(Array.isArray(details?.allergens)
        ? { allergens: details.allergens as string[] }
        : {}),
      message: err.message,
      hint:
        typeof details?.hint === 'string'
          ? details.hint
          : (mapped?.hint ?? 'Check your inputs and try again.'),
    };
  } else {
    console.error('[mcp tool error]', err);
    payload = {
      code: 'INTERNAL_ERROR',
      message: 'The tool could not complete the request.',
      hint: 'Please try again.',
    };
  }

  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  };
}

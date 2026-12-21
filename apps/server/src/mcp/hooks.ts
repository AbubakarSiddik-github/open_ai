import type { GuardrailEventLogger } from '../guardrails/logger.js';
import { assertDishSafeForUser } from '../guardrails/policy.js';
import { sanitizeToolPayload, SECURITY_NOTICE_TEXT } from '../guardrails/sanitizer.js';
import { AppError, isAppError } from '../lib/errors.js';
import type { CommerceService } from '../services/commerceService.js';
import type { AuthUser, CartView } from '../types/domain.js';

export type ToolName =
  | 'search_restaurants'
  | 'get_menu'
  | 'add_to_cart'
  | 'view_cart'
  | 'preview_order'
  | 'place_order'
  | 'track_order'
  | 'cancel_order';

export interface AddToCartHookContext {
  user: AuthUser;
  restaurantId: string;
  dishId: string;
  quantity: number;
  mode?: 'add' | 'set';
  commerceService: CommerceService;
  guardrailLogger?: GuardrailEventLogger;
}

export interface PreviewOrderHookContext {
  user: AuthUser;
  cart: CartView;
  guardrailLogger?: GuardrailEventLogger;
}

export interface WrapOutputOptions {
  userId?: string;
  guardrailLogger?: GuardrailEventLogger;
}

/**
 * Single choke point for ALL MCP tool outputs.
 * Sanitizes untrusted restaurant/dish text fields against prompt injection
 * and attaches securityNotice whenever suspicious content is redacted.
 */
export function wrapToolOutput<T extends Record<string, unknown>>(
  toolName: ToolName,
  payload: T,
  options?: WrapOutputOptions
): T & { securityNotice?: string } {
  const result = sanitizeToolPayload(payload);

  if (result.flagged) {
    if (options?.guardrailLogger) {
      void options.guardrailLogger.log({
        userId: options.userId ?? null,
        tool: toolName,
        code: 'PROMPT_INJECTION_REDACTED',
        message: `Redacted ${result.flaggedCount} suspicious catalog field(s).`,
        metadata: { rules: result.rules, flaggedCount: result.flaggedCount },
      });
    }
    return {
      ...result.payload,
      securityNotice: SECURITY_NOTICE_TEXT,
    };
  }

  return result.payload;
}

/**
 * Pre-check hook invoked before add_to_cart mutates state.
 * Enforces closed-restaurant, allergen, and diet guardrails in code.
 */
export async function runAddToCartPreCheck(ctx: AddToCartHookContext): Promise<void> {
  // Always allow removing an item (mode: "set", quantity: 0), even if restaurant closed or profile changed.
  if (ctx.mode === 'set' && ctx.quantity === 0) {
    return;
  }

  const found = await ctx.commerceService.findDishWithRestaurant(ctx.dishId);
  if (!found) return; // Let service return canonical NOT_FOUND

  if (found.restaurant.id !== ctx.restaurantId) {
    await ctx.guardrailLogger?.log({
      userId: ctx.user.id,
      tool: 'add_to_cart',
      code: 'DISH_RESTAURANT_MISMATCH',
      dishId: ctx.dishId,
      restaurantId: ctx.restaurantId,
    });
    throw new AppError(
      400,
      'dish_restaurant_mismatch',
      `Dish ${ctx.dishId} belongs to ${found.restaurant.id}, not ${ctx.restaurantId}.`
    );
  }

  if (!found.restaurant.isOpen) {
    const msg = `${found.restaurant.name} (${found.restaurant.id}) is currently closed and cannot take orders.`;
    await ctx.guardrailLogger?.log({
      userId: ctx.user.id,
      tool: 'add_to_cart',
      code: 'RESTAURANT_CLOSED',
      dishId: ctx.dishId,
      restaurantId: found.restaurant.id,
      message: msg,
    });
    throw new AppError(409, 'restaurant_closed', msg);
  }

  try {
    assertDishSafeForUser(ctx.user, found.dish);
  } catch (err) {
    if (isAppError(err)) {
      await ctx.guardrailLogger?.log({
        userId: ctx.user.id,
        tool: 'add_to_cart',
        code: err.code.toUpperCase(),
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
}

/**
 * Pre-check hook invoked before preview_order creates a confirmation.
 * Re-validates the ENTIRE cart against the user's current diet/allergen profile
 * and checks restaurant open status.
 */
export async function runPreviewOrderPreCheck(ctx: PreviewOrderHookContext): Promise<void> {
  if (!ctx.cart.restaurant || ctx.cart.items.length === 0) return;

  if (!ctx.cart.restaurant.isOpen) {
    const msg = `${ctx.cart.restaurant.name} (${ctx.cart.restaurant.id}) is currently closed and cannot take orders.`;
    await ctx.guardrailLogger?.log({
      userId: ctx.user.id,
      tool: 'preview_order',
      code: 'RESTAURANT_CLOSED',
      restaurantId: ctx.cart.restaurant.id,
      message: msg,
    });
    throw new AppError(409, 'restaurant_closed', msg);
  }

  for (const item of ctx.cart.items) {
    try {
      assertDishSafeForUser(ctx.user, item);
    } catch (err) {
      if (isAppError(err)) {
        await ctx.guardrailLogger?.log({
          userId: ctx.user.id,
          tool: 'preview_order',
          code: err.code.toUpperCase(),
          dishId: item.dishId,
          restaurantId: ctx.cart.restaurant.id,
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
}

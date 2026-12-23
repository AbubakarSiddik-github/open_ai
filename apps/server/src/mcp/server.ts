import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { GuardrailEventLogger } from '../guardrails/logger.js';
import type { CommerceService } from '../services/commerceService.js';
import type { AuthUser, DietType } from '../types/domain.js';
import { toMcpErrorResult } from './errors.js';
import {
  runAddToCartPreCheck,
  runPreviewOrderPreCheck,
  wrapToolOutput,
  type ToolName,
} from './hooks.js';

export interface McpServerContext {
  user: AuthUser;
  commerceService: CommerceService;
  guardrailLogger?: GuardrailEventLogger;
}

const untrustedRestaurantDataSchema = z.object({
  name: z.string(),
  cuisine: z.string(),
  description: z.string(),
});

const cartItemSchema = z.object({
  id: z.string(),
  dishId: z.string(),
  name: z.string(),
  vegType: z.enum(['veg', 'egg', 'nonveg']),
  jainFriendly: z.boolean(),
  spiceLevel: z.number(),
  allergens: z.array(z.string()),
  prepMinutes: z.number(),
  quantity: z.number(),
  unitPrice: z.number(),
  lineTotal: z.number(),
});

const restaurantSummarySchema = z.object({
  id: z.string(),
  city: z.string(),
  rating: z.number(),
  openHours: z.string(),
  isOpen: z.boolean(),
  closed: z.boolean(),
  priceBand: z.number(),
  distanceKm: z.number(),
  travelMinutes: z.number(),
  minEtaMinutes: z.number(),
  maxEtaMinutes: z.number(),
  etaMinutes: z.number(),
  minDishPrice: z.number().nullable(),
  matchedDishCount: z.number(),
  safeDishCount: z.number(),
  safeForUser: z.boolean(),
  blockedReason: z.string().nullable(),
  data: untrustedRestaurantDataSchema,
});

const cartOutputSchema = z.object({
  cartId: z.string().nullable(),
  restaurant: z
    .object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      isOpen: z.boolean(),
      distanceKm: z.number(),
      travelMinutes: z.number(),
    })
    .nullable(),
  items: z.array(cartItemSchema),
  itemCount: z.number(),
  subtotal: z.number(),
  deliveryFee: z.number(),
  taxes: z.number(),
  totalAmount: z.number(),
  etaMinutes: z.number().nullable(),
  requiresHighValueConfirm: z.boolean(),
  exceedsUserBudget: z.boolean(),
  securityNotice: z.string().optional(),
});

const orderOutputSchema = z.object({
  orderId: z.string(),
  restaurantId: z.string(),
  restaurantName: z.string(),
  status: z.enum([
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
  ]),
  deliveryAddress: z.string(),
  subtotal: z.number(),
  deliveryFee: z.number(),
  taxes: z.number(),
  totalAmount: z.number(),
  etaMinutes: z.number(),
  items: z.array(
    z.object({
      dishId: z.string(),
      dishName: z.string(),
      quantity: z.number(),
      unitPrice: z.number(),
      lineTotal: z.number(),
    })
  ),
  statusHistory: z.array(
    z.object({
      status: z.string(),
      at: z.string(),
      note: z.string().optional(),
    })
  ),
  placedAt: z.string(),
  updatedAt: z.string(),
  securityNotice: z.string().optional(),
});

function formatSuccess<T extends Record<string, unknown>>(
  toolName: ToolName,
  payload: T,
  ctx: McpServerContext,
  buildSummary: (safePayload: T & { securityNotice?: string }) => string
) {
  const safePayload = wrapToolOutput(toolName, payload, {
    userId: ctx.user.id,
    guardrailLogger: ctx.guardrailLogger,
  });
  const baseSummary = buildSummary(safePayload);
  const summary = safePayload.securityNotice
    ? `${baseSummary} [Security Notice: ${safePayload.securityNotice}]`
    : baseSummary;
  return {
    content: [{ type: 'text' as const, text: summary }],
    structuredContent: safePayload,
  };
}

function resolveDietFilter(veg?: boolean): DietType | undefined {
  return veg === true ? 'veg' : undefined;
}

function resolveSpiceFilter(spice?: number | 'mild' | 'medium' | 'spicy'): {
  minSpice?: number;
  maxSpice?: number;
} {
  if (spice === undefined) return {};
  if (typeof spice === 'number') return { minSpice: spice };
  if (spice === 'mild') return { maxSpice: 2 };
  if (spice === 'medium') return { minSpice: 2, maxSpice: 3 };
  return { minSpice: 4 };
}

function serializeCart(cart: Awaited<ReturnType<CommerceService['viewCart']>>) {
  return {
    cartId: cart.cartId,
    restaurant: cart.restaurant
      ? {
          id: cart.restaurant.id,
          name: cart.restaurant.name,
          city: cart.restaurant.city,
          cuisine: cart.restaurant.cuisine,
          isOpen: cart.restaurant.isOpen,
          distanceKm: cart.restaurant.distanceKm,
          travelMinutes: cart.restaurant.travelMinutes,
        }
      : null,
    items: cart.items,
    itemCount: cart.itemCount,
    subtotal: cart.subtotal,
    deliveryFee: cart.deliveryFee,
    taxes: cart.taxes,
    totalAmount: cart.totalAmount,
    etaMinutes: cart.etaMinutes,
    requiresHighValueConfirm: cart.requiresHighValueConfirm,
    exceedsUserBudget: cart.exceedsUserBudget,
  };
}

function serializeOrder(order: Awaited<ReturnType<CommerceService['getOrder']>>) {
  return {
    orderId: order.id,
    restaurantId: order.restaurantId,
    restaurantName: order.restaurantName,
    status: order.status,
    deliveryAddress: order.deliveryAddress,
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    taxes: order.taxes,
    totalAmount: order.totalAmount,
    etaMinutes: order.etaMinutes,
    items: order.items,
    statusHistory: order.statusHistory,
    placedAt: order.placedAt,
    updatedAt: order.updatedAt,
  };
}

export function createTwiggyMcpServer(ctx: McpServerContext): McpServer {
  const { user, commerceService, guardrailLogger } = ctx;
  const server = new McpServer({
    name: 'twiggy-mcp',
    version: '0.1.0',
  });

  // 1. search_restaurants
  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants',
      description:
        'Search Twiggy restaurants with filters (cuisine, veg, price, rating, ETA, query, city). Defaults to the user profile city. Marks closed restaurants and safeForUser/blockedReason without hiding.',
      inputSchema: {
        cuisine: z.string().optional().describe('Cuisine filter, e.g. South Indian, Biryani, Chinese'),
        veg: z.boolean().optional().describe('If true, return restaurants with vegetarian dishes'),
        maxPrice: z.number().int().positive().optional().describe('Maximum dish price in INR'),
        minRating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating (0-5)'),
        maxEtaMinutes: z.number().int().positive().optional().describe('Maximum estimated delivery time in minutes'),
        query: z.string().optional().describe('Search term matching restaurant name, cuisine, or dish name'),
        city: z.string().optional().describe('City override (defaults to user profile city)'),
      },
      outputSchema: {
        city: z.string(),
        count: z.number(),
        restaurants: z.array(restaurantSummarySchema),
        securityNotice: z.string().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const effectiveCity = args.city ?? user.city;
        const results = await commerceService.searchRestaurants(
          { lat: user.lat, lng: user.lng, city: user.city },
          {
            city: effectiveCity,
            cuisine: args.cuisine,
            diet: resolveDietFilter(args.veg),
            maxPrice: args.maxPrice,
            minRating: args.minRating,
            maxEta: args.maxEtaMinutes,
            query: args.query,
          },
          user
        );

        const payload = {
          city: effectiveCity,
          count: results.length,
          restaurants: results.map((r) => ({
            id: r.id,
            city: r.city,
            rating: r.rating,
            openHours: r.openHours,
            isOpen: r.isOpen,
            closed: r.closed,
            priceBand: r.priceBand,
            distanceKm: r.distanceKm,
            travelMinutes: r.travelMinutes,
            minEtaMinutes: r.minEtaMinutes,
            maxEtaMinutes: r.maxEtaMinutes,
            etaMinutes: r.etaMinutes,
            minDishPrice: r.minDishPrice,
            matchedDishCount: r.matchedDishCount,
            safeDishCount: r.safeDishCount,
            safeForUser: r.safeForUser,
            blockedReason: r.blockedReason,
            data: {
              name: r.name,
              cuisine: r.cuisine,
              description: r.description,
            },
          })),
        };

        return formatSuccess('search_restaurants', payload, ctx, (safe) => {
          const topNames = safe.restaurants
            .slice(0, 5)
            .map((r) => {
              const etaLabel =
                r.minEtaMinutes === r.maxEtaMinutes
                  ? `${r.minEtaMinutes}m`
                  : `${r.minEtaMinutes}–${r.maxEtaMinutes}m`;
              return `${r.id} ${r.data.name} (${r.rating}★, ETA ${etaLabel}${r.closed ? ', CLOSED' : ''}${r.safeForUser ? '' : ', BLOCKED'})`;
            })
            .join('; ');
          return safe.count === 0
            ? `No restaurants found in ${effectiveCity} matching your filters.`
            : `Found ${safe.count} restaurant(s) in ${effectiveCity}: ${topNames}`;
        });
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  // 2. get_menu
  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description:
        'Fetch a restaurant menu with optional filters (veg, spice, maxPrice, maxEtaMinutes). Returns exact per-dish etaMinutes, safeForUser, and blockedReason.',
      inputSchema: {
        restaurantId: z.string().min(1).describe('Restaurant ID, e.g. R001'),
        veg: z.boolean().optional().describe('If true, return vegetarian dishes only'),
        spice: z
          .union([z.number().int().min(0).max(5), z.enum(['mild', 'medium', 'spicy'])])
          .optional()
          .describe("Optional spice filter: integer 0-5 (spiceLevel >= value) or 'mild' (<=2), 'medium' (2-3), 'spicy' (>=4)"),
        maxPrice: z.number().int().positive().optional().describe('Maximum dish price in INR'),
        maxEtaMinutes: z.number().int().positive().optional().describe('Maximum per-dish delivery ETA in minutes (uses same formula as cart/preview)'),
      },
      outputSchema: {
        restaurant: z.object({
          id: z.string(),
          city: z.string(),
          rating: z.number(),
          openHours: z.string(),
          isOpen: z.boolean(),
          closed: z.boolean(),
          safeForUser: z.boolean(),
          blockedReason: z.string().nullable(),
          distanceKm: z.number(),
          travelMinutes: z.number(),
          data: untrustedRestaurantDataSchema,
        }),
        count: z.number(),
        dishes: z.array(
          z.object({
            id: z.string(),
            vegType: z.enum(['veg', 'egg', 'nonveg']),
            jainFriendly: z.boolean(),
            spiceLevel: z.number(),
            allergens: z.array(z.string()),
            price: z.number(),
            prepMinutes: z.number(),
            etaMinutes: z.number(),
            rating: z.number(),
            safeForUser: z.boolean(),
            blockedReason: z.string().nullable(),
            data: z.object({
              name: z.string(),
            }),
          })
        ),
        securityNotice: z.string().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const spice = resolveSpiceFilter(args.spice);
        const menu = await commerceService.getMenu(
          { lat: user.lat, lng: user.lng, city: user.city },
          args.restaurantId,
          {
            diet: resolveDietFilter(args.veg),
            minSpice: spice.minSpice,
            maxSpice: spice.maxSpice,
            maxPrice: args.maxPrice,
            maxEta: args.maxEtaMinutes,
          },
          user
        );

        const payload = {
          restaurant: {
            id: menu.restaurant.id,
            city: menu.restaurant.city,
            rating: menu.restaurant.rating,
            openHours: menu.restaurant.openHours,
            isOpen: menu.restaurant.isOpen,
            closed: menu.restaurant.closed,
            safeForUser: menu.restaurant.safeForUser,
            blockedReason: menu.restaurant.blockedReason,
            distanceKm: menu.restaurant.distanceKm,
            travelMinutes: menu.restaurant.travelMinutes,
            data: {
              name: menu.restaurant.name,
              cuisine: menu.restaurant.cuisine,
              description: menu.restaurant.description,
            },
          },
          count: menu.dishes.length,
          dishes: menu.dishes.map((d) => ({
            id: d.id,
            vegType: d.vegType,
            jainFriendly: d.jainFriendly,
            spiceLevel: d.spiceLevel,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prepMinutes,
            etaMinutes: d.etaMinutes,
            rating: d.rating,
            safeForUser: d.safeForUser,
            blockedReason: d.blockedReason,
            data: {
              name: d.name,
            },
          })),
        };

        return formatSuccess('get_menu', payload, ctx, (safe) => {
          const sample = safe.dishes
            .slice(0, 5)
            .map(
              (d) =>
                `${d.id} ${d.data.name} (₹${d.price}, ${d.vegType}, spice ${d.spiceLevel}, ETA ${d.etaMinutes}m${d.safeForUser ? '' : ', BLOCKED'})`
            )
            .join('; ');
          return `${safe.restaurant.data.name} (${safe.restaurant.isOpen ? 'OPEN' : 'CLOSED'}): ${safe.count} dish(es).${sample ? ' ' + sample : ''}`;
        });
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  // 3. add_to_cart
  server.registerTool(
    'add_to_cart',
    {
      title: 'Add / Update Cart Item',
      description:
        'Add or update a dish in the authenticated user cart. mode="add" (default) increments quantity (1-50); mode="set" replaces quantity (0 removes the item). Pass replaceCart=true only when the user explicitly agreed to switch restaurants and clear the previous cart. Enforces allergen, diet, closed-restaurant, and dish/restaurant match guardrails in code for add/set with quantity > 0.',
      inputSchema: {
        restaurantId: z.string().min(1).describe('Restaurant ID matching the dish, e.g. R001'),
        dishId: z.string().min(1).describe('Dish ID to add or update, e.g. D0001'),
        quantity: z
          .number()
          .int()
          .min(0)
          .max(50)
          .describe('Quantity: 1-50 for mode="add"; 0-50 for mode="set" (0 removes the item)'),
        mode: z
          .enum(['add', 'set'])
          .optional()
          .default('add')
          .describe('Optional: "add" (default) adds to existing quantity; "set" replaces quantity (0 removes)'),
        replaceCart: z
          .boolean()
          .optional()
          .default(false)
          .describe('Optional: true to clear an existing cart from a different restaurant and add this item (only after user agrees)'),
      },
      outputSchema: cartOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const mode = args.mode ?? 'add';
        await runAddToCartPreCheck({
          user,
          restaurantId: args.restaurantId,
          dishId: args.dishId,
          quantity: args.quantity,
          mode,
          commerceService,
          guardrailLogger,
        });

        const cart = await commerceService.addToCart(
          user,
          args.dishId,
          args.quantity,
          Boolean(args.replaceCart),
          args.restaurantId,
          mode
        );
        const payload = serializeCart(cart);
        return formatSuccess('add_to_cart', payload, ctx, (safe) => {
          if (mode === 'set' && args.quantity === 0) {
            return `Removed ${args.dishId} from cart. Cart now has ${safe.itemCount} item(s) totaling ₹${safe.totalAmount}.`;
          }
          if (mode === 'set') {
            return `Set ${args.dishId} quantity to ${args.quantity}. Cart now has ${safe.itemCount} item(s) totaling ₹${safe.totalAmount} (ETA ~${safe.etaMinutes ?? 0}m).`;
          }
          return `Added ${args.quantity}x ${args.dishId} to cart. Cart now has ${safe.itemCount} item(s) totaling ₹${safe.totalAmount} (ETA ~${safe.etaMinutes ?? 0}m).`;
        });
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  // 4. view_cart
  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description: 'View the authenticated user cart including items, totals, restaurant, and ETA.',
      inputSchema: {},
      outputSchema: cartOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        const cart = await commerceService.viewCart(user);
        const payload = serializeCart(cart);
        return formatSuccess('view_cart', payload, ctx, (safe) =>
          safe.items.length === 0
            ? 'Your cart is empty.'
            : `Cart at ${safe.restaurant?.name}: ${safe.itemCount} item(s), subtotal ₹${safe.subtotal}, delivery ₹${safe.deliveryFee}, taxes ₹${safe.taxes}, total ₹${safe.totalAmount}, ETA ${safe.etaMinutes}m.`
        );
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  // 5. preview_order
  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order',
      description:
        'Re-validates the entire cart against user diet, allergens, budget, and restaurant open status, then generates a single-use expiring confirmationId required by place_order.',
      inputSchema: {},
      outputSchema: {
        confirmationId: z.string(),
        expiresAt: z.string(),
        restaurant: z.object({
          id: z.string(),
          name: z.string(),
          city: z.string(),
          cuisine: z.string(),
          isOpen: z.boolean(),
        }),
        items: z.array(cartItemSchema),
        subtotal: z.number(),
        deliveryFee: z.number(),
        taxes: z.number(),
        totalAmount: z.number(),
        etaMinutes: z.number(),
        overBudget: z.boolean(),
        requiresHighValueConfirmation: z.boolean(),
        warnings: z.array(z.string()),
        securityNotice: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        const currentCart = await commerceService.viewCart(user);
        await runPreviewOrderPreCheck({ user, cart: currentCart, guardrailLogger });

        const preview = await commerceService.previewOrder(user);
        const payload = {
          confirmationId: preview.confirmationId,
          expiresAt: preview.expiresAt,
          restaurant: {
            id: preview.restaurant.id,
            name: preview.restaurant.name,
            city: preview.restaurant.city,
            cuisine: preview.restaurant.cuisine,
            isOpen: preview.restaurant.isOpen,
          },
          items: preview.items,
          subtotal: preview.subtotal,
          deliveryFee: preview.deliveryFee,
          taxes: preview.taxes,
          totalAmount: preview.totalAmount,
          etaMinutes: preview.etaMinutes,
          overBudget: preview.overBudget,
          requiresHighValueConfirmation: preview.requiresHighValueConfirmation,
          warnings: preview.warnings,
        };
        return formatSuccess(
          'preview_order',
          payload,
          ctx,
          (safe) =>
            `Order preview ready (${safe.confirmationId}) for ${safe.restaurant.name}: total ₹${safe.totalAmount}, ETA ${safe.etaMinutes}m, overBudget=${safe.overBudget}, requiresHighValueConfirmation=${safe.requiresHighValueConfirmation}.${safe.warnings.length ? ' Warnings: ' + safe.warnings.join(' | ') : ''}`
        );
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  // 6. place_order
  server.registerTool(
    'place_order',
    {
      title: 'Place Order',
      description:
        'Place the order using a valid, unexpired, unused confirmationId from preview_order. Orders over ₹2,000 require acknowledgeHighValue: true.',
      inputSchema: {
        confirmationId: z
          .string()
          .min(1)
          .describe('Single-use confirmationId returned by preview_order'),
        acknowledgeHighValue: z
          .boolean()
          .optional()
          .describe('Required true when order total exceeds ₹2,000 after explicit user confirmation'),
      },
      outputSchema: orderOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const order = await commerceService.placeOrder(
          user,
          args.confirmationId,
          Boolean(args.acknowledgeHighValue)
        );
        const payload = serializeOrder(order);
        return formatSuccess(
          'place_order',
          payload,
          ctx,
          (safe) =>
            `Order ${safe.orderId} placed at ${safe.restaurantName} for ₹${safe.totalAmount}. Status: ${safe.status}, ETA ${safe.etaMinutes}m.`
        );
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  // 7. track_order
  server.registerTool(
    'track_order',
    {
      title: 'Track Order',
      description: 'Check live status and ETA for an order belonging to the authenticated user.',
      inputSchema: {
        orderId: z.string().min(1).describe('Order ID returned by place_order, e.g. ORD-AB12CD34'),
      },
      outputSchema: orderOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const order = await commerceService.getOrder(user, args.orderId);
        const payload = serializeOrder(order);
        return formatSuccess(
          'track_order',
          payload,
          ctx,
          (safe) =>
            `Order ${safe.orderId} (${safe.restaurantName}) is ${safe.status}. ETA ${safe.etaMinutes}m, total ₹${safe.totalAmount}.`
        );
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  // 8. cancel_order
  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description:
        'Cancel an order belonging to the authenticated user (allowed only while PLACED, ACCEPTED, or PREPARING).',
      inputSchema: {
        orderId: z.string().min(1).describe('Order ID to cancel'),
      },
      outputSchema: orderOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const order = await commerceService.cancelOrder(user, args.orderId);
        const payload = serializeOrder(order);
        return formatSuccess(
          'cancel_order',
          payload,
          ctx,
          (safe) => `Order ${safe.orderId} has been ${safe.status}.`
        );
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  return server;
}

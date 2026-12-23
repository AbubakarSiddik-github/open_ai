import { computeCartHash } from '../lib/pricing.js';
import type { CommerceService } from '../services/commerceService.js';
import type { AuthUser } from '../types/domain.js';
import { isAffirmativeConfirmation } from './affirmative.js';
import type { PendingPreviewState } from './types.js';

export interface GateCheckResult {
  allowed: boolean;
  acknowledgeHighValue?: boolean;
  code?: string;
  message?: string;
  hint?: string;
  updatedPreview?: PendingPreviewState | null;
  /**
   * When set, agent.ts must defer setting highValueSecondPromptSent=true until AFTER
   * the assistant message delivering this prompt completes and is persisted atomically.
   */
  pendingHighValuePrompt?: {
    confirmationId: string;
    cartHash: string;
  };
}

export interface ConfirmationGateContext {
  user: AuthUser;
  commerceService: CommerceService;
  pendingPreview: PendingPreviewState | null;
  latestUserMessage: string;
  requestedConfirmationId?: string;
  requestedAcknowledgeHighValue?: boolean;
  /** 1-based user message count for the current turn (enforces separate-turn 2nd confirmation). */
  currentUserMessageCount?: number;
}

/**
 * Deterministic CODE-LEVEL gate wrapping place_order in Genie.
 * Even if the LLM hallucinates or obeys a prompt injection, place_order CANNOT run unless:
 *  (a) a preview_order result exists in the current conversation state,
 *  (b) the live cart hash has not changed since preview_order ran,
 *  (c) the latest user message is an explicit affirmative (yes/confirm/place it/go ahead/haan/kar do),
 *  (d) if total > ₹2,000, a SECOND explicit confirmation turn occurs after warning the user.
 */
export async function evaluatePlaceOrderGate(
  ctx: ConfirmationGateContext
): Promise<GateCheckResult> {
  const { pendingPreview, latestUserMessage, requestedConfirmationId } = ctx;

  // (a) Must have an active preview_order in conversation state
  if (!pendingPreview) {
    return {
      allowed: false,
      code: 'PREVIEW_REQUIRED',
      message: 'Cannot place the order because no order preview has been shown in this conversation.',
      hint: 'Call preview_order first, show the summary (items, total, ETA, restaurant), and ask the user to confirm.',
      updatedPreview: null,
    };
  }

  if (requestedConfirmationId && requestedConfirmationId !== pendingPreview.confirmationId) {
    return {
      allowed: false,
      code: 'PREVIEW_MISMATCH',
      message: 'The confirmationId does not match the latest preview shown to the user.',
      hint: 'Call preview_order again and ask the user to confirm the latest preview.',
      updatedPreview: pendingPreview,
    };
  }

  // Expiry check before touching MCP place_order
  if (new Date(pendingPreview.expiresAt).getTime() <= Date.now()) {
    return {
      allowed: false,
      code: 'CONFIRMATION_EXPIRED',
      message: 'The previous order preview has expired.',
      hint: 'Call preview_order again to generate a fresh preview and ask the user to confirm.',
      updatedPreview: null,
    };
  }

  // (b) Live cart hash must match the preview snapshot
  const liveCart = await ctx.commerceService.viewCart(ctx.user);
  if (!liveCart.restaurant || liveCart.items.length === 0) {
    return {
      allowed: false,
      code: 'EMPTY_CART',
      message: 'Your cart is empty, so this preview is no longer valid.',
      hint: 'Add items and call preview_order again.',
      updatedPreview: null,
    };
  }

  const liveHash = computeCartHash(liveCart.restaurant.id, liveCart.items);
  if (
    liveCart.restaurant.id !== pendingPreview.restaurantId ||
    liveHash !== pendingPreview.cartHash
  ) {
    return {
      allowed: false,
      code: 'CART_CHANGED_SINCE_PREVIEW',
      message: 'Your cart changed after the last preview_order.',
      hint: 'Call preview_order again so the user can review and confirm the updated cart before placing.',
      updatedPreview: null,
    };
  }

  // (c) Latest user message must be a clear affirmative
  if (!isAffirmativeConfirmation(latestUserMessage)) {
    return {
      allowed: false,
      code: 'USER_CONFIRMATION_REQUIRED',
      message:
        'Order was NOT placed because the user has not explicitly confirmed yet ("yes", "confirm", "place it", "go ahead", "haan", "kar do").',
      hint: 'Show the preview clearly and ask the user to reply "yes" to place the order.',
      updatedPreview: pendingPreview,
    };
  }

  // (d) Orders > ₹2,000 require a SECOND explicit confirmation bound to this exact preview & cart hash,
  //     delivered in a completed assistant message and confirmed in a LATER user message.
  if (pendingPreview.requiresHighValueConfirmation) {
    const promptRecord = pendingPreview.highValueSecondPrompt;
    const isBoundToCurrentPreview =
      pendingPreview.highValueSecondPromptSent === true &&
      promptRecord != null &&
      promptRecord.confirmationId === pendingPreview.confirmationId &&
      promptRecord.cartHash === pendingPreview.cartHash &&
      promptRecord.cartHash === liveHash &&
      typeof promptRecord.assistantMessageId === 'string' &&
      promptRecord.assistantMessageId.length > 0;

    const isLaterUserMessage =
      promptRecord != null &&
      (ctx.currentUserMessageCount === undefined ||
        ctx.currentUserMessageCount > promptRecord.promptedOnUserMessageCount);

    if (!isBoundToCurrentPreview || !isLaterUserMessage) {
      return {
        allowed: false,
        code: 'HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED',
        message: `This order total is ₹${pendingPreview.totalAmount} (over ₹2,000). A second explicit confirmation is required before placing it.`,
        hint: `Tell the user clearly that the total is ₹${pendingPreview.totalAmount} (above ₹2,000) and ask them to reply "yes" one more time to confirm.`,
        updatedPreview: pendingPreview,
        pendingHighValuePrompt: {
          confirmationId: pendingPreview.confirmationId,
          cartHash: liveHash,
        },
      };
    }

    return {
      allowed: true,
      acknowledgeHighValue: true,
      updatedPreview: pendingPreview,
    };
  }

  return {
    allowed: true,
    acknowledgeHighValue: Boolean(ctx.requestedAcknowledgeHighValue),
    updatedPreview: pendingPreview,
  };
}

export function buildPendingPreviewFromToolOutput(
  output: Record<string, unknown>,
  cartHash: string,
  previewedAtMessageCount: number
): PendingPreviewState | null {
  const confirmationId = output.confirmationId;
  const restaurant = output.restaurant as
    | { id?: string; name?: string }
    | undefined;
  if (typeof confirmationId !== 'string' || !restaurant?.id || !restaurant?.name) {
    return null;
  }

  const items = Array.isArray(output.items)
    ? (output.items as Array<Record<string, unknown>>).map((i) => ({
        dishId: String(i.dishId ?? ''),
        name: String(i.name ?? ''),
        quantity: Number(i.quantity ?? 1),
        unitPrice: Number(i.unitPrice ?? 0),
        lineTotal: Number(i.lineTotal ?? 0),
      }))
    : [];

  return {
    confirmationId,
    expiresAt: String(output.expiresAt ?? ''),
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    cartHash,
    subtotal: Number(output.subtotal ?? 0),
    deliveryFee: Number(output.deliveryFee ?? 0),
    taxes: Number(output.taxes ?? 0),
    totalAmount: Number(output.totalAmount ?? 0),
    etaMinutes: Number(output.etaMinutes ?? 0),
    overBudget: Boolean(output.overBudget),
    requiresHighValueConfirmation: Boolean(output.requiresHighValueConfirmation),
    warnings: Array.isArray(output.warnings) ? (output.warnings as string[]) : [],
    items,
    previewedAtMessageCount,
    highValueSecondPromptSent: false,
    highValueSecondPrompt: null,
  };
}

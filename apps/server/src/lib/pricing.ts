import crypto from 'node:crypto';

export const HIGH_VALUE_ORDER_THRESHOLD = 2000;
export const FREE_DELIVERY_THRESHOLD = 499;
export const FLAT_DELIVERY_FEE = 30;
export const TAX_RATE = 0.05;

export interface BillSummary {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  requiresHighValueConfirm: boolean;
}

export function computeBill(
  items: ReadonlyArray<{ quantity: number; unitPrice: number }>
): BillSummary {
  const subtotal = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const deliveryFee = subtotal === 0 || subtotal >= FREE_DELIVERY_THRESHOLD ? 0 : FLAT_DELIVERY_FEE;
  const taxes = Math.round(subtotal * TAX_RATE);
  const totalAmount = subtotal + deliveryFee + taxes;

  return {
    subtotal,
    deliveryFee,
    taxes,
    totalAmount,
    requiresHighValueConfirm: totalAmount > HIGH_VALUE_ORDER_THRESHOLD,
  };
}

/**
 * Deterministic hash of the cart contents so confirmations cannot be replayed
 * after a cart item is added, removed, or changed in quantity/price.
 */
export function computeCartHash(
  restaurantId: string,
  items: ReadonlyArray<{ dishId: string; quantity: number; unitPrice: number }>
): string {
  const canonical = {
    restaurantId,
    items: [...items]
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((i) => ({ dishId: i.dishId, quantity: i.quantity, unitPrice: i.unitPrice })),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

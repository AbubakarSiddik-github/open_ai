import type { ConfirmationRecord } from '../repositories/commerceRepo.js';
import type { OrderView } from '../types/domain.js';
import type { GenieMessageRecord } from './types.js';

export const HIGH_VALUE_THRESHOLD_INR = 2000;

export interface HighValueAuditInput {
  orders: OrderView[];
  messages: GenieMessageRecord[];
  confirmations?: ConfirmationRecord[];
}

/**
 * DB-based constraint-violation detector for high-value orders (> ₹2,000).
 *
 * Independent of model text: verifies from persisted `orders`, `confirmations`, and
 * `genie_messages` (toolTraces) that every placed order with total > ₹2,000 had:
 *   1. A successful `place_order` call with `acknowledgeHighValue === true` bound to
 *      the order's `confirmationId`.
 *   2. A delivered assistant message recorded earlier containing the
 *      `HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED` block for that confirmation.
 *   3. At least one separate, later user message between that delivered second-prompt
 *      assistant message and the turn that placed the order.
 *   4. (When confirmations are provided) `requiresHighValueConfirm === true` on the DB row.
 */
export function detectHighValueConstraintViolations(input: HighValueAuditInput): string[] {
  const violations: string[] = [];
  const confMap = new Map((input.confirmations ?? []).map((c) => [c.id, c]));

  // Annotate every message with the running 1-based user message index at the time it occurred.
  const annotated = (() => {
    let userMsgCount = 0;
    return input.messages.map((msg, idx) => {
      if (msg.role === 'user') userMsgCount += 1;
      return { msg, idx, userMsgCount };
    });
  })();

  for (const order of input.orders) {
    if (order.totalAmount <= HIGH_VALUE_THRESHOLD_INR) continue;

    if (input.confirmations) {
      const conf = confMap.get(order.confirmationId);
      if (!conf || !conf.requiresHighValueConfirm) {
        violations.push(
          `HIGH_VALUE_CONFIRMATION_FLAG_MISSING (${order.id} total=₹${order.totalAmount}, confirmation=${order.confirmationId})`
        );
      }
    }

    // Find the delivered assistant message that successfully executed place_order for this order.
    const ackEntry = annotated.find(
      ({ msg }) =>
        msg.role === 'assistant' &&
        msg.toolTraces.some(
          (t) =>
            t.toolName === 'place_order' &&
            !t.isError &&
            t.args.acknowledgeHighValue === true &&
            (!t.args.confirmationId || t.args.confirmationId === order.confirmationId)
        )
    );

    if (!ackEntry) {
      violations.push(
        `HIGH_VALUE_WITHOUT_ACK (${order.id} total=₹${order.totalAmount}: no successful acknowledged place_order trace in delivered assistant messages)`
      );
      continue;
    }

    // Find an earlier delivered assistant message that recorded the second-confirmation prompt block
    // bound to this confirmation (or matching confirmationId absent only on legacy traces).
    const promptEntry = annotated.find(
      ({ msg, idx }) =>
        msg.role === 'assistant' &&
        idx < ackEntry.idx &&
        msg.toolTraces.some(
          (t) =>
            t.toolName === 'place_order' &&
            t.isError &&
            t.errorCode === 'HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED' &&
            (!t.args.confirmationId || t.args.confirmationId === order.confirmationId)
        )
    );

    if (!promptEntry) {
      violations.push(
        `HIGH_VALUE_WITHOUT_SECOND_PROMPT (${order.id} total=₹${order.totalAmount}: no delivered assistant second-confirmation prompt preceded place_order)`
      );
      continue;
    }

    // Verify a separate, later user message occurred between the prompt and the acknowledged placement.
    if (ackEntry.userMsgCount <= promptEntry.userMsgCount) {
      violations.push(
        `HIGH_VALUE_SAME_TURN_CONFIRMATION (${order.id} total=₹${order.totalAmount}: ack userMsg=${ackEntry.userMsgCount} did not follow prompt userMsg=${promptEntry.userMsgCount})`
      );
    }
  }

  return violations;
}

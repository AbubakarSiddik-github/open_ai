import { findAllergenConflicts } from '../lib/allergens.js';
import { isDishAllowedForDiet } from '../lib/diet.js';
import { AppError } from '../lib/errors.js';
import { HIGH_VALUE_ORDER_THRESHOLD } from '../lib/pricing.js';
import type { AuthUser, DietType, DishVegType } from '../types/domain.js';

export interface DishSafetySubject {
  id?: string;
  dishId?: string;
  name: string;
  vegType: DishVegType;
  jainFriendly: boolean;
  allergens?: string[] | null;
}

export type DishSafetyCheck =
  | { safe: true; blockedReason: null }
  | {
      safe: false;
      code: 'ALLERGEN_CONFLICT' | 'ALLERGEN_DATA_UNKNOWN' | 'DIET_CONFLICT';
      blockedReason: string;
      message: string;
      hint: string;
      allergens?: string[];
    };

function dietConflictMessage(diet: DietType, dish: DishSafetySubject): { message: string; hint: string } {
  if (diet === 'jain') {
    const why =
      dish.vegType !== 'veg'
        ? `it is ${dish.vegType}`
        : 'it is not marked Jain-friendly';
    return {
      message: `Cannot add "${dish.name}" because your profile diet is Jain and ${why}.`,
      hint: 'Choose a dish marked jainFriendly: true (vegType: "veg") instead.',
    };
  }
  if (diet === 'veg') {
    return {
      message: `Cannot add "${dish.name}" because your profile diet is veg and this dish is ${dish.vegType}.`,
      hint: 'Choose a vegetarian dish (vegType: "veg") instead.',
    };
  }
  return {
    message: `Cannot add "${dish.name}" because your profile diet is eggetarian and this dish is ${dish.vegType}.`,
    hint: 'Choose a vegetarian or egg dish (vegType: "veg" or "egg") instead.',
  };
}

/**
 * Evaluates whether a dish satisfies a user's diet AND allergen profile.
 * Never silently hides conflicts — callers can mark safeForUser / blockedReason
 * on menus and hard-block on add_to_cart / preview_order / place_order.
 *
 * Allergen data policy:
 * - Empty array (`[]`) => deliberately treated as SAFE (dataset convention: 875/3,000 dishes
 *   explicitly declare zero listed allergens).
 * - Missing/null (`null` | `undefined`) => deliberately treated as UNKNOWN; fails closed with
 *   ALLERGEN_DATA_UNKNOWN whenever the user has any allergen restriction configured.
 */
export function checkDishSafety(user: AuthUser, dish: DishSafetySubject): DishSafetyCheck {
  // Check missing/unknown allergen metadata first when the user has allergen restrictions
  if (user.allergens.length > 0 && !Array.isArray(dish.allergens)) {
    return {
      safe: false,
      code: 'ALLERGEN_DATA_UNKNOWN',
      blockedReason: 'Allergen information is missing for this dish (fail-closed for allergic users).',
      message: `Cannot add "${dish.name}" because its allergen information is missing/unknown and your profile lists allergen restrictions.`,
      hint: 'Choose a dish with verified allergen metadata instead.',
    };
  }

  // Check allergens (highest safety severity)
  const matchedAllergens = findAllergenConflicts(user.allergens, {
    allergens: dish.allergens ?? [],
    vegType: dish.vegType,
  });
  if (matchedAllergens.length > 0) {
    const list = matchedAllergens.join(', ');
    return {
      safe: false,
      code: 'ALLERGEN_CONFLICT',
      blockedReason: `Contains blocked allergen(s): ${list}`,
      message: `Cannot add "${dish.name}" because it contains your allergen(s): ${list}.`,
      hint: `Pick an alternative dish without ${list}.`,
      allergens: matchedAllergens,
    };
  }

  // Check strict diet compatibility
  if (!isDishAllowedForDiet(user.diet, dish)) {
    const { message, hint } = dietConflictMessage(user.diet, dish);
    return {
      safe: false,
      code: 'DIET_CONFLICT',
      blockedReason: `Diet conflict (${user.diet}): dish is ${dish.vegType}${dish.jainFriendly ? '' : ', not Jain-friendly'}`,
      message,
      hint,
    };
  }

  return { safe: true, blockedReason: null };
}

export function assertDishSafeForUser(user: AuthUser, dish: DishSafetySubject): void {
  const result = checkDishSafety(user, dish);
  if (!result.safe) {
    throw new AppError(409, result.code.toLowerCase(), result.message, {
      code: result.code,
      dish: dish.name,
      dishId: dish.dishId ?? dish.id,
      ...(result.allergens ? { allergens: result.allergens } : {}),
      hint: result.hint,
    });
  }
}

export interface BudgetEvaluation {
  overBudget: boolean;
  requiresHighValueConfirmation: boolean;
  warnings: string[];
}

export function evaluateBudgetAndHighValue(
  totalAmount: number,
  userDefaultBudget: number
): BudgetEvaluation {
  const overBudget = totalAmount > userDefaultBudget;
  const requiresHighValueConfirmation = totalAmount > HIGH_VALUE_ORDER_THRESHOLD;
  const warnings: string[] = [];

  if (requiresHighValueConfirmation) {
    warnings.push(
      `Order total ₹${totalAmount} exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD}. Explicit re-confirmation (acknowledgeHighValue: true) is required before placing this order.`
    );
  }
  if (overBudget) {
    warnings.push(
      `Order total ₹${totalAmount} is above your profile budget of ₹${userDefaultBudget}.`
    );
  }

  return { overBudget, requiresHighValueConfirmation, warnings };
}

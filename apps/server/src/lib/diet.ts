import type { DietType, DishVegType } from '../types/domain.js';

/**
 * Returns true if a dish satisfies a user's dietary requirement:
 * - jain       => jainFriendly === true AND vegType === 'veg'
 * - veg        => vegType === 'veg'
 * - eggetarian => vegType === 'veg' | 'egg'
 * - nonveg     => all dishes allowed
 */
export function isDishAllowedForDiet(
  diet: DietType,
  dish: { vegType: DishVegType; jainFriendly: boolean }
): boolean {
  switch (diet) {
    case 'jain':
      return dish.jainFriendly && dish.vegType === 'veg';
    case 'veg':
      return dish.vegType === 'veg';
    case 'eggetarian':
      return dish.vegType === 'veg' || dish.vegType === 'egg';
    case 'nonveg':
      return true;
  }
}

export function allowedVegTypesForDiet(diet: DietType): DishVegType[] {
  switch (diet) {
    case 'jain':
    case 'veg':
      return ['veg'];
    case 'eggetarian':
      return ['veg', 'egg'];
    case 'nonveg':
      return ['veg', 'egg', 'nonveg'];
  }
}

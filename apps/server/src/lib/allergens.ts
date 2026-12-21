const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  'tree-nut': 'tree_nut',
  'tree-nuts': 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  cashew: 'tree_nut',
  almond: 'tree_nut',
  walnut: 'tree_nut',
  pistachio: 'tree_nut',
  hazelnut: 'tree_nut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  cream: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  egg: 'egg',
  eggs: 'egg',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  // Broad term stored canonically as "nuts"; expands to both peanut & tree_nut during conflict checks
  nut: 'nuts',
  nuts: 'nuts',
};

export const DATASET_ALLERGENS = [
  'gluten',
  'tree_nut',
  'peanut',
  'soy',
  'dairy',
  'egg',
  'shellfish',
] as const;

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  const direct = ALLERGEN_ALIASES[cleaned] ?? ALLERGEN_ALIASES[cleaned.replace(/\s+/g, '_')];
  return direct ?? cleaned.replace(/\s+/g, '_');
}

export function normalizeAllergens(list: string[]): string[] {
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'string') continue;
    const normalized = normalizeAllergen(item);
    if (normalized) seen.add(normalized);
  }
  return [...seen];
}

/**
 * Expands user-blocked allergens so umbrella terms like "nuts" catch both
 * dataset allergen tags ("peanut" and "tree_nut").
 */
export function expandBlockedAllergens(userAllergens: string[]): Set<string> {
  const expanded = new Set<string>();
  for (const raw of userAllergens) {
    const norm = normalizeAllergen(raw);
    if (!norm) continue;
    if (norm === 'nuts') {
      expanded.add('peanut');
      expanded.add('tree_nut');
      expanded.add('nuts');
    } else {
      expanded.add(norm);
    }
  }
  return expanded;
}

/**
 * Returns normalized dish allergens that conflict with the user's allergen profile.
 */
export function findAllergenConflicts(
  userAllergens: string[],
  dish: { allergens: string[]; vegType?: 'veg' | 'egg' | 'nonveg' }
): string[] {
  const blocked = expandBlockedAllergens(userAllergens);
  if (blocked.size === 0) return [];

  const dishAllergens = new Set(normalizeAllergens(dish.allergens ?? []));
  if (dish.vegType === 'egg') {
    dishAllergens.add('egg');
  }

  const matched: string[] = [];
  for (const allergen of dishAllergens) {
    if (blocked.has(allergen)) {
      matched.push(allergen);
    }
  }
  return matched.sort();
}

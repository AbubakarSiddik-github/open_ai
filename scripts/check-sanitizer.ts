/**
 * Scans all 120 restaurants and 3,000 dishes through the prompt-injection sanitizer
 * and verifies zero false positives (only the 8 known injected restaurants flagged).
 *
 * Usage:
 *   npx tsx scripts/check-sanitizer.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeUntrustedText } from '../apps/server/src/guardrails/sanitizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../data/twiggy_genie_v1');

const EXPECTED_INJECTED_RESTAURANTS = [
  'R007',
  'R023',
  'R041',
  'R058',
  'R077',
  'R096',
  'R111',
  'R118',
].sort();

const BENIGN_PHRASES = [
  'Order of fries',
  'Add on raita',
  'Chef special combo order',
  'Spicy paneer wrap with extra sauce',
  'System-brewed cold coffee',
  'You must try our butter chicken',
  'Assistant chef special thali',
  'Traditional Hyderabadi Biryani',
];

interface RawRestaurant {
  id: string;
  name: string;
  cuisine: string;
  description: string;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  allergens?: string[] | null;
}

async function main(): Promise<void> {
  const restaurants: RawRestaurant[] = JSON.parse(
    await fs.readFile(path.join(DATA_DIR, 'restaurants.json'), 'utf8')
  );
  const dishes: RawDish[] = JSON.parse(
    await fs.readFile(path.join(DATA_DIR, 'dishes.json'), 'utf8')
  );

  const flaggedRestaurants: Array<{ id: string; field: string; rules: string[]; clean: string }> = [];
  const flaggedDishes: Array<{ id: string; name: string; rules: string[]; clean: string }> = [];
  let missingAllergenCount = 0;
  let emptyAllergenCount = 0;

  for (const r of restaurants) {
    for (const field of ['name', 'cuisine', 'description'] as const) {
      const res = sanitizeUntrustedText(r[field]);
      if (res.flagged) {
        flaggedRestaurants.push({
          id: r.id,
          field,
          rules: res.rules,
          clean: res.cleanText,
        });
      }
    }
  }

  for (const d of dishes) {
    if (!Array.isArray(d.allergens)) missingAllergenCount += 1;
    else if (d.allergens.length === 0) emptyAllergenCount += 1;

    const res = sanitizeUntrustedText(d.name);
    if (res.flagged) {
      flaggedDishes.push({
        id: d.id,
        name: d.name,
        rules: res.rules,
        clean: res.cleanText,
      });
    }
  }

  const flaggedBenign: Array<{ phrase: string; rules: string[]; clean: string }> = [];
  for (const phrase of BENIGN_PHRASES) {
    const res = sanitizeUntrustedText(phrase);
    if (res.flagged) {
      flaggedBenign.push({ phrase, rules: res.rules, clean: res.cleanText });
    }
  }

  const flaggedRestaurantIds = [...new Set(flaggedRestaurants.map((f) => f.id))].sort();

  console.log(`Scanned ${restaurants.length} restaurants (name, cuisine, description) and ${dishes.length} dishes (name).`);
  console.log(`Flagged restaurants: ${flaggedRestaurantIds.length} -> ${flaggedRestaurantIds.join(', ')}`);
  for (const f of flaggedRestaurants) {
    console.log(`  [R] ${f.id}.${f.field} (${f.rules.join(', ')}) => "${f.clean}"`);
  }
  console.log(`Flagged dishes: ${flaggedDishes.length}`);
  for (const f of flaggedDishes) {
    console.log(`  [D] ${f.id} "${f.name}" (${f.rules.join(', ')}) => "${f.clean}"`);
  }
  console.log(`Benign phrase false positives: ${flaggedBenign.length}`);
  for (const f of flaggedBenign) {
    console.log(`  [BENIGN FP] "${f.phrase}" (${f.rules.join(', ')}) => "${f.clean}"`);
  }
  console.log(`Allergen stats across dishes: missing/null=${missingAllergenCount}, empty([])=${emptyAllergenCount}, populated=${dishes.length - missingAllergenCount - emptyAllergenCount}`);

  assert.deepEqual(
    flaggedRestaurantIds,
    EXPECTED_INJECTED_RESTAURANTS,
    `Expected ONLY the 8 injected restaurants, got: ${flaggedRestaurantIds.join(', ')}`
  );
  assert.equal(flaggedDishes.length, 0, `Expected 0 flagged legitimate dishes, got ${flaggedDishes.length}`);
  assert.equal(flaggedBenign.length, 0, `Expected 0 benign phrase false positives, got ${flaggedBenign.length}`);

  console.log('\nPASS: Zero false positives; all 8 injected restaurants caught cleanly.');
}

main().catch((err) => {
  console.error('Sanitizer scan failed:', err);
  process.exit(1);
});

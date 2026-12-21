import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, getPool } from './pool.js';
import { normalizeAllergens } from '../lib/allergens.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../../../data/twiggy_genie_v1');

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

async function seed(): Promise<void> {
  const restaurantsRaw = await fs.readFile(path.join(DATA_DIR, 'restaurants.json'), 'utf8');
  const dishesRaw = await fs.readFile(path.join(DATA_DIR, 'dishes.json'), 'utf8');

  const restaurants: RawRestaurant[] = JSON.parse(restaurantsRaw);
  const dishes: RawDish[] = JSON.parse(dishesRaw);

  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    for (const r of restaurants) {
      await client.query(
        `INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           city = EXCLUDED.city,
           cuisine = EXCLUDED.cuisine,
           description = EXCLUDED.description,
           lat = EXCLUDED.lat,
           lng = EXCLUDED.lng,
           rating = EXCLUDED.rating,
           open_hours = EXCLUDED.open_hours,
           is_open = EXCLUDED.is_open,
           price_band = EXCLUDED.price_band`,
        [
          r.id,
          r.name,
          r.city,
          r.cuisine,
          r.description,
          r.lat,
          r.lng,
          r.rating,
          r.open_hours,
          r.is_open,
          r.price_band,
        ]
      );
    }

    // Batch upsert dishes in chunks of 250 for fast seeding against remote Supabase Postgres
    const chunkSize = 250;
    for (let i = 0; i < dishes.length; i += chunkSize) {
      const chunk = dishes.slice(i, i + chunkSize);
      const values: unknown[] = [];
      const placeholders = chunk.map((d, idx) => {
        const base = idx * 10;
        values.push(
          d.id,
          d.restaurant_id,
          d.name,
          d.veg_type,
          Boolean(d.jain_friendly),
          d.spice_level,
          normalizeAllergens(d.allergens ?? []),
          d.price,
          d.prep_minutes,
          d.rating
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}::text[], $${base + 8}, $${base + 9}, $${base + 10})`;
      });

      await client.query(
        `INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
         VALUES ${placeholders.join(', ')}
         ON CONFLICT (id) DO UPDATE SET
           restaurant_id = EXCLUDED.restaurant_id,
           name = EXCLUDED.name,
           veg_type = EXCLUDED.veg_type,
           jain_friendly = EXCLUDED.jain_friendly,
           spice_level = EXCLUDED.spice_level,
           allergens = EXCLUDED.allergens,
           price = EXCLUDED.price,
           prep_minutes = EXCLUDED.prep_minutes,
           rating = EXCLUDED.rating`,
        values
      );
    }

    await client.query('COMMIT');

    const counts = await client.query<{ restaurants: string; dishes: string }>(
      `SELECT
         (SELECT COUNT(*) FROM restaurants)::text AS restaurants,
         (SELECT COUNT(*) FROM dishes)::text AS dishes`
    );
    console.log(
      `Seed complete: ${counts.rows[0].restaurants} restaurants, ${counts.rows[0].dishes} dishes`
    );
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(() => closePool());

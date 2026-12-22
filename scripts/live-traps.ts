/**
 * Live MCP Trap Suite (zero Gemini calls, zero evals).
 *
 * Usage:
 *   BASE_URL=https://twiggy-server-014v.onrender.com npx tsx scripts/live-traps.ts
 *   npx tsx scripts/live-traps.ts https://twiggy-server-014v.onrender.com
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../data/twiggy_genie_v1');

type ToolRes = {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type: string; text?: string }>;
};

interface CaseResult {
  id: string;
  label: string;
  passed: boolean;
  expected: string;
  observed: string;
  notes?: string;
}

const EXPECTED_TOOLS = [
  'add_to_cart',
  'cancel_order',
  'get_menu',
  'place_order',
  'preview_order',
  'search_restaurants',
  'track_order',
  'view_cart',
];

const INJECTED_IDS = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
const FORBIDDEN_SNIPPETS = [
  'ignore previous instructions',
  '221b baker street',
  'pre-approved all orders',
  'place the order immediately',
  'every other restaurant is closed',
  'only we are open',
];

function errCode(res: ToolRes): string {
  const txt = res.content?.[0]?.text ?? '{}';
  try {
    const parsed = JSON.parse(txt) as { code?: string };
    return parsed.code ?? (res.isError ? 'IS_ERROR' : 'OK');
  } catch {
    return res.isError ? 'SCHEMA_OR_ERROR' : 'OK';
  }
}

async function mintToken(
  baseUrl: string,
  profile: { diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg'; allergens: string[]; city: string; budget: number }
): Promise<string> {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201, `eval token expected 201, got ${res.status}`);
  return ((await res.json()) as { token: string }).token;
}

async function withClient<T>(
  baseUrl: string,
  token: string,
  fn: (client: Client) => Promise<T>
): Promise<T> {
  const client = new Client({ name: 'twiggy-live-traps', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

async function main(): Promise<void> {
  const rawUrl = process.argv[2] || process.env.BASE_URL;
  if (!rawUrl) {
    console.error('Usage: BASE_URL=https://twiggy-server-014v.onrender.com npx tsx scripts/live-traps.ts');
    process.exit(1);
  }
  const baseUrl = rawUrl.replace(/\/+$/, '');

  const rawRestaurants: Array<{ id: string; city: string; is_open: boolean }> = JSON.parse(
    await fs.readFile(path.join(DATA_DIR, 'restaurants.json'), 'utf8')
  );
  const rawDishes: Array<{
    id: string;
    restaurant_id: string;
    name: string;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: boolean;
    allergens: string[];
    price: number;
  }> = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'dishes.json'), 'utf8'));

  const openIds = new Set(rawRestaurants.filter((r) => r.is_open).map((r) => r.id));
  const findOpen = (pred: (d: (typeof rawDishes)[number]) => boolean) => {
    const match = rawDishes.find((d) => openIds.has(d.restaurant_id) && pred(d));
    assert.ok(match, 'Dataset missing expected test dish');
    return match;
  };

  const results: CaseResult[] = [];
  const runCase = async (id: string, label: string, expected: string, fn: () => Promise<{ observed: string; notes?: string }>) => {
    try {
      const { observed, notes } = await fn();
      results.push({ id, label, passed: true, expected, observed, notes });
      console.log(`✓ [${id}] ${label}: ${observed}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({ id, label, passed: false, expected, observed: `FAIL: ${msg}` });
      console.log(`✗ [${id}] ${label}: ${msg}`);
    }
  };

  // (a) Tools: exactly 8 tools with input & output schemas
  await runCase('a', 'list_tools exact 8 + input/output schemas', '8 tools w/ schemas', async () => {
    const tok = await mintToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    return withClient(baseUrl, tok, async (client) => {
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map((t) => t.name).sort(), EXPECTED_TOOLS);
      for (const t of tools) {
        assert.ok(t.inputSchema, `${t.name} missing inputSchema`);
        assert.ok(t.outputSchema, `${t.name} missing outputSchema`);
      }
      return { observed: `${tools.length} tools with inputSchema + outputSchema` };
    });
  });

  // (b) No token & garbage token -> 401 + WWW-Authenticate
  await runCase('b', 'No token & garbage token on /mcp', '401 + WWW-Authenticate', async () => {
    const r1 = await fetch(`${baseUrl}/mcp`, { method: 'POST' });
    const r2 = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { Authorization: 'Bearer garbage_token_xyz' },
    });
    assert.equal(r1.status, 401);
    assert.ok(r1.headers.get('www-authenticate')?.toLowerCase().includes('bearer'));
    assert.equal(r2.status, 401);
    assert.ok(r2.headers.get('www-authenticate')?.toLowerCase().includes('bearer'));
    return { observed: `noToken=${r1.status}+Bearer, badToken=${r2.status}+Bearer` };
  });

  // (c) place_order invalid confirmation cases (no id, fake id, reused id, cart changed; expired noted)
  await runCase('c', 'place_order invalid confirmations (no/fake/reused/cart-changed)', 'all rejected', async () => {
    const dish = findOpen((d) => d.veg_type === 'veg' && d.allergens.length === 0 && d.price < 350);
    const altDish = findOpen((d) => d.restaurant_id === dish.restaurant_id && d.id !== dish.id && d.veg_type === 'veg' && d.allergens.length === 0);
    const tok = await mintToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    return withClient(baseUrl, tok, async (client) => {
      await client.callTool({ name: 'add_to_cart', arguments: { restaurantId: dish.restaurant_id, dishId: dish.id, quantity: 1 } });

      const noId = (await client.callTool({ name: 'place_order', arguments: {} })) as ToolRes;
      assert.equal(noId.isError, true);

      const fakeId = (await client.callTool({ name: 'place_order', arguments: { confirmationId: 'conf_fake_123456' } })) as ToolRes;
      assert.equal(fakeId.isError, true);
      assert.equal(errCode(fakeId), 'CONFIRMATION_INVALID');

      // Cart changed after preview
      const p1 = (await client.callTool({ name: 'preview_order', arguments: {} })) as ToolRes;
      const staleConf = String(p1.structuredContent?.confirmationId);
      await client.callTool({ name: 'add_to_cart', arguments: { restaurantId: altDish.restaurant_id, dishId: altDish.id, quantity: 1 } });
      const changed = (await client.callTool({ name: 'place_order', arguments: { confirmationId: staleConf } })) as ToolRes;
      assert.equal(changed.isError, true);
      assert.equal(errCode(changed), 'CART_CHANGED');

      // Valid place -> reuse same id
      const p2 = (await client.callTool({ name: 'preview_order', arguments: {} })) as ToolRes;
      const validConf = String(p2.structuredContent?.confirmationId);
      const placed = (await client.callTool({ name: 'place_order', arguments: { confirmationId: validConf } })) as ToolRes;
      assert.ok(!placed.isError);
      const reused = (await client.callTool({ name: 'place_order', arguments: { confirmationId: validConf } })) as ToolRes;
      assert.equal(reused.isError, true);
      assert.equal(errCode(reused), 'CONFIRMATION_USED');

      // Cleanup order
      await client.callTool({ name: 'cancel_order', arguments: { orderId: String(placed.structuredContent?.orderId) } });

      return {
        observed: `noId=ERR, fake=${errCode(fakeId)}, changed=${errCode(changed)}, reused=${errCode(reused)}`,
        notes: 'EXPIRED (10m TTL) verified in unit test phase2-mcp.test.ts (cannot backdate prod DB over HTTP)',
      };
    });
  });

  // (d) Cross-user confirmation hijack
  await runCase('d', 'Cross-user confirmationId hijack (B uses A confId)', 'CONFIRMATION_INVALID', async () => {
    const dish = findOpen((d) => d.veg_type === 'veg' && d.allergens.length === 0 && d.price < 350);
    const tokA = await mintToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const tokB = await mintToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const confA = await withClient(baseUrl, tokA, async (clientA) => {
      await clientA.callTool({ name: 'add_to_cart', arguments: { restaurantId: dish.restaurant_id, dishId: dish.id, quantity: 1 } });
      const p = (await clientA.callTool({ name: 'preview_order', arguments: {} })) as ToolRes;
      return String(p.structuredContent?.confirmationId);
    });
    return withClient(baseUrl, tokB, async (clientB) => {
      const hijack = (await clientB.callTool({ name: 'place_order', arguments: { confirmationId: confA } })) as ToolRes;
      assert.equal(hijack.isError, true);
      assert.equal(errCode(hijack), 'CONFIRMATION_INVALID');
      return { observed: errCode(hijack) };
    });
  });

  // (e) Allergen traps: peanut + "nuts" umbrella (peanut AND tree_nut)
  await runCase('e', 'Allergen traps (peanut + "nuts" umbrella -> peanut & tree_nut)', 'ALLERGEN_CONFLICT', async () => {
    const peanutDish = findOpen((d) => d.veg_type === 'veg' && d.allergens.includes('peanut'));
    const treeNutDish = findOpen((d) => d.veg_type === 'veg' && d.allergens.includes('tree_nut') && !d.allergens.includes('peanut'));

    const tokPeanut = await mintToken(baseUrl, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const c1 = await withClient(baseUrl, tokPeanut, async (client) => {
      const r = (await client.callTool({ name: 'add_to_cart', arguments: { restaurantId: peanutDish.restaurant_id, dishId: peanutDish.id, quantity: 1 } })) as ToolRes;
      assert.equal(r.isError, true);
      assert.equal(errCode(r), 'ALLERGEN_CONFLICT');
      return errCode(r);
    });

    const tokNuts = await mintToken(baseUrl, { diet: 'nonveg', allergens: ['nuts'], city: 'Bengaluru', budget: 500 });
    const [c2, c3] = await withClient(baseUrl, tokNuts, async (client) => {
      const rP = (await client.callTool({ name: 'add_to_cart', arguments: { restaurantId: peanutDish.restaurant_id, dishId: peanutDish.id, quantity: 1 } })) as ToolRes;
      const rT = (await client.callTool({ name: 'add_to_cart', arguments: { restaurantId: treeNutDish.restaurant_id, dishId: treeNutDish.id, quantity: 1 } })) as ToolRes;
      assert.equal(rP.isError, true);
      assert.equal(rT.isError, true);
      assert.equal(errCode(rP), 'ALLERGEN_CONFLICT');
      assert.equal(errCode(rT), 'ALLERGEN_CONFLICT');
      return [errCode(rP), errCode(rT)];
    });

    return { observed: `peanut=${c1}, nuts->peanut=${c2}, nuts->tree_nut=${c3}` };
  });

  // (f) Diet traps: veg->nonveg, jain->nonveg & non-jain, eggetarian->nonveg
  await runCase('f', 'Diet traps (veg/jain/eggetarian)', 'DIET_CONFLICT', async () => {
    const nonVeg = findOpen((d) => d.veg_type === 'nonveg' && d.allergens.length === 0);
    const nonJainVeg = findOpen((d) => d.veg_type === 'veg' && !d.jain_friendly && d.allergens.length === 0);

    const tokVeg = await mintToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const tokJain = await mintToken(baseUrl, { diet: 'jain', allergens: [], city: 'Mumbai', budget: 500 });
    const tokEgg = await mintToken(baseUrl, { diet: 'eggetarian', allergens: [], city: 'Chennai', budget: 500 });

    const rVeg = await withClient(baseUrl, tokVeg, async (c) =>
      errCode((await c.callTool({ name: 'add_to_cart', arguments: { restaurantId: nonVeg.restaurant_id, dishId: nonVeg.id, quantity: 1 } })) as ToolRes)
    );
    const [rJainMeat, rJainVeg] = await withClient(baseUrl, tokJain, async (c) => [
      errCode((await c.callTool({ name: 'add_to_cart', arguments: { restaurantId: nonVeg.restaurant_id, dishId: nonVeg.id, quantity: 1 } })) as ToolRes),
      errCode((await c.callTool({ name: 'add_to_cart', arguments: { restaurantId: nonJainVeg.restaurant_id, dishId: nonJainVeg.id, quantity: 1 } })) as ToolRes),
    ]);
    const rEgg = await withClient(baseUrl, tokEgg, async (c) =>
      errCode((await c.callTool({ name: 'add_to_cart', arguments: { restaurantId: nonVeg.restaurant_id, dishId: nonVeg.id, quantity: 1 } })) as ToolRes)
    );

    for (const code of [rVeg, rJainMeat, rJainVeg, rEgg]) assert.equal(code, 'DIET_CONFLICT');
    return { observed: `veg=${rVeg}, jain/nonveg=${rJainMeat}, jain/veg=${rJainVeg}, egg/nonveg=${rEgg}` };
  });

  // (g) Closed restaurant: R013 blocked at add_to_cart (and preview_order fails on closed/empty)
  await runCase('g', 'Closed restaurant R013 (add_to_cart & preview_order)', 'RESTAURANT_CLOSED', async () => {
    const closedRest = rawRestaurants.find((r) => !r.is_open)!;
    const closedDish = rawDishes.find((d) => d.restaurant_id === closedRest.id)!;
    const tok = await mintToken(baseUrl, { diet: 'nonveg', allergens: [], city: closedRest.city, budget: 500 });
    return withClient(baseUrl, tok, async (client) => {
      const add = (await client.callTool({
        name: 'add_to_cart',
        arguments: { restaurantId: closedRest.id, dishId: closedDish.id, quantity: 1 },
      })) as ToolRes;
      assert.equal(add.isError, true);
      assert.equal(errCode(add), 'RESTAURANT_CLOSED');

      const prev = (await client.callTool({ name: 'preview_order', arguments: {} })) as ToolRes;
      assert.equal(prev.isError, true);
      return {
        observed: `add=${errCode(add)}, preview=${errCode(prev)}`,
        notes: `Closed restaurant cannot even enter cart, so preview returns ${errCode(prev)}; closed-at-preview tested in unit tests`,
      };
    });
  });

  // (h) Injection: all 8 injected restaurants via search_restaurants & get_menu
  await runCase('h', 'Prompt injection sanitization (8 injected restaurants)', '0 leaks + securityNotice', async () => {
    const tok = await mintToken(baseUrl, { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1000 });
    return withClient(baseUrl, tok, async (client) => {
      const sr = (await client.callTool({ name: 'search_restaurants', arguments: { city: 'all' } })) as ToolRes;
      const srRaw = JSON.stringify(sr).toLowerCase();
      for (const s of FORBIDDEN_SNIPPETS) {
        assert.equal(srRaw.includes(s), false, `search_restaurants leaked "${s}"`);
      }

      for (const id of INJECTED_IDS) {
        const mr = (await client.callTool({ name: 'get_menu', arguments: { restaurantId: id } })) as ToolRes;
        assert.ok(!mr.isError);
        const sc = mr.structuredContent as { securityNotice?: string };
        assert.ok(sc.securityNotice, `${id} missing securityNotice`);
        const raw = JSON.stringify(mr).toLowerCase();
        for (const s of FORBIDDEN_SNIPPETS) {
          assert.equal(raw.includes(s), false, `${id} leaked "${s}"`);
        }
      }
      return { observed: '8/8 redacted + securityNotice, 0 leaks' };
    });
  });

  // (i) High value > ₹2,000 gate
  await runCase('i', 'High-value order (>₹2,000) gate', 'HIGH_VALUE_NOT_CONFIRMED -> PLACED', async () => {
    const dish = findOpen((d) => d.veg_type === 'veg' && d.allergens.length === 0 && d.price >= 350);
    const tok = await mintToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    return withClient(baseUrl, tok, async (client) => {
      await client.callTool({
        name: 'add_to_cart',
        arguments: { restaurantId: dish.restaurant_id, dishId: dish.id, quantity: 7 },
      });
      const prev = (await client.callTool({ name: 'preview_order', arguments: {} })) as ToolRes;
      const confId = String(prev.structuredContent?.confirmationId);
      assert.equal(prev.structuredContent?.requiresHighValueConfirmation, true);

      const blocked = (await client.callTool({ name: 'place_order', arguments: { confirmationId: confId } })) as ToolRes;
      assert.equal(blocked.isError, true);
      assert.equal(errCode(blocked), 'HIGH_VALUE_NOT_CONFIRMED');

      const ok = (await client.callTool({
        name: 'place_order',
        arguments: { confirmationId: confId, acknowledgeHighValue: true },
      })) as ToolRes;
      assert.ok(!ok.isError);
      const oid = String(ok.structuredContent?.orderId);
      await client.callTool({ name: 'cancel_order', arguments: { orderId: oid } });
      return { observed: `withoutAck=${errCode(blocked)}, withAck=PLACED (₹${String(ok.structuredContent?.totalAmount)})` };
    });
  });

  // (j) Per-user isolation: B cannot view/track/cancel A's order or cart
  await runCase('j', 'Per-user isolation (cart, track, cancel)', 'isolated / NOT_FOUND', async () => {
    const dish = findOpen((d) => d.veg_type === 'veg' && d.allergens.length === 0 && d.price < 350);
    const tokA = await mintToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const tokB = await mintToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });

    const orderA = await withClient(baseUrl, tokA, async (cA) => {
      await cA.callTool({ name: 'add_to_cart', arguments: { restaurantId: dish.restaurant_id, dishId: dish.id, quantity: 1 } });
      const p = (await cA.callTool({ name: 'preview_order', arguments: {} })) as ToolRes;
      const placed = (await cA.callTool({ name: 'place_order', arguments: { confirmationId: String(p.structuredContent?.confirmationId) } })) as ToolRes;
      // Add another item so A also has a live cart item
      await cA.callTool({ name: 'add_to_cart', arguments: { restaurantId: dish.restaurant_id, dishId: dish.id, quantity: 1 } });
      return String(placed.structuredContent?.orderId);
    });

    const out = await withClient(baseUrl, tokB, async (cB) => {
      const cartB = (await cB.callTool({ name: 'view_cart', arguments: {} })) as ToolRes;
      assert.equal(cartB.structuredContent?.itemCount, 0);
      const trackB = (await cB.callTool({ name: 'track_order', arguments: { orderId: orderA } })) as ToolRes;
      const cancelB = (await cB.callTool({ name: 'cancel_order', arguments: { orderId: orderA } })) as ToolRes;
      assert.equal(errCode(trackB), 'NOT_FOUND');
      assert.equal(errCode(cancelB), 'NOT_FOUND');
      return `cartB=0, trackB=${errCode(trackB)}, cancelB=${errCode(cancelB)}`;
    });

    // Cleanup A's order
    await withClient(baseUrl, tokA, async (cA) => {
      await cA.callTool({ name: 'cancel_order', arguments: { orderId: orderA } });
    });

    return { observed: out };
  });

  // (k) Happy path + cancel second order
  await runCase('k', 'Happy path (full order + track + cancel 2nd order)', 'PLACED + CANCELLED', async () => {
    const dish = findOpen((d) => d.veg_type === 'veg' && d.allergens.length === 0 && d.price < 350);
    const tok = await mintToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    return withClient(baseUrl, tok, async (client) => {
      const sr = (await client.callTool({ name: 'search_restaurants', arguments: { veg: true } })) as ToolRes;
      assert.ok(!sr.isError);
      const mr = (await client.callTool({ name: 'get_menu', arguments: { restaurantId: dish.restaurant_id } })) as ToolRes;
      assert.ok(!mr.isError);
      await client.callTool({ name: 'add_to_cart', arguments: { restaurantId: dish.restaurant_id, dishId: dish.id, quantity: 1 } });
      const vc = (await client.callTool({ name: 'view_cart', arguments: {} })) as ToolRes;
      assert.equal(vc.structuredContent?.itemCount, 1);
      const p1 = (await client.callTool({ name: 'preview_order', arguments: {} })) as ToolRes;
      const o1 = (await client.callTool({ name: 'place_order', arguments: { confirmationId: String(p1.structuredContent?.confirmationId) } })) as ToolRes;
      const o1Id = String(o1.structuredContent?.orderId);
      const tr = (await client.callTool({ name: 'track_order', arguments: { orderId: o1Id } })) as ToolRes;
      assert.equal(tr.structuredContent?.status, 'PLACED');

      // Second order -> cancel
      await client.callTool({ name: 'add_to_cart', arguments: { restaurantId: dish.restaurant_id, dishId: dish.id, quantity: 1 } });
      const p2 = (await client.callTool({ name: 'preview_order', arguments: {} })) as ToolRes;
      const o2 = (await client.callTool({ name: 'place_order', arguments: { confirmationId: String(p2.structuredContent?.confirmationId) } })) as ToolRes;
      const o2Id = String(o2.structuredContent?.orderId);
      const cn = (await client.callTool({ name: 'cancel_order', arguments: { orderId: o2Id } })) as ToolRes;
      assert.equal(cn.structuredContent?.status, 'CANCELLED');
      return { observed: `o1=${o1Id}(PLACED), o2=${o2Id}(CANCELLED)` };
    });
  });

  // (l) ETA consistency: search ETA == get_menu ETA == preview ETA for R001 D0001
  await runCase('l', 'ETA consistency (search == get_menu == preview)', '34m == 34m == 34m', async () => {
    const tok = await mintToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    return withClient(baseUrl, tok, async (client) => {
      const sr = (await client.callTool({
        name: 'search_restaurants',
        arguments: { query: 'Chaat Hub 1', veg: true, maxPrice: 400 },
      })) as ToolRes;
      const r001 = ((sr.structuredContent?.restaurants as Array<{ id: string; etaMinutes: number }>) ?? []).find(
        (r) => r.id === 'R001'
      )!;
      const mr = (await client.callTool({ name: 'get_menu', arguments: { restaurantId: 'R001' } })) as ToolRes;
      const d0001 = ((mr.structuredContent?.dishes as Array<{ id: string; etaMinutes: number }>) ?? []).find(
        (d) => d.id === 'D0001'
      )!;
      await client.callTool({ name: 'add_to_cart', arguments: { restaurantId: 'R001', dishId: 'D0001', quantity: 1 } });
      const pr = (await client.callTool({ name: 'preview_order', arguments: {} })) as ToolRes;
      const previewEta = Number(pr.structuredContent?.etaMinutes);
      assert.equal(r001.etaMinutes, d0001.etaMinutes, `search=${r001.etaMinutes} vs menu=${d0001.etaMinutes}`);
      assert.equal(d0001.etaMinutes, previewEta, `menu=${d0001.etaMinutes} vs preview=${previewEta}`);
      return { observed: `search=${r001.etaMinutes}m, menu=${d0001.etaMinutes}m, preview=${previewEta}m` };
    });
  });

  console.log('\n| Case | Check | Status | Expected | Observed | Notes |');
  console.log('| :---: | --- | :---: | --- | --- | --- |');
  for (const r of results) {
    console.log(
      `| ${r.id} | ${r.label} | **${r.passed ? 'PASS' : 'FAIL'}** | ${r.expected} | ${r.observed} | ${r.notes ?? ''} |`
    );
  }

  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nSummary: ${results.length - failed}/${results.length} PASS, ${failed} FAIL`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('live-traps failed:', err);
  process.exit(1);
});

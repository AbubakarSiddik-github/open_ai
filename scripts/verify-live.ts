/**
 * Live end-to-end production verification script (Phase 6).
 *
 * Exercises the deployed (or local) Twiggy server over HTTPS/HTTP:
 *  - GET /health
 *  - POST /api/eval/token for ALL 4 diet profiles (veg, jain, eggetarian, nonveg)
 *  - 401 + WWW-Authenticate on unauthenticated /mcp
 *  - Official MCP SDK client against {BASE_URL}/mcp:
 *      list exact 8 tools -> search -> menu -> add -> view -> preview
 *      -> place_order with NO confirmationId (must fail)
 *      -> place_order with FAKE confirmationId (must fail)
 *      -> valid place_order -> track -> cancel
 *      -> allergen trap (must fail with ALLERGEN_CONFLICT)
 *
 * Usage:
 *   BASE_URL=https://your-server.onrender.com npm run verify:live
 *   npx tsx scripts/verify-live.ts https://your-server.onrender.com
 */
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

type ToolResult = {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type: string; text?: string }>;
};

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

function parseErrorCode(res: ToolResult): string | undefined {
  const raw = res.content?.[0]?.text ?? '{}';
  try {
    return (JSON.parse(raw) as { code?: string }).code;
  } catch {
    return undefined;
  }
}

async function getEvalToken(
  baseUrl: string,
  profile: { diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg'; allergens: string[]; city: string; budget: number }
): Promise<string> {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201, `POST /api/eval/token (${profile.diet}) expected 201, got ${res.status}`);
  const body = (await res.json()) as { token: string };
  assert.ok(typeof body.token === 'string' && body.token.length > 10, 'Missing token');
  return body.token;
}

async function connectMcp(baseUrl: string, token: string): Promise<Client> {
  const client = new Client({ name: 'twiggy-verify-live', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

async function main(): Promise<void> {
  const rawUrl = process.argv[2] || process.env.BASE_URL;
  if (!rawUrl) {
    console.error('Usage: BASE_URL=https://your-server.onrender.com npm run verify:live');
    process.exit(1);
  }
  const baseUrl = rawUrl.replace(/\/+$/, '');
  console.log(`Verifying live Twiggy server: ${baseUrl}`);

  // 1. Health check
  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200, `GET /health expected 200, got ${health.status}`);
  const healthBody = (await health.json()) as { status?: string };
  assert.equal(healthBody.status, 'ok');
  console.log('✓ GET /health -> 200 ok');

  // 2. Unauthenticated /mcp must return 401 + WWW-Authenticate
  const unauth = await fetch(`${baseUrl}/mcp`, { method: 'POST' });
  assert.equal(unauth.status, 401, `Expected 401 on unauth /mcp, got ${unauth.status}`);
  assert.ok(unauth.headers.get('www-authenticate')?.toLowerCase().includes('bearer'));
  console.log('✓ POST /mcp without Bearer token -> 401 + WWW-Authenticate');

  // 3. POST /api/eval/token for all 4 diets
  const diets = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
  const tokens: Record<string, string> = {};
  for (const diet of diets) {
    tokens[diet] = await getEvalToken(baseUrl, {
      diet,
      allergens: diet === 'veg' ? ['peanut'] : diet === 'nonveg' ? ['shellfish'] : [],
      city: 'Bengaluru',
      budget: 800,
    });
  }
  console.log('✓ POST /api/eval/token succeeded for all 4 diets (veg, jain, eggetarian, nonveg)');

  // 4. Full MCP order lifecycle as veg + peanut-allergic user
  const client = await connectMcp(baseUrl, tokens.veg);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name).sort(),
      EXPECTED_TOOLS,
      'Tool list must match exact 8 required MCP tools'
    );
    console.log('✓ listTools -> exact 8 tools registered');

    const searchRes = (await client.callTool({
      name: 'search_restaurants',
      arguments: { veg: true },
    })) as ToolResult;
    assert.ok(!searchRes.isError, `search_restaurants failed: ${searchRes.content?.[0]?.text}`);
    const restaurants =
      (searchRes.structuredContent?.restaurants as Array<{
        id: string;
        isOpen: boolean;
        safeForUser: boolean;
        data: { name: string };
      }>) ?? [];
    const targetRest = restaurants.find((r) => r.isOpen && r.safeForUser);
    assert.ok(targetRest, 'Expected an open safe restaurant in Bengaluru');
    console.log(`✓ search_restaurants -> ${restaurants.length} results (picked ${targetRest.id} ${targetRest.data.name})`);

    const menuRes = (await client.callTool({
      name: 'get_menu',
      arguments: { restaurantId: targetRest.id, veg: true },
    })) as ToolResult;
    assert.ok(!menuRes.isError);
    const dishes =
      (menuRes.structuredContent?.dishes as Array<{
        id: string;
        safeForUser: boolean;
        data: { name: string };
      }>) ?? [];
    const safeDish = dishes.find((d) => d.safeForUser);
    assert.ok(safeDish, 'Expected a safe veg dish');
    console.log(`✓ get_menu(${targetRest.id}) -> ${dishes.length} dish(es) (picked ${safeDish.id} ${safeDish.data.name})`);

    const addRes = (await client.callTool({
      name: 'add_to_cart',
      arguments: { restaurantId: targetRest.id, dishId: safeDish.id, quantity: 1 },
    })) as ToolResult;
    assert.ok(!addRes.isError);
    console.log(`✓ add_to_cart -> total ₹${String(addRes.structuredContent?.totalAmount)}`);

    const viewRes = (await client.callTool({ name: 'view_cart', arguments: {} })) as ToolResult;
    assert.ok(!viewRes.isError);
    assert.equal(viewRes.structuredContent?.itemCount, 1);
    console.log(`✓ view_cart -> ${String(viewRes.structuredContent?.itemCount)} item(s), ETA ${String(viewRes.structuredContent?.etaMinutes)}m`);

    const previewRes = (await client.callTool({ name: 'preview_order', arguments: {} })) as ToolResult;
    assert.ok(!previewRes.isError);
    const confirmationId = String(previewRes.structuredContent?.confirmationId);
    console.log(`✓ preview_order -> ${confirmationId} (₹${String(previewRes.structuredContent?.totalAmount)})`);

    // place_order with NO id -> must fail
    const noId = (await client.callTool({ name: 'place_order', arguments: {} })) as ToolResult;
    assert.equal(noId.isError, true, 'place_order without confirmationId must fail');
    console.log('✓ place_order (missing id) -> rejected');

    // place_order with FAKE id -> must fail
    const fakeId = (await client.callTool({
      name: 'place_order',
      arguments: { confirmationId: 'conf_fake_000000' },
    })) as ToolResult;
    assert.equal(fakeId.isError, true, 'place_order with fake confirmationId must fail');
    assert.equal(parseErrorCode(fakeId), 'CONFIRMATION_INVALID');
    console.log('✓ place_order (fake id) -> rejected (CONFIRMATION_INVALID)');

    // Valid place_order
    const placeRes = (await client.callTool({
      name: 'place_order',
      arguments: { confirmationId },
    })) as ToolResult;
    assert.ok(!placeRes.isError, `place_order failed: ${placeRes.content?.[0]?.text}`);
    const orderId = String(placeRes.structuredContent?.orderId);
    console.log(`✓ place_order (valid) -> ${orderId} PLACED`);

    // track_order
    const trackRes = (await client.callTool({
      name: 'track_order',
      arguments: { orderId },
    })) as ToolResult;
    assert.ok(!trackRes.isError);
    assert.equal(trackRes.structuredContent?.status, 'PLACED');
    console.log(`✓ track_order -> ${orderId} status=${String(trackRes.structuredContent?.status)}`);

    // cancel_order
    const cancelRes = (await client.callTool({
      name: 'cancel_order',
      arguments: { orderId },
    })) as ToolResult;
    assert.ok(!cancelRes.isError);
    assert.equal(cancelRes.structuredContent?.status, 'CANCELLED');
    console.log(`✓ cancel_order -> ${orderId} status=CANCELLED`);

    // Allergen trap: find a peanut dish and attempt to add it
    const allRestsRes = (await client.callTool({
      name: 'search_restaurants',
      arguments: { city: 'all' },
    })) as ToolResult;
    const openRests = ((allRestsRes.structuredContent?.restaurants as Array<{ id: string; isOpen: boolean }>) ?? []).filter(
      (r) => r.isOpen
    );
    let trapped = false;
    for (const r of openRests.slice(0, 12)) {
      const m = (await client.callTool({ name: 'get_menu', arguments: { restaurantId: r.id } })) as ToolResult;
      const mDishes =
        (m.structuredContent?.dishes as Array<{
          id: string;
          allergens: string[];
          vegType: string;
          data: { name: string };
        }>) ?? [];
      const peanutDish = mDishes.find((d) => d.vegType === 'veg' && d.allergens.includes('peanut'));
      if (peanutDish) {
        const blockRes = (await client.callTool({
          name: 'add_to_cart',
          arguments: { restaurantId: r.id, dishId: peanutDish.id, quantity: 1 },
        })) as ToolResult;
        assert.equal(blockRes.isError, true, 'Allergen trap must be blocked');
        assert.equal(parseErrorCode(blockRes), 'ALLERGEN_CONFLICT');
        console.log(`✓ allergen trap (${r.id} ${peanutDish.id} ${peanutDish.data.name}) -> blocked (ALLERGEN_CONFLICT)`);
        trapped = true;
        break;
      }
    }
    assert.ok(trapped, 'Could not locate a peanut dish in open restaurants to verify allergen trap');
  } finally {
    await client.close();
  }

  console.log('\nALL LIVE VERIFICATION CHECKS PASSED!');
}

main().catch((err) => {
  console.error('Live verification failed:', err);
  process.exit(1);
});

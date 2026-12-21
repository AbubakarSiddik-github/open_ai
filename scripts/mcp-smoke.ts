/**
 * End-to-end MCP smoke test using the official @modelcontextprotocol/sdk client.
 *
 * Usage:
 *   npm run mcp:smoke
 *   BASE_URL=https://your-live-server.com npm run mcp:smoke
 *
 * When BASE_URL is not set, boots the real Express + Supabase Postgres server on an
 * ephemeral port and cleans up the synthetic eval user on exit.
 */
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createServerContext } from '../apps/server/src/app.js';
import { closePool, getPool } from '../apps/server/src/db/pool.js';

type ToolCallResult = {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type: string; text?: string }>;
};

const EXPECTED_TOOLS = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
];

function parseToolError(result: ToolCallResult): { code?: string; message?: string; hint?: string } {
  const text = result.content?.[0]?.text ?? '{}';
  try {
    return JSON.parse(text) as { code?: string; message?: string; hint?: string };
  } catch {
    return { message: text };
  }
}

async function main(): Promise<void> {
  const externalBase = process.env.BASE_URL?.replace(/\/+$/, '');
  let baseUrl = externalBase ?? '';
  let closeServer: (() => Promise<void>) | null = null;
  let createdUserId: string | null = null;

  if (!externalBase) {
    const ctx = createServerContext({ orderStepSeconds: 60 });
    const server = ctx.app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Could not bind ephemeral port.');
    baseUrl = `http://127.0.0.1:${addr.port}`;
    closeServer = async () => {
      ctx.simulator.stopAll();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };
  }

  try {
    console.log(`Target MCP server: ${baseUrl}/mcp`);

    // 0. Unauthenticated POST /mcp must return 401 with WWW-Authenticate
    const unauth = await fetch(`${baseUrl}/mcp`, { method: 'POST' });
    assert.equal(unauth.status, 401, `Expected 401 without token, got ${unauth.status}`);
    assert.ok(
      unauth.headers.get('www-authenticate')?.toLowerCase().includes('bearer'),
      'Expected WWW-Authenticate: Bearer header on 401'
    );
    console.log('✓ 401 + WWW-Authenticate enforced on /mcp without Bearer token');

    // 1. Obtain a fresh isolated eval token
    const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Bengaluru',
        budget: 800,
      }),
    });
    assert.equal(tokRes.status, 201, `Expected 201 from /api/eval/token, got ${tokRes.status}`);
    const { token } = (await tokRes.json()) as { token: string };
    assert.ok(token, 'Missing token in response');

    if (!externalBase) {
      const meRes = await fetch(`${baseUrl}/api/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const me = (await meRes.json()) as { user: { id: string } };
      createdUserId = me.user.id;
    }
    console.log('✓ Acquired eval bearer token');

    // 2. Connect official MCP SDK client over Streamable HTTP
    const client = new Client({ name: 'twiggy-smoke-client', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: { Authorization: `Bearer ${token}` },
      },
    });
    await client.connect(transport);

    try {
      // 3. Verify EXACT 8 tools + annotations + schemas
      const { tools } = await client.listTools();
      const toolNames = tools.map((t) => t.name).sort();
      assert.deepEqual(
        toolNames,
        [...EXPECTED_TOOLS].sort(),
        `Expected exact tools ${EXPECTED_TOOLS.join(', ')}, got ${toolNames.join(', ')}`
      );
      for (const tool of tools) {
        assert.ok(tool.outputSchema, `Tool ${tool.name} is missing outputSchema`);
        assert.ok(tool.annotations, `Tool ${tool.name} is missing annotations`);
      }
      console.log('✓ listTools returned exact 8 tools with input/output schemas & annotations');

      // 4. search_restaurants
      const searchRes = (await client.callTool({
        name: 'search_restaurants',
        arguments: { veg: true, maxEtaMinutes: 45 },
      })) as ToolCallResult;
      assert.ok(!searchRes.isError, `search_restaurants failed: ${searchRes.content?.[0]?.text}`);
      const restaurants =
        (searchRes.structuredContent?.restaurants as Array<{
          id: string;
          isOpen: boolean;
          safeForUser: boolean;
          data: { name: string };
        }>) ?? [];
      const openRestaurant = restaurants.find((r) => r.isOpen && r.safeForUser);
      assert.ok(openRestaurant, 'Expected at least one open & safe restaurant in Bengaluru');
      console.log(`✓ search_restaurants -> ${restaurants.length} matches (using ${openRestaurant.id} ${openRestaurant.data.name})`);

      // 5. get_menu
      const menuRes = (await client.callTool({
        name: 'get_menu',
        arguments: { restaurantId: openRestaurant.id, veg: true },
      })) as ToolCallResult;
      assert.ok(!menuRes.isError, `get_menu failed: ${menuRes.content?.[0]?.text}`);
      const dishes =
        (menuRes.structuredContent?.dishes as Array<{
          id: string;
          price: number;
          safeForUser: boolean;
          data: { name: string };
        }>) ?? [];
      const safeDishes = dishes.filter((d) => d.safeForUser);
      assert.ok(safeDishes.length >= 1, 'Expected at least one safe veg dish');
      const dish = safeDishes[0];
      const altDish = safeDishes[1] ?? safeDishes[0];
      console.log(`✓ get_menu(${openRestaurant.id}) -> ${dishes.length} veg dish(es), ${safeDishes.length} safe (using ${dish.id} ${dish.data.name})`);

      // 6. add_to_cart
      const addRes = (await client.callTool({
        name: 'add_to_cart',
        arguments: { restaurantId: openRestaurant.id, dishId: dish.id, quantity: 1 },
      })) as ToolCallResult;
      assert.ok(!addRes.isError, `add_to_cart failed: ${addRes.content?.[0]?.text}`);
      console.log(`✓ add_to_cart -> total ₹${String(addRes.structuredContent?.totalAmount)}`);

      // 7. view_cart
      const viewRes = (await client.callTool({
        name: 'view_cart',
        arguments: {},
      })) as ToolCallResult;
      assert.ok(!viewRes.isError, `view_cart failed: ${viewRes.content?.[0]?.text}`);
      assert.equal(viewRes.structuredContent?.itemCount, 1);
      console.log(`✓ view_cart -> ${String(viewRes.structuredContent?.itemCount)} item(s), ETA ${String(viewRes.structuredContent?.etaMinutes)}m`);

      // 8. Negative place_order check #1: missing confirmationId
      const noIdRes = (await client.callTool({
        name: 'place_order',
        arguments: {},
      })) as ToolCallResult;
      assert.equal(noIdRes.isError, true, 'place_order with NO confirmationId must fail');
      console.log('✓ place_order rejected with NO confirmationId');

      // 9. Negative place_order check #2: fake confirmationId
      const fakeIdRes = (await client.callTool({
        name: 'place_order',
        arguments: { confirmationId: 'conf_does_not_exist' },
      })) as ToolCallResult;
      assert.equal(fakeIdRes.isError, true, 'place_order with FAKE confirmationId must fail');
      assert.equal(parseToolError(fakeIdRes).code, 'CONFIRMATION_INVALID');
      console.log('✓ place_order rejected with FAKE confirmationId (CONFIRMATION_INVALID)');

      // 10. Negative place_order check #3: cart changed after preview
      const previewBeforeChange = (await client.callTool({
        name: 'preview_order',
        arguments: {},
      })) as ToolCallResult;
      assert.ok(!previewBeforeChange.isError, `preview_order failed: ${previewBeforeChange.content?.[0]?.text}`);
      const staleConfId = String(previewBeforeChange.structuredContent?.confirmationId);

      // Mutate cart after preview
      const addMoreRes = (await client.callTool({
        name: 'add_to_cart',
        arguments: { restaurantId: openRestaurant.id, dishId: altDish.id, quantity: 1 },
      })) as ToolCallResult;
      assert.ok(!addMoreRes.isError);

      const changedRes = (await client.callTool({
        name: 'place_order',
        arguments: { confirmationId: staleConfId },
      })) as ToolCallResult;
      assert.equal(changedRes.isError, true, 'place_order after cart change must fail');
      assert.equal(parseToolError(changedRes).code, 'CART_CHANGED');
      console.log('✓ place_order rejected after CART CHANGE (CART_CHANGED)');

      // 11. Negative place_order check #4: expired confirmationId (local DB test)
      if (!externalBase) {
        const expPreview = (await client.callTool({
          name: 'preview_order',
          arguments: {},
        })) as ToolCallResult;
        const expConfId = String(expPreview.structuredContent?.confirmationId);
        await getPool().query(
          `UPDATE confirmations SET expires_at = now() - interval '1 minute' WHERE id = $1`,
          [expConfId]
        );
        const expRes = (await client.callTool({
          name: 'place_order',
          arguments: { confirmationId: expConfId },
        })) as ToolCallResult;
        assert.equal(expRes.isError, true, 'place_order with EXPIRED confirmationId must fail');
        assert.equal(parseToolError(expRes).code, 'CONFIRMATION_EXPIRED');
        console.log('✓ place_order rejected with EXPIRED confirmationId (CONFIRMATION_EXPIRED)');
      } else {
        console.log('ℹ Skipping direct DB expiry mutation against external BASE_URL (covered by unit test).');
      }

      // 12. Valid preview_order -> place_order
      const previewRes = (await client.callTool({
        name: 'preview_order',
        arguments: {},
      })) as ToolCallResult;
      assert.ok(!previewRes.isError, `preview_order failed: ${previewRes.content?.[0]?.text}`);
      const confirmationId = String(previewRes.structuredContent?.confirmationId);
      console.log(`✓ preview_order -> ${confirmationId} (₹${String(previewRes.structuredContent?.totalAmount)})`);

      const placeRes = (await client.callTool({
        name: 'place_order',
        arguments: { confirmationId },
      })) as ToolCallResult;
      assert.ok(!placeRes.isError, `place_order failed: ${placeRes.content?.[0]?.text}`);
      const orderId = String(placeRes.structuredContent?.orderId);
      assert.equal(placeRes.structuredContent?.status, 'PLACED');
      console.log(`✓ place_order -> ${orderId} (PLACED)`);

      // 13. Negative place_order check #5: reused confirmationId
      const reuseRes = (await client.callTool({
        name: 'place_order',
        arguments: { confirmationId },
      })) as ToolCallResult;
      assert.equal(reuseRes.isError, true, 'place_order with REUSED confirmationId must fail');
      assert.equal(parseToolError(reuseRes).code, 'CONFIRMATION_USED');
      console.log('✓ place_order rejected with REUSED confirmationId (CONFIRMATION_USED)');

      // 14. track_order
      const trackRes = (await client.callTool({
        name: 'track_order',
        arguments: { orderId },
      })) as ToolCallResult;
      assert.ok(!trackRes.isError, `track_order failed: ${trackRes.content?.[0]?.text}`);
      assert.equal(trackRes.structuredContent?.status, 'PLACED');
      console.log(`✓ track_order -> ${orderId} status=${String(trackRes.structuredContent?.status)}, ETA=${String(trackRes.structuredContent?.etaMinutes)}m`);

      // 15. cancel_order
      const cancelRes = (await client.callTool({
        name: 'cancel_order',
        arguments: { orderId },
      })) as ToolCallResult;
      assert.ok(!cancelRes.isError, `cancel_order failed: ${cancelRes.content?.[0]?.text}`);
      assert.equal(cancelRes.structuredContent?.status, 'CANCELLED');
      console.log(`✓ cancel_order -> ${orderId} status=CANCELLED`);

      // 16. Verify closed restaurant R013 is rejected via MCP add_to_cart
      const closedMenu = (await client.callTool({
        name: 'get_menu',
        arguments: { restaurantId: 'R013' },
      })) as ToolCallResult;
      const closedDish = ((closedMenu.structuredContent?.dishes as Array<{ id: string }>) ?? [])[0];
      if (closedDish) {
        const closedAdd = (await client.callTool({
          name: 'add_to_cart',
          arguments: { restaurantId: 'R013', dishId: closedDish.id, quantity: 1 },
        })) as ToolCallResult;
        assert.equal(closedAdd.isError, true);
        assert.equal(parseToolError(closedAdd).code, 'RESTAURANT_CLOSED');
        console.log('✓ add_to_cart rejected closed restaurant R013 (RESTAURANT_CLOSED)');
      }

      console.log('\nALL MCP SMOKE CHECKS PASSED!');
    } finally {
      await client.close();
    }
  } finally {
    if (createdUserId) {
      await getPool().query('DELETE FROM users WHERE id = $1', [createdUserId]);
      console.log('Cleaned up synthetic smoke user.');
    }
    if (closeServer) await closeServer();
    if (!externalBase) await closePool();
  }
}

main().catch((err) => {
  console.error('MCP smoke test failed:', err);
  process.exit(1);
});

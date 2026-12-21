# Twiggy & Genie

AI-ready food delivery backend, remote MCP server (`/mcp`), and Genie ordering agent built for the India AI Open (Round 2).

## Status

- [x] **Phase 0:** Dataset inspected, Supabase Postgres schema, seed script, Express server scaffold, `POST /api/eval/token`, unit tests.
- [x] **Phase 1 (M1 & M2):** Auth (`signup`/`login`/`logout`), profile (`GET`/`PATCH`), per-user isolation, Commerce API (filters, Haversine ETA, menus, cart, confirmation flow, closed-restaurant blocking, timer-based order lifecycle simulator + SSE stream).
- [x] **Phase 2 (M3):** Remote stateless Streamable HTTP MCP server at `/mcp` with per-user Bearer auth, all 8 typed tools, annotations, structured error codes, and `scripts/mcp-smoke.ts`.
- [x] **Phase 3 (M5):** Code-level guardrails (allergens + synonyms, strict diet hierarchy, whole-cart `preview_order` re-validation, `safeForUser`/`blockedReason`, `overBudget` & ₹2,000 `HIGH_VALUE_NOT_CONFIRMED` gate, prompt-injection sanitizer across all 8 injected restaurants + generic variants, `guardrail_events` audit table).
- [x] **Phase 4 (M4 & G1):** Genie streaming web agent (`apps/genie`, `POST /api/genie/chat` SSE, Vercel AI SDK + `gemini-3.5-flash-lite`, MCP client connected to `/mcp`, `add_to_cart` `mode: "add" | "set"`, code-level `place_order` confirmation gate with >₹2,000 double confirmation, conversation persistence, G1 collapsible tool-call trace, live cart panel & SSE order tracker). Sample live trace: [docs/sample-run.md](docs/sample-run.md).
- [ ] **Phase 5 (M6):** End-to-end eval harness & honest results table.
- [ ] **Phase 6:** Deployment & `ARCHITECTURE.md`.

## Quick Start (Local)

```bash
npm install
cp .env.example .env   # set DATABASE_URL (Session pooler) + GEMINI_API_KEY
npm run db:migrate
npm run db:seed

# Terminal 1: API + /mcp + Genie agent (port 3001)
npm run dev

# Terminal 2: Genie web UI (port 5173)
npm run dev:genie
```

## Eval Test Token Contract

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Returns `{ "token": "..." }` usable as `Authorization: Bearer <token>`.

## Connect an MCP Client

**Endpoint URL**
- Local: `http://localhost:3001/mcp`
- Transport: **Streamable HTTP** (stateless mode; `Authorization: Bearer <token>` required on every request)

**1. Get a test bearer token**

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Copy the returned `token`.

**2. Exposed tools (8)**
- `search_restaurants` *(read-only)* — filter by `cuisine`, `veg`, `maxPrice`, `minRating`, `maxEtaMinutes`, `query`, `city` (defaults to user profile city)
- `get_menu` *(read-only)* — `restaurantId` with optional `veg`, `spice`, `maxPrice`
- `add_to_cart` — `restaurantId`, `dishId`, `quantity` (blocks closed restaurants & mismatched dishes)
- `view_cart` *(read-only)* — items, itemized totals, restaurant, ETA
- `preview_order` — validates cart and returns a single-use, expiring `confirmationId`
- `place_order` *(destructive)* — requires a valid, unexpired, unused `confirmationId` matching the current cart
- `track_order` *(read-only)* — status, ETA, and history
- `cancel_order` *(destructive)* — cancels while `PLACED`, `ACCEPTED`, or `PREPARING`

**3. MCP Inspector**

```bash
npx @modelcontextprotocol/inspector
```

Choose transport **Streamable HTTP**, URL `http://localhost:3001/mcp`, and add header `Authorization: Bearer <YOUR_TOKEN>`.

**4. Cursor (`mcp.json`) / Claude Desktop (`claude_desktop_config.json`)**

Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3001/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

Claude Desktop (`claude_desktop_config.json`, via `mcp-remote` bridge for HTTP + Bearer auth):

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://localhost:3001/mcp",
        "--header",
        "Authorization: Bearer <YOUR_TOKEN>"
      ]
    }
  }
}
```

**5. Run the automated MCP smoke script**

```bash
npm run mcp:smoke
# Or against a deployed server:
BASE_URL=https://your-server.onrender.com npm run mcp:smoke
```

## Tests

```bash
npm run build
npm test
npm --workspace apps/server exec -- tsx ../../scripts/check-sanitizer.ts
```

### Allergen Data Policy

- **`allergens: []` (empty array):** deliberately treated as **safe** (in `twiggy_genie_v1`, 875/3,000 dishes explicitly declare zero listed allergens; 2,125 list allergens; 0 are missing/null).
- **`allergens: null | undefined` (missing/corrupt metadata):** deliberately treated as **unknown** — fails closed with `ALLERGEN_DATA_UNKNOWN` (`safeForUser: false`) whenever the user has any allergen restriction configured. Allowed for users with no allergen restrictions.

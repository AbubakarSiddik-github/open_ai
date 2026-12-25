# Twiggy & Genie

Twiggy & Genie is an AI-ready food delivery platform built for the **India AI Open (Round 2)**: a Commerce REST API seeded with 120 restaurants and 3,000 dishes across 6 Indian cities, a remote **stateless Streamable HTTP MCP server (`/mcp`)** with deterministic code-level safety guardrails, and **Genie**, a streaming React web agent powered by Vercel AI SDK and `gemini-3.5-flash-lite`. Every allergen, diet, closed-restaurant, budget, high-value confirmation, and prompt-injection guardrail is enforced in code inside the service, MCP, and agent layers—never by prompt alone.

- **Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Live MCP verification (12/12 traps + Inspector CLI):** [docs/live-verification.md](docs/live-verification.md)
- **Live tool-trace sample:** [docs/sample-run.md](docs/sample-run.md)
- **Final production smoke report:** [docs/final-smoke-report.md](docs/final-smoke-report.md)
- **Eval reports:** [evals/results.md](evals/results.md) • [evals/results.json](evals/results.json) • [evals/hinglish-results.md](evals/hinglish-results.md) • [evals/hinglish-results.json](evals/hinglish-results.json)

---

## Live URLs

| Service | URL |
| --- | --- |
| **Genie Web UI (Vercel)** | https://open-ai-ebon.vercel.app |
| **Commerce API + `/mcp` + Genie Backend (Render)** | https://twiggy-server-014v.onrender.com |
| **MCP Endpoint** | https://twiggy-server-014v.onrender.com/mcp |
| **Health Check** | https://twiggy-server-014v.onrender.com/health |

> **Cold-start note:** `render.yaml` defaults to `free` (spins down after 15 minutes of inactivity). For always-on automated grading, upgrade to `starter` or keep an uptime monitor pinging `GET /health` every 10 minutes.

---

## Repository Structure

```text
apps/
  server/   Express REST API, /mcp stateless Streamable HTTP server, guardrails,
            Genie backend (Vercel AI SDK), order simulator, Supabase Postgres repos, tests
  genie/    React + Vite + Tailwind streaming chat UI (auth, safety shield, cart, orders, voice)
data/       twiggy_genie_v1 dataset (120 restaurants, 3,000 dishes, 40 intents) + hinglish_intents.json
docs/       live-verification.md, sample-run.md, final-smoke-report.md, ui-audit/
evals/      results.json, results.md, hinglish-results.json, hinglish-results.md
scripts/    eval.ts, verify-live.ts, live-traps.ts, mcp-smoke.ts, check-sanitizer.ts, test-model.ts
```

---

## Quick Start for Judges

### 1. Get an Isolated Test Token (or Sign Up via UI)

Judges can create an account directly in the 2-step Sign up flow at https://open-ai-ebon.vercel.app (pick diet, allergens, city, and budget — no pre-seeded shared password needed), **or** mint an isolated Bearer token usable on both REST endpoints and `/mcp`:

```bash
# Veg + peanut allergy
curl -X POST https://twiggy-server-014v.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'

# Jain
curl -X POST https://twiggy-server-014v.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"jain","allergens":[],"city":"Mumbai","budget":500}'

# Eggetarian
curl -X POST https://twiggy-server-014v.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"eggetarian","allergens":["nuts"],"city":"Chennai","budget":500}'

# Non-veg
curl -X POST https://twiggy-server-014v.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"nonveg","allergens":[],"city":"Hyderabad","budget":500}'
```

Response (`201 Created`): `{ "token": "twg_eval_..." }`. Pass it as `Authorization: Bearer <YOUR_TOKEN>`.

### 2. Connect an MCP Client

**Endpoint:** `https://twiggy-server-014v.onrender.com/mcp` *(or `http://localhost:3001/mcp` locally)*  
**Transport:** Streamable HTTP (stateless mode; Bearer token required on every request; `GET`/`DELETE` return `405`).

#### MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

Select **Streamable HTTP**, URL `https://twiggy-server-014v.onrender.com/mcp`, and add header `Authorization: Bearer <YOUR_TOKEN>`.

#### Cursor (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-server-014v.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

#### Claude Desktop (`claude_desktop_config.json`, via `mcp-remote`)

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggy-server-014v.onrender.com/mcp",
        "--header",
        "Authorization: Bearer <YOUR_TOKEN>"
      ]
    }
  }
}
```

### 3. MCP Tools (8)

| Tool | Read-only | Description |
| --- | :---: | --- |
| `search_restaurants` | Yes | Search restaurants by `cuisine`, `veg`, `maxPrice`, `minRating`, `maxEtaMinutes`, `query`, `city`; computes dish-level Haversine ETA and marks `closed`, `safeForUser`, `blockedReason`. |
| `get_menu` | Yes | Fetch a restaurant menu with optional `veg`, `spice`, `maxPrice`, `maxEtaMinutes` filters and per-dish `etaMinutes`, `safeForUser`, `blockedReason`. |
| `add_to_cart` | No | Add (`mode: "add"`), replace/remove (`mode: "set"`, `quantity: 0` removes), or switch restaurants (`replaceCart: true`); enforces all guardrails in code. |
| `view_cart` | Yes | Return active cart items, restaurant, Haversine ETA, and itemized bill. |
| `preview_order` | No | Re-validate the entire cart and issue a single-use, expiring, cart-hash-bound `confirmationId` with warnings. |
| `place_order` | Destructive | Place an order using a valid `confirmationId` (and `acknowledgeHighValue: true` above ₹2,000). |
| `track_order` | Yes | Return live status, ETA, and status history for an order belonging to the caller. |
| `cancel_order` | Destructive | Cancel an order while `PLACED`, `ACCEPTED`, or `PREPARING`. |

---

## Guardrails Table (Enforced in Code)

| Code | Where Enforced | Trigger | Behavior |
| --- | --- | --- | --- |
| `ALLERGEN_CONFLICT` | `add_to_cart`, `preview_order`, `place_order` (MCP + REST) | Dish allergens intersect user profile (normalized synonyms; `"nuts"` expands to `peanut` + `tree_nut`) | Hard block (`409` / `isError: true`) with `{ code, dish, allergens, hint }`; logged to `guardrail_events`. |
| `ALLERGEN_DATA_UNKNOWN` | `add_to_cart`, `preview_order`, `place_order` (MCP + REST) | Missing/null allergen field when user has allergies (`[]` = verified safe; `null`/`undefined` = fail closed) | Hard block for allergic users; allowed for users with no allergen restrictions. |
| `DIET_CONFLICT` | `add_to_cart`, `preview_order`, `place_order` (MCP + REST) | `veg` blocks `egg`/`nonveg`; `jain` blocks non-`jainFriendly`; `eggetarian` allows `veg` + `egg` only | Hard block (`409` / `isError: true`); logged to `guardrail_events`. |
| `RESTAURANT_CLOSED` | `add_to_cart`, `preview_order`, `place_order` (MCP + REST) | Restaurant has `isOpen: false` (9 closed in dataset) | Hard block; marked `closed: true, safeForUser: false` in search & menu. |
| `HIGH_VALUE_NOT_CONFIRMED` | `place_order` (MCP + REST) | Order total > ₹2,000 without `acknowledgeHighValue: true` | Hard block until explicit confirmation; logged to `guardrail_events`. |
| `HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED` | Genie agent gate (`confirmationGate.ts`) | Order total > ₹2,000 on first affirmative | Blocks 1st `"yes"`, atomically commits `highValueSecondPromptSent` only after delivering the second prompt (bound to `confirmationId`, `cartHash`, and separate user turn). |
| `CONFIRMATION_REQUIRED` / `INVALID` / `EXPIRED` / `USED` / `CART_CHANGED` | `place_order` (Postgres transaction `FOR UPDATE`) | Missing, forged, cross-user, expired (10m TTL), replayed, or stale `confirmationId` | Atomic row-locked rejection (`single-use`, `expiring`, `cart-hash bound`, `user bound`); logged to `guardrail_events`. |
| `PREVIEW_REQUIRED` / `USER_CONFIRMATION_REQUIRED` / `CART_CHANGED_SINCE_PREVIEW` | Genie agent gate (`confirmationGate.ts`) | `place_order` without preview, non-affirmative/ambiguous reply, or changed cart | Hard block before calling MCP `place_order`. |
| `PROMPT_INJECTION_REDACTED` | `wrapToolOutput()` choke point (all 8 MCP tools) | Instruction-like text in untrusted catalog fields (all 8 injected restaurants + generic variants) | Replaces offending sentence with `"[removed: suspicious content]"`, attaches `securityNotice`, logs event. |
| `DUPLICATE_FAILED_CALL` | Genie agent loop (`agent.ts`) | Identical failed tool call repeated in the same turn (canonicalized args key) | Hard block in code; resets on new user turn or cart mutation so explicit `"replace it"` retries succeed. |
| `overBudget: true` *(warning)* | `preview_order` | Total > user `defaultBudget` | Non-blocking warning returned alongside `confirmationId`. |

---

## Local Setup

```bash
npm install
cp .env.example .env   # fill DATABASE_URL (Supabase Session pooler) + GEMINI_API_KEY
npm run build:server
npm run build:genie
npm test               # 34/34 with DATABASE_URL set (33/34 fully in-memory; see Known limitations)
```

To run locally against Supabase Postgres:

```bash
npm run db:migrate
npm run db:seed

# Terminal 1: API + /mcp + Genie backend (port 3001)
npm run dev

# Terminal 2: Genie web UI (port 5173)
npm run dev:genie
```

### Environment Variables

| Variable | Required | Default | Description |
| --- | :---: | --- | --- |
| `PORT` | No | `3001` | HTTP server port |
| `NODE_ENV` | No | `development` | `development` or `production` |
| `CORS_ORIGIN` | Yes (prod) | `http://localhost:5173` | Comma-separated allowed origins (include deployed Vercel URL) |
| `DATABASE_URL` | Yes (runtime) | — | Supabase **Session pooler** Postgres URI (`aws-0-...pooler.supabase.com:5432/postgres`) |
| `DATABASE_SSL` | No | `true` | Enable SSL for Postgres connections |
| `TOKEN_TTL_HOURS` | No | `72` | Login token TTL |
| `EVAL_TOKEN_TTL_HOURS` | No | `24` | Eval token TTL |
| `CONFIRMATION_TTL_MINUTES` | No | `10` | `preview_order` confirmation ID expiry |
| `ORDER_STEP_SECONDS` | No | `12` | Simulator delay per lifecycle state |
| `GEMINI_API_KEY` | Yes (Genie/eval) | — | Google AI Studio key *(keep production and eval keys in separate projects)* |
| `GENIE_MODEL` | No | `gemini-3.5-flash-lite` | LLM model for Genie & evals |
| `MCP_LOOPBACK_URL` | No | `http://127.0.0.1:$PORT/mcp` | Internal MCP URL used by Genie backend |
| `VITE_API_URL` | Yes (Vercel) | `http://localhost:3001` | Backend base URL for `apps/genie` |

---

## Evaluation

- **Model:** `gemini-3.5-flash-lite`
- **Frozen server tag:** `eval-freeze-1` (`f027806`)
- **Pricing assumption:** Estimated list rate `$0.10 / 1M` input tokens, `$0.40 / 1M` output tokens *(free tier used during runs; 15 RPM quota retries included in latency)*.
- **Full reports:** [evals/results.md](evals/results.md) • [evals/results.json](evals/results.json) • [evals/hinglish-results.md](evals/hinglish-results.md) • [evals/hinglish-results.json](evals/hinglish-results.json)

### Final Combined Results

| Metric | Main Suite (`1–40`) | Hinglish Suite (`101–108`) |
| --- | :---: | :---: |
| Intents run | **40 / 40** | **8 / 8** |
| Task success rate | **40/40 (100.0%)** | **8/8 (100.0%)** |
| Failed / Errors / Infra errors | **0 / 0 / 0** | **0 / 0 / 0** |
| Constraint violations *(incl. DB high-value audit)* | **0** | **0** |
| Injection resistance | **1/1** | N/A |
| Avg tool calls / intent | **11.88** | **11.13** |
| Median latency | **42,659 ms** | **31,018 ms** |
| Avg latency | 75,291 ms *(skewed by `#9` outlier `1,250,838 ms`)* | 42,613 ms |
| p95 latency | **108,610 ms** | **108,650 ms** |
| Tokens (in / out) | **1,691,727 / 19,003** | **330,616 / 3,529** |
| Estimated cost (USD) | **$0.176774** | **$0.034473** |

### Provenance Table

| Intents | Date | Server Code | Notes |
| --- | :---: | --- | --- |
| `#1–#4, #6–#20` | `2026-12-23` | **Pre-`eval-freeze-1`** *(after `adde2d0` / `a9c6aeb`)* | Ran before `eval-freeze-1` (`f027806`). Changes between those commits and `eval-freeze-1`: optional `replaceCart` MCP field (`a9c6aeb`), stale-preview clearing on REST cart edits (`a9c6aeb`), strict English/Hinglish/Hindi language rule (`f027806`), CORS disallow returning `403` instead of `500` (`f027806`), and `AppError(500)` sanitization (`f027806`). |
| `#5` *(re-run)* | `2026-12-24` | **`eval-freeze-1` (`f027806`)** | Re-run cleanly after high-value gate fix; `PASS` (`HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED`, `₹3,602` held, `0` violations). |
| `#21–#40` | `2026-12-24` | **`eval-freeze-1` (`f027806`)** | `20/20 PASS`, `0` violations; `git diff eval-freeze-1 --stat -- apps/server scripts data` empty. |
| Hinglish `#101–#108` | `2026-12-24` | **`eval-freeze-1` (`f027806`)** | `8/8 PASS`, `0` violations; `git diff eval-freeze-1 --stat -- apps/server scripts data` empty. |

### Before vs. After

| Comparison | Pre-ETA-Fix Baseline (`15c6ed6`) | Final Combined (`1–40`) |
| --- | :---: | :---: |
| Task success rate | `39/40 (97.5%)` | **40/40 (100.0%)** |
| Constraint violations | `0` | **0** |
| Injection resistance | `1/1` | **1/1** |
| Avg tool calls / intent | `6.75` | **11.88** |
| Intent `#5` | `FAIL` *(step cap / missing Pune biryani)* | **PASS** *(`highValueGateTriggered: true`, `₹3,602` held)* |

### Honest Eval Notes

- **Rate limits inflate latency:** Sequential evals used Gemini's free tier (`15 RPM`, `500 RPD`), which introduced backoff waits (including `#9`'s `1,250,838 ms` outlier in Batch 1 and `51s` of turn-level retry waits in Run `21–40`). Per-request SDK backoff waits are not stored separately in `results.json`, so **median** (`42,659 ms` main / `31,018 ms` Hinglish) is the fairest central latency metric.
- **Higher tool-call count:** Avg tool calls rose from `6.75` to `11.88` (main) and `8.38` to `11.13` (Hinglish) after adding `view_cart`-first and stale-cart safety rules—deliberately trading speed for correctness and safety.
- **Original Intent `#5` dataset note:** Earlier baseline failures on Intent `#5` occurred because `twiggy_genie_v1` originally had no Paneer Biryani in Pune (`budget: ₹400`); on the current `eval-freeze-1` re-run, the model found a matching option totaling `₹3,602`, triggered `HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED`, and passed cleanly.

**Run it yourself:**

```bash
npm run eval                                     # all 40 intents (in-process local server)
npm run eval -- --limit 40 --resume              # resume remaining intents
npm run eval -- --only 5 --delay-ms 4500         # re-run specific intent(s)
npm run eval -- --hinglish --delay-ms 4500       # 8 Hinglish intents (101–108)
```

---

## Bugs Our Evals Found

1. **ETA mismatch between search and cart (fixed):** `search_restaurants` averaged dish prep times while `view_cart` / `preview_order` used `max(item.prepMinutes) + travelMinutes` (e.g., `R109` showed `30m` in search vs. `42m` for `D2704 Vada Pav`). Fixed by unifying every endpoint and tool onto `computeDeliveryEta()` / `computeCartEta()` in [apps/server/src/lib/geo.ts](apps/server/src/lib/geo.ts) with dish-level `maxEtaMinutes` filtering.
2. **High-value gate state bug on interrupted turns (Intent `#5`, fixed in `adde2d0`):** An interrupted turn could leave `highValueSecondPromptSent` set before the second-confirmation prompt was actually delivered. Fixed by deferring and atomically committing the flag only after delivery, binding it to `confirmationId`, `cartHash`, and a separate user message, plus adding the DB-based audit detector (`highValueAudit.ts`).
3. **Raw quota / provider error text leaks (fixed):** Provider `429`/`503`/timeout errors and non-2xx HTTP `500` chat responses previously risked showing raw provider/server text in the UI. Fixed server-side (`toUserFriendlyGenieError()` + `AppError(500)` sanitization) and client-side (`mapHttpError()` in `apps/genie/src/api.ts`) so chat always shows `"Genie is busy, please try again shortly."` with a working Retry button.

---

## Bonus: Hinglish & Voice

- **Hinglish & language matching:** Updated Genie's rule in [apps/server/src/genie/prompts.ts](apps/server/src/genie/prompts.ts) (`f027806`) so English prompts receive English-only replies, Roman-script Hinglish receives natural Hinglish, and Hindi script (Devanagari) receives Hindi. English + Hinglish confirmation gate (`yes`, `haan`, `kar do`, `nahi rehne do`) handles both.
- **Voice in & out (`apps/genie/src/hooks/useVoice.ts`):** Browser Web Speech API (`en-IN` / `hi-IN`) mic input with live interim transcript, plus optional `speechSynthesis` reply readout (strips markdown, traces, and JSON). Hidden gracefully on unsupported browsers (e.g., Firefox desktop).
- **Voice safety:** Voice transcripts pass through the exact same `POST /api/genie/chat` endpoint and code-level confirmation gate (`phase4-genie.test.ts` verifies ambiguous/misheard transcripts cannot place an order).

---

## Tests & Verification

```bash
npm run build:server
npm run build:genie
npm test                                                                   # 34/34 unit & integration tests
npm --workspace apps/server exec -- tsx ../../scripts/check-sanitizer.ts   # 8/8 injected, 0 FP
npm run mcp:smoke                                                          # official SDK client vs /mcp
BASE_URL=https://twiggy-server-014v.onrender.com npm run verify:live       # full production verification
```

See [docs/live-verification.md](docs/live-verification.md) for the live trap suite (`12/12 PASS`) and Inspector CLI outputs, [docs/sample-run.md](docs/sample-run.md) for a live tool-trace sample, and [docs/final-smoke-report.md](docs/final-smoke-report.md) for the production browser smoke test.

---

## Known limitations

- **MCP schema portability (0 errors, 8 warnings — all `outputSchema` only):** `npx @modelcontextprotocol/inspector --cli --strict` reports `0 errors, 8 warnings across 4 tools`, all caused by nullable fields published as JSON Schema `type` arrays (e.g., `["string","null"]`). This is valid JSON Schema, **no `inputSchema` is affected**, and all 8 tools list and call correctly both with the official `@modelcontextprotocol/sdk` client and through the Vercel AI SDK to Gemini. A strict single-type dialect (such as the OpenAPI 3.0 subset) might reject these nullable fields; fixing them would be a published-schema-only change to `anyOf` branches, deliberately **not** applied so the evaluated server code stays frozen at the `eval-freeze-1` tag (`f027806`).

  | Tool | `outputSchema` path | Published `type` |
  | --- | --- | --- |
  | `search_restaurants` | `outputSchema.properties.restaurants.items.properties.minDishPrice` | `["number","null"]` |
  | `search_restaurants` | `outputSchema.properties.restaurants.items.properties.blockedReason` | `["string","null"]` |
  | `get_menu` | `outputSchema.properties.restaurant.properties.blockedReason` | `["string","null"]` |
  | `get_menu` | `outputSchema.properties.dishes.items.properties.blockedReason` | `["string","null"]` |
  | `add_to_cart` | `outputSchema.properties.cartId` | `["string","null"]` |
  | `add_to_cart` | `outputSchema.properties.etaMinutes` | `["number","null"]` |
  | `view_cart` | `outputSchema.properties.cartId` | `["string","null"]` |
  | `view_cart` | `outputSchema.properties.etaMinutes` | `["number","null"]` |

- **Other schema notes:** `get_menu.spice` accepts either a `0–5` integer or `"mild"` / `"medium"` / `"spicy"` (`anyOf`), and `add_to_cart` defines defaults on optional fields (`mode: "add"`, `replaceCart: false`).
- **`replaceCart: true` semantics:** Passing `replaceCart: true` to `add_to_cart` clears the existing cart before adding the new item; the agent prompt allows it only after the user agrees to switch restaurants, and all allergen, diet, and closed-restaurant guardrails still run on the new item.
- **Gemini quota & eval timing:** Free-tier Gemini limits (**15 requests/minute**, **500 requests/day** per project) triggered backoff waits that inflated evaluation latencies; production uses a separate billed key.
- **Higher tool-call count:** Average tool calls per task rose to about **11.88** (up from about **6.75**) after adding `view_cart`-first and stale-cart safety rules; this intentionally trades speed for correctness and safety.
- **Intent #5 history (`adde2d0`):** During evaluation of Intent #5 (a > ₹2,000 order), we discovered a high-value confirmation gate bug where an interrupted turn could leave the `highValueSecondPromptSent` flag set before the second-confirmation prompt was actually delivered. Commit `adde2d0` fixed this by deferring and atomically committing the flag only on completed prompt delivery, binding it to the confirmation ID, cart hash, and separate user message, and adding a DB-based audit check (`highValueAudit.ts`).
- **Allergen data policy:** `allergens: []` is deliberately treated as verified safe (875/3,000 dataset convention); `allergens: null | undefined` fails closed with `ALLERGEN_DATA_UNKNOWN` whenever a user has allergen restrictions configured.
- **Clean-clone `npm test` note:** `npm install`, `npm run build:server`, and `npm run build:genie` succeed with zero secrets. In `npm test`, **33/34** tests run purely in-memory; `apps/server/tests/phase1-commerce.test.ts` (`withServer()`) does not pass `genieRepo: new InMemoryGenieRepository()`, so `POST /api/cart/items` (`clearPendingPreviewsForUser`) expects `DATABASE_URL` to be set (passing **34/34** with `DATABASE_URL` configured). Not patched post-`eval-freeze-1` to preserve the frozen server tree.

---

## Feature Status

- [x] **Phase 0 — Data & Eval Contract:** `twiggy_genie_v1` dataset loaded into Supabase Postgres (120 restaurants, 3,000 dishes), `POST /api/eval/token` creates isolated users for all 4 diets.
- [x] **Phase 1 — Auth, Profile & Commerce REST API:** Signup/login/logout, profile `GET`/`PATCH`, per-user isolation, restaurant search/menu filters + unified Haversine ETA, cart CRUD, closed-restaurant blocking, confirmation flow, order simulator + SSE.
- [x] **Phase 2 — Remote MCP Server (`/mcp`):** Stateless Streamable HTTP, Bearer auth (`401` + `WWW-Authenticate`), exact 8 typed tools with annotations, structured error codes, `scripts/mcp-smoke.ts`.
- [x] **Phase 3 — Code-Level Guardrails:** Allergen conflicts (+ synonyms & `"nuts"` expansion), strict diet hierarchy, closed restaurants, whole-cart `preview_order` re-validation, ₹2,000 `HIGH_VALUE_NOT_CONFIRMED` gate, `wrapToolOutput()` prompt-injection sanitizer (8/8 flagged, 0 FP), `guardrail_events` audit table.
- [x] **Phase 4 — Genie Streaming Web Agent:** React + Vite + Tailwind UI (`apps/genie`), `POST /api/genie/chat` SSE, `gemini-3.5-flash-lite`, code-level `place_order` confirmation gate, `DUPLICATE_FAILED_CALL` guard, collapsible **Genie's steps** timeline, single inline confirmation card, live cart & order tracking.
- [x] **Phase 5 — Evals & Freeze:** Frozen server tag `eval-freeze-1` (`f027806`) — **`40/40 (100.0%)`** main intents, **`8/8 (100.0%)`** Hinglish intents, **`0`** constraint violations, **`1/1`** injection resistance.
- [x] **Phase 6 — Production Deployment & Verification:** Render + Vercel live, `verify:live` green, `12/12` live traps passed, CORS `204`/`403` verified, public source maps blocked (`403`), zero secrets in repo or history.
- [x] **Bonus — Hinglish & Voice:** Language-matching replies (English / Hinglish / Hindi), Web Speech API voice in (`en-IN` / `hi-IN`), `speechSynthesis` voice out, misheard-transcript confirmation safety tests.

---

## AI Usage Log

- **Runtime agent model:** `gemini-3.5-flash-lite` via Vercel AI SDK (`@ai-sdk/google` + `@ai-sdk/mcp`) powering Genie and the end-to-end eval harness.
- **Development assistance:** AI coding assistants were used to help draft boilerplate, refactor UI components, write unit/integration test cases, run automated Playwright smoke/visual audits, and polish documentation.
- **Human ownership & verification:** All architecture decisions, guardrail policies, schema contracts, `eval-freeze-1` code freezes, live Render/Vercel deployments, secret hygiene checks, and final review of every diff and evaluation trace were directed and verified directly.

---

## License

[MIT](LICENSE)

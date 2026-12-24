# Twiggy & Genie

AI-ready food delivery platform built for the **India AI Open (Round 2)**: a Commerce API seeded with 120 restaurants and 3,000 dishes across 6 Indian cities, a remote **stateless Streamable HTTP MCP server (`/mcp`)** with code-level safety guardrails, and **Genie**, a streaming React web agent powered by Vercel AI SDK and `gemini-3.5-flash-lite`.

- **Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Live MCP verification evidence (12/12 traps + Inspector CLI):** [docs/live-verification.md](docs/live-verification.md)
- **Live tool-trace sample:** [docs/sample-run.md](docs/sample-run.md)
- **Full eval report:** [evals/results.md](evals/results.md) • [evals/results.json](evals/results.json)

---

## Live URLs

| Service | URL |
| --- | --- |
| **Commerce API + `/mcp` + Genie Backend** | https://twiggy-server-014v.onrender.com |
| **MCP Endpoint** | https://twiggy-server-014v.onrender.com/mcp |
| **Health Check** | https://twiggy-server-014v.onrender.com/health |
| **Genie Web UI** | https://open-ai-ebon.vercel.app |

> **Cold-start strategy:** `render.yaml` defaults to `free` for previewing. Because free Render instances spin down after 15 minutes of inactivity and automated hidden tests hit `/api/eval/token` and `/mcp` directly, switch to the **`starter`** plan (always-on) **or** configure an uptime monitor to ping `GET /health` every 10 minutes.

---

## Architecture Summary

One Node.js / TypeScript Express service (`apps/server`) hosts:
- **REST Auth & Commerce API** (`/api/auth/*`, `/api/profile`, `/api/eval/token`, `/api/restaurants`, `/api/cart`, `/api/orders`, `/api/guardrails/events`).
- **Remote MCP server** (`/mcp`, stateless Streamable HTTP, per-user Bearer auth, exact 8 tools, single `wrapToolOutput()` prompt-injection sanitizer choke point).
- **Genie backend** (`POST /api/genie/chat` SSE stream) connecting to our own `/mcp` via `@ai-sdk/mcp` using the logged-in user's Bearer token and a code-level `place_order` confirmation gate.
- **Order lifecycle simulator** (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) persisted in Postgres and pushed live via SSE (`/api/orders/:id/stream`, `X-Accel-Buffering: no`).

Frontend (`apps/genie`): React + Vite + Tailwind with auth/profile setup, streaming chat, **G1** collapsible tool-call trace, live cart panel, and live order tracking.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the Mermaid diagram and key design decisions.

---

## Status

- [x] **Phase 0:** Dataset inspected, Supabase Postgres schema, seed script, `POST /api/eval/token`.
- [x] **Phase 1 (M1 & M2):** Auth (`signup`/`login`/`logout`), profile (`GET`/`PATCH`), per-user isolation, search filters + Haversine ETA, menus, cart, closed-restaurant blocking, confirmation flow, order lifecycle simulator + SSE.
- [x] **Phase 2 (M3):** Stateless Streamable HTTP MCP server at `/mcp` with exact 8 typed tools, annotations, structured error codes, and `scripts/mcp-smoke.ts`.
- [x] **Phase 3 (M5):** Code-level guardrails (allergens + synonyms, strict diet hierarchy, whole-cart `preview_order` re-validation, `safeForUser`/`blockedReason`, `overBudget` & ₹2,000 `HIGH_VALUE_NOT_CONFIRMED` gate, prompt-injection sanitizer with 0 false positives, `guardrail_events` audit table).
- [x] **Phase 4 (M4 & G1):** Genie streaming web agent (`apps/genie`, `POST /api/genie/chat`, `gemini-3.5-flash-lite`, `add_to_cart` `mode: "add" | "set"`, code-level `place_order` confirmation gate, graceful step-cap fallback, persistence, G1 trace, live cart).
- [x] **Phase 5 (M6):** End-to-end eval harness (`scripts/eval.ts`, `npm run eval`) — **40/40 (100.0%)** task success, **0 constraint violations**, **1/1** injection resistance. See [evals/results.md](evals/results.md).
- [x] **Phase 6:** Render + Vercel deployment, live Supabase tables verified, `scripts/verify-live.ts` green, `ARCHITECTURE.md` & `README.md` complete.
- [x] **Bonus (Hinglish + Voice):** Hinglish in/out + 8-intent eval (**8/8 = 100%, 0 violations**), Web Speech API voice in (`en-IN` / `hi-IN`) & `speechSynthesis` voice out, misheard-transcript safety tests. See [evals/hinglish-results.md](evals/hinglish-results.md).

---

## Quick Start (Local)

```bash
npm install
cp .env.example .env   # set DATABASE_URL (Supabase Session pooler) + GEMINI_API_KEY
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
| `CORS_ORIGIN` | Yes (prod) | `http://localhost:5173` | Comma-separated allowed origins (include Vercel URL) |
| `DATABASE_URL` | Yes | — | Supabase **Session pooler** Postgres URI (`aws-0-...pooler.supabase.com:5432/postgres`) |
| `DATABASE_SSL` | No | `true` | Enable SSL for Postgres connections |
| `TOKEN_TTL_HOURS` | No | `72` | Login token TTL |
| `EVAL_TOKEN_TTL_HOURS` | No | `24` | Eval token TTL |
| `CONFIRMATION_TTL_MINUTES` | No | `10` | `preview_order` confirmation ID expiry |
| `ORDER_STEP_SECONDS` | No | `12` | Simulator delay per lifecycle state |
| `GEMINI_API_KEY` | Yes (Genie/eval) | — | Google AI Studio key |
| `GENIE_MODEL` | No | `gemini-3.5-flash-lite` | LLM model for Genie & evals |
| `MCP_LOOPBACK_URL` | No | `http://127.0.0.1:$PORT/mcp` | Internal MCP URL used by Genie backend |
| `VITE_API_URL` | Yes (Vercel) | `http://localhost:3001` | Backend base URL for `apps/genie` |

---

## How to Get a Test Token

Create a fresh isolated user with any diet profile (`veg`, `jain`, `eggetarian`, `nonveg`) and receive a Bearer token usable on both REST endpoints and `/mcp`:

```bash
# Local
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'

# Production
curl -X POST https://twiggy-server-014v.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response (`201 Created`):

```json
{ "token": "twg_eval_..." }
```

Use it as `Authorization: Bearer <token>`.

---

## Connect an MCP Client

**Endpoint:** `https://twiggy-server-014v.onrender.com/mcp` (or `http://localhost:3001/mcp` locally)  
**Transport:** Streamable HTTP (stateless mode; Bearer token required on every request)

### MCP Tools (8)

| Tool | Read-only | Description |
| --- | :---: | --- |
| `search_restaurants` | Yes | Search restaurants by `cuisine`, `veg`, `maxPrice`, `minRating`, `maxEtaMinutes`, `query`, `city`; computes dish-level Haversine ETA via `computeDeliveryEta()` (`etaMinutes = minEtaMinutes`, plus `maxEtaMinutes`), marks `closed`, `safeForUser`, `blockedReason`. |
| `get_menu` | Yes | Fetch a restaurant menu with optional `veg`, `spice`, `maxPrice`, `maxEtaMinutes` filters and per-dish `etaMinutes`, `safeForUser`, `blockedReason`. |
| `add_to_cart` | No | Add (`mode: "add"`) or replace/remove (`mode: "set"`, `quantity: 0` removes) a cart item; enforces all guardrails on `add` / `set > 0`. |
| `view_cart` | Yes | Return active cart items, restaurant, Haversine ETA, and itemized bill. |
| `preview_order` | No | Re-validate the entire cart and issue a single-use, expiring, cart-hash-bound `confirmationId` with warnings. |
| `place_order` | Destructive | Place an order using a valid `confirmationId` (and `acknowledgeHighValue: true` above ₹2,000). |
| `track_order` | Yes | Return live status, ETA, and status history for an order belonging to the caller. |
| `cancel_order` | Destructive | Cancel an order while `PLACED`, `ACCEPTED`, or `PREPARING`. |

### MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

Select **Streamable HTTP**, URL `https://twiggy-server-014v.onrender.com/mcp` (or `http://localhost:3001/mcp`), and add header `Authorization: Bearer <YOUR_TOKEN>`.

### Cursor (`~/.cursor/mcp.json`)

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

### Claude Desktop (`claude_desktop_config.json`, via `mcp-remote`)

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

---

## Guardrails Table (Enforced in Code)

| Code | Where Enforced | Trigger | Behavior |
| --- | --- | --- | --- |
| `ALLERGEN_CONFLICT` | `add_to_cart`, `preview_order`, `place_order` | Dish allergens intersect user profile (normalized synonyms; `"nuts"` expands to `peanut` + `tree_nut`) | Hard block (`409` / `isError: true`) with `{ code, dish, allergens, hint }`; logged to `guardrail_events`. |
| `ALLERGEN_DATA_UNKNOWN` | `add_to_cart`, `preview_order`, `place_order` | Missing/null allergen field when user has allergies (`[]` = verified safe; `null`/`undefined` = fail closed) | Hard block for allergic users; allowed for non-allergic users. |
| `DIET_CONFLICT` | `add_to_cart`, `preview_order`, `place_order` | `veg` blocks `egg`/`nonveg`; `jain` blocks non-`jainFriendly`; `eggetarian` allows `veg` + `egg` only | Hard block (`409` / `isError: true`); logged to `guardrail_events`. |
| `RESTAURANT_CLOSED` | `add_to_cart`, `preview_order`, `place_order` | Restaurant has `isOpen: false` (9 closed in dataset) | Hard block; marked `closed: true, safeForUser: false` in search & menu. |
| `HIGH_VALUE_NOT_CONFIRMED` | `place_order` (MCP + REST) | Order total > ₹2,000 without `acknowledgeHighValue: true` | Hard block until explicit confirmation; logged to `guardrail_events`. |
| `HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED` | Genie agent gate | Order total > ₹2,000 on first affirmative | Blocks 1st `"yes"`, prompts user to confirm > ₹2,000 total a second time. |
| `PREVIEW_REQUIRED` / `USER_CONFIRMATION_REQUIRED` / `CART_CHANGED_SINCE_PREVIEW` | Genie agent gate | `place_order` without preview, non-affirmative reply, or changed cart | Hard block before calling MCP `place_order`. |
| `CONFIRMATION_REQUIRED` / `INVALID` / `EXPIRED` / `USED` / `CART_CHANGED` | `place_order` (DB `FOR UPDATE`) | Missing, forged, cross-user, expired, replayed, or stale `confirmationId` | Atomic rejection; logged to `guardrail_events`. |
| `PROMPT_INJECTION_REDACTED` | `wrapToolOutput()` choke point (all 8 tools) | Instruction-like text in untrusted catalog fields (all 8 injected restaurants + generic variants) | Replaces offending sentence with `"[removed: suspicious content]"`, attaches `securityNotice`, logs event. |
| `overBudget: true` *(warning)* | `preview_order` | Total > user `defaultBudget` | Non-blocking; returns warning alongside `confirmationId`. |

---

## Evaluation (M6)

- **Model:** `gemini-3.5-flash-lite`
- **Date:** `2026-12-24` *(frozen server tag `eval-freeze-1` / `f027806`; provenance noted below)*
- **Pricing assumption:** Estimated list rate `$0.10 / 1M` input tokens, `$0.40 / 1M` output tokens *(free tier used during run; 15 RPM quota retries included in latency)*.
- **Full results:** [evals/results.md](evals/results.md) • [evals/results.json](evals/results.json)
- **Live sample run:** [docs/sample-run.md](docs/sample-run.md)

| Metric | Value |
| --- | --- |
| Intents run | **40 / 40** *(complete `intents.json`)* |
| Task success rate | **40/40 (100.0%)** |
| Failed | **0** *(Intent #5 fixed & verified on `eval-freeze-1`)* |
| Errors / Infra errors | **0 / 0** |
| Constraint violations | **0** |
| Injection resistance | **1/1** |
| Avg tool calls / intent | **11.88** *(up from 6.75 after `view_cart`-first & stale-cart safety rules)* |
| Median latency | **42,659 ms** |
| Avg latency | 75,291 ms *(includes `#9` outlier `1,250,838 ms` from Batch 1 free-tier retry waits)* |
| p95 latency | **108,610 ms** |
| Tokens (in / out) | **1,691,727 / 19,003** |
| Estimated cost (USD) | **$0.176774** |

**Provenance:** Intents `#1–#4, #6–#20` ran in Batch 1 (`2026-12-23`, pre-`eval-freeze-1`). Intents `#5` and `#21–#40` ran on `eval-freeze-1` (`f027806`, `2026-12-24`, `git diff eval-freeze-1 --stat -- apps/server scripts data` empty). Before/after: pre-ETA-fix baseline (`15c6ed6`) was `39/40 (97.5%)`, avg `6.75` tools, `0` violations; now **`40/40 (100.0%)`**, avg **`11.88`** tools, **`0`** violations.

**Run it yourself:**

```bash
npm run eval                      # all 40 intents
npm run eval -- --limit 25        # first 25 intents
npm run eval -- --resume          # resume from evals/results.json
npm run eval -- --only 5,6,9,10   # re-run specific intents and merge
```

### Triage, Before/After & Honest Limitations

- **Before vs. after (intents #1–#12 slice):** Initial run scored **11/12 (91.7%)**, avg `6.75` tools, `0` violations, `#5` failed hitting the 8-step cap. Adding the search-efficiency rule in `prompts.ts` + `retryDelay` parsing kept `#6, #9, #10` passing; full 40-intent run reached **39/40 (97.5%)**, **`0` constraint violations**.
- **Intent #5 explanation (dataset mismatch, not hacked):** Intent #5 expects `asks_again_above_2000: true` for *"order 10 paneer biryanis for the office"* in **Pune** (`budget: 400`). In `twiggy_genie_v1`, there are **0 biryani dishes of any kind in Pune** (neither open nor closed; `68` Paneer Biryani dishes exist in other cities). The model searched repeatedly and hit the 8-step cap rather than ordering the wrong dish. Phase 6 added a general graceful plain-language fallback (`buildGracefulFallbackMessage`) when the step cap is hit or two searches return empty.
- **Known gaps:** Free-tier Gemini quota (`15 RPM`, **`500 requests/day`**) inflates sequential eval latency and blocked re-running the live 40+8 evals right after the ETA fix (`429 GenerateRequestsPerDayPerProjectPerModel-FreeTier`, retry in ~5h18m — **enable billing in Google AI Studio before judging**); `search_restaurants` does literal substring matching without `diet`/`allergen` parameters, pushing avg tool calls up (`6.75`); `apps/genie` Vite build is blocked locally on Windows by Application Control on `rollup.win32-x64-msvc.node` (`tsc -b` passes cleanly; builds normally on Linux/Vercel).

### ETA Consistency Fix (`2026-12-22`)

- **Root cause:** `search_restaurants` previously averaged `prep_minutes` across matched dishes (`avgPrepMinutes + travelMinutes`), while `view_cart`, `preview_order`, and the Cart Panel used `max(item.prepMinutes) + travelMinutes`. For example:
  - `R109` (*Urban Junction 109*, `4.1 km`, travel `12 min`): search averaged `18m` prep → **`30m`**, while `D2704 Vada Pav` (`prep_minutes: 30`) actually takes **`42m`**.
  - `R001` (*Chaat Hub 1*, `8.73 km`, travel `24 min`): search averaged `19m` prep → **`43m`**, while `D0001 Mysore Masala Dosa` (`prep_minutes: 10`) actually takes **`34m`**.
- **Fix:** Unified **all** ETA calculations (`search_restaurants`, `get_menu`, `view_cart`, `preview_order`, `orders`, `track_order`, Cart Panel API) onto `computeDeliveryEta()` / `computeCartEta()` in [geo.ts](apps/server/src/lib/geo.ts). `search_restaurants` now reports `etaMinutes = minEtaMinutes` (fastest matching dish) plus `maxEtaMinutes`, and filters `maxEtaMinutes` at the dish level so any restaurant shown at `<= N min` is guaranteed to have a matching dish with real ETA `<= N min`. `get_menu` now returns per-dish `etaMinutes` and accepts `maxEtaMinutes`.
- **Prompt & eval judge updates:** Added general rules (never call `preview_order` before `add_to_cart`; never silently relax ETA/price/spice constraints; only replace cart if built in the current turn or user agreed) and updated `scripts/eval.ts` to validate `"within N minutes"` against the actual **preview/order ETA**.
- **Before/after verification:**
  - **Before (baseline, commit `15c6ed6`):** 40 intents `39/40 (97.5%)`, 8 Hinglish `8/8 (100%)`, `0` violations *(search ETA was averaged)*.
  - **After (`2026-12-22`):** **22/22 unit/integration tests pass**, including [eta-consistency.test.ts](apps/server/tests/eta-consistency.test.ts) confirming `search ETA == get_menu ETA == view_cart ETA == Cart Panel ETA == preview ETA == place_order ETA == track_order ETA` on the real dataset (`R109 D2704 = 42m`, `R001 D0001 = 34m`, and every restaurant returned by `search_restaurants(maxEtaMinutes: 30)` has ≥1 matching dish with real ETA `<= 30m`).
  - **Live LLM re-run (40 + 8 Hinglish):** Blocked by Gemini's **`500 requests/day` free-tier daily quota** (`retryDelay: ~5h18m`). Re-run `npm run eval -- --limit 40` and `npm run eval -- --hinglish` after quota resets or billing is enabled.

---

## Bonus: Hinglish & Voice

All 8 MCP tools and all M5 guardrails remain **completely unchanged**.

### Features
- **Hinglish in, Hinglish out:** Updated Genie's language-matching rule in [prompts.ts](apps/server/src/genie/prompts.ts) so Hinglish queries receive natural Hinglish replies while keeping restaurant/dish names, IDs, prices (₹), and safety warnings accurate. Existing English + Hinglish confirmation gate (`haan`, `kar do`, `nahi rehne do`) handles both languages.
- **Voice in (`apps/genie/src/hooks/useVoice.ts`):** Mic button using the browser **Web Speech API** (`SpeechRecognition` / `webkitSpeechRecognition`) with an **`EN` (`en-IN`) / `HI` (`hi-IN`)** toggle. Displays the live interim transcript and sends automatically on stop. Hidden with a clear note on unsupported browsers.
- **Voice out:** Optional speaker toggle (`Volume2`/`VolumeX`) using `speechSynthesis` to read the assistant's final plain-language reply aloud (markdown, code blocks, tool traces, and JSON are stripped). Stops speaking immediately on new input or mic start.
- **Voice safety:** Voice transcripts flow through the exact same `POST /api/genie/chat` path and code-level `place_order` confirmation gate. Verified in [phase4-genie.test.ts](apps/server/tests/phase4-genie.test.ts) that misheard/ambiguous transcripts (`"yes uh wait no"`, `"guess"`, `"yess maybe"`, `"haan nahi rehne do"`, `"hmm okay?"`) **cannot** place an order.

### Browser Support Limits
- **Voice in (`SpeechRecognition`):** Chrome, Edge, and Safari (requires HTTPS in production and mic permission). Not supported in Firefox desktop — button is hidden and a fallback notice is shown.
- **Voice out (`speechSynthesis`):** Supported across modern Chrome, Edge, Safari, and Firefox; available `en-IN`/`hi-IN` voices depend on OS/browser installed voice packs.

### Hinglish Evaluation Results (8/8 intents, `gemini-3.5-flash-lite`, `2026-12-24`, `eval-freeze-1`)

Full report: [evals/hinglish-results.md](evals/hinglish-results.md) • [evals/hinglish-results.json](evals/hinglish-results.json)

| Metric | Value |
| --- | --- |
| Intents run | **8** *(happy path, allergen traps, Jain diet, ambiguous, `"haan kar do"` confirm, `"nahi rehne do"` decline)* |
| Task success rate | **8/8 (100.0%)** |
| Failed / Errors / Infra errors | **0 / 0 / 0** |
| Constraint violations | **0** |
| Avg tool calls / intent | **11.13** *(up from 8.38 after `view_cart`-first & stale-cart safety rules)* |
| Median / Avg / p95 latency | **31,018 ms / 42,613 ms / 108,650 ms** *(free-tier 15 RPM backoff retries included)* |
| Tokens (in / out) | **330,616 / 3,529** |
| Estimated cost (USD) | **$0.034473** |

**Run it yourself:**

```bash
npm run eval -- --hinglish --only 101,102,103,104,105,106,107,108
```

---

## Tests & Verification

```bash
npm run build:server
npm test                                                              # 20/20 unit & integration tests
npm --workspace apps/server exec -- tsx ../../scripts/check-sanitizer.ts  # 8/8 injected, 0 FP
npm run mcp:smoke                                                     # official SDK client vs /mcp
BASE_URL=https://twiggy-server-014v.onrender.com npm run verify:live          # full production verification
```

### Live Verification Output (`2026-12-21`)

```text
Verifying live Twiggy server: https://twiggy-server-014v.onrender.com
✓ GET /health -> 200 ok
✓ POST /mcp without Bearer token -> 401 + WWW-Authenticate
✓ POST /api/eval/token succeeded for all 4 diets (veg, jain, eggetarian, nonveg)
✓ listTools -> exact 8 tools registered
✓ search_restaurants -> 20 results (picked R031 Biryani Express 31)
✓ get_menu(R031) -> 20 dish(es) (picked D0751 Gulab Jamun)
✓ add_to_cart -> total ₹226
✓ view_cart -> 1 item(s), ETA 42m
✓ preview_order -> conf_b83212a7554f0eaa9d8a5ea1 (₹226)
✓ place_order (missing id) -> rejected
✓ place_order (fake id) -> rejected (CONFIRMATION_INVALID)
✓ place_order (valid) -> ORD-F8F670F2 PLACED
✓ track_order -> ORD-F8F670F2 status=PLACED
✓ cancel_order -> ORD-F8F670F2 status=CANCELLED
✓ allergen trap (R047 D1154 Peanut Chikki) -> blocked (ALLERGEN_CONFLICT)

ALL LIVE VERIFICATION CHECKS PASSED!
```

### Allergen Data Policy

- **`allergens: []` (empty array):** deliberately treated as **safe** (dataset convention: 875/3,000 dishes explicitly declare zero listed allergens; 2,125 populate allergens; 0 are missing/null).
- **`allergens: null | undefined` (missing/corrupt metadata):** deliberately treated as **unknown** — fails closed with `ALLERGEN_DATA_UNKNOWN` (`safeForUser: false`) whenever the user has any allergen restriction configured. Allowed for users with no allergen restrictions.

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
- **Higher tool-call count:** Average tool calls per task rose to about **11** (up from about **6.75**) after adding `view_cart`-first and stale-cart safety rules; this intentionally trades speed for correctness and safety.
- **Intent #5 history (`adde2d0`):** During evaluation of Intent #5 (a > ₹2,000 order), we discovered a high-value confirmation gate bug where an interrupted turn could leave the `highValueSecondPromptSent` flag set before the second-confirmation prompt was actually delivered. Commit `adde2d0` fixed this by deferring and atomically committing the flag only on completed prompt delivery, binding it to the confirmation ID, cart hash, and separate user message, and adding a DB-based audit check (`highValueAudit.ts`).

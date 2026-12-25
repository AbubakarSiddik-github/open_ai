# Twiggy & Genie — Architecture

## System Overview

```mermaid
flowchart LR
    UI["Genie Web UI (React + Vite + Tailwind)"] -->|HTTPS + SSE /api/genie/chat| AGENT["Genie Backend (Vercel AI SDK + gemini-3.5-flash-lite)"]
    AGENT -->|Code-level place_order Gate| MCPC["MCP Client (@ai-sdk/mcp)"]
    EXT["External MCP Clients (Claude Desktop / Cursor / Grader)"] -->|HTTPS + Bearer Token| MCP["Remote MCP Server (/mcp Streamable HTTP)"]
    MCPC -->|Bearer Token| MCP
    UI -->|REST + Bearer Token| REST["Express Commerce & Auth API"]
    MCP --> HOOKS["Guardrail Hooks & Sanitizer Choke Point"]
    HOOKS --> SVC["Commerce Service Layer"]
    REST --> SVC
    SVC --> DB[("Supabase Postgres")]
    SVC --> SIM["Order Lifecycle Simulator"]
    SIM -.->|SSE /api/orders/:id/stream| UI
    SIM -->|Status updates| DB
```

**Single backend deployment:** REST API, `/mcp` Streamable HTTP, and Genie agent backend run inside one Node/TypeScript Express service (`@twiggy/server`), sharing the same service layer, repositories, auth tokens, and guardrails with zero network hop or schema drift.

---

## Data Model (Supabase Postgres)

Defined in [apps/server/src/db/schema.sql](apps/server/src/db/schema.sql) (12 tables, migrated via `npm run db:migrate`, seeded via `npm run db:seed`):

| Table | Key Columns & Constraints | Purpose |
| --- | --- | --- |
| `users` | `id` (UUID PK), `email` (unique), `password_hash`, `diet` CHECK (`veg`/`jain`/`eggetarian`/`nonveg`), `allergens` (`TEXT[]`), `default_budget`, `is_eval_user` | Web accounts and isolated eval users (`POST /api/eval/token`). |
| `auth_tokens` | `id`, `user_id` (FK), `token_hash` (unique SHA-256), `label`, `expires_at`, `revoked_at` | Opaque Bearer tokens (raw value returned once; only SHA-256 hash persisted). |
| `restaurants` | `id` (`R001`–`R120` PK), `city`, `cuisine`, `lat`/`lng`, `rating`, `is_open`, `price_band` | Seeded catalog; indexed on `(city, is_open)` and `cuisine`. |
| `dishes` | `id` (`D0001`–`D3000` PK), `restaurant_id` (FK), `veg_type`, `jain_friendly`, `spice_level` (0–5), `allergens` (`TEXT[]`, **GIN index**), `price`, `prep_minutes` | Menu items; GIN index accelerates allergen queries. |
| `carts` | `id`, `user_id` (unique FK), `restaurant_id` (FK) | One active single-restaurant cart per user. |
| `cart_items` | `id`, `cart_id` (FK), `dish_id` (FK), `quantity` (1–50), `unit_price`, UNIQUE `(cart_id, dish_id)` | Line items inside the active cart. |
| `confirmations` | `id` (`conf_*` PK), `user_id`, `cart_id`, `cart_hash` (SHA-256), bill totals, `eta_minutes`, `requires_high_value_confirm`, `expires_at`, `used_at` | Single-use, expiring (10m) preview records row-locked with `SELECT ... FOR UPDATE` at `place_order`. |
| `orders` | `id` (`ORD-*` PK), `user_id`, `restaurant_id`, `confirmation_id` (unique FK), `status` CHECK, `status_history` (`JSONB`), totals, `eta_minutes` | Placed orders with persisted lifecycle transitions. |
| `order_items` | `id`, `order_id` (FK), `dish_id`, `dish_name`, `quantity`, `unit_price`, `line_total` | Immutable item snapshot at placement time. |
| `guardrail_events` | `id`, `user_id`, `tool`, `code`, `dish_id`, `restaurant_id`, `message`, `metadata` (`JSONB`) | Per-user safety audit log (exposed via `GET /api/guardrails/events`). |
| `genie_conversations` | `id` (UUID PK), `user_id` (FK), `title`, `pending_preview_json` (`JSONB`) | Persisted multi-turn chat state & active confirmation-gate preview. |
| `genie_messages` | `id` (UUID PK), `conversation_id` (FK), `role` (`user`/`assistant`), `content`, `tool_traces_json` (`JSONB`) | Chat history and collapsible tool-call traces. |

---

## Key Design Decisions

### 1. Guardrails live in the service & MCP layers — never only in the prompt
- Allergens (with synonym normalization and `"nuts"` → `peanut` + `tree_nut` expansion), strict diet compatibility (`jain` / `veg` / `eggetarian` / `nonveg`), closed-restaurant rules, and the ₹2,000 high-value confirmation gate are enforced deterministically in `apps/server/src/guardrails/policy.ts`, `apps/server/src/mcp/hooks.ts`, and `apps/server/src/services/commerceService.ts`.
- Both REST routes and all MCP clients (Claude Desktop, Cursor, eval harness, Genie) hit the exact same enforcement code. Every blocked action is logged to `guardrail_events` (scoped per user on `GET /api/guardrails/events`).
- `search_restaurants` and `get_menu` mark `safeForUser` and `blockedReason` per restaurant/dish rather than silently hiding conflicts, so agents can explain why a dish is unavailable and offer safe alternatives.
- REST cart edits (`POST`/`PATCH`/`DELETE /api/cart*`) clear persisted `pendingPreview` rows across the user's conversations (`clearPendingPreviewsForUser`) so reloads never display stale confirmation cards.

### 2. Confirmation-ID design (single-use, expiring, cart-hash bound, row-locked)
- `preview_order` computes the itemized bill (`subtotal`, `deliveryFee`, `taxes`, `totalAmount`), unified Haversine ETA (`computeCartEta()`), and a deterministic SHA-256 `cart_hash` of `{ restaurantId, sorted items }`.
- It persists a row in `confirmations` with a 10-minute TTL (`expires_at`), `used_at = NULL`, and `requires_high_value_confirm = (totalAmount > 2000)`.
- `place_order` executes inside a Postgres transaction using `SELECT ... FROM confirmations WHERE id = $1 AND user_id = $2 FOR UPDATE`:
  - Rejects missing, invalid, cross-user, expired, or already-used IDs.
  - Re-hashes the live cart and rejects with `CART_CHANGED` if anything changed after preview.
  - Rejects orders over ₹2,000 with `HIGH_VALUE_NOT_CONFIRMED` unless `acknowledgeHighValue: true` is passed.
  - Re-checks every item in the cart against the user's current diet/allergen profile.
  - Atomically inserts the order, marks `used_at = now()`, and clears the cart.

### 3. Code-level `place_order` gate in the Genie agent
- Even though the MCP server validates confirmation IDs, the Genie backend wraps `place_order` in `apps/server/src/genie/confirmationGate.ts` so the LLM **cannot** place an order right after calling `preview_order` in the same turn or after a prompt injection.
- `place_order` only executes if:
  1. A `preview_order` result exists in the persisted conversation state (`genie_conversations.pending_preview_json`).
  2. The live cart hash still matches that preview.
  3. The latest user message is an explicit affirmative (`yes`, `confirm`, `place it`, `go ahead`, `haan`, `kar do` — negations, questions, and edits are rejected).
  4. For totals **> ₹2,000**, the user completes a **second** explicit confirmation turn before `acknowledgeHighValue: true` is passed. The `highValueSecondPromptSent` flag is deferred and committed atomically only after the second prompt finishes streaming (`adde2d0`), bound to `confirmationId`, `cartHash`, and a separate user turn, and checked by `highValueAudit.ts`.
- A `DUPLICATE_FAILED_CALL` guard blocks repeating identical failed tool calls within a turn and resets on new user turns or cart changes.

### 4. Prompt-injection sanitizer choke point
- Every MCP tool result passes through a single wrapper `wrapToolOutput()` in `apps/server/src/mcp/hooks.ts`, delegating to `apps/server/src/guardrails/sanitizer.ts`.
- Untrusted catalog text (`name`, `cuisine`, `description`, `tags`, `restaurantName`, `dishName`) is separated inside structured `data: { ... }` fields and scanned sentence-by-sentence against instruction-like patterns (covering all 8 injected restaurants in `twiggy_genie_v1` plus generic variants).
- Offending sentences are replaced with `"[removed: suspicious content]"` and a `securityNotice` is attached. Verified by `scripts/check-sanitizer.ts` (8/8 injected restaurants flagged, 0 false positives).

### 5. Why stateless Streamable HTTP MCP
- Each `POST /mcp` creates a fresh `McpServer` + `StreamableHTTPServerTransport` bound strictly to the authenticated user resolved from `Authorization: Bearer <token>` (no tool accepts `userId`).
- Stateless mode eliminates sticky-session routing bugs on Render, scales horizontally without in-memory session stores, and lets any external client (Claude Desktop via `mcp-remote`, Cursor, MCP Inspector, eval harness) make independent requests cleanly (`GET`/`DELETE` return `405`).

### 6. Model choice, two-key configuration & `eval-freeze-1` tag
- **Model:** `gemini-3.5-flash-lite` (configurable via `GENIE_MODEL`). Selected because `gemini-2.5-flash` returned `404 NOT_FOUND` for new keys; `gemini-3.5-flash-lite` handles tool calling reliably and supports the free tier.
- **Two-key separation:** Because Gemini rate limits and daily quotas (`15 RPM`, `500 RPD` free tier) are enforced **per Google Cloud project**, production on Render uses a dedicated billed key while local evals run against an in-process server (`http://127.0.0.1:<port>`) using the local `.env` key.
- **Eval freeze tag (`eval-freeze-1` → `f027806`):** Server, prompt, script, and dataset code are frozen at `eval-freeze-1` so UI/docs updates cannot alter evaluated behavior (`git diff eval-freeze-1 --stat -- apps/server scripts data` remains empty).
- **Trade-offs:** Free-tier limits inflate eval latencies (median `42,659 ms` main, `31,018 ms` Hinglish), and `view_cart`-first + stale-cart safety rules raise avg tool calls to `11.88` (main) / `11.13` (Hinglish) while maintaining **0 constraint violations** across all `40/40` main + `8/8` Hinglish intents.

### 7. Security & error boundaries
- **CORS:** Allowed origins are configured via `CORS_ORIGIN` (comma-separated, including `https://open-ai-ebon.vercel.app` and local dev). Disallowed `OPTIONS` preflights return `403` without `Access-Control-Allow-Origin` (never `500`).
- **5xx error sanitization:** Both Express's error handler (including `AppError(500)`) and `/api/genie/chat` log diagnostics server-side only and return generic messages (`"An unexpected error occurred."` / `"Genie is busy, please try again shortly."`). On the client, `apps/genie/src/api.ts` never displays raw server text for `5xx`, `429`, network failures, or unknown `4xx` codes.
- **Order lifecycle simulator:** Timer-based transitions (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) persisted in Postgres via conditional `UPDATE ... WHERE status = $expected`, stopped immediately on cancellation, and pushed live over SSE (`GET /api/orders/:id/stream`, `X-Accel-Buffering: no`).

---

## UI/UX (`apps/genie`)

The Genie frontend (`React 18` + `TypeScript` + `Vite` + `Tailwind CSS`) uses a warm food-concierge design system (`Plus Jakarta Sans` + `JetBrains Mono`, high-contrast terracotta brand palette, semantic red/amber/emerald status tokens, `>= 44px` mobile touch targets, zero horizontal overflow across `360px`–`1440px`, and `16px` mobile composer text to prevent iOS zoom). Assistant replies render through a safe Markdown renderer (no raw HTML injection, no exposed `**`/`###`/backticks) alongside a collapsible **Genie's steps** timeline with human-readable error labels, ellipsis truncation + `title` tooltips for unknown codes, red shield chips strictly for safety/guardrail blocks (`5.91:1` contrast) vs. amber info chips for non-safety notices (`6.37:1` contrast), and a single primary inline **Order Confirmation Card** (`Place order · ₹<total>` / `Not yet`) synchronized with the live Cart Panel and Orders sheet.

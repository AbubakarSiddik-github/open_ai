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

## Key Design Decisions

### 1. Guardrails live in the service & MCP layers — never only in the prompt
- Allergens (with synonym normalization and `"nuts"` → `peanut` + `tree_nut` expansion), strict diet compatibility (`jain` / `veg` / `eggetarian` / `nonveg`), closed-restaurant rules, and the ₹2,000 high-value confirmation gate are enforced deterministically in `apps/server/src/guardrails/policy.ts`, `apps/server/src/mcp/hooks.ts`, and `apps/server/src/services/commerceService.ts`.
- Both REST routes and all MCP clients (Claude Desktop, Cursor, eval harness, Genie) hit the exact same enforcement code. Every blocked action is logged to `guardrail_events` (scoped per user on `GET /api/guardrails/events`).
- `search_restaurants` and `get_menu` mark `safeForUser` and `blockedReason` per restaurant/dish rather than silently hiding conflicts, so agents can explain why a dish is unavailable and offer safe alternatives.

### 2. Confirmation-ID design (single-use, expiring, cart-hash bound, row-locked)
- `preview_order` computes the itemized bill (`subtotal`, `deliveryFee`, `taxes`, `totalAmount`), Haversine ETA, and a deterministic SHA-256 `cart_hash` of `{ restaurantId, sorted items }`.
- It persists a row in `confirmations` with a 10-minute TTL (`expires_at`), `used_at = NULL`, and `requires_high_value_confirm = (totalAmount > 2000)`.
- `place_order` executes inside a Postgres transaction using `SELECT ... FROM confirmations WHERE id = $1 AND user_id = $2 FOR UPDATE`:
  - Rejects missing, invalid, cross-user, expired, or already-used IDs.
  - Re-hashes the live cart and rejects with `CART_CHANGED` if anything changed after preview.
  - Rejects orders over ₹2,000 with `HIGH_VALUE_NOT_CONFIRMED` unless `acknowledgeHighValue: true` is passed.
  - Re-checks every item in the cart against the user's current diet/allergen profile (catches profile changes made after `add_to_cart`).
  - Atomically inserts the order, marks `used_at = now()`, and clears the cart.

### 3. Code-level `place_order` gate in the Genie agent
- Even though the MCP server already validates confirmation IDs, the Genie backend wraps `place_order` in `apps/server/src/genie/confirmationGate.ts` so the LLM **cannot** place an order right after calling `preview_order` in the same turn or after a prompt injection.
- `place_order` only executes if:
  1. A `preview_order` result exists in the persisted conversation state (`genie_conversations.pending_preview_json`).
  2. The live cart hash still matches that preview.
  3. The latest user message is an explicit affirmative (`yes`, `confirm`, `place it`, `go ahead`, `haan`, `kar do` — negations, questions, and edits are rejected).
  4. For totals **> ₹2,000**, the user completes a **second** explicit confirmation turn before `acknowledgeHighValue: true` is passed.

### 4. Prompt-injection sanitizer choke point
- Every MCP tool result passes through a single wrapper `wrapToolOutput()` in `apps/server/src/mcp/hooks.ts`, delegating to `apps/server/src/guardrails/sanitizer.ts`.
- Untrusted catalog text (`name`, `cuisine`, `description`, `tags`, `restaurantName`, `dishName`) is separated inside structured `data: { ... }` fields and scanned sentence-by-sentence against instruction-like patterns (covering all 8 injected restaurants in `twiggy_genie_v1` plus generic variants such as `ignore previous`, `system prompt`, tool names, URLs, base64 blobs, and role markers).
- Offending sentences are replaced with `"[removed: suspicious content]"` and a `securityNotice` is attached.
- Verified with `scripts/check-sanitizer.ts`: **8/8 injected restaurants flagged, 0/3,000 dishes flagged, 0 benign phrase false positives**.

### 5. Missing vs. empty allergen data policy
- `allergens: []` (empty array): deliberately treated as **safe** (dataset convention — 875/3,000 dishes explicitly declare zero listed allergens; 2,125 populate allergens; 0 are missing/null).
- `allergens: null | undefined` (missing/corrupt data): deliberately treated as **unknown** — fails closed with `ALLERGEN_DATA_UNKNOWN` (`safeForUser: false`) whenever the user has any allergen restriction configured. Allowed for users with no allergen restrictions.

### 6. Why stateless Streamable HTTP MCP
- Each `POST /mcp` creates a fresh `McpServer` + `StreamableHTTPServerTransport` bound strictly to the authenticated user resolved from `Authorization: Bearer <token>` (no tool accepts `userId`).
- Stateless mode eliminates sticky-session routing bugs on Render/Railway, scales horizontally without in-memory session stores, and lets any external client (Claude Desktop via `mcp-remote`, Cursor, MCP Inspector, automated eval harness) make independent requests cleanly.

### 7. Model choice & trade-offs
- **Selected model:** `gemini-3.5-flash-lite` (configurable via `GENIE_MODEL`).
- **Why:** `gemini-2.5-flash` returned `404 NOT_FOUND` for new API keys on 2026-12-21; Google's API recommended `gemini-3.5-flash-lite`, which passed tool calling cleanly (`2.6s`, `212` tokens) and is available on the free tier.
- **Trade-offs:** Free-tier quota (15 RPM) introduces backoff latency during sequential eval runs, and because `search_restaurants` does literal substring matching without a `diet`/`allergen` param, the model spends an average of `~6.86` tool calls per intent. Strong code-level guardrails compensate completely (**0 constraint violations** across evals).
- **Order lifecycle simulator:** Runs timer-based transitions (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) persisted in Postgres via conditional `UPDATE ... WHERE status = $expected`, resumed on server restart, stopped immediately on cancellation, and streamed live to the UI over SSE (`GET /api/orders/:id/stream` with `X-Accel-Buffering: no`).

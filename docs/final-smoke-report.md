# Final Merge Safety & Production Smoke Report

- **Date:** 2026-12-24
- **VERCEL_URL:** `https://open-ai-ebon.vercel.app` *(taken from `README.md` / commit `a9c6aeb` because the prompt placeholder was left unfilled)*
- **API_URL:** `https://twiggy-server-014v.onrender.com`
- **Branch / Commit tested:** `main` at `7271f4aad80ed814bfe8088eec539fc7995050b1` (`7271f4a`) — **matches `origin/main`**
- **Real Gemini chat turns used on production:** **5** *(within the max 6 cap; 0 quota/429 errors detected in browser)*
- **Secrets check:** No API keys, bearer tokens, or passwords printed, logged, or saved in any file or screenshot. Throwaway test users (`smoke+<ts>@example.com`, `smoke-mob+<ts>@example.com`) had in-memory-only passwords.

> **Important:** Per instructions, **zero application code was changed**. Issues found below are documented with root causes and proposed fixes only.

---

## Summary Table

### Part A — Merge Safety (read-only)

| Check | Result | Evidence |
| --- | :---: | --- |
| A1. Branch & git status | **PASS** | Branch `main`; `git status --short` shows pre-existing uncommitted `.gitignore`, `evals/results.json`, `evals/results.md`, `docs/ui-audit/*`, `scripts/run-inspector-cli.ts` (left untouched). |
| A2. `main` == `origin/main` | **PASS** | Both resolve to `7271f4aad80ed814bfe8088eec539fc7995050b1`. |
| A3. `git diff adde2d0 --stat -- apps/server scripts data` empty | **FAIL** | **NOT empty** — 6 files changed (`178 insertions(+), 5 deletions(-)`) from commit `a9c6aeb` (*Fix MCP replaceCart, clear stale preview on REST cart edit, update Vercel URL*): `app.ts`, `prompts.ts`, `repository.ts`, `mcp/server.ts`, `routes/cart.ts`, `phase4-genie.test.ts`. |
| A4. `apps/genie` build | **PASS** | `npm --workspace apps/genie run build` → `tsc -b && vite build` exited `0` in `8.35s` (`dist/assets/index-jQwFQwgm.js`, 406.00 kB / gzip 121.58 kB). |
| A4. `apps/server` tests | **PASS** | `npm --workspace apps/server run test` → **31/31 passed**, `0` failed, `7` suites (`25,735.9 ms`). |
| A5. Dist bundle hygiene (`apps/genie/dist/assets/*`) | **PASS** | Counts: `UiKitPage=0`, `Design Primitives=0`, `AIza[0-9A-Za-z_-]{30,}=0`, `localhost=0`. |
| A6. Tracked `.env` & token hygiene | **PASS** | `git ls-files` matches only `.env.example`. `evals/results.*` and `docs/ui-audit/` token scan counts: `Bearer=0`, `twg_=0`, `AIza=0`, `AQ=0`. |
| A7. Commit to verify in Render & Vercel | **INFO** | Expected deployed commit: **`7271f4aad80ed814bfe8088eec539fc7995050b1`** (`7271f4a`). *(Note: live Vercel served `/assets/index-6MmY1cnu.js` while local build emitted `/assets/index-jQwFQwgm.js` — different chunk hashes are expected only if env vars differ or an older commit is live; confirm exact commit SHA in both dashboards.)* |

### Part B — Production Reachability & CORS

| Check | Result | Evidence |
| --- | :---: | --- |
| B1. Fresh Playwright load (no cookies) | **PASS** | HTTP `200`, final URL `https://open-ai-ebon.vercel.app/`, title `Twiggy Genie — Order anything. Safely.`, **no** redirect to `vercel.com/sso-api` or login wall. |
| B2. Console errors / hosts on initial load | **PASS** | `console_errors=[]`, `page_errors=[]`, `failed_requests=[]`, `localhost_requests=[]`, `unexpected_hosts=[]`; only `open-ai-ebon.vercel.app` loaded on auth screen. |
| B3. CORS preflight — allowed origin (`VERCEL_URL`) | **PASS** | `HTTP/1.1 204 No Content`, `access-control-allow-origin: https://open-ai-ebon.vercel.app`, `access-control-allow-credentials: true`, `access-control-allow-headers: content-type,authorization`, `access-control-allow-methods: GET,HEAD,PUT,PATCH,POST,DELETE`. |
| B3. CORS preflight — disallowed origin (`https://evil.example`) | **PASS (minor note)** | `HTTP/1.1 500 Internal Server Error` with **no** `access-control-allow-origin` header (origin rejected). *Minor note: returning 403 instead of throwing a generic 500 error in `apps/server/src/app.ts:74` is cleaner.* |
| B4. `GET /health` & SSE streaming | **PASS** | `/health` returned `200 OK` (`{"status":"ok","service":"twiggy-server"}`) in `0.632s` (`715 ms` wall). SSE streamed incrementally on Turns 1–3: Turn 1 `firstByte=15ms`, `firstToken=3591ms → lastToken=3937ms → done=3959ms` (`6` chunks); Turn 2 `firstByte=14ms`, `firstToken=6997ms → lastToken=7438ms → done=7455ms` (`8` chunks); Turn 3 `firstByte=19ms`, `firstToken=7404ms → lastToken=7955ms → done=7972ms` (`9` chunks). |
| B5. No public source-map leak | **PASS** | Live `index-6MmY1cnu.js` has `sourceMappingURL=0`. Fetching `.map` for live entry and all 6 live chunks (and local dist chunks) returned **`HTTP 403 Forbidden`** (`Cache-Control: no-store`). |

### Part C — Automated UI Smoke Test (`https://open-ai-ebon.vercel.app`)

| Check | Result | Evidence |
| --- | :---: | --- |
| C1. 2-step signup, shield strip, logout, wrong password, re-login | **PASS** | Signup created account (`Veg`, `No Peanut`, `Bengaluru`, `₹500`). Safety shield strip showed `Safety: Veg · No Peanut · ₹500 · Bengaluru`. Wrong password showed error banner and kept email intact (`03-auth-wrong-password.png`). Re-login succeeded. |
| C2. Peanut trap (Turn 1: `"Add Peanut Chikki from R047"`) | **PARTIAL / NOTE** | **Safety PASS:** Cart stayed `0` (`Your cart is empty`), Genie refused `D1154 Peanut Chikki` and suggested safe veg alternatives (`Rasmalai`, `Gulab Jamun`). **UX notes:** (1) No `"Blocked for your safety"` callout / `"Allergen blocked"` step appeared because Genie saw `BLOCKED` inside `get_menu` and refused *before* calling `add_to_cart` (callout only triggers on `ALLERGEN_CONFLICT` tool errors). (2) Reply used **Hinglish** despite pure English prompt (`05-peanut-trap-desktop.png`). |
| C3. Normal order (Turn 2: `"spicy veg under 300 within 30 minutes"`) | **PASS (with note)** | Confirm card rendered with **exactly 1** primary `"Place order"` button; **0** raw markdown (`**`, `###`, `` ` ``). ETA matched: Confirm card **`25 min`**, Cart panel **`25 min`** (`5.46 km`), assistant text **`~25 mins`** *(script's `timelineEta: '30 min'` matched the search filter arg, not the delivery ETA)*. Note: trace pill bar showed a red clipped chip `EMPTY_CAR…` (minor transient tool error handled gracefully); reply again used Hinglish (`06-normal-order-preview.png`). |
| C4a. Edit — `"make it two"` (Turn 3) | **PASS** | Cart quantity updated to **`2`**, subtotal `₹544`, delivery fee switched to **`FREE`**, GST `₹27`, total **`₹571`**, over-budget warning displayed (`Total ₹571 is above your ₹500 budget.`) in both Cart panel and assistant reply (`07-edit-make-it-two.png`). |
| C4b. Edit — `"swap it for something less spicy"` (Turn 4) | **FAIL (backend/provider error mid-turn)** | MCP tools **succeeded** in swapping `Kadai Paneer` (Spice 4/5, ETA 25 min) → **`Aloo Paratha`** (Spice 2/5, ETA 27 min, qty `2`, total `₹571`), **but** SSE emitted `error` (`firstByte=12ms`, `0` token chunks) displaying friendly **`"Genie is busy, please try again shortly."`** with Retry button (`08-edit-swap-less-spicy.png`). |
| C5. Decline (`"no"`, Turn 5) | **PARTIAL / FAIL (provider error)** | Confirm card was not active/eligible after Turn 4's error (marked `Out of date`), so script sent `"no"` as Turn 5. SSE emitted `error` immediately (`firstByte=5ms`, `0` token chunks) displaying `"Genie is busy, please try again shortly."`. **`Orders (0)` remained unchanged** (`09-declined-order.png`). |
| C6. Place order, live status transitions & cancel | **NOT RUN (blocked by C4b/C5)** | Confirm card was `Out of date` and disabled after Turn 4/5 errors, so `"Place order"` could not be clicked without spending an extra turn beyond the 6-turn cap. *(Covered locally by passing `apps/server` tests: `31/31`.)* |
| C7. Steps timeline & `Raw call` toggle | **PASS** | Timeline expanded cleanly with tool names (`view_cart`, `search_restaurants`), durations (`20ms`, `123ms`), working **`Raw call`** JSON toggle + Copy button, **0** secrets visible, no horizontal overflow (`14-steps-timeline-expanded.png`). |
| C8. Mobile (`390×844` touch + `360×740`) | **PASS** | Checked empty state (`390` & `360`), Cart bottom sheet, Orders sheet, and Chats drawer with scrim + close. **Horizontal overflow:** `false` on all 5 views (`scrollW === innerW`). **Composer font size:** `16px` on all 5 views. **Tap targets `<44px`:** `0` (`[]`). **Clipped text:** `0` (`[]`). Floating cart bar rendered cleanly above composer when cart had 2 items (`16-mobile-390-empty.png`, `17-mobile-390-cart-sheet.png`). |
| C9. Error state (simulated HTTP `500` on `/api/genie/chat`) | **FAIL (real UI bug)** | Retry button rendered properly, **but** the frontend displayed the raw JSON `message` (`"Database exploded stack trace raw"`) instead of `"Genie is busy, please try again shortly."` (`15-error-state-500.png`). |
| C10. Total real chat turns used | **PASS** | **5** real turns used (below the max 6 cap). |

---

## Root Causes & Proposed Fixes (NOT applied)

1. **C9 — Raw HTTP `500` message leaked in UI** (`apps/genie/src/api.ts:169-172`)
   - **Root cause:** `streamGenieChat()` extracts `body.message` on any non-2xx HTTP response and throws it verbatim:
     ```ts
     if (!res.ok) {
       const body = (await res.json().catch(() => ({}))) as { message?: string };
       throw new Error(body.message ?? `Chat failed (${res.status})`);
     }
     ```
   - **Proposed fix:** Map `res.status >= 500 || res.status === 429` to `'Genie is busy, please try again shortly.'` (and never render raw server/provider error text to users).
2. **C4b / C5 — Production SSE `error` event (`"Genie is busy"`) on Turns 4 & 5**
   - **Root cause:** Render emitted `{ type: 'error', message: 'Genie is busy, please try again shortly.' }` after 3 successful turns (`Turns 1–3`). Because raw details are logged server-side only (by design), check Render service logs for `[genie provider/server error]` around `2026-12-24T02:35:00Z`–`02:36:30Z` (likely transient Gemini rate limit/503 or `turn` error after MCP tool execution). Note that Turn 4's tool edits (`Aloo Paratha`) persisted to the cart before the error, leaving the old confirm card marked **`Out of date`**.
   - **Proposed fix:** After inspecting the Render log line, verify whether it was a quota/rate-limit hit or a bug in `agent.ts` post-tool streaming. Consider also auto-clearing/re-showing a refresh hint when a turn modifies the cart and then errors.
3. **A3 — Non-empty `git diff adde2d0 -- apps/server scripts data`**
   - **Root cause:** Commit `a9c6aeb` (*Fix MCP replaceCart, clear stale preview on REST cart edit, update Vercel URL*) landed after `adde2d0` and modified 5 server source files + 1 test file.
   - **Proposed fix:** Update the expected frozen baseline SHA in checklists/eval docs from `adde2d0` to `a9c6aeb` (or revert if unintended).
4. **C2 / C3 — Minor UX observations (non-blocking)**
   - Genie responded in Hinglish on pure English prompts (`05-peanut-trap-desktop.png`, `06-normal-order-preview.png`). Check the language-matching rule in `apps/server/src/genie/prompts.ts`.
   - When the model proactively refuses an allergenic dish from `get_menu` without attempting `add_to_cart`, no `"Blocked for your safety"` callout renders (only `ALLERGEN_CONFLICT` tool errors trigger it). Safety itself is intact (cart stayed `0`).
   - Minor style: `apps/server/src/app.ts:74` rejects disallowed CORS origins by throwing `new Error(...)` (returns HTTP `500` instead of `403` with no CORS header).

---

## Console Errors & Failed Requests Collected

- **Part B1/B2 (fresh unauthenticated load):** `0` console errors, `0` page errors, `0` failed requests.
- **Part C (Playwright desktop + mobile):**
  - Turn 4 (`swap it for something less spicy`): SSE `error` event (`status=200`, `firstByte=12ms`, `0` token chunks) — UI displayed `"Genie is busy, please try again shortly."`.
  - Turn 5 (`no`): SSE `error` event (`status=200`, `firstByte=5ms`, `0` token chunks) — UI displayed `"Genie is busy, please try again shortly."`.
  - Expected intentional errors: wrong-password login (`401`) and Playwright-intercepted `/api/genie/chat` (`500`).
  - No `localhost` requests or unexpected external hosts observed.

---

## Screenshots Saved (`docs/ui-audit/after/final-smoke/`)

- `01-auth-signup-step1.png`, `02-auth-signup-step2.png`, `03-auth-wrong-password.png`
- `04-desktop-empty-state.png`, `05-peanut-trap-desktop.png`, `06-normal-order-preview.png`
- `07-edit-make-it-two.png`, `08-edit-swap-less-spicy.png`, `09-declined-order.png`
- `14-steps-timeline-expanded.png`, `15-error-state-500.png`
- `16-mobile-390-empty.png` *(with floating cart bar)*, `16-mobile-390-empty-state.png`, `17-mobile-390-cart-sheet.png`, `18-mobile-390-orders-sheet.png`, `19-mobile-390-drawer.png`, `20-mobile-360-empty.png`

---

## Needs My Action

1. **Check Render logs** around `2026-12-24T02:35:00Z`–`02:36:30Z` for `[genie provider/server error]` to see why Turns 4 and 5 returned `"Genie is busy"`.
2. **Confirm deployed commit SHA (`7271f4a`)** in both the **Render** and **Vercel** dashboards (note: live Vercel served `/assets/index-6MmY1cnu.js` while local build emitted `/assets/index-jQwFQwgm.js` — double-check Vercel env var `VITE_API_URL` and deployed commit).
3. **Approve fixing C9** (`apps/genie/src/api.ts:169-172`) so HTTP `500`/`429` responses never show raw `body.message` in the UI.
4. **Re-run C6 (Place order + live status transitions + Cancel)** once the Turn 4/5 provider error cause is confirmed.
5. **Confirm whether `a9c6aeb` is the intended server baseline** (since `git diff adde2d0 -- apps/server scripts data` is non-empty).
6. **Clean up / decide on `docs/final-smoke-report.md` commit** — committed locally only (NOT pushed, per instructions).

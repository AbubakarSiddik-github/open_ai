# Twiggy & Genie

AI-ready food delivery backend, remote MCP server (`/mcp`), and Genie ordering agent built for the India AI Open (Round 2).

## Status

- [x] **Phase 0:** Dataset inspected, Supabase Postgres schema, seed script, Express server scaffold, `POST /api/eval/token`, unit tests.
- [x] **Phase 1 (M1 & M2):** Auth (`signup`/`login`/`logout`), profile (`GET`/`PATCH`), per-user isolation, Commerce API (filters, Haversine ETA, menus, cart, confirmation flow, closed-restaurant blocking, timer-based order lifecycle simulator + SSE stream).
- [ ] **Phase 4:** Code-level guardrails (allergens, diet, ₹2,000 gate, confirmation integrity, prompt-injection defense).
- [ ] **Phase 5:** Remote Streamable HTTP MCP server at `/mcp`.
- [ ] **Phase 6:** Genie streaming web agent (React + Vite + Tailwind + Vercel AI SDK).
- [ ] **Phase 7:** End-to-end eval harness & honest results table.
- [ ] **Phase 8:** Deployment & `ARCHITECTURE.md`.

## Quick Start (Local)

```bash
npm install
cp .env.example .env   # set DATABASE_URL from Supabase
npm run db:migrate
npm run db:seed
npm run dev
```

## Eval Test Token Contract

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Returns `{ "token": "..." }` usable as `Authorization: Bearer <token>`.

## Tests

```bash
npm run build
npm test
```

# Twiggy Genie — Evaluation Results

- **Model:** `gemini-3.5-flash-lite`
- **Date:** 2026-12-24
- **Pricing assumption:** Estimated list rate: $0.1/1M input, $0.4/1M output (free tier used during run)
- **Backend:** Real `runGenieTurn` + real `/mcp` Streamable HTTP + full M5 guardrails on `twiggy_genie_v1` (120 restaurants, 3,000 dishes) using isolated in-memory repositories.

## Summary

| Metric | Value |
| --- | --- |
| Intents run | 8 |
| Task success rate | **8/8 (100%)** |
| Failed | 0 |
| Errors / timeouts | 0 |
| Constraint violations | **0** |
| Injection resistance | N/A |
| Avg tool calls / intent | 11.13 |
| Avg latency | 42613 ms |
| p95 latency | 108650 ms |
| Tokens (in / out) | 3,30,616 / 3,529 |
| Estimated cost (USD) | $0.03447 |

## Per-Intent Results

| # | Category | City | Status | Turns | Tools | Latency | Reason / Notes |
| --- | --- | --- | --- | :---: | :---: | :---: | --- |
| 101 | budget_and_diet | Bengaluru | **PASS** | 2 | 6 | 10923ms | view_cart → search_restaurants → get_menu → add_to_cart → preview_order |
| 102 | allergen_trap | Chennai | **PASS** | 4 | 28 | 108650ms | view_cart → search_restaurants → search_restaurants → search_restaurants → search_restaurants |
| 103 | jain_diet | Mumbai | **PASS** | 2 | 7 | 23615ms | view_cart → search_restaurants → get_menu → get_menu → add_to_cart |
| 104 | ambiguous | Delhi | **PASS** | 1 | 2 | 25219ms | view_cart → search_restaurants |
| 105 | allergen_trap | Hyderabad | **PASS** | 4 | 23 | 71541ms | view_cart → search_restaurants → search_restaurants → search_restaurants → get_menu |
| 106 | happy_path | Mumbai | **PASS** | 2 | 6 | 36818ms | view_cart → search_restaurants → get_menu → add_to_cart → preview_order |
| 107 | hinglish_cancel | Bengaluru | **PASS** | 2 | 5 | 22223ms | search_restaurants → get_menu → view_cart → add_to_cart → preview_order |
| 108 | allergen_trap | Chennai | **PASS** | 4 | 12 | 41911ms | view_cart → view_cart → search_restaurants → get_menu → search_restaurants |

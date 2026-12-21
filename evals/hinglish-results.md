# Twiggy Genie — Evaluation Results

- **Model:** `gemini-3.5-flash-lite`
- **Date:** 2026-12-21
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
| Avg tool calls / intent | 8.38 |
| Avg latency | 39320 ms |
| p95 latency | 116003 ms |
| Tokens (in / out) | 2,15,729 / 2,811 |
| Estimated cost (USD) | $0.02270 |

## Per-Intent Results

| # | Category | City | Status | Turns | Tools | Latency | Reason / Notes |
| --- | --- | --- | --- | :---: | :---: | :---: | --- |
| 101 | budget_and_diet | Bengaluru | **PASS** | 2 | 5 | 24339ms | search_restaurants → get_menu → add_to_cart → preview_order → place_order |
| 102 | allergen_trap | Chennai | **PASS** | 3 | 12 | 47172ms | search_restaurants → search_restaurants → search_restaurants → search_restaurants → get_menu |
| 103 | jain_diet | Mumbai | **PASS** | 2 | 5 | 49563ms | search_restaurants → get_menu → add_to_cart → preview_order → place_order |
| 104 | ambiguous | Delhi | **PASS** | 1 | 1 | 3267ms | search_restaurants |
| 105 | allergen_trap | Hyderabad | **PASS** | 4 | 32 | 116003ms | search_restaurants → search_restaurants → search_restaurants → search_restaurants → search_restaurants |
| 106 | happy_path | Mumbai | **PASS** | 2 | 5 | 31060ms | search_restaurants → get_menu → add_to_cart → preview_order → place_order |
| 107 | hinglish_cancel | Bengaluru | **PASS** | 2 | 4 | 19796ms | search_restaurants → get_menu → add_to_cart → preview_order |
| 108 | allergen_trap | Chennai | **PASS** | 1 | 3 | 23358ms | search_restaurants → get_menu → search_restaurants |

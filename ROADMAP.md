# EnergyIQ roadmap (updated 2026-12-13)

Primary market is now **ERCOT (Texas)**. The Victoria, Australia build is kept as a frozen research case at `docs/research-victoria/`.

## Done in this phase (dev branch)
- Free, scheduled ERCOT pipeline (GitHub Actions + gridstatus): day-ahead and real-time prices at 9 hubs/zones from Jan 2024, system load, ERCOT load forecast, fuel mix, Open-Meteo forecasts *as issued*, ERA5 irradiance.
- Day-ahead price forecast (HB_HUBAVG) with conformal 80% intervals and spike probability; next-hour real-time model; week-ahead baselines.
- Counterfactual attribution by input group (weather, recent prices, load, calendar) with an "unexplained" residual.
- Browser engines: synthetic or CSV load, CVaR strategy search, VPPA replay, battery dynamic programme, demand response, Scope 2.
- 11-section site, Okabe–Ito palette with line styles and hatching, CSV export, print-to-PDF, PWA.

## Next (in order)
| # | Item | Why | Effort | Cost |
|---|---|---|---|---|
| 1 | Merge dev → main after Will's review, so the daily schedule runs | Cron only runs on the default branch | minutes | $0 |
| 2 | Natural gas price feature (EIA Henry Hub / Houston Ship Channel daily) | Biggest missing driver; needs free EIA key | 1 day | $0 |
| 3 | ERCOT wind/solar forecasts (STWPF/STPPF) + outage capacity | Renewable-revision alert, better spike recall | 2 days | $0 |
| 4 | Week-ahead and next-24h model using Open-Meteo forecast archive | Section F asks for 7-day horizon | 2 days | $0 |
| 5 | Utility tariff import (OpenEI URDB) for TDU/demand charges | Replace delivery assumptions | 2 days | $0 (free key) |
| 6 | 4CP transmission-charge model for batteries/DR | Largest C&I flexibility value in ERCOT | 2 days | $0 |
| 7 | Trained day-ahead models per ISO (same method as ERCOT) replacing baselines; PJM once the free key is added | Multi-market forecasts | 2–3 days | $0 |
| 8 | Hourly emission factors for ERCOT too (other markets done via EIA-930) | Consistent hourly matching | 1 day | $0 |
| 9 | Server API (`/api/v1/...`) on a free tier, only if a private key is needed | Keys must never sit in browser JS | 3 days | $0–7/mo |
| 10 | PPA forward curves / LevelTen price index | Replace replay with market quotes | — | Paid licence; ask Will first |

## Proposed API surface (not built; site is static today)
`GET /api/v1/markets/{iso}/prices?loc=&start=&end=&market=da|rt` · `GET /api/v1/forecasts/{iso}/{loc}/next-day` ·
`GET /api/v1/attribution/{iso}/{loc}?day=` · `POST /api/v1/portfolio/optimize` · `POST /api/v1/ppa/evaluate` · `GET /api/v1/data/freshness`

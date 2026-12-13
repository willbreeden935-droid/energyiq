# EnergyIQ

Electricity procurement intelligence for US businesses. EnergyIQ covers every US power market and region: ERCOT, CAISO, MISO, PJM, NYISO, ISO-NE and SPP wholesale prices, plus demand, fuel mix and hourly carbon for the non-market Southeast, Northwest and Southwest. For ERCOT it forecasts the next day with a trained model and honest error bars, explains price moves, and tests fixed, index, solar VPPA, battery and demand-response options against a company's own load, in plain English.

**Website:** https://willbreeden935-droid.github.io/energyiq/ (installable as an app). The live site is the ERCOT version; nationwide coverage is on the `dev` branch until approved. The earlier Victoria prototype is kept at `docs/research-victoria/`. A market selector in the sidebar switches between markets.

## Status (2026-12-13)
| Area | Status |
|---|---|
| ERCOT prices (DA + RT, 9 locations, Jan 2024 →), load, load forecast, fuel mix, weather forecasts as issued | **Functional**: refreshed by a free daily GitHub Actions job (recent, not real-time) |
| Day-ahead forecast (hub average) with 80% range and spike probability; next-hour RT model | **Functional**, walk-forward tested (MODEL_CARD.md) |
| Week-ahead forecast | **Partial**: baselines only |
| Price movement attribution | **Functional** (model associations, not causes) |
| Load analysis (facility types or meter CSV) | **Functional**; facility profiles are **simulated** |
| Procurement optimizer (fixed/index/VPPA/RECs, CVaR) | **Functional**; fixed quotes illustrative unless entered |
| PPA analyzer | **Functional** as historical replay; no forward curves |
| Battery / demand response | **Functional** (perfect-foresight upper bound); 4CP **not implemented** |
| Carbon (location, market, hourly, annual, avoided) | **Functional**: ERCOT uses annual eGRID factors; other markets and regions use hourly intensity from EIA-930 fuel mix × EIA CO2-per-kWh factors (CO2 only, combustion only) |
| Alerts (spend, expiry, spike in flexible hours, PPA quote) | **Functional**; renewable-forecast revisions **blocked** (data not ingested) |
| CAISO, MISO, NYISO, ISO-NE, SPP prices (DA + RT, hubs/zones, back to 2024 as the backfill completes) | **Functional**, daily job (`ingest-us.yml`); forecasts are **baselines only** (28-day same-hour median with empirical range), no trained model yet |
| PJM prices | **Blocked** until a free PJM Data Miner key is saved as the `PJM_API_KEY` Actions secret; PJM demand, mix and carbon work now via EIA-930 |
| Southeast, Northwest, Southwest (no wholesale market) | **Partial**: demand, EIA day-ahead demand forecast, fuel mix, hourly carbon, weather; no spot prices exist to show |
| Server API, AI explainer | **Not implemented** (needs a server for keys) |

## Layout
`ingest/` ERCOT, US-market and weather ingest · `engine/us/` per-market bundles · `engine/ercot/` models and procurement engines · `docs/` website (`js/engine.js` browser engine, `js/app.js` UI, `data/ercot/` built JSON) · `tests/` pytest + Playwright smoke · `engine/` (top level) and `docs/research-victoria/` Victoria research case.

## Run locally
See DEPLOYMENT.md. Short version: `python -m pytest -q` then `cd docs && python -m http.server 8000`.

## Docs
AUDIT · ROADMAP · COMPETITIVE_ANALYSIS · DATA_CATALOG · MODEL_CARD · API_SETUP (+ `.env.example`) · RESEARCH_METHODOLOGY · CHANGELOG · TEST_RESULTS · DEPLOYMENT. Earlier Victoria docs: METHODOLOGY, VALIDATION_REPORT, DATA_SOURCES.

Decision support only. EnergyIQ never trades, signs contracts or sends data anywhere.

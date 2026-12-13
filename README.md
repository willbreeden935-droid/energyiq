# EnergyIQ

Electricity procurement intelligence for Texas businesses. EnergyIQ reads ERCOT wholesale prices, forecasts the next day with honest error bars, explains price moves, and tests fixed, index, solar VPPA, battery and demand-response options against a company's own load, in plain English.

**Website:** https://willbreeden935-droid.github.io/energyiq/ (installable as an app). The ERCOT version is on the `dev` branch until approved; the live site still shows the earlier Victoria prototype, now kept at `docs/research-victoria/`.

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
| Carbon (location, market, hourly, annual, avoided) | **Functional** with annual eGRID factors; hourly factors **not implemented** |
| Alerts (spend, expiry, spike in flexible hours, PPA quote) | **Functional**; renewable-forecast revisions **blocked** (data not ingested) |
| PJM / MISO / CAISO | **Not implemented** (planned via gridstatus) |
| Server API, AI explainer | **Not implemented** (needs a server for keys) |

## Layout
`ingest/` ERCOT + weather ingest · `engine/ercot/` models and procurement engines · `docs/` website (`js/engine.js` browser engine, `js/app.js` UI, `data/ercot/` built JSON) · `tests/` pytest + Playwright smoke · `engine/` (top level) and `docs/research-victoria/` Victoria research case.

## Run locally
See DEPLOYMENT.md. Short version: `python -m pytest -q` then `cd docs && python -m http.server 8000`.

## Docs
AUDIT · ROADMAP · COMPETITIVE_ANALYSIS · DATA_CATALOG · MODEL_CARD · API_SETUP (+ `.env.example`) · RESEARCH_METHODOLOGY · CHANGELOG · TEST_RESULTS · DEPLOYMENT. Earlier Victoria docs: METHODOLOGY, VALIDATION_REPORT, DATA_SOURCES.

Decision support only. EnergyIQ never trades, signs contracts or sends data anywhere.

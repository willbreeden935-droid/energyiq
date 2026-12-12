# EnergyIQ

An explainable electricity procurement advisor. It models how wholesale market moves reach a specific company's bill
(through its sites, load shape and contracts), compares procurement strategies on expected cost and tail risk (CVaR),
analyses virtual PPAs, estimates Scope 2 emissions and replays market events as company-specific alerts.

**Live website:** https://willbreeden935-droid.github.io/energyiq/ — installable as an app (Chrome/Edge: install icon in the address bar; iPhone: Share → Add to Home Screen).

## What works today (functional core)
| Module | Status |
|---|---|
| Data pipeline (AEMO VIC1 daily price/demand + BOM weather; OWID/Ember grid carbon, 200+ countries) | ✅ validated schema |
| Day-ahead forecasting (gradient boosting + 5 baselines, conformal 80% intervals, spike classifier) | ✅ walk-forward tested |
| Monthly-horizon reference forecasts | ✅ |
| Company digital twin (sites, load shape, fixed/index/VPPA, missing-term flags) | ✅ |
| Optimiser (hedge %, PPA %, certificates; mean + λ·CVaR95; renewable target; budget check) | ✅ |
| VPPA engine (settlement, capture price, negative-price clause, break-even strike) | ✅ |
| Scope 2 (location/market-based, no double counting) | ✅ |
| Market monitor (spikes, negative prices, heat, demand records, de-duplicated) | ✅ historical replay |
| Historical savings lab (quarterly decisions, no look-ahead) | ✅ |
| AI advisor (Claude, opt-in, summary numbers only) | ✅ in website |
| Live ISO/EIA/ENTSO-E feeds, hourly data, tariffs, contract upload | ⏳ see ROADMAP.md |

## Install and run (MacBook or any machine with Python 3.10+)
```bash
python3 -m venv .venv && source .venv/bin/activate
pip install pandas numpy scikit-learn pytest
python run_all.py          # ~30 s: forecasts, backtests, events → data/processed/
python -m pytest -q tests  # 5 tests
cd docs && python -m http.server 8000   # open http://localhost:8000
```
To rebuild `site/data.json` after changing data, run `python scripts/build_site_data.py`.

## Deploy
The site in `docs/` is fully static and served by GitHub Pages (Settings → Pages → branch `main`, folder `/docs`).
It is a Progressive Web App (manifest + offline service worker), so it installs as an app today and can be wrapped
for app stores later (e.g. Capacitor or PWABuilder) or as a desktop app (Tauri/Electron) without rewriting it.
The AI-advisor box only appears when the page runs inside Claude; elsewhere it is hidden.

## Docs
CLAUDE.md · ROADMAP.md · DATA_SOURCES.md · METHODOLOGY.md · VALIDATION_REPORT.md · COMPETITIVE_ANALYSIS.md · MASTER_PROJECT_MEMO.md

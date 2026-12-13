# EnergyIQ — technical and commercial audit (2026-12-13)

Scope: repository `willbreeden935-droid/energyiq` at `main` (commit before the ERCOT upgrade) and the live site
https://willbreeden935-droid.github.io/energyiq/. Audit method: code reading, `pytest`, and a Playwright run of every
view at 1280 px and 390 px (Chrome, swiftshader WebGL).

## 1. Architecture as found
| Layer | What exists |
|---|---|
| Frontend | One static page `docs/index.html` (vanilla JS, hand-drawn SVG charts), `docs/data.json` (124 KB), PWA manifest + service worker, three.js globe from cdnjs |
| Engine | Python package `engine/` (pipeline, forecasting, twin, optimizer, ppa, carbon, monitor, backtest); `run_all.py` writes `data/processed/` |
| Backend / DB | None. All computation runs offline (Python) or in the browser (JS) |
| Deployment | GitHub Pages from `main:/docs`; no CI, no scheduled jobs |
| Tests | 5 pytest unit tests (pass) |
| Secrets | None used; none exposed |

## 2. Feature-by-feature status
| Feature | Works? | Data | Notes / problems |
|---|---|---|---|
| Landing page + globe | ✅ | NASA imagery | Decorative; three.js r128 from CDN (if CDN blocked, globe silently absent) |
| Company digital twin (sites, contract, goals) | ✅ | Synthetic sample | Daily load shape from 4 hard-coded site types; no CSV upload; no demand charges; no contract expiry |
| Advisor (strategy ranking + 10-point explanation) | ✅ | Model | Grid search, CVaR on 600 bootstrapped years. Recommendation often hits the 50% PPA cap because 2016–2020 Victorian prices were above the 55 AUD strike |
| AI advisor (Claude) | ⚠️ Partial | — | Works only inside Claude; hidden on the public site |
| Risk histogram | ✅ | Model | |
| Carbon (Scope 2) | ✅ | OWID/Ember annual | Victorian sites use Australia national intensity (understates Victoria); no hourly matching |
| Market terminal | ✅ | **Outdated**: AEMO VIC1 daily, ends 2020-10-06 | Not US, not hourly, not live |
| Forecast page | ✅ | **Precomputed** in Python | Weather features use *observed* weather (look-ahead bias); spike recall 0.20 |
| What-if sliders | ✅ | **Hard-coded rules** | 0.6 fuel pass-through, −0.4 %/1 % renewables, heat-day rule are assumptions, not estimated |
| Renewable deals (VPPA) | ✅ | Daily solar proxy | Daily resolution hides solar cannibalisation (capture price shows a premium that hourly data would likely reverse) |
| History lab | ✅ | **Precomputed** | Fixed-price offer is a proxy (trailing avg + 7 %) |
| Alerts | ✅ | Historical replay | Not live; no user thresholds; no contract-expiry alerts |
| Downloads (CSV/PDF) | ❌ | — | None |
| Desktop install | ⚠️ | — | Claude-only button; PWA install works in Chrome/Edge |

Playwright: all 12 views render at both widths, no horizontal scroll (scrollWidth = viewport), zero JS errors;
editing the fixed price re-ranks strategies on the overview.

## 3. Hard-coded numbers and assumptions found
Fixed-price premium 7 %; retail adder 12 AUD/MWh; REC price 35 AUD/MWh; VPPA strike 55 AUD/MWh; scenario
pass-through 0.6; renewables elasticity −0.4; site-type weekend/cooling factors; risk-label thresholds.
All are labelled as assumptions in the UI, but none are estimated from data.

## 4. Predictions not supported by validated models
- What-if slider effects (rules, not models).
- Spike probability (AUC 0.92 but recall 0.20 — should not drive alerts alone).
- Weather-driven forecast skill is optimistic (observed weather used as forecast).

## 5. Security and dependencies
No credentials anywhere; no user data leaves the browser (localStorage only). External runtime dependencies:
Google Fonts, cdnjs three.js r128 (old but pinned). Service worker caches same-origin files only.

## 6. Commercial assessment (summary; detail in COMPETITIVE_ANALYSIS.md)
The core idea (contract-aware exposure + CVaR procurement + VPPA settlement, with honest validation) is sound, but
an Australian 2015–2020 dataset makes it irrelevant to the target US buyer. Highest-value fix: real, recent ERCOT
hourly prices; hourly load profiles with CSV upload; hourly VPPA settlement at a hub; day-ahead price forecasts
backtested with *forecast* (not observed) weather.

## 7. Data-access limitations found
- The build sandbox cannot reach ERCOT, EIA, Open-Meteo or Grid Status directly → ingestion moved to **GitHub
  Actions** (public internet, free for public repos).
- ERCOT public MIS reports need no key; ERCOT's newer Public API needs a free account + subscription key.
- EIA (Henry Hub gas, retail prices) needs a free API key → not yet integrated.
- Historical *load forecasts* are only partly archived publicly → load-forecast features limited.
- Hourly fuel mix history is not in the free annual files → renewable-generation features limited.

## 8. Effort and cost estimates
| Item | Complexity | Running cost |
|---|---|---|
| ERCOT ingest via Actions (6-hourly) | Low | $0 (public repo Actions minutes are free) |
| Static site on Pages | Low | $0 |
| FastAPI backend (Render/Railway free tier) | Medium | $0–7/mo (free tiers sleep; paid from ~$5–7/mo — verify current pricing before buying) |
| Managed Postgres (Supabase free tier) | Medium | $0 on free tier (pauses when idle) |
| 5-minute "live" prices | Medium | needs an always-on worker → small paid tier likely |

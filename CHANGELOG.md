# Changelog

## [Unreleased] dev branch, 2026-12-13 — ERCOT phase
### Added
- ERCOT ingest (`ingest/ingest_ercot.py`) and daily GitHub Actions workflow that also rebuilds browser data; weekly backtest on Sundays.
- `engine/ercot/`: data loading/validation, day-ahead and next-hour forecasts with conformal intervals and spike classifier, group attribution, pvlib solar profile, procurement/CVaR/VPPA/battery/Scope 2 engines, procurement study.
- New 11-section website (`docs/index.html`, `docs/js/app.js`, `docs/js/engine.js`): executive briefing, live markets, price movement, forecasts, load analysis with CSV upload, optimizer, PPA analyzer, demand response & storage, carbon, alerts & watchlist, methodology.
- Colour-blind-safe design: Okabe–Ito palette, line dashes, hatched bars, symbol badges.
- CSV downloads, print-to-PDF, offline cache (sw `eiq-v4`).
- Docs: AUDIT, ROADMAP, COMPETITIVE_ANALYSIS (rewritten), DATA_CATALOG, MODEL_CARD, API_SETUP, `.env.example`, RESEARCH_METHODOLOGY, TEST_RESULTS, DEPLOYMENT.
- Tests: JS-vs-Python engine cross-checks, site-data sanity checks, Playwright smoke test; CI workflow (pytest + ruff).
### Changed
- Victoria (Australia) site moved to `docs/research-victoria/` as a research case with a banner back to the main app.
### Removed
- Opt-in AI advisor box (needs a server to hold a key; planned server-side).

## 2026-12-12
- Public GitHub Pages site and PWA; teal gauge logo; Victoria-based prototype.

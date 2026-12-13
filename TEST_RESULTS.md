# Test results (2026-12-13, dev branch)

| Suite | Command | Result |
|---|---|---|
| Python unit + cross-checks | `python -m pytest -q` | **11 passed** (5 original engine tests, 3 JS-vs-Python engine checks: battery dispatch, energy cost/VPPA, DST rule; 3 site-data checks) |
| Lint | `ruff check engine/ercot ingest tests --select E9,F63,F7,F82,F401` | clean (3 unused imports fixed) |
| Browser smoke, desktop | `node tests/e2e/smoke.js docs 1280 out/` | **PASS**: all 11 sections + landing render, 0 JS errors, no horizontal scroll, ~0.3–1.3 s first load from local server |
| Browser smoke, phone | `node tests/e2e/smoke.js docs 390 out/` | **PASS** |
| Ingest | GitHub Actions run 49127578106 | success, ~12 min, all 9 steps OK |
| Forecast backtest | `python -m engine.ercot.build docs/data/ercot --backtest` | see MODEL_CARD.md (MAE $10.54 vs best baseline $13.32) |

Manual checks: chart series distinguishable without colour (solid/dashed/dotted, hatched vs solid bars, ▲/▼ and C/D markers); times shown with CST/CDT; negative prices and off-scale spikes flagged on charts.

Not yet automated: visual regression, accessibility audit (axe), Lighthouse PWA score, end-to-end CSV upload test.

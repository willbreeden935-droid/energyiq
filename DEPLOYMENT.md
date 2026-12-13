# Deployment

## Today: static site on GitHub Pages (free)
- Repo `willbreeden935-droid/energyiq`, Pages source **main / docs**. Live: https://willbreeden935-droid.github.io/energyiq/
- `dev` holds the ERCOT rebuild; Pages serves `main` only. Merge dev → main to publish (owner approval required).
- Data refresh: `.github/workflows/ingest-ercot.yml` runs daily at 20:17 UTC (after ERCOT publishes next-day DAM prices), commits `data/ercot` and `docs/data/ercot`. Scheduled runs only fire from the default branch, so the schedule starts after the merge. Manual run: *Actions → Ingest ERCOT → Run workflow*.
- Repo growth: each daily commit adds roughly 3–7 MB of compressed data (on the order of 1–2 GB/year). If that becomes a problem, switch Pages to "GitHub Actions" deployment and publish data as a build artifact instead of committing it.
- Nationwide data: `.github/workflows/ingest-us.yml` runs daily at 20:47 UTC, one job per market (CAISO, MISO, PJM, NYISO, ISONE, SPP, EIA930) with a 50-minute fetch budget each, then builds `docs/data/us` and `docs/data/markets.json`. PJM prices need the `PJM_API_KEY` secret. Adds roughly another 5–15 MB per day.
- CI: `.github/workflows/ci.yml` runs pytest and ruff on pushes to main/dev.

## Local development
```bash
python3 -m venv .venv && source .venv/bin/activate
pip install "gridstatus==0.37.0" openpyxl requests pandas numpy scikit-learn pvlib cvxpy highspy pytest ruff
python ingest/ingest_ercot.py data/ercot            # needs open internet (ERCOT, Open-Meteo)
python -m engine.ercot.build docs/data/ercot --backtest
python -m pytest -q
cd docs && python -m http.server 8000              # http://localhost:8000
```

## Costs
| Item | Now | If scaled |
|---|---|---|
| GitHub Pages + Actions (public repo) | $0 | $0 |
| ERCOT, EIA, NOAA, URDB, PJM data | $0 | $0 |
| Open-Meteo | $0 non-commercial | paid plan for commercial use |
| Server for private keys / API (e.g. Render, Fly free tiers) | not deployed | $0–7/month |
| Paid data (Grid Status API above free tier, Electricity Maps, LevelTen) | not used | vendor pricing; needs approval |

## Security
No secrets in the repo or the browser. Company inputs stay in the visitor's `localStorage`. The AI explainer is off until a server-side proxy exists.

# Data catalog

All data is public. Nothing is labelled live: the site shows market time, retrieval time and forecast time separately.
Times are stored as UTC hour-beginning; the site converts to each market's local time with US DST.

| Dataset | File(s) | Source | Grain | Coverage (at 2026-12-13) | Licence / terms | Refresh |
|---|---|---|---|---|---|---|
| Day-ahead SPP | `data/ercot/da_hourly_annual.csv.gz`, `da_hourly_recent.csv.gz` | ERCOT NP4-180-ER (annual), NP4-190-CD (recent) via gridstatus 0.37 | hourly, 9 locations | 2024-01-01 → 2026-12-13 23:00 CST | Public ERCOT data | daily job |
| Real-time SPP | `rt_hourly_*.csv.gz` | ERCOT NP6-785-ER, NP6-905-CD; 15-min averaged to the hour | hourly, 9 locations | → 2026-12-13 09:00 CST | Public | daily job |
| System load | `load_hourly.csv.gz`, `load_today_5min.csv.gz` | ERCOT load archive, MIS | hourly / 5-min | 2024-01 → 2026-11-30 (archive lags ~2 weeks) + today | Public | daily |
| ERCOT 7-day load forecast | `load_forecast_latest.csv.gz` | ERCOT MIS (by forecast zone) | hourly | next 8 days | Public | daily |
| Fuel mix | `fuel_mix_today_5min.csv.gz` | ERCOT fuel-mix report | 5-min, today | today | Public | daily |
| Temperature forecast as issued 1 day ahead | `weather_hourly.csv.gz` | Open-Meteo Previous Runs API (`temperature_2m_previous_day1`) + archive observed | hourly, Houston, Dallas, San Antonio, Midland | 2024 → | CC BY 4.0; free tier non-commercial | daily |
| Temperature forecast next 7 days | `weather_next7d.csv.gz` | Open-Meteo Forecast API | hourly | 8 days | CC BY 4.0 | daily |
| Solar irradiance (West Texas, 30.89 N −102.88 W) | `solar_site_weather.csv.gz` | Open-Meteo archive (ERA5) | hourly | 2024 → | CC BY 4.0 / Copernicus | daily |
| Grid emission factors | constants in `engine/ercot/procure.py` | EPA eGRID2023, subregion ERCT: 736.6 lb CO2e/MWh total output, 1,247.5 lb non-baseload | annual | 2023 | US public domain | manual |
| Browser bundle | `docs/data/ercot/*.json` | built by `engine/ercot/build.py` | hourly arrays from `t0` | ~3 MB | derived | daily |
| Other ISO prices (CAISO, MISO, NYISO, ISO-NE, SPP; PJM when keyed) | `data/us/<MKT>/da.csv.gz`, `rt.csv.gz` | ISO public files via gridstatus 0.37 (`ingest/ingest_us.py`) | hourly; RT averaged to the hour; trading hubs and load zones | from 2024-01-01, filled newest-first by a time-budgeted backfill (see each `manifest.json`) | Public ISO data | daily job 20:47 UTC |
| Balancing-authority demand, demand forecast, generation by fuel | `data/us/eia930_hourly.csv.gz` | EIA-930 six-month BALANCE files | hourly, 36 BAs | 2024 → (EIA lags ~1 day) | US public domain | daily |
| Regional weather (2 cities per market) and solar site | `data/us/<MKT>/weather_*.csv.gz`, `solar_site_weather.csv.gz` | Open-Meteo previous-runs, forecast, ERA5 | hourly | 2024 → | CC BY 4.0 | daily |
| Hourly CO2 intensity (non-ERCOT) | `docs/data/us/<MKT>/series.json` `co2_kg_mwh` | derived: EIA-930 generation × EIA FAQ 74 (2023) factors: coal 2.31, gas 0.96, oil 2.46 lb CO2/kWh; others 0 | hourly | as EIA-930 | derived | daily |
| Browser bundles (all markets) | `docs/data/us/<MKT>/*.json`, `docs/data/markets.json` | built by `engine/us/build.py` | hourly arrays from 2024-01-01 | — | derived | daily |
| Victoria research case | `docs/research-victoria/data.json`, `data/raw` | AEMO/BOM via Kaggle compilation (listed DbCL-1.0, secondary source) | daily | 2015–2020 | see research case | frozen |

## Validation in the pipeline
`ingest/ingest_ercot.py` records rows, first/last timestamp, source URL and success per step in `manifest.json`; a failed step never stops the others.
`engine/ercot/data.validate_hourly` checks duplicates and gaps on a full hourly index; `tests/test_ercot_site_data.py` checks array alignment, price bounds and interval sanity before publishing.

## Known gaps
Non-ERCOT forecasts are baselines (no trained model). PJM prices need a free key. The EIA ICE bilateral price file could not be parsed, so non-market regions show no prices. No gas prices, outages, congestion/shadow prices, ancillary services, ERCOT wind/solar forecasts, or tariffs yet (see ROADMAP).
Solar output is modelled (pvlib) from ERA5 weather at one site, not metered.

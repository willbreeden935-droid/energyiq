# API setup

**Today the site needs one optional free key (PJM).** ISO public reports are fetched by the open-source `gridstatus` library and weather by Open-Meteo's keyless API, inside GitHub Actions. Copy `.env.example` to `.env` for local work; for Actions use *Settings → Secrets and variables → Actions*. Never put a key in `docs/` (served publicly) or in browser JavaScript.

| Service | Used for | Needed now? | Sign up | Cost |
|---|---|---|---|---|
| ERCOT public reports (via gridstatus) | DAM/RTM prices, load, forecast, fuel mix | Yes, no key | — | Free |
| ERCOT Public API | Official API alternative, more history | No | https://apiexplorer.ercot.com/ | Free account |
| Open-Meteo | Forecasts as issued, 7-day forecast, ERA5 | Yes, no key | https://open-meteo.com/ | Free for non-commercial use; commercial use needs a paid plan (see their pricing page) |
| EIA Open Data | Henry Hub / Houston Ship Channel gas | Planned | https://www.eia.gov/opendata/register.php | Free |
| NOAA CDO | Observed station weather | Optional | https://www.ncdc.noaa.gov/cdo-web/token | Free |
| OpenEI URDB | Utility tariffs, demand charges | Planned | https://openei.org/services/api/signup | Free |
| PJM Data Miner 2 | PJM prices | Yes, for PJM prices: save as Actions secret `PJM_API_KEY` | https://apiportal.pjm.com/ (free account, subscribe to Data Miner 2) | Free |
| CAISO OASIS, MISO, NYISO, ISO-NE, SPP public files | Other ISO prices | Yes, no key (via gridstatus) | — | Free |
| EIA-930 six-month files | Demand, day-ahead demand forecast, generation by fuel per balancing authority | Yes, no key (bulk CSV) | https://www.eia.gov/electricity/gridmonitor/ | Free |
| EPA eGRID / AVERT | Emission factors, avoided emissions | Used (eGRID constants) | https://www.epa.gov/egrid | Free |
| Grid Status hosted API | Convenience API | Optional | https://www.gridstatus.io/api | Free tier with row limits; paid above |
| Electricity Maps | Hourly carbon intensity | Optional | https://www.electricitymaps.com/ | Commercial use paid |
| WattTime | Marginal emissions | Optional | https://watttime.org/ | Free tier limited; paid |
| LevelTen | PPA price index | Optional | https://www.leveltenenergy.com/ | Paid / subscription |

Before enabling anything marked paid, check current pricing and ask the project owner.

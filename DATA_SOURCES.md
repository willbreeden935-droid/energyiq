# Data source registry

Status key: **Integrated** (in pipeline, validated) · **Verified, not yet integrated** · **Candidate** (check licence/access before use).
Nothing marked below Integrated feeds any number shown in the product.

| Source | What | Coverage / interval | Access | Status |
|---|---|---|---|---|
| AEMO NEM via compiled dataset "Daily electricity price and demand data" (Kaggle, aramacus; mirrored on GitHub) | VIC1 regional reference price (daily demand-weighted avg, AUD/MWh), demand (MWh/day), share of intervals with negative prices | 2015-01-01 → 2020-10-06, daily | Static CSV. Kaggle dataset `aramacus/electricity-demand-in-victoria-australia`, listed as **DbCL 1.0** (checked via a third-party index of Kaggle licences, Snowflake-Labs/dare-bench; re-check on Kaggle). Underlying data © AEMO, used under AEMO's copyright permissions with attribution. | Integrated |
| Australian Bureau of Meteorology (same dataset) | Melbourne min/max temperature, solar exposure (MJ/m²), rainfall, school day, holiday | Same | Same dataset; BOM data © Commonwealth of Australia (BOM), CC BY 4.0 | Integrated |
| Our World in Data energy dataset (from Ember + Energy Institute) | Grid carbon intensity gCO2e/kWh, renewables share, by country-year | 200+ countries, annual, latest 2025 | CC BY 4.0, GitHub | Integrated |
| EIA Open Data API v2 | US prices, demand, generation, gas (Henry Hub), coal, petroleum | US, hourly–annual | Free API key | Verified, not yet integrated (host blocked in build sandbox) |
| Grid Status (Python library / API) | ISO LMPs, load, fuel mix for ERCOT, CAISO, PJM, MISO, NYISO, ISO-NE, SPP | 5-min to hourly | Open-source library; hosted API has free/paid tiers | Candidate |
| ENTSO-E Transparency Platform | European day-ahead prices, load, generation, outages | 15–60 min | Free token | Candidate |
| AEMO NEMWEB / MMS | 5-minute NEM prices, outages, interconnector flows | 5-min | Public | Candidate (replaces compiled dataset) |
| NREL Annual Technology Baseline, Cambium | Technology costs; long-run marginal/average emission rates (US) | Annual scenarios | Public | Candidate |
| IRENA Renewable Power Generation Costs | LCOE / capex by technology & country | Annual | Public reports | Candidate |
| LevelTen PPA Price Index (public summaries) | Indicative P25 PPA prices by region | Quarterly | Public press summaries only | Candidate — benchmarks, never presented as executable offers |
| Electricity Maps, WattTime | Hourly average / marginal carbon intensity | Hourly | Commercial APIs with free tiers | Candidate |
| NOAA / NWS, Copernicus, NASA POWER | Weather forecasts & reanalysis, solar irradiance | Hourly | Public | Candidate |
| OpenEI Utility Rate Database | US retail tariffs | Per tariff | Public API | Candidate |
| EPA eGRID | US subregion emission factors | Annual | Public | Candidate |

## Coverage gaps (explicit)
- Only **one priced market** (Victoria, Australia) and data **ends Oct 2020**; no live prices.
- **Daily** resolution: intraday shape (solar cannibalisation, evening peaks, demand charges) not captured.
- No retail tariffs, network charges, residual-mix factors, futures curves or real PPA offers.
- Australia national carbon intensity used for Victorian sites (Victoria's grid is more carbon-intensive than the national average).

| NASA Visible Earth (via three.js example textures) | Earth day and city-lights imagery for the website globe | — | Public domain (NASA) | Used for visuals only |

# Roadmap (prioritised backlog)

**P0 — data**
1. Live adapters: EIA v2 (US), Grid Status / ISO (ERCOT, PJM, CAISO first), ENTSO-E (DE, ES, FR, NL), AEMO NEMWEB 5-minute.
2. Hourly price/load; residual-mix and hourly carbon (Electricity Maps / WattTime / eGRID / Cambium).
3. Retail tariff engine (OpenEI URDB) with demand charges and time-of-use.

**P1 — product**
4. Contract upload with AI extraction + mandatory human verification of material terms; local/private processing option.
5. Battery and onsite-solar dispatch (LP via HiGHS/CVXPY), demand response, load shifting.
6. Multi-market portfolio with basis risk between generator hub and load zone.
7. Accounts, organisation access control, retention settings; PostgreSQL/DuckDB backend, FastAPI, scheduled jobs (Prefect).

**P2 — research**
8. SHAP explanations; probabilistic models (quantile LightGBM, NGBoost); fuel-price and weather-forecast inputs.
9. Backtests across multiple markets and price regimes, with real historical fixed-price quotes where obtainable.
10. Customer discovery: 15–20 interviews; pilot with one or two firms on authorised data.

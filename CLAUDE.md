# EnergyIQ — working notes for Claude

Global energy market intelligence and corporate electricity procurement advisor (Duke MEM master's project).

## Seven research pillars (keep every change tied to one)
1. **Underutilised information** — fragmented market, weather, tariff, PPA and emissions data, combined.
2. **Corporate demand** — how midsized firms without trading desks buy power and where they lose money.
3. **Artificial intelligence** — explain, forecast, flag risk, recommend; LLM only interprets verified model outputs.
4. **Product development** — professional, easy website on open-source tools and verified APIs.
5. **Autonomous intelligence** — monitor markets, detect material events, update company-specific advice.
6. **Competitive advantage** — know incumbents; differentiate on explainability, affordability, company-specific twin.
7. **Financial and environmental value** — quantify cost, volatility, contract risk and emissions; never overstate.

## Hard rules
- Never fabricate prices, PPA offers, tariffs, customer data, forecast skill, savings or emissions outcomes.
- Synthetic companies are labelled "synthetic" everywhere. Hypothetical contracts are labelled "hypothetical".
- No look-ahead: features and decisions at time t use data up to t-1 only (see `tests/test_engine.py`).
- Do not compare different price categories (spot vs retail vs PPA strike) without stated adjustments.
- Certificates change *reported* market-based Scope 2; they do not by themselves prove avoided emissions.
- Decision support only; never execute trades or contracts.
- Confidential company data stays local; the AI advisor only receives summary numbers after explicit opt-in.

## Layout
- `engine/` pipeline, forecasting, twin, optimizer, ppa, carbon, monitor, backtest, risk
- `run_all.py` runs everything → `data/processed/`
- `docs/` the website (static HTML + data.json + PWA manifest/service worker), served by GitHub Pages
- `tests/` pytest

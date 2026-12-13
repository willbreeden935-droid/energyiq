# Research methodology

## Questions
1. Can a simple, transparent model forecast ERCOT next-day prices better than rules a buyer already uses?
2. For a mid-size Texas business, how do fixed, index, solar VPPA, battery and demand-response choices compare on average and bad-year cost?
3. How much of renewable "value" survives once solar cannibalisation, basis and contract structure are counted?

## Design principles
- **No look-ahead.** Forecast features are restricted to what is known at 10:00 Central on D-1; weather inputs are forecasts *as issued* (Open-Meteo Previous Runs), not observations.
- **Baselines first.** Every model is reported next to persistence, weekly persistence and a 28-day median profile.
- **Walk-forward testing** from 2025-07-01 with 28-day refits; calibration windows are strictly in the past.
- **Separate what is observed, modelled, assumed and sample.** Every number in the UI carries one of these badges.
- **Associations, not causes.** Attribution is a counterfactual inside the model.

## Procurement study
- Load: weather-driven profiles by facility type (assumption) or the user's meter CSV.
- Prices: load-zone real-time SPP (index) plus a retail adder; fixed price is the user's quote or an illustrative trailing load-weighted price × 1.10 + adder.
- Scenarios: 300 synthetic years built from 28-day blocks of observed hours (Jan 2024 →), preserving weather-price co-movement.
- Objective: mean + λ·(CVaR95 − mean), solved as a Rockafellar–Uryasev LP in CVXPY/HiGHS (Python) and by grid search in the browser (same objective; cross-checked in tests).
- VPPA: hub RT price minus strike times modelled output (pvlib single-axis tracker, West Texas, ERA5), optional negative-price curtailment; NPV replays each historical year over the term. No forward curves.
- Battery: daily dynamic programme on a state-of-charge grid (perfect foresight → upper bound). Demand response: energy-neutral shift of up to X MW for H hours/day.
- Carbon: GHG Protocol Scope 2 location-based (eGRID ERCT) and market-based (RECs; residual mix proxied by ERCT average), plus hourly matching, annual matching and avoided emissions (non-baseload proxy) reported separately.

## Key findings to date (synthetic 20 GWh/yr Houston company, 12 months to 2026-12-12)
- Index beat an illustrative fixed price on average (~$791k vs ~$858k energy) but fixed caps the bad year; a 50/50 split sat between.
- West-hub solar captured ~$18/MWh in the Python study (no curtailment) and ~$25/MWh in the site's replay when the project stops at negative prices, vs a ~$30 hub average: VPPAs at strikes of $40+ lost money in every replayed year.
- A 1 MW / 2 MWh battery earned roughly $27k/yr of wholesale arbitrage at perfect foresight, and only the index share reaches the bill.

## Python study vs browser
The Python LP holds annual load fixed and resamples prices; the browser resamples load *with* prices (same weather blocks), so fixed-price cost also varies by scenario. At a risk weight of 1 the Python study picks 100% fixed while the browser can pick index. Both are shown honestly; the ranking is sensitive to how load risk is modelled, which is itself a finding.

## Threats to validity
Short history (no Uri-scale event), missing drivers (gas, outages, congestion), modelled not metered load and solar, single solar site, annual not hourly emission factors.

# Methodology

## 1. Standard data model
One row per market-day: `market, date, price, currency, price_type, demand_mwh, tmax_c, tmin_c, solar_mj_m2, rain_mm, neg_price_frac, holiday, school_day`.
`price_type` keeps spot, retail, PPA strike and benchmark prices from being mixed. Validation: unique contiguous dates, no missing core values.

## 2. Forecasting (engine/forecasting.py)
- Target: log(1+price) (heavy right tail; negatives clipped at 0 for the transform only).
- Features known by the previous day: price lags (1, 7), 7-day mean, 30-day log-volatility, demand lags, calendar, holiday; weather (observed values standing in for a day-ahead forecast — an **optimistic** assumption).
- Models: persistence, seasonal naive, month×weekday climatology, ridge, gradient boosting (with/without weather).
- Intervals: quantile gradient boosting (10/90), then **conformalised** on the last 182 training days (CQR).
- Spike classifier: P(price > training 95th percentile).
- Evaluation: expanding-window walk-forward, refit every 91 days, test 2019-01-01 → 2020-10-06.
- Explanation: permutation importance on the test period (model-agnostic; SHAP planned when the dependency is added).
- Long horizons: simple reference forecasts only; long-term contract prices are **not** extrapolated from short-term spot models.

## 3. Digital twin (engine/twin.py; site JS)
Daily site load = annual MWh × weekday/weekend factor × (1 + cooling sensitivity × max(0, Tmax−25)) × holiday factor, normalised to the stated annual total.
Contract: share h at fixed price F; (1−h) at spot + retail adder; VPPA settlement = generation × (spot − strike), optionally zero on negative-price intervals.
If F is unknown, the placeholder is last-365-day load-weighted spot × 1.07 + adder, and the twin **flags** it.

## 4. Optimisation (engine/optimizer.py; site JS)
Scenarios: 600 synthetic years, each four 92-day blocks sampled from history (block bootstrap keeps spikes and autocorrelation).
Because cost is linear in (h, p, r), per-scenario sums are precomputed: cost = (1−h)·I_s + h·F·L − p·V_s + r·L·REC price.
Objective: E[cost] + λ·(CVaR95 − E[cost]); λ from the user's risk slider. Grid: h 0–100% step 10, PPA 0–50%, certificates fill any gap to the renewable target. Budget exceedance probability reported.

## 5. PPA analysis (engine/ppa.py)
Daily solar proxy ∝ measured solar exposure. Reports settlement by year, capture price, break-even strike, share of days below strike, effect of a negative-price clause. Strikes are user inputs or labelled hypothetical.

## 6. Carbon (engine/carbon.py)
GHG Protocol Scope 2 Guidance: location-based = MWh × grid average; market-based = (MWh − retired certificates) × residual mix (grid average used as proxy until residual mixes are loaded). Certificates capped at consumption (no double counting). Avoided-emissions claims are not made from certificates.

## 7. Monitoring (engine/monitor.py)
Events: price > rolling 90-day 97th percentile and > 1.5× 30-day median; ≥25% negative-price intervals; Tmax ≥ 38 °C; demand above prior 12-month high. Same-type events within 3 days are suppressed. Each event is translated to the company's exposed MWh and extra cost vs the 30-day median.

## 8. Historical savings lab (engine/backtest.py)
Quarterly decisions 2016–2020 for a synthetic 15 GWh/yr Melbourne plant. Fixed offer = trailing-365-day load-weighted spot × 1.07 + 12 AUD/MWh. Adaptive strategy chooses h by the optimiser with an expected level = ½ same quarter last year + ½ trailing 90 days. All inputs dated before the quarter starts. Results are simulated, not realised.

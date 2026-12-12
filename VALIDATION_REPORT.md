# Validation report

Run: `python run_all.py`. Test period 2019-01-01 → 2020-10-06 (645 days), walk-forward, no look-ahead. 5/5 unit tests pass (`pytest`), including a test that changing future prices cannot change today's features.

## Day-ahead price (AUD/MWh, AEMO VIC1 daily average)
| Model | MAE | RMSE | Median abs. error |
|---|---|---|---|
| Persistence (yesterday) | 43.3 | 272.1 | 11.2 |
| Seasonal naive (last week) | 56.6 | 307.9 | 18.1 |
| Climatology (month × weekday) | 51.5 | 222.5 | 31.8 |
| Ridge regression | 57.3 | 258.2 | 18.8 |
| Gradient boosting, no weather | 32.0 | 217.4 | 10.6 |
| **Gradient boosting + weather** | **30.5** | **213.9** | **10.2** |

- GBM cuts MAE ~30% vs persistence; RMSE stays high because a few extreme spike days (up to ~2,800–4,500 AUD/MWh daily average) dominate.
- Weather adds a modest 1.5 AUD/MWh MAE gain, with observed weather standing in for forecasts — real-world gain will be smaller.
- 80% intervals: raw quantile model covered **61%** (under-dispersed); after conformal calibration **77.5%** (close to nominal 80%).
- Spike classifier (top 5% days): AUC 0.92, but at a 0.5 threshold precision 0.52 and **recall only 0.20** — it ranks risk well but misses most spikes. Not reliable as a sole alert trigger.
- Top drivers (permutation importance): yesterday's price, 7-day average, max temperature, day of week.

## Monthly horizon (1-month-ahead monthly average, 2017–2020)
MAE: last month 27.7 · trailing 3 months 27.9 · trailing 12 months 30.2 · same month last year 41.4. Simple persistence is hard to beat; no ML claimed at this horizon.

## Historical procurement backtest (synthetic 15 GWh/yr plant, 2016Q1–2020Q3, simulated)
| Strategy | Total cost | Avg AUD/MWh | Quarterly SD | Worst quarter |
|---|---|---|---|---|
| 100% fixed (proxy offer) | 7.44m | 104.3 | 122k | 582k |
| 100% market index | **7.25m** | 101.7 | 149k | 863k |
| Generic 50/50 | 7.34m | 103.0 | 113k | 654k |
| EnergyIQ adaptive hedge (avg 89% fixed) | 7.37m | 103.4 | 112k | 582k |
| EnergyIQ adaptive + 30% solar VPPA (strike 55, hypothetical) | 6.62m | 92.9 | 78k | 483k |

**Findings, including negative ones**
- The adaptive hedge did **not** beat the generic 50/50 on cost (+0.3%) or the index on cost (+1.6%). It matched the fixed strategy's worst quarter with lower cost than 100% fixed. Its value here is risk reduction, not savings.
- The VPPA portfolio was cheapest at every tested strike from 45 to 85 AUD/MWh (total 6.41m → 7.24m), because 2016–2020 VIC prices were high. This is period-specific; a low-price era (e.g. high rooftop-solar penetration) could reverse it.
- Solar capture price was ~5.7% *above* the baseload average at daily resolution (sunny summer days coincide with heat-driven prices). Intraday data would show the midday discount; treat this as an upper bound.
- Fixed-price offers are a proxy; with real historical quotes the ranking may change.

## Monitoring
103 de-duplicated events over 2015–2020 (spikes, negative prices, heat, demand records).

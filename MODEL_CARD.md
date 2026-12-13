# Model card: ERCOT price forecasts (`da-gbm-v1`)

## Intended use
Decision support for business electricity buyers: a next-day view of the ERCOT hub-average day-ahead price with an uncertainty range and spike warning. **Not** for trading, bidding or any automated action.

## Day-ahead model
- **Target:** hourly DAM settlement point price at HB_HUBAVG, transformed as asinh(price/10).
- **Decision time:** 10:00 Central on D-1. Every input must be known by then.
- **Inputs:** temperature forecasts *issued the day before* for Houston, Dallas, San Antonio, Midland (plus daily max/min, CDD/HDD); DAM prices D-1, D-2, D-7 and D-1 mean/max; real-time D-2 and D-1 morning; system load D-2; hour, weekday, month, US federal holidays.
- **Model:** scikit-learn HistGradientBoostingRegressor (median), 10th/90th percentile models widened by conformalized quantile regression on the trailing 56 days; separate classifier for P(price > $100).
- **Validation:** walk-forward, test 2025-07-01 → 2026-12-13 (12,769 hours), refit every 28 days, never trained on the predicted day.

| Method | MAE $/MWh | RMSE | Pinball (median) | MAE, top 2% hours |
|---|---|---|---|---|
| Same hour yesterday | 13.32 | 55.4 | 6.66 | 218 |
| Same hour last week | 18.07 | 72.2 | 9.03 | 196 |
| 28-day median profile | 13.48 | 52.3 | 6.74 | 203 |
| Ridge regression | 18.74 | 121.1 | 9.37 | 402 |
| **Gradient boosting** | **10.54** | **47.9** | **5.27** | **177** |

- 80% interval coverage: **77.8%** after calibration (57.4% before); mean width $25.5.
- Spikes > $100: 246 test hours; AUC 0.94; at 0.5 threshold precision 0.29 / recall 0.63; at 0.3 precision 0.21 / recall 0.72.

## Next-hour real-time model
Same features plus the latest real-time hour. MAE **$7.48** vs persistence $11.14 and DAM price $10.36 (12,735 hours).

## Week-ahead
Baselines only: same hour a week before (MAE $18.09) and rolling 28-day median ($15.58). No model claimed yet.

## Attribution
For a given day, each feature group is replaced by its trailing 28-day same-hour median and the model re-run; the change is that group's "push". Groups interact, so pushes don't sum exactly; the residual (actual − prediction) is shown as "unexplained". These are associations in the model, not causes.

## Limitations
- Trained on Jan 2024–Dec 2026 only: no Winter Storm Uri-type event; extreme-hour error remains large ($177/MWh).
- Missing drivers: gas prices, outages, congestion, renewable forecasts, reserve margins.
- One location (hub average). Zone forecasts are not modelled.
- Open-Meteo Previous Runs data comes from archived past model runs at their resolution; it may differ from the exact feed a forecaster used.

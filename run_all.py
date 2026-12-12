"""Runs the full EnergyIQ pipeline and writes results for docs and the website."""
import json, sys
import numpy as np, pandas as pd
from engine.pipeline import load_market, load_grid_intensity
from engine import forecasting, backtest, monitor
from engine.twin import Facility, solar_profile
from engine.ppa import capture_discount, vppa_settlement

mkt = load_market("AU-VIC1")
res, metrics, cov, spike = forecasting.walk_forward(mkt)
imp = forecasting.explain(mkt)
mmetrics, _ = forecasting.monthly_backtest(mkt)
fac = Facility("Example Co. (synthetic) - Melbourne plant", "AU-VIC1", annual_mwh=15000)
qr, summ = backtest.run(mkt, fac)
ev = monitor.detect_events(mkt)
sol = solar_profile(mkt, 1.0)
ppa = {"solar_capture_discount": capture_discount(sol, mkt.price.values),
       "vppa_full_period_per_mwh_gen": vppa_settlement(sol / sol.sum() * 10000, mkt.price.values, backtest.STRIKE, mkt.neg_price_frac.values)}
sens = []
for k in (45, 55, 65, 75, 85):
    backtest.STRIKE = k
    _, sm = backtest.run(mkt, fac)
    base = sm.set_index("strategy")
    sens.append({"strike": k, "vppa_total": float(base.loc["EnergyIQ adaptive + 30% solar VPPA", "total_cost"]),
                 "adaptive_total": float(base.loc["EnergyIQ adaptive hedge", "total_cost"])})
backtest.STRIKE = 55.0
ppa["strike_sensitivity"] = sens
gi = load_grid_intensity()
latest = gi.sort_values("year").groupby("country").tail(1)
out = {"forecast_metrics": metrics, "interval": cov, "spike": spike, "importance": imp, "monthly_mae": mmetrics,
       "backtest": summ.to_dict("records"), "n_events": len(ev), "ppa": ppa,
       "test_period": [str(res.date.min().date()), str(res.date.max().date())]}
json.dump(out, open("data/processed/results.json", "w"), indent=1, default=float)
res.to_csv("data/processed/forecast_oos.csv", index=False)
qr.to_csv("data/processed/backtest_quarters.csv", index=False)
json.dump(ev, open("data/processed/events.json", "w"))
print(json.dumps(out, indent=1, default=float)[:4000])

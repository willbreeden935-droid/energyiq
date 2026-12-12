"""Autonomous market monitor: detects material events in the market series and links them to company exposure.
Runs over historical data (replay) until live adapters are authorised."""
from __future__ import annotations
import pandas as pd


def detect_events(mkt: pd.DataFrame, lookback=90):
    p = mkt["price"]
    q97 = p.shift(1).rolling(lookback, min_periods=30).quantile(0.97)
    dmax = mkt["demand_mwh"].shift(1).rolling(365, min_periods=60).max()
    ev = []
    last = {}
    for i, r in mkt.iterrows():
        kinds = []
        if pd.notna(q97[i]) and r.price > q97[i] and r.price > 1.5 * p.iloc[max(0, i - 30):i].median():
            kinds.append(("price_spike", f"Daily price {r.price:,.0f} vs 30-day median {p.iloc[max(0,i-30):i].median():,.0f}"))
        if r.neg_price_frac >= 0.25:
            kinds.append(("negative_prices", f"{r.neg_price_frac:.0%} of trading intervals had negative prices"))
        if r.tmax_c >= 38:
            kinds.append(("heat", f"Max temperature {r.tmax_c:.1f} C"))
        if pd.notna(dmax[i]) and r.demand_mwh > dmax[i]:
            kinds.append(("demand_record", f"Demand {r.demand_mwh:,.0f} MWh above prior 12-month high"))
        for k, msg in kinds:
            if k in last and (r.date - last[k]).days < 3:  # suppress redundant alerts
                continue
            last[k] = r.date
            ev.append({"date": r.date.strftime("%Y-%m-%d"), "kind": k, "detail": msg, "price": round(float(r.price), 2), "tmax": float(r.tmax_c)})
    return ev

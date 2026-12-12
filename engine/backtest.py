"""Historical savings laboratory: quarterly procurement decisions simulated with no look-ahead.

At each quarter start t, strategies may only use prices up to t-1. The fixed-price offer is a PROXY
(trailing-365-day load-weighted spot + risk premium + adder), because historical retail fixed-price
offers are not public. Results are SIMULATED, not realised savings."""
from __future__ import annotations
import numpy as np
import pandas as pd
from .twin import Facility, Contract, load_profile, solar_profile
from .optimizer import scenario_prices, optimise
from .risk import cvar

PREMIUM = 0.07   # assumed hedge risk premium over trailing average (assumption, see METHODOLOGY.md)
ADDER = 12.0     # retail adder AUD/MWh (assumption)
STRIKE = 55.0    # hypothetical solar VPPA strike AUD/MWh (assumption, labelled hypothetical)


def run(mkt: pd.DataFrame, fac: Facility, start="2016-01-01", risk_aversion=0.5, seed=7, n_paths=400):
    rng = np.random.default_rng(seed)
    mkt = mkt.reset_index(drop=True)
    load = load_profile(fac, mkt)
    solar = solar_profile(mkt, 1.0)
    qstarts = pd.date_range(start, mkt["date"].max(), freq="QS")
    rows = []
    for qs in qstarts:
        qe = qs + pd.offsets.QuarterEnd(0)
        hist = mkt[mkt["date"] < qs]
        cur = mkt[(mkt["date"] >= qs) & (mkt["date"] <= qe)]
        if len(hist) < 365 or len(cur) < 30:
            continue
        hi, ci = hist.index[-365:], cur.index
        F = float((load[hi] * mkt.price.values[hi]).sum() / load[hi].sum()) * (1 + PREMIUM) + ADDER
        spot, L, g = cur.price.values, load[ci], solar[ci]
        g = g / solar[hi].mean() * load[hi].mean()   # solar gen scaled so 100% PPA ~ annual load (info known at t)

        def cost(h, p=0.0):
            c = L * (1 - h) * (spot + ADDER) + L * h * F
            if p:
                c = c - p * g * (spot - STRIKE)
            return c

        # Adaptive strategy: expected level = blend of same quarter last year and trailing 90 days (info at t only)
        ly = mkt[(mkt.date >= qs - pd.DateOffset(years=1)) & (mkt.date <= qe - pd.DateOffset(years=1))].price.mean()
        lvl = 0.5 * ly + 0.5 * hist.price.values[-90:].mean()
        paths = scenario_prices(hist.price.values[-730:], len(ci), n_paths, lvl, rng)
        best = optimise(L, paths, F, ADDER, risk_aversion)[0]
        gpaths = None
        best_env = optimise(L, paths, F, ADDER, risk_aversion, gen=g, strike=STRIKE, ppa_grid=(0.3,), min_renewable=0.3)[0]
        strategies = {
            "Static fixed price (100%)": cost(1.0),
            "Full market index": cost(0.0),
            "Generic 50/50 hedge": cost(0.5),
            "EnergyIQ adaptive hedge": cost(best["hedge"]),
            "EnergyIQ adaptive + 30% solar VPPA": cost(best_env["hedge"], 0.3),
        }
        for k, v in strategies.items():
            rows.append({"quarter": qs.strftime("%Y-Q") + str((qs.month - 1) // 3 + 1), "strategy": k, "cost": float(v.sum()),
                         "mwh": float(L.sum()), "fixed_offer": F, "avg_spot": float(spot.mean()),
                         "hedge": {"Static fixed price (100%)": 1.0, "Full market index": 0.0, "Generic 50/50 hedge": 0.5,
                                   "EnergyIQ adaptive hedge": best["hedge"], "EnergyIQ adaptive + 30% solar VPPA": best_env["hedge"]}[k],
                         "worst_day": float(v.max()), "renewable_mwh": float(0.3 * g.sum()) if "VPPA" in k else 0.0})
    r = pd.DataFrame(rows)
    summ = []
    for k, grp in r.groupby("strategy", sort=False):
        summ.append({"strategy": k, "total_cost": grp.cost.sum(), "avg_price": grp.cost.sum() / grp.mwh.sum(),
                     "quarterly_sd": grp.cost.std(), "worst_quarter": grp.cost.max(), "cvar_quarter": cvar(grp.cost.values, 0.9),
                     "avg_hedge": grp.hedge.mean(), "renewable_mwh": grp.renewable_mwh.sum()})
    return r, pd.DataFrame(summ)

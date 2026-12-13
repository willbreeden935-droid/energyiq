"""Procurement study on real ERCOT prices for a SYNTHETIC Houston company (documents simulator behaviour).
Writes data/processed/ercot_procurement_study.json."""
from __future__ import annotations
import json
import numpy as np
import pandas as pd
from . import data, solar
from .procure import (Contract, energy_cost, vppa_settlement, delivery_cost, scope2, scenario_blocks, optimise_cvar,
                      battery_dispatch_day)

ANNUAL_MWH = 20000.0
FIXED_QUOTE_MARKUP = 1.10  # ILLUSTRATIVE fixed quote = trailing-12-month load-weighted LZ RT price x 1.10 + adder (not a real offer)


def synthetic_load(idx, temp_houston):
    lt = data.local(idx)
    wk = (lt.dayofweek < 5) & (lt.hour >= 8) & (lt.hour < 18)
    mw = 1.6 + 1.2 * wk + 0.06 * np.clip(np.asarray(temp_houston) - 20, 0, None)
    mw = pd.Series(mw, index=idx).interpolate().bfill().ffill().values
    return mw / mw.sum() * ANNUAL_MWH * len(idx) / 8760


def run():
    da, rt = data.full_index(data.prices("da")), data.full_index(data.prices("rt"))
    rt = rt.reindex(da.index)
    wx = data.weather().reindex(rt.index)
    sol = solar.profile().reindex(rt.index).fillna(0)
    end = rt["LZ_HOUSTON"].last_valid_index().floor("D") - pd.Timedelta(hours=1)
    yr = rt.loc[end - pd.Timedelta(days=365) + pd.Timedelta(hours=1): end].index
    load = synthetic_load(yr, wx.loc[yr, "temp_c_Houston"].interpolate().bfill().values)
    lz, hub, g = rt.loc[yr, "LZ_HOUSTON"].ffill().values, rt.loc[yr, "HB_WEST"].ffill().values, sol.loc[yr].values
    adder = 6.0
    F = float((load * lz).sum() / load.sum()) * FIXED_QUOTE_MARKUP + adder
    months = data.local(yr).month
    c = Contract(fixed_price=F, retail_adder=adder, tdu_energy=0.0, demand_charge=8.0)
    strike = float((g * hub).sum() / g.sum())  # break-even (capture) strike on this year, used only as a reference
    res = {"period": [str(yr[0]), str(yr[-1])], "annual_mwh": ANNUAL_MWH, "fixed_quote_illustrative": F, "adder": adder,
           "lz_load_weighted_rt": float((load * lz).sum() / load.sum()), "solar_capture_hb_west": strike,
           "hb_west_avg": float(hub.mean()), "solar_cf": float(g.mean())}
    strat = {}
    for h in (1.0, 0.0, 0.5):
        strat[f"hedge_{int(h*100)}"] = energy_cost(load, lz, Contract(fixed_price=F, retail_adder=adder, hedge=h))
    mw_v = 0.3 * ANNUAL_MWH / (g.sum())  # VPPA sized to 30% of annual load
    for k in (40.0, 50.0, 60.0):
        st = vppa_settlement(g, hub, mw_v, k)
        strat[f"index_plus_vppa30_strike{int(k)}"] = strat["hedge_0"] - float(st.sum())
    res["strategies_usd"] = strat
    res["vppa_mw_for_30pct"] = mw_v
    res["negative_hub_hours"] = int((hub < 0).sum())
    res["delivery_demand_usd"] = delivery_cost(load, months, c)
    # battery 1 MW / 2 MWh arbitrage at LZ RT
    net = np.zeros_like(load)
    days = pd.Series(range(len(yr)), index=data.local(yr).normalize())
    for d, ix in days.groupby(level=0):
        ii = ix.values
        if len(ii) >= 23:
            net[ii] = battery_dispatch_day(lz[ii], 1.0, 2.0, 0.88, 10.0)
    res["battery_1mw2mwh_arbitrage_usd"] = float(-(net * lz).sum() - 10.0 * np.clip(-net, 0, None).sum() / np.sqrt(0.88))
    # CVaR optimisation on block-bootstrapped scenario years (history Jan 2024 -> end)
    hist = rt.loc[:end]
    H = len(hist)
    lzh, hubh, gh = hist["LZ_HOUSTON"].ffill().values, hist["HB_WEST"].ffill().values, sol.loc[hist.index].values
    sc = scenario_blocks(H, n_scen=300)
    Lp = [load[: len(s)] for s in sc]
    opt = {}
    for lam in (0.0, 1.0, 3.0):
        o = optimise_cvar(load, [lzh[s] for s in sc], [hubh[s] for s in sc], [gh[s] for s in sc], F, adder, 50.0, risk_weight=lam,
                          vppa_max_mw=2 * mw_v, min_renewable=0.3, rec_price=3.0)
        opt[f"lambda_{lam}"] = o
    res["cvar_optimisation"] = opt
    res["scope2_index_only"] = scope2(load)
    res["scope2_vppa30"] = scope2(load, g * mw_v)
    return res


if __name__ == "__main__":
    out = run()
    from pathlib import Path
    p = Path(data.ROOT / "data" / "processed" / "ercot_procurement_study.json"); p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(out, indent=1, default=float)); print(json.dumps(out, indent=1, default=float))

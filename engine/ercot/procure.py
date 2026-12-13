"""Hourly corporate procurement simulator for ERCOT (authoritative Python version; the website mirrors it in JS).

All $ in USD. Prices $/MWh, load in MW (hourly average = MWh per hour).
Wholesale prices are NOT bills: retail adders, TDU delivery charges and demand charges are added explicitly,
and the same delivery charges apply to every strategy (they only change with load shape/peaks)."""
from __future__ import annotations
from dataclasses import dataclass
import numpy as np
import pandas as pd

LB_PER_KG = 2.20462
EGRID_ERCT_CO2E_KG_MWH = 736.6 / LB_PER_KG          # eGRID2023 ERCT total output CO2e rate (736.6 lb/MWh)
EGRID_ERCT_NONBASE_CO2E_KG_MWH = 1247.5 / LB_PER_KG  # eGRID2023 ERCT non-baseload CO2e rate (proxy for avoided emissions)


@dataclass
class Contract:
    fixed_price: float            # $/MWh all-in energy price of a fixed retail quote (user input)
    retail_adder: float = 6.0     # $/MWh supplier margin + ancillary/fees on index products (assumption)
    tdu_energy: float = 0.0       # $/MWh TDU energy charge (same for all strategies)
    demand_charge: float = 0.0    # $/kW-month on monthly peak (same for all strategies unless battery/DR shave it)
    hedge: float = 1.0            # share of load fixed (block & index)
    vppa_mw: float = 0.0
    strike: float = 0.0
    recs_to_buyer: bool = True
    curtail_negative: bool = False  # no settlement in hours with hub price < 0 (negotiated term)


def energy_cost(load, rt_lz, c: Contract):
    return float(np.sum(load * (c.hedge * c.fixed_price + (1 - c.hedge) * (rt_lz + c.retail_adder))))


def vppa_settlement(gen_per_mw, rt_hub, mw, strike, curtail_negative=False):
    g = gen_per_mw * mw
    if curtail_negative:
        g = np.where(rt_hub < 0, 0.0, g)
    return g * (rt_hub - strike)  # positive = buyer receives


def delivery_cost(load, months, c: Contract):
    peaks = pd.Series(load).groupby(np.asarray(months)).max()
    return float(np.sum(load) * c.tdu_energy + peaks.sum() * 1000 * c.demand_charge)


def scope2(load, clean_mwh_hourly=None, recs_mwh=0.0):
    tot = float(np.sum(load))
    clean = np.zeros_like(load) if clean_mwh_hourly is None else clean_mwh_hourly
    hourly = float(np.sum(np.minimum(load, clean)) / tot) if tot else 0.0
    annual = min(1.0, (float(np.sum(clean)) + recs_mwh) / tot) if tot else 0.0
    loc = tot * EGRID_ERCT_CO2E_KG_MWH / 1000
    mkt = max(0.0, tot - float(np.sum(clean)) - recs_mwh) * EGRID_ERCT_CO2E_KG_MWH / 1000
    return {"location_t": loc, "market_t": mkt, "hourly_match": hourly, "annual_match": annual,
            "avoided_t_proxy": float(np.sum(clean)) * EGRID_ERCT_NONBASE_CO2E_KG_MWH / 1000}


def scenario_blocks(n_hours_hist, n_scen=400, days=365, block_days=28, seed=7):
    """Index arrays for block-bootstrapped scenario years (keeps weather/price co-movement and spikes)."""
    rng = np.random.default_rng(seed)
    out = []
    H = n_hours_hist
    for _ in range(n_scen):
        idx = []
        while len(idx) < days * 24:
            s = rng.integers(0, H - block_days * 24) // 24 * 24
            idx.extend(range(s, s + block_days * 24))
        out.append(np.array(idx[: days * 24]))
    return out


def optimise_cvar(load, rt_lz_paths, rt_hub_paths, gen_paths, fixed_price, adder, strike, risk_weight=1.0, alpha=0.95,
                  vppa_max_mw=None, min_renewable=0.0, rec_price=0.0, total_load=None):
    """Rockafellar–Uryasev CVaR LP (CVXPY/HiGHS): choose hedge share h, VPPA size v (MW) and unbundled RECs r (MWh).
    cost_s = (1-h)·I_s + h·F·L − v·V_s + r·rec_price ; minimise E[cost] + λ·(CVaR_α − E[cost])."""
    import cvxpy as cp
    S = len(rt_lz_paths)
    L = float(np.sum(load)) if total_load is None else total_load
    I = np.array([np.sum(load * (p + adder)) for p in rt_lz_paths])
    V = np.array([np.sum(g * (ph - strike)) for g, ph in zip(gen_paths, rt_hub_paths)])
    G = float(np.mean([np.sum(g) for g in gen_paths]))  # expected MWh per MW of VPPA
    h, v, r, eta = cp.Variable(), cp.Variable(), cp.Variable(), cp.Variable()
    u = cp.Variable(S)
    cost = (1 - h) * I + h * fixed_price * L - v * V + r * rec_price
    mean = cp.sum(cost) / S
    cvar = eta + cp.sum(u) / ((1 - alpha) * S)
    cons = [h >= 0, h <= 1, v >= 0, r >= 0, u >= 0, u >= cost - eta, v * G + r >= min_renewable * L]
    if vppa_max_mw is not None:
        cons.append(v <= vppa_max_mw)
    prob = cp.Problem(cp.Minimize(mean + risk_weight * (cvar - mean)), cons)
    prob.solve(solver=cp.HIGHS)
    cv = cost.value
    srt = np.sort(cv)
    k = max(1, int(round(S * (1 - alpha))))
    return {"hedge": float(h.value), "vppa_mw": float(v.value), "recs_mwh": float(r.value), "expected": float(np.mean(cv)),
            "cvar": float(srt[-k:].mean()), "status": prob.status}


def battery_dispatch_day(prices, p_mw, e_mwh, rte=0.88, deg_cost=10.0, soc_steps=40):
    """Exact-on-grid dynamic programme for one day of energy arbitrage (SOC starts/ends at 0).
    Returns net purchase (MW, +charge/−discharge) per hour. Degradation cost charged per MWh discharged."""
    n = len(prices)
    levels = np.linspace(0, e_mwh, soc_steps + 1)
    step = e_mwh / soc_steps
    max_move = int(np.floor(p_mw / step + 1e-9)) if step > 0 else 0
    eff = np.sqrt(rte)
    INF = 1e18
    V = np.full(soc_steps + 1, INF); V[0] = 0.0
    choice = np.zeros((n, soc_steps + 1), dtype=int)
    for t in range(n - 1, -1, -1):
        Vn = np.full(soc_steps + 1, INF)
        for s in range(soc_steps + 1):
            best, arg = INF, 0
            for d in range(-max_move, max_move + 1):
                s2 = s + d
                if s2 < 0 or s2 > soc_steps or V[s2] >= INF:
                    continue
                de = d * step
                grid = de / eff if de > 0 else de * eff  # charge draws more, discharge delivers less
                c = grid * prices[t] + (deg_cost * (-de) if de < 0 else 0.0) + V[s2]
                if c < best:
                    best, arg = c, d
            Vn[s], choice[t, s] = best, arg
        V = Vn
    s, net = 0, []
    for t in range(n):
        d = choice[t, s]; de = d * step
        net.append(de / eff if de > 0 else de * eff); s += d
    return np.array(net)

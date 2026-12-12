"""Procurement optimisation: chooses hedge share (and optional PPA share) that minimises
expected cost + lambda * CVaR95, using only information available at the decision date."""
from __future__ import annotations
import numpy as np
from .risk import cvar


def scenario_prices(hist_prices: np.ndarray, horizon: int, n: int, level: float | None, rng) -> np.ndarray:
    """Block-bootstrap price paths from history (preserves spikes and autocorrelation), rescaled to an expected level."""
    L = len(hist_prices)
    paths = np.empty((n, horizon))
    for i in range(n):
        s = rng.integers(0, L - horizon)
        paths[i] = hist_prices[s:s + horizon]
    if level is not None:
        paths = paths * (level / hist_prices.mean())
    return paths


def optimise(load, paths, fixed_price, retail_adder, risk_aversion=0.5, h_grid=None,
             gen=None, strike=None, ppa_grid=(0.0,), min_renewable=0.0):
    """Grid search over hedge share h and PPA share p. Returns ranked strategies with diagnostics."""
    h_grid = np.round(np.arange(0, 1.01, 0.1), 2) if h_grid is None else h_grid
    out = []
    for p in ppa_grid:
        if p < min_renewable:
            continue
        for h in h_grid:
            if h + p > 1.2:
                continue
            idx = (load * (1 - h))[None, :] * (paths + retail_adder)
            fx = (load * h).sum() * fixed_price
            settle = 0.0
            if gen is not None and p > 0:
                g = gen / gen.sum() * load.sum() * p
                settle = (g[None, :] * (paths - strike)).sum(1)
            tot = idx.sum(1) + fx - settle
            out.append({"hedge": float(h), "ppa": float(p), "expected": float(tot.mean()), "p95": float(np.percentile(tot, 95)),
                        "cvar95": cvar(tot), "sd": float(tot.std()),
                        "objective": float(tot.mean() + risk_aversion * (cvar(tot) - tot.mean()))})
    out.sort(key=lambda r: r["objective"])
    return out

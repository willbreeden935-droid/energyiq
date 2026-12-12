"""Company procurement digital twin: facilities, contracts and exposure.

All company data in this repo is SYNTHETIC and labelled as such. The twin answers:
"if the market moves, how much of that move actually reaches this company's bill?"
"""
from __future__ import annotations
from dataclasses import dataclass, field
import numpy as np
import pandas as pd


@dataclass
class Facility:
    name: str
    market: str
    annual_mwh: float
    weekend_factor: float = 0.6      # weekend load relative to weekday
    cooling_pct_per_c: float = 0.015 # load uplift per degC of max temp above 25C
    demand_charge_per_kw_month: float = 0.0


@dataclass
class Contract:
    kind: str                     # "fixed" | "index" | "block_hedge" | "vppa" | "rec"
    hedge_share: float = 0.0      # share of load at fixed price (fixed/block_hedge)
    fixed_price: float | None = None   # if None, set by pricing rule at decision date
    retail_adder: float = 12.0    # supplier margin + market fees on top of spot for index load
    vppa_share: float = 0.0       # expected annual VPPA generation as share of annual load
    vppa_strike: float = 0.0
    vppa_tech: str = "solar"
    missing_terms: list = field(default_factory=list)


def load_profile(fac: Facility, mkt: pd.DataFrame) -> np.ndarray:
    dow = mkt["date"].dt.dayofweek.values
    base = np.where(dow >= 5, fac.weekend_factor, 1.0)
    base = base * (1 + fac.cooling_pct_per_c * np.clip(mkt["tmax_c"].values - 25, 0, None))
    base = base * (1 - 0.5 * mkt["holiday"].values * (dow < 5))
    return base / base.mean() * fac.annual_mwh / 365.0


def solar_profile(mkt: pd.DataFrame, annual_mwh: float) -> np.ndarray:
    """Daily solar output proxy proportional to measured daily solar exposure (BOM)."""
    s = mkt["solar_mj_m2"].values
    return s / s.mean() * annual_mwh / 365.0


def daily_cost(load, spot, c: Contract, fixed_price, gen=None):
    """Returns (energy_cost, vppa_settlement) per day. Positive settlement = company receives money."""
    index_cost = load * (1 - c.hedge_share) * (spot + c.retail_adder)
    fixed_cost = load * c.hedge_share * fixed_price
    settle = np.zeros_like(load) if gen is None else gen * (spot - c.vppa_strike)
    return index_cost + fixed_cost, settle


def exposure(load, c: Contract) -> float:
    """Share of the company's consumption whose cost moves with the spot market (net of VPPA hedge)."""
    return float(max(0.0, 1 - c.hedge_share - c.vppa_share))


def check_contract(c: Contract) -> list[str]:
    """Flag missing/ambiguous terms instead of silently assuming them."""
    issues = list(c.missing_terms)
    if c.kind in ("fixed", "block_hedge") and c.fixed_price is None:
        issues.append("Fixed price not provided: a pricing rule (trailing average + premium) is being used as a placeholder.")
    if c.vppa_share > 0 and c.vppa_strike <= 0:
        issues.append("VPPA strike price missing.")
    if c.hedge_share + c.vppa_share > 1.2:
        issues.append("Hedged volume exceeds 120% of expected load: over-hedging creates volume risk.")
    return issues

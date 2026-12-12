"""Virtual and physical PPA analysis on historical prices."""
from __future__ import annotations
import numpy as np


def vppa_settlement(gen_mwh, spot, strike, neg_price_frac=None, curtail_on_negative=True):
    """Financial (virtual) PPA: buyer receives (spot - strike) per MWh generated. Negative spot hurts the buyer
    unless the contract curtails/does not settle negative-price intervals (a common negotiated term)."""
    g = np.asarray(gen_mwh, float)
    if neg_price_frac is not None and curtail_on_negative:
        g = g * (1 - np.asarray(neg_price_frac))
    cash = g * (np.asarray(spot) - strike)
    return {"settlement": float(cash.sum()), "mwh": float(g.sum()), "capture_price": float((g * spot).sum() / g.sum()),
            "baseload_price": float(np.mean(spot)), "worst_month_hint": float(cash.min())}


def capture_discount(gen, spot):
    """Generation-weighted price vs simple average: shape/cannibalisation effect."""
    gen, spot = np.asarray(gen), np.asarray(spot)
    return float((gen * spot).sum() / gen.sum() / spot.mean() - 1)

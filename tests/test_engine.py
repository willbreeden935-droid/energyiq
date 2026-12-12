import numpy as np, pandas as pd
from engine.risk import cvar
from engine.ppa import vppa_settlement
from engine.carbon import scope2
from engine.pipeline import load_market
from engine import forecasting


def test_cvar_is_tail_mean():
    assert cvar(np.arange(100), 0.95) == np.mean(np.arange(95, 100))


def test_vppa_sign():
    r = vppa_settlement([1, 1], [100, 0], 50, curtail_on_negative=False)
    assert r["settlement"] == 0  # +50 then -50


def test_scope2_no_double_count():
    r = scope2(100, 500, certificates_mwh=150)
    assert r["market_t"] == 0 and r["certificates_mwh"] == 100


def test_pipeline_contiguous():
    m = load_market()
    assert len(m) > 2000 and m.date.is_monotonic_increasing


def test_features_have_no_lookahead():
    m = load_market().iloc[:200].copy()
    f1 = forecasting.make_features(m)
    m2 = m.copy(); m2.loc[150:, "price"] = 9999  # change the future
    f2 = forecasting.make_features(m2)
    row = f1.index[f1.date == m.date[150]][0]
    assert f1.loc[row, "p_lag1"] == f2.loc[row, "p_lag1"] and f1.loc[row, "p_ma7"] == f2.loc[row, "p_ma7"]

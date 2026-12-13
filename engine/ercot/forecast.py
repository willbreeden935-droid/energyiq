"""Probabilistic ERCOT price forecasts with walk-forward backtests.

Day-ahead (DA) task: at 10:00 Central on day D-1 (ERCOT DAM bid deadline), forecast each hourly DA price of day D.
Information set at that moment: DA prices through day D-1 (cleared on D-2), RT prices through D-1 09:00,
system load through D-2, temperature forecasts issued about one day ahead (Open-Meteo Previous Runs API, *not*
observed temperatures), and the calendar.

Next-hour RT task: at the start of hour t, forecast the RT hourly average price of hour t+1 using RT through t-1
and the already-known DA price for t+1.
"""
from __future__ import annotations
import numpy as np
import pandas as pd
from pandas.tseries.holiday import USFederalHolidayCalendar
from sklearn.ensemble import HistGradientBoostingRegressor, HistGradientBoostingClassifier
from sklearn.linear_model import Ridge
from sklearn.metrics import roc_auc_score
from . import data

CITIES = ["Dallas", "Houston", "San_Antonio", "Midland"]
SPIKE = 100.0  # $/MWh, hourly DA price treated as a "spike" (interpretable fixed threshold)


def tf(p):  # variance-stabilising transform that keeps negatives
    return np.arcsinh(np.asarray(p, float) / 10.0)


def itf(z):
    return 10.0 * np.sinh(np.asarray(z, float))


def da_features(loc="HB_HUBAVG") -> pd.DataFrame:
    da = data.full_index(data.prices("da"))[loc]
    rt = data.full_index(data.prices("rt"))[loc].reindex(da.index)
    wx = data.weather().reindex(da.index)
    ld = data.load().reindex(da.index)
    lt = data.local(da.index)
    f = pd.DataFrame(index=da.index)
    f["y"] = da.values
    f["hour"] = lt.hour; f["dow"] = lt.dayofweek; f["month"] = lt.month
    hol = USFederalHolidayCalendar().holidays(start="2023-12-01", end="2027-12-31")
    f["holiday"] = pd.DatetimeIndex(lt.date).isin(hol).astype(int)
    f["day"] = pd.DatetimeIndex(lt.tz_localize(None).normalize())
    # shifts by 24/168 hours on the UTC grid are exact except across DST changes (2 days/year); acceptable and documented
    f["da_d1"] = da.shift(24); f["da_d2"] = da.shift(48); f["da_d7"] = da.shift(168)
    daily = f.groupby("day")["y"].agg(["mean", "max"]).shift(1)  # previous day's DA (known at decision time)
    f["da_d1_mean"] = f["day"].map(daily["mean"]); f["da_d1_max"] = f["day"].map(daily["max"])
    # RT known at 10:00 CT on D-1: use RT of D-2 same hour and mean RT of D-1 00:00-09:00
    f["rt_d2"] = rt.shift(48)
    rtl = pd.DataFrame({"rt": rt.values, "day": f["day"].values, "hour": f["hour"].values}, index=f.index)
    morning = rtl[rtl.hour < 9].groupby("day")["rt"].mean()
    f["rt_d1_morning"] = (f["day"] - pd.Timedelta(days=1)).map(morning)
    f["load_d2"] = ld.shift(48)
    for c in CITIES:
        fc = wx.get(f"temp_fc_d1_c_{c}")
        f[f"tfc_{c}"] = fc
    f["tfc_max_Dallas"] = f.groupby("day")["tfc_Dallas"].transform("max")
    f["tfc_max_Houston"] = f.groupby("day")["tfc_Houston"].transform("max")
    f["tfc_min_Dallas"] = f.groupby("day")["tfc_Dallas"].transform("min")
    f["cdd"] = np.clip(f[[f"tfc_{c}" for c in CITIES]].mean(axis=1) - 18, 0, None)
    f["hdd"] = np.clip(18 - f[[f"tfc_{c}" for c in CITIES]].mean(axis=1), 0, None)
    f["temp_obs_Dallas"] = wx.get("temp_c_Dallas")  # NOT a feature (look-ahead); kept for diagnostics only
    return f


FEATS = ["hour", "dow", "month", "holiday", "da_d1", "da_d2", "da_d7", "da_d1_mean", "da_d1_max", "rt_d2", "rt_d1_morning",
         "load_d2"] + [f"tfc_{c}" for c in CITIES] + ["tfc_max_Dallas", "tfc_max_Houston", "tfc_min_Dallas", "cdd", "hdd"]
GROUPS = {"Weather forecast": [f"tfc_{c}" for c in CITIES] + ["tfc_max_Dallas", "tfc_max_Houston", "tfc_min_Dallas", "cdd", "hdd"],
          "Recent prices": ["da_d1", "da_d2", "da_d7", "da_d1_mean", "da_d1_max", "rt_d2", "rt_d1_morning"],
          "System load": ["load_d2"], "Calendar": ["hour", "dow", "month", "holiday"]}


def _hgb(loss="absolute_error", q=None, seed=0):
    kw = dict(loss=loss, max_iter=400, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=40, l2_regularization=1.0, random_state=seed)
    if q is not None:
        kw["quantile"] = q
    return HistGradientBoostingRegressor(**kw)


def pinball(y, q, a):
    d = y - q
    return float(np.mean(np.maximum(a * d, (a - 1) * d)))


def backtest_da(loc="HB_HUBAVG", test_start="2025-07-01", refit_days=28, seed=0):
    f = da_features(loc)
    f = f[f["y"].notna() & f["da_d7"].notna()]
    days = sorted(f.loc[f.index >= pd.Timestamp(test_start, tz="UTC"), "day"].unique())
    out = []
    for i in range(0, len(days), refit_days):
        blk = days[i:i + refit_days]
        tr = f[f["day"] < blk[0]]
        te = f[f["day"].isin(blk)]
        cal, fit = tr[tr["day"] >= blk[0] - pd.Timedelta(days=56)], tr[tr["day"] < blk[0] - pd.Timedelta(days=56)]
        r = pd.DataFrame({"start": te.index, "day": te["day"].values, "hour": te["hour"].values, "actual": te["y"].values})
        r["base_d1"] = te["da_d1"].values
        r["base_d7"] = te["da_d7"].values
        # trailing 28-day median profile by hour and weekday/weekend
        prof = tr[tr["day"] >= blk[0] - pd.Timedelta(days=28)].assign(we=lambda x: (x.dow >= 5).astype(int)).groupby(["hour", "we"])["y"].median()
        r["base_profile"] = [prof.get((h, int(d >= 5)), np.nan) for h, d in zip(te["hour"], te["dow"])]
        ridge = Ridge(alpha=3.0).fit(tr[FEATS].fillna(tr[FEATS].median()), tf(tr["y"]))
        zt = tf(tr["y"])
        r["ridge"] = itf(np.clip(ridge.predict(te[FEATS].fillna(tr[FEATS].median())), zt.min(), zt.max()))
        g = _hgb(seed=seed).fit(tr[FEATS], tf(tr["y"]))
        r["gbm"] = itf(g.predict(te[FEATS]))
        lo = _hgb("quantile", 0.1, seed).fit(fit[FEATS], tf(fit["y"]))
        hi = _hgb("quantile", 0.9, seed).fit(fit[FEATS], tf(fit["y"]))
        sc = np.maximum(lo.predict(cal[FEATS]) - tf(cal["y"]), tf(cal["y"]) - hi.predict(cal[FEATS]))
        qh = np.quantile(sc, min(1.0, 0.8 * (1 + 1 / len(sc))))
        r["p10"] = itf(lo.predict(te[FEATS]) - qh)
        r["p90"] = itf(hi.predict(te[FEATS]) + qh)
        r["p10_raw"] = itf(lo.predict(te[FEATS])); r["p90_raw"] = itf(hi.predict(te[FEATS]))
        clf = HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, class_weight="balanced", random_state=seed).fit(tr[FEATS], (tr["y"] > SPIKE).astype(int))
        r["spike_prob"] = clf.predict_proba(te[FEATS])[:, 1]
        out.append(r)
    res = pd.concat(out, ignore_index=True)
    return res, f


def da_metrics(res: pd.DataFrame) -> dict:
    y = res["actual"].values
    models = ["base_d1", "base_d7", "base_profile", "ridge", "gbm"]
    m = {}
    for k in models:
        e = res[k].values - y
        ok = ~np.isnan(e)
        m[k] = {"mae": float(np.mean(np.abs(e[ok]))), "rmse": float(np.sqrt(np.mean(e[ok] ** 2))), "pinball50": pinball(y[ok], res[k].values[ok], 0.5)}
    top = res["actual"] >= res["actual"].quantile(0.98)
    m["extreme_top2pct_mae"] = {k: float(np.mean(np.abs(res.loc[top, k] - res.loc[top, "actual"]))) for k in models}
    m["interval"] = {"nominal": 0.8, "cqr_coverage": float(((y >= res.p10) & (y <= res.p90)).mean()),
                     "raw_coverage": float(((y >= res.p10_raw) & (y <= res.p90_raw)).mean()),
                     "pinball10": pinball(y, res.p10.values, 0.1), "pinball90": pinball(y, res.p90.values, 0.9),
                     "mean_width": float((res.p90 - res.p10).mean())}
    ys = (res["actual"] > SPIKE).astype(int)
    for thr in (0.3, 0.5):
        pr = (res["spike_prob"] > thr).astype(int)
        tp = int(((pr == 1) & (ys == 1)).sum())
        m[f"spike@{thr}"] = {"threshold_usd": SPIKE, "n_spike_hours": int(ys.sum()), "precision": tp / max(1, pr.sum()), "recall": tp / max(1, ys.sum())}
    m["spike_auc"] = float(roc_auc_score(ys, res["spike_prob"])) if ys.nunique() > 1 else None
    m["test_period"] = [str(res.start.min()), str(res.start.max())]
    m["n_hours"] = int(len(res))
    return m


def fit_full(f: pd.DataFrame, seed=0):
    """Fit median, 10/90 quantile (with CQR on last 56 days) and spike models on all history; for live forecasts."""
    f = f[f["y"].notna() & f["da_d7"].notna()]
    last = f["day"].max()
    fit, cal = f[f["day"] < last - pd.Timedelta(days=56)], f[f["day"] >= last - pd.Timedelta(days=56)]
    g = _hgb(seed=seed).fit(f[FEATS], tf(f["y"]))
    lo = _hgb("quantile", 0.1, seed).fit(fit[FEATS], tf(fit["y"])); hi = _hgb("quantile", 0.9, seed).fit(fit[FEATS], tf(fit["y"]))
    sc = np.maximum(lo.predict(cal[FEATS]) - tf(cal["y"]), tf(cal["y"]) - hi.predict(cal[FEATS]))
    qh = float(np.quantile(sc, min(1.0, 0.8 * (1 + 1 / len(sc)))))
    clf = HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, class_weight="balanced", random_state=seed).fit(f[FEATS], (f["y"] > SPIKE).astype(int))
    return {"median": g, "lo": lo, "hi": hi, "qhat": qh, "spike": clf}


def attribution(f: pd.DataFrame, model, day) -> dict:
    """Counterfactual group attribution for one delivery day: replace each feature group with its trailing
    28-day same-hour median and record the change in the model's predicted daily average price.
    This explains the MODEL, not the market: associations, not verified causes."""
    d = f[f["day"] == day]
    hist = f[(f["day"] < day) & (f["day"] >= day - pd.Timedelta(days=28))]
    base = itf(model.predict(d[FEATS])).mean()
    typ = hist.groupby("hour")[FEATS].median()
    out = {}
    for g, cols in GROUPS.items():
        x = d[FEATS].copy()
        for c in cols:
            x[c] = d["hour"].map(typ[c]).values
        out[g] = float(base - itf(model.predict(x)).mean())
    xa = d[FEATS].copy()
    for c in FEATS:
        xa[c] = d["hour"].map(typ[c]).values
    return {"pred_mean": float(base), "typical_pred_mean": float(itf(model.predict(xa)).mean()), "groups": out}


def backtest_rt_next_hour(loc="HB_HUBAVG", test_start="2025-07-01", refit_days=28, seed=0):
    rt = data.full_index(data.prices("rt"))[loc]
    da = data.full_index(data.prices("da"))[loc].reindex(rt.index)
    lt = data.local(rt.index)
    f = pd.DataFrame({"y": rt.shift(-1), "rt0": rt.shift(1), "rt1": rt.shift(2), "rt2": rt.shift(3), "rt24": rt.shift(23), "rt168": rt.shift(167),
                      "da_next": da.shift(-1), "hour": ((lt.hour + 1) % 24), "dow": lt.dayofweek, "month": lt.month}, index=rt.index)
    # at the start of hour t we know RT through t-1 (rt0); target is hour t+1
    f = f.dropna(subset=["y", "rt0", "rt168", "da_next"])
    F = ["rt0", "rt1", "rt2", "rt24", "rt168", "da_next", "hour", "dow", "month"]
    idx = f.index[f.index >= pd.Timestamp(test_start, tz="UTC")]
    out = []
    for i in range(0, len(idx), refit_days * 24):
        blk = idx[i:i + refit_days * 24]
        tr, te = f[f.index < blk[0]], f.loc[blk]
        g = _hgb(seed=seed).fit(tr[F], tf(tr["y"]))
        out.append(pd.DataFrame({"actual": te["y"], "persist": te["rt0"], "da": te["da_next"], "gbm": itf(g.predict(te[F]))}))
    r = pd.concat(out)
    return {k: {"mae": float(np.mean(np.abs(r[k] - r.actual))), "rmse": float(np.sqrt(np.mean((r[k] - r.actual) ** 2)))} for k in ["persist", "da", "gbm"]} | {"n_hours": len(r)}


def week_ahead_baseline(loc="HB_HUBAVG", test_start="2025-07-01"):
    """7-day-ahead: only transparent baselines (no week-ahead weather forecasts archived in this build)."""
    da = data.full_index(data.prices("da"))[loc]
    y = da[da.index >= pd.Timestamp(test_start, tz="UTC")]
    # At day D-7 (10:00), the latest known DA day is D-7 itself (cleared on D-8): same hour one week earlier = shift(168)
    lw1 = da.shift(168).reindex(y.index)
    prof = da.rolling(24 * 28, min_periods=24 * 7).median().shift(168).reindex(y.index)
    return {"same_hour_week_before": float(np.mean(np.abs(lw1 - y))), "rolling_28d_median": float(np.nanmean(np.abs(prof - y))), "n_hours": int(len(y))}

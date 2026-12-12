"""Explainable day-ahead and monthly price forecasting with walk-forward out-of-sample evaluation."""
from __future__ import annotations
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor, HistGradientBoostingClassifier
from sklearn.linear_model import Ridge
from sklearn.inspection import permutation_importance
from sklearn.metrics import roc_auc_score, precision_score, recall_score

FEATURES_NO_WX = ["dow", "month", "holiday", "school_day", "p_lag1", "p_lag7", "p_ma7", "p_sd30", "d_lag1", "d_lag7"]
WX = ["tmax_c", "tmin_c", "solar_mj_m2", "rain_mm"]
FEATURES = FEATURES_NO_WX + WX
LABELS = {"dow": "Day of week", "month": "Month", "holiday": "Public holiday", "school_day": "School day",
          "p_lag1": "Yesterday's price", "p_lag7": "Price a week ago", "p_ma7": "7-day average price",
          "p_sd30": "30-day price volatility", "d_lag1": "Yesterday's demand", "d_lag7": "Demand a week ago",
          "tmax_c": "Max temperature", "tmin_c": "Min temperature", "solar_mj_m2": "Solar exposure", "rain_mm": "Rainfall"}


def make_features(df: pd.DataFrame) -> pd.DataFrame:
    f = df.copy()
    f["dow"] = f["date"].dt.dayofweek
    f["month"] = f["date"].dt.month
    p, d = f["price"], f["demand_mwh"]
    f["p_lag1"], f["p_lag7"] = p.shift(1), p.shift(7)
    f["p_ma7"] = p.shift(1).rolling(7).mean()
    f["p_sd30"] = np.log1p(p.clip(lower=0)).shift(1).rolling(30).std()
    f["d_lag1"], f["d_lag7"] = d.shift(1), d.shift(7)
    # Target transform: prices are heavy-tailed; model log1p of the clipped price
    f["y"] = np.log1p(p.clip(lower=0))
    return f.dropna(subset=FEATURES_NO_WX).reset_index(drop=True)


def _metrics(y, yhat):
    e = yhat - y
    return {"mae": float(np.mean(np.abs(e))), "rmse": float(np.sqrt(np.mean(e ** 2))),
            "medae": float(np.median(np.abs(e)))}


def walk_forward(df: pd.DataFrame, test_start="2019-01-01", refit_days=91, seed=0):
    """Expanding-window walk-forward: refit every `refit_days`, predict next block only. No look-ahead."""
    f = make_features(df)
    test_idx = f.index[f["date"] >= test_start]
    out = []
    blocks = [test_idx[i:i + refit_days] for i in range(0, len(test_idx), refit_days)]
    for blk in blocks:
        tr = f.loc[: blk[0] - 1]
        te = f.loc[blk]
        res = pd.DataFrame({"date": te["date"].values, "actual": te["price"].values})
        res["persistence"] = te["p_lag1"].values
        res["seasonal_naive"] = te["p_lag7"].values
        clim = tr.groupby(["month", "dow"])["price"].median()
        res["climatology"] = [clim.get((m, w), tr["price"].median()) for m, w in zip(te["month"], te["dow"])]
        r = Ridge(alpha=1.0).fit(tr[FEATURES], tr["y"])
        res["ridge"] = np.expm1(np.clip(r.predict(te[FEATURES]), 0, tr["y"].max()))
        g_nwx = HistGradientBoostingRegressor(loss="absolute_error", max_iter=300, learning_rate=0.05, random_state=seed).fit(tr[FEATURES_NO_WX], tr["y"])
        res["gbm_no_weather"] = np.expm1(g_nwx.predict(te[FEATURES_NO_WX]))
        g = HistGradientBoostingRegressor(loss="absolute_error", max_iter=300, learning_rate=0.05, random_state=seed).fit(tr[FEATURES], tr["y"])
        res["gbm"] = np.expm1(g.predict(te[FEATURES]))
        cal = tr.iloc[-182:]; fit = tr.iloc[:-182]
        for q in (0.1, 0.9):
            gq = HistGradientBoostingRegressor(loss="quantile", quantile=q, max_iter=300, learning_rate=0.05, random_state=seed).fit(tr[FEATURES], tr["y"])
            res[f"gbm_q{int(q*100)}"] = np.expm1(gq.predict(te[FEATURES]))
        # Conformalised quantile regression (CQR): calibrate interval width on the last 182 training days
        lo_m = HistGradientBoostingRegressor(loss="quantile", quantile=0.1, max_iter=300, learning_rate=0.05, random_state=seed).fit(fit[FEATURES], fit["y"])
        hi_m = HistGradientBoostingRegressor(loss="quantile", quantile=0.9, max_iter=300, learning_rate=0.05, random_state=seed).fit(fit[FEATURES], fit["y"])
        sc = np.maximum(lo_m.predict(cal[FEATURES]) - cal["y"], cal["y"] - hi_m.predict(cal[FEATURES]))
        qhat = np.quantile(sc, min(1.0, 0.8 * (1 + 1 / len(sc))))
        res["cqr_lo"] = np.expm1(lo_m.predict(te[FEATURES]) - qhat)
        res["cqr_hi"] = np.expm1(hi_m.predict(te[FEATURES]) + qhat)
        thr = tr["price"].quantile(0.95)
        clf = HistGradientBoostingClassifier(max_iter=200, learning_rate=0.05, random_state=seed).fit(tr[FEATURES], (tr["price"] > thr).astype(int))
        res["spike_prob"] = clf.predict_proba(te[FEATURES])[:, 1]
        res["spike_thr"] = thr
        out.append(res)
    res = pd.concat(out, ignore_index=True)
    models = ["persistence", "seasonal_naive", "climatology", "ridge", "gbm_no_weather", "gbm"]
    metrics = {m: _metrics(res["actual"].values, res[m].values) for m in models}
    inside = ((res["actual"] >= res["gbm_q10"]) & (res["actual"] <= res["gbm_q90"])).mean()
    y_spk = (res["actual"] > res["spike_thr"]).astype(int)
    pred = (res["spike_prob"] > 0.5).astype(int)
    spike = {"n_spike_days": int(y_spk.sum()), "auc": float(roc_auc_score(y_spk, res["spike_prob"])) if y_spk.nunique() > 1 else None,
             "precision": float(precision_score(y_spk, pred, zero_division=0)), "recall": float(recall_score(y_spk, pred, zero_division=0))}
    inside_c = ((res["actual"] >= res["cqr_lo"]) & (res["actual"] <= res["cqr_hi"])).mean()
    return res, metrics, {"p10_p90_coverage": float(inside), "cqr_coverage": float(inside_c), "nominal": 0.8}, spike


def explain(df: pd.DataFrame, test_start="2019-01-01", seed=0):
    """Permutation importance (model-agnostic alternative to SHAP) on the out-of-sample period."""
    f = make_features(df)
    tr, te = f[f["date"] < test_start], f[f["date"] >= test_start]
    g = HistGradientBoostingRegressor(loss="absolute_error", max_iter=300, learning_rate=0.05, random_state=seed).fit(tr[FEATURES], tr["y"])
    pi = permutation_importance(g, te[FEATURES], te["y"], n_repeats=10, random_state=seed, scoring="neg_mean_absolute_error")
    imp = sorted(({"feature": k, "label": LABELS[k], "importance": float(v)} for k, v in zip(FEATURES, pi.importances_mean)), key=lambda x: -x["importance"])
    return imp


def monthly_backtest(df: pd.DataFrame, start="2017-01-01"):
    """1-month-ahead monthly average price: compare simple reference forecasts (long horizons use simple methods)."""
    m = df.set_index("date")["price"].resample("MS").mean()
    rows = []
    for t in m.index[m.index >= start]:
        hist = m[m.index < t]
        if len(hist) < 13:
            continue
        rows.append({"month": t, "actual": m[t], "last_month": hist.iloc[-1], "trailing_12m": hist.iloc[-12:].mean(),
                     "same_month_last_year": hist.iloc[-12], "trailing_3m": hist.iloc[-3:].mean()})
    r = pd.DataFrame(rows)
    return {c: float(np.mean(np.abs(r[c] - r["actual"]))) for c in ["last_month", "trailing_12m", "same_month_last_year", "trailing_3m"]}, r

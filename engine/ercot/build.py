"""Build the website's ERCOT data files from ingested data (runs locally and in GitHub Actions).

Usage: python -m engine.ercot.build docs/data/ercot [--backtest]
--backtest re-runs the walk-forward validation (~3 min); otherwise previous metrics are kept.
"""
from __future__ import annotations
import json, sys
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd
from . import data, forecast as fc, solar
from .procure import EGRID_ERCT_CO2E_KG_MWH, EGRID_ERCT_NONBASE_CO2E_KG_MWH


def r1(a):
    return [None if (x is None or (isinstance(x, float) and np.isnan(x))) else round(float(x), 1) for x in a]


def main(out: str, backtest: bool):
    O = Path(out); O.mkdir(parents=True, exist_ok=True)
    man = json.loads((data.D / "manifest.json").read_text())
    da, rt = data.full_index(data.prices("da")), data.full_index(data.prices("rt"))
    idx = pd.date_range(da.index.min(), max(da.index.max(), rt.index.max()), freq="h", tz="UTC")
    da, rt = da.reindex(idx), rt.reindex(idx)
    t0 = idx[0].strftime("%Y-%m-%dT%H:%MZ")
    for loc in data.LOCS:
        (O / f"p_{loc}.json").write_text(json.dumps({"t0": t0, "loc": loc, "unit": "USD/MWh", "da": r1(da[loc]), "rt": r1(rt[loc])}, separators=(",", ":")))
    wx = data.weather().reindex(idx)
    sol = solar.profile().reindex(idx)
    ld = data.load().reindex(idx)
    common = {"t0": t0, "n": len(idx), "load_gw": [None if np.isnan(x) else round(x / 1000, 2) for x in ld.values],
              "temp_houston": r1(wx["temp_c_Houston"]), "temp_dallas": r1(wx["temp_c_Dallas"]),
              "solar_west_mw_per_mw": [None if np.isnan(x) else round(float(x), 3) for x in sol.values],
              "egrid_erct_kg_mwh": round(EGRID_ERCT_CO2E_KG_MWH, 1), "egrid_erct_nonbaseload_kg_mwh": round(EGRID_ERCT_NONBASE_CO2E_KG_MWH, 1),
              "retrieved_utc": man["retrieved_utc"]}
    (O / "common.json").write_text(json.dumps(common, separators=(",", ":")))

    # ---------- forecasts ----------
    fpath = O / "forecast.json"
    prev = json.loads(fpath.read_text()) if fpath.exists() else {}
    f = fc.da_features("HB_HUBAVG")
    if backtest or "metrics" not in prev:
        res, _ = fc.backtest_da("HB_HUBAVG")
        prev["metrics"] = fc.da_metrics(res)
        prev["rt_next_hour"] = fc.backtest_rt_next_hour()
        prev["week_ahead"] = fc.week_ahead_baseline()
        tail = res[res["start"] >= pd.Timestamp(res["start"].max()) - pd.Timedelta(days=120)]
        prev["oos"] = {"t0": tail["start"].iloc[0].strftime("%Y-%m-%dT%H:%MZ"), "actual": r1(tail.actual), "gbm": r1(tail.gbm), "base_d1": r1(tail.base_d1),
                       "p10": r1(tail.p10), "p90": r1(tail.p90), "spike": [round(float(x), 3) for x in tail.spike_prob]}
        prev["backtest_run_utc"] = datetime.now(timezone.utc).isoformat(timespec="minutes")
    M = fc.fit_full(f)
    # next delivery day: first local day with no DA price yet -> needs features; temps from latest 7-day forecast
    last_da = da["HB_HUBAVG"].last_valid_index()
    nxt_day = pd.Timestamp(data.local(pd.DatetimeIndex([last_da]))[0] + pd.Timedelta(hours=1)).normalize().tz_localize(None)
    nx = _next_day_features(f, nxt_day)
    out_next = None
    if nx is not None and len(nx):
        z = M["median"].predict(nx[fc.FEATS])
        out_next = {"day": str(nxt_day.date()), "hours": nx["hour"].tolist(), "p50": r1(fc.itf(z)),
                    "p10": r1(fc.itf(M["lo"].predict(nx[fc.FEATS]) - M["qhat"])), "p90": r1(fc.itf(M["hi"].predict(nx[fc.FEATS]) + M["qhat"])),
                    "spike": [round(float(x), 3) for x in M["spike"].predict_proba(nx[fc.FEATS])[:, 1]],
                    "attribution": fc.attribution(pd.concat([f, nx]), M["median"], nxt_day),
                    "weather_source": "Open-Meteo forecast issued " + man["steps"].get("weather_next7d", {}).get("issued_utc", "?")}
    prev["next_day"] = out_next
    # attribution for the last 14 delivered days (model explanation of actual DA days)
    days = sorted(f.loc[f["y"].notna(), "day"].unique())[-14:]
    att = []
    for d in days:
        a = fc.attribution(f, M["median"], d)
        a["day"] = str(pd.Timestamp(d).date()); a["actual_mean"] = float(f.loc[f["day"] == d, "y"].mean())
        att.append(a)
    prev["attribution_recent"] = att
    prev["model_version"] = "da-gbm-v1 (sklearn HistGradientBoosting, asinh target, CQR 80%)"
    prev["fitted_utc"] = datetime.now(timezone.utc).isoformat(timespec="minutes")
    fpath.write_text(json.dumps(prev, separators=(",", ":"), default=float))

    # ---------- live / latest ----------
    live = {"retrieved_utc": man["retrieved_utc"], "steps": {k: {kk: vv for kk, vv in v.items() if kk in ("ok", "source", "last", "first", "error", "rows", "issued_utc", "forecast_publish")} for k, v in man["steps"].items()}}
    for nm, fn in (("load_today", "load_today_5min.csv.gz"), ("fuel_mix_today", "fuel_mix_today_5min.csv.gz"), ("load_forecast", "load_forecast_latest.csv.gz"), ("weather_next7d", "weather_next7d.csv.gz")):
        try:
            x = pd.read_csv(data.D / fn)
            live[nm] = json.loads(x.to_json(orient="split", index=False))
        except Exception as e:
            live[nm] = {"error": str(e)[:200]}
    live["last_da_utc"] = str(last_da); live["last_rt_utc"] = str(rt["HB_HUBAVG"].last_valid_index())
    (O / "live.json").write_text(json.dumps(live, separators=(",", ":")))
    print("built", O, "next_day", out_next and out_next["day"])


def _next_day_features(f, day):
    """Feature rows for a delivery day with no DA prices yet, using the latest weather forecast for temperatures."""
    try:
        w = pd.read_csv(data.D / "weather_next7d.csv.gz", parse_dates=["start"]).pivot_table(index="start", columns="city", values="temp_fc_c")
    except FileNotFoundError:
        return None
    hrs = pd.date_range(pd.Timestamp(day).tz_localize(data.TZ), periods=25, freq="h").tz_convert("UTC")
    hrs = hrs[data.local(hrs).normalize().tz_localize(None) == pd.Timestamp(day)]
    base = f.reindex(f.index.union(hrs))
    g = base.copy()
    lt = data.local(g.index)
    g["hour"], g["dow"], g["month"] = lt.hour, lt.dayofweek, lt.month
    g["day"] = pd.DatetimeIndex(lt.tz_localize(None).normalize())
    y = g["y"]
    g["da_d1"], g["da_d2"], g["da_d7"] = y.shift(24), y.shift(48), y.shift(168)
    daily = g.groupby("day")["y"].agg(["mean", "max"]).shift(1)
    g["da_d1_mean"], g["da_d1_max"] = g["day"].map(daily["mean"]), g["day"].map(daily["max"])
    for c in fc.CITIES:
        g.loc[hrs, f"tfc_{c}"] = w.reindex(hrs)[c].values if c in w else np.nan
    g["tfc_max_Dallas"] = g.groupby("day")["tfc_Dallas"].transform("max"); g["tfc_max_Houston"] = g.groupby("day")["tfc_Houston"].transform("max")
    g["tfc_min_Dallas"] = g.groupby("day")["tfc_Dallas"].transform("min")
    m = g[[f"tfc_{c}" for c in fc.CITIES]].mean(axis=1)
    g["cdd"], g["hdd"] = np.clip(m - 18, 0, None), np.clip(18 - m, 0, None)
    g["holiday"] = g["holiday"].fillna(0)
    rt = data.full_index(data.prices("rt"))["HB_HUBAVG"].reindex(g.index)
    g["rt_d2"] = rt.shift(48)
    morning = pd.DataFrame({"rt": rt.values, "day": g["day"].values, "hour": g["hour"].values}, index=g.index)
    morning = morning[morning.hour < 9].groupby("day")["rt"].mean()
    g["rt_d1_morning"] = (g["day"] - pd.Timedelta(days=1)).map(morning)
    ld = data.load().reindex(g.index)
    g["load_d2"] = ld.shift(48)
    return g.loc[hrs]


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "docs/data/ercot", "--backtest" in sys.argv)

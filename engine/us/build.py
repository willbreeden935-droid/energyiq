"""Build browser bundles for every US market/region from data/us (see ingest/ingest_us.py).
Usage: python -m engine.us.build data/us docs/data/us
Per market writes meta.json, series.json, live.json, forecast.json and p_<LOC>.json (prices only where a wholesale market exists).
Forecasts outside ERCOT are BASELINES only (labelled as such)."""
from __future__ import annotations
import json, sys, re
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd
from engine.ercot import solar

T0 = pd.Timestamp("2024-01-01", tz="UTC")
# EIA FAQ 74: CO2 per kWh by fuel, US 2023 (lb/kWh): coal 2.31, natural gas 0.96, petroleum 2.46 -> kg/MWh.
LB = 0.45359237
CO2_KG_MWH = {"coal": 2.31 * LB * 1000, "gas": 0.96 * LB * 1000, "oil": 2.46 * LB * 1000}
TZ = {"US/Pacific": (-8, True, ["PST", "PDT"]), "US/Mountain": (-7, True, ["MST", "MDT"]), "US/Central": (-6, True, ["CST", "CDT"]), "US/Eastern": (-5, True, ["EST", "EDT"])}
SPEC = {
    "CAISO": dict(ref="TH_SP15_GEN-APND", hub=lambda l: l.startswith("TH_"), zone=lambda l: l.startswith("DLAP_"),
                  label=lambda l: {"TH_NP15_GEN-APND": "NP15 hub (north)", "TH_SP15_GEN-APND": "SP15 hub (south)", "TH_ZP26_GEN-APND": "ZP26 hub (central)", "DLAP_PGAE-APND": "PG&E area", "DLAP_SCE-APND": "SCE area", "DLAP_SDGE-APND": "SDG&E area"}.get(l, l)),
    "MISO": dict(ref="ILLINOIS.HUB", hub=lambda l: True, zone=lambda l: True, label=lambda l: l.replace(".HUB", "").replace("MINN", "Minnesota").title() + " hub"),
    "PJM": dict(ref="WESTERN HUB", hub=lambda l: True, zone=lambda l: True, label=lambda l: l.title()),
    "NYISO": dict(ref="N.Y.C.", hub=lambda l: True, zone=lambda l: True,
                  label=lambda l: {"CAPITL": "Capital (Albany)", "CENTRL": "Central", "DUNWOD": "Dunwoodie", "GENESE": "Genesee (Rochester)", "HUD VL": "Hudson Valley", "LONGIL": "Long Island", "MHK VL": "Mohawk Valley", "MILLWD": "Millwood", "N.Y.C.": "New York City", "NORTH": "North", "WEST": "West (Buffalo)"}.get(l, l)),
    "ISONE": dict(ref=".H.INTERNAL_HUB", hub=lambda l: l.startswith(".H."), zone=lambda l: l.startswith(".Z."),
                  label=lambda l: "Mass Hub (internal hub)" if l == ".H.INTERNAL_HUB" else {".Z.MAINE": "Maine", ".Z.NEWHAMPSHIRE": "New Hampshire", ".Z.VERMONT": "Vermont", ".Z.CONNECTICUT": "Connecticut", ".Z.RHODEISLAND": "Rhode Island", ".Z.SEMASS": "SE Massachusetts", ".Z.WCMASS": "W/C Massachusetts", ".Z.NEMASSBOST": "NE Mass & Boston"}.get(l, l)),
    "SPP": dict(ref="SPPSOUTH_HUB", hub=lambda l: True, zone=lambda l: True, label=lambda l: {"SPPNORTH_HUB": "North hub", "SPPSOUTH_HUB": "South hub"}.get(l, l)),
}
FUEL_LABEL = {"gas": "Natural Gas", "coal": "Coal", "nuclear": "Nuclear", "oil": "Oil", "hydro": "Hydro", "solar": "Solar", "wind": "Wind", "storage": "Storage", "geothermal": "Geothermal", "other": "Other"}


def _arr(s: pd.Series, idx, d=2):
    v = s.reindex(idx)
    return [None if pd.isna(x) else round(float(x), d) for x in v.values]


def _safe(loc: str) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]", "_", loc)


def build_market(mkt: str, src: Path, out: Path, eia: pd.DataFrame | None, nonmarket: dict | None = None):
    sd = src / mkt; man = json.loads((sd / "manifest.json").read_text()) if (sd / "manifest.json").exists() else {}
    out.mkdir(parents=True, exist_ok=True)
    tzname = man.get("tz") or nonmarket.get("tz") if nonmarket else None
    from ingest.ingest_us import REGIONS, NONMARKET, EIA_BAS
    cfg = NONMARKET[mkt] if nonmarket is not None else REGIONS[mkt]
    tzname = cfg["tz"]
    has_prices = (sd / "da.csv.gz").exists()
    P = {}
    last = None
    if has_prices:
        da = pd.read_csv(sd / "da.csv.gz"); rt = pd.read_csv(sd / "rt.csv.gz") if (sd / "rt.csv.gz").exists() else da.iloc[0:0]
        for d in (da, rt):
            d["t_utc"] = pd.to_datetime(d["t_utc"], utc=True)
        last = max(da.t_utc.max(), rt.t_utc.max() if len(rt) else da.t_utc.max())
        idx = pd.date_range(T0, last, freq="h")
        for loc in sorted(set(da["loc"])):
            a = da[da["loc"] == loc].set_index("t_utc")["lmp"]; b = rt[rt["loc"] == loc].set_index("t_utc")["lmp"]
            if a.notna().sum() < 24 * 30:
                continue
            P[loc] = {"da": _arr(a, idx), "rt": _arr(b, idx)}
        has_prices = bool(P)
    if not has_prices:
        last = pd.Timestamp.now(tz="UTC").floor("h")
    idx = pd.date_range(T0, last, freq="h"); n = len(idx)
    # weather + solar
    series = {"t0": T0.strftime("%Y-%m-%dT%H:%MZ"), "n": n}
    try:
        w = pd.read_csv(sd / "weather_hourly.csv.gz"); w["start"] = pd.to_datetime(w["start"], utc=True)
        for k, key in (("temp1", "city"), ("temp2", "city2")):
            c = cfg[key][0]; ww = w[w.city == c].set_index("start")
            series[k] = _arr(ww["temp_c"], idx, 1); series[k + "_fc_d1"] = _arr(ww["temp_fc_d1_c"], idx, 1)
        series["solar_mw_per_mw"] = _arr(solar.profile(*cfg["solar"], path=sd / "solar_site_weather.csv.gz"), idx, 3)
    except Exception as ex:
        series["weather_error"] = str(ex)[:200]
    # EIA-930 load + hourly CO2
    bas = cfg.get("bas") or [cfg.get("ba")]
    live = {"retrieved_utc": man.get("retrieved_utc")}
    if eia is not None:
        sub = eia[eia.ba.isin(bas)]
        # the newest hours fill in BA by BA over a day or so: drop trailing hours reported by fewer BAs than usual lately
        nrep = sub[sub.demand > 0].groupby("t_utc").ba.nunique()
        usual = int(nrep.tail(72).mode().max()) if len(nrep) else 0
        last_ok = nrep[nrep >= usual].index.max() if len(nrep) else None
        e = sub.groupby("t_utc").sum(numeric_only=True)
        e = e[(e.index >= T0) & (e.index <= last_ok)] if last_ok is not None else e[e.index >= T0]
        if len(e):
            series["load_gw"] = _arr(e["demand"] / 1000, idx, 2)
            fuels = [f for f in FUEL_LABEL if f in e.columns]
            pos = e[fuels].clip(lower=0)
            tot = pos.drop(columns=[c for c in ["storage"] if c in pos], errors="ignore").sum(axis=1)
            co2 = sum(pos[f] * CO2_KG_MWH.get(f, 0) for f in fuels) / tot.replace(0, np.nan)
            series["co2_kg_mwh"] = _arr(co2, idx, 0)
            series["co2_annual_kg_mwh"] = round(float((co2 * tot).tail(8760).sum() / tot.tail(8760).sum()), 1)
            tail = e.tail(24 * 8)
            live["demand"] = {"t": [t.strftime("%Y-%m-%dT%H:%MZ") for t in tail.index], "mw": tail["demand"].round(0).tolist(), "fc_mw": tail["demand_fc"].round(0).tolist()}
            lr = e[fuels].iloc[-1]
            live["mix"] = {"t": e.index[-1].strftime("%Y-%m-%dT%H:%MZ"), "mw": {FUEL_LABEL[f]: round(float(lr[f]), 0) for f in fuels}}
            live["eia_last_utc"] = e.index[-1].isoformat()
    wx = []
    for key in ("city", "city2"):
        f = sd / f"weather_next7d_{key}.csv.gz"
        if f.exists():
            x = pd.read_csv(f); wx += [[r.start, r.temp_fc_c, r.city] for r in x.itertuples()]
    live["weather_next7d"] = {"columns": ["start", "temp_fc_c", "city"], "data": wx}
    # baseline forecast at the reference location
    fc = {"kind": "baseline", "model_version": "baselines-v1 (no trained model yet for this market)"}
    if has_prices:
        ref = SPEC[mkt]["ref"] if SPEC[mkt]["ref"] in P else next(iter(P))
        s = pd.Series(P[ref]["da"], index=idx, dtype="float")
        d1, d7 = s.shift(24), s.shift(168)
        prof = pd.concat([s.shift(24 * k) for k in range(1, 29)], axis=1).median(axis=1)
        test = s.index >= (s.dropna().index.max() - pd.Timedelta(days=365))
        def m(p):
            ok = test & s.notna() & p.notna(); err = (s[ok] - p[ok])
            return {"mae": float(err.abs().mean()), "rmse": float(np.sqrt((err ** 2).mean()))}
        fc["metrics"] = {"ref": ref, "base_d1": m(d1), "base_d7": m(d7), "base_profile": m(prof), "n_hours": int(test.sum())}
        # use whichever baseline had the lower error over the last year
        use_d1 = fc["metrics"]["base_d1"]["mae"] < fc["metrics"]["base_profile"]["mae"]
        resid = (s - (d1 if use_d1 else prof))[test].dropna()
        q10, q90 = float(resid.quantile(.1)), float(resid.quantile(.9))
        lastday = s.dropna().index.max()
        nxt = pd.date_range(lastday + pd.Timedelta(hours=1), periods=24, freq="h")
        if use_d1:
            pp = s.reindex(nxt - pd.Timedelta(hours=24)).reset_index(drop=True)
        else:
            pp = pd.concat([s.reindex(nxt - pd.Timedelta(hours=24 * k)).reset_index(drop=True) for k in range(1, 29)], axis=1).median(axis=1)
        spike = float((s[test] > 100).mean())
        fc["next_day"] = {"t0_utc": nxt[0].strftime("%Y-%m-%dT%H:%MZ"), "p50": [round(float(x), 2) for x in pp], "p10": [round(float(x + q10), 2) for x in pp],
                          "p90": [round(float(x + q90), 2) for x in pp], "base_rate_spike": round(spike, 4),
                          "baseline": "base_d1" if use_d1 else "base_profile",
                          "note": ("Same hour of the latest day" if use_d1 else "28-day median of the same hour") + ", the baseline with the lower error over the last year, with the 10th-90th percentile of its past errors. Not a trained model."}
    hubs = [l for l in P if SPEC[mkt]["hub"](l)] if has_prices else []
    zones = [l for l in P if SPEC[mkt]["zone"](l)] if has_prices else []
    std, dst, names = TZ[tzname]
    meta = {"id": mkt, "name": cfg["name"], "tz": {"std": std, "dst": dst, "names": names}, "has_prices": has_prices,
            "locs": {l: SPEC[mkt]["label"](l) for l in P} if has_prices else {}, "files": {l: f"p_{_safe(l)}.json" for l in P},
            "hubs": hubs, "zones": zones or hubs, "ref": fc.get("metrics", {}).get("ref"), "city1": cfg["city"][0], "city2": cfg["city2"][0],
            "solar_site": cfg["solar"], "bas": {b: EIA_BAS.get(b, b) for b in bas}, "t0": series["t0"], "n": n,
            "retrieved_utc": man.get("retrieved_utc"), "manifest": {k: v for k, v in man.items() if k in ("da", "rt", "weather", "blocked", "notes", "seconds")},
            "last_price_utc": last.strftime("%Y-%m-%dT%H:%MZ") if has_prices else None, "built_utc": datetime.now(timezone.utc).isoformat(timespec="minutes")}
    for mm in ("da", "rt"):
        if mm in meta["manifest"]:
            meta["manifest"][mm] = {k: v for k, v in meta["manifest"][mm].items() if k != "locations"}
    for l, v in P.items():
        (out / f"p_{_safe(l)}.json").write_text(json.dumps({"t0": series["t0"], "loc": l, "unit": "USD/MWh", **v}, separators=(",", ":")))
    (out / "series.json").write_text(json.dumps(series, separators=(",", ":")))
    (out / "live.json").write_text(json.dumps(live, separators=(",", ":"), default=str))
    (out / "forecast.json").write_text(json.dumps(fc, separators=(",", ":")))
    (out / "meta.json").write_text(json.dumps(meta, indent=1, default=str))
    return {"id": mkt, "name": cfg["name"], "has_prices": has_prices, "n_locs": len(P), "last_price_utc": meta["last_price_utc"]}


def main(src="data/us", out="docs/data/us"):
    src, out = Path(src), Path(out)
    eia = None
    ef = src / "EIA930" / "eia930_hourly.csv.gz"
    if ef.exists():
        eia = pd.read_csv(ef); eia["t_utc"] = pd.to_datetime(eia["t_utc"], utc=True)
    from ingest.ingest_us import REGIONS, NONMARKET
    idx = [{"id": "ERCOT", "name": "Texas (ERCOT)", "has_prices": True, "path": "data/ercot/"}]
    for mkt in list(REGIONS) + list(NONMARKET):
        try:
            r = build_market(mkt, src, out / mkt, eia, NONMARKET.get(mkt))
            r["path"] = f"data/us/{mkt}/"; idx.append(r); print(r)
        except Exception as ex:
            print("FAILED", mkt, ex); idx.append({"id": mkt, "name": (REGIONS.get(mkt) or NONMARKET.get(mkt))["name"], "has_prices": False, "error": str(ex)[:200]})
    (out.parent / "markets.json").write_text(json.dumps({"built_utc": datetime.now(timezone.utc).isoformat(timespec="minutes"), "markets": idx}, indent=1))


if __name__ == "__main__":
    main(*sys.argv[1:])

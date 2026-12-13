"""Probe which free public market feeds work from GitHub Actions. Writes data/probe/report.json.
Not part of the daily job; run manually via the probe-markets workflow."""
from __future__ import annotations
import json, os, sys, time, traceback, io
from pathlib import Path
import pandas as pd
import requests
import gridstatus as gs

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "data/probe"); OUT.mkdir(parents=True, exist_ok=True)
end = pd.Timestamp.now(tz="UTC").normalize() - pd.Timedelta(days=1)
start = end - pd.Timedelta(days=3)
report = {"run_utc": pd.Timestamp.now(tz="UTC").isoformat(), "window": [str(start.date()), str(end.date())], "probes": {}}

def probe(name, fn):
    t = time.time(); r = {"ok": False}
    try:
        df = fn()
        r.update(ok=True, rows=int(len(df)), cols=list(map(str, df.columns))[:30], seconds=round(time.time() - t, 1))
        for c in ["Location Type", "Location"]:
            if c in df.columns:
                r[c] = df[c].astype(str).value_counts().head(60).index.tolist()
        tcol = next((c for c in ["Interval Start", "Time"] if c in df.columns), None)
        if tcol: r["first"], r["last"] = str(df[tcol].min()), str(df[tcol].max())
        df.head(500).to_csv(OUT / f"{name}.csv.gz", index=False)
    except Exception as e:
        r.update(error=f"{type(e).__name__}: {e}"[:600], seconds=round(time.time() - t, 1), tb=traceback.format_exc()[-1200:])
    report["probes"][name] = r; print(name, {k: v for k, v in r.items() if k not in ("tb", "Location", "cols")}, flush=True)

s, e = start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d")
probe("caiso_da", lambda: gs.CAISO().get_lmp_day_ahead_hourly(s, e))
probe("caiso_rt15", lambda: gs.CAISO().get_lmp_real_time_15_min(e))
probe("caiso_load", lambda: gs.CAISO().get_load(e))
probe("miso_da", lambda: gs.MISO().get_lmp_day_ahead_hourly(s, e))
probe("miso_rt_prelim", lambda: gs.MISO().get_lmp_real_time_hourly_prelim(s, e))
probe("miso_rt_final", lambda: gs.MISO().get_lmp_real_time_hourly_final((end - pd.Timedelta(days=10)).strftime("%Y-%m-%d")))
probe("miso_load", lambda: gs.MISO().get_load("today"))
probe("pjm_da_nokey", lambda: gs.PJM(api_key=os.environ.get("PJM_API_KEY") or None).get_lmp_day_ahead_hourly(s, e))
probe("nyiso_da", lambda: gs.NYISO().get_lmp_day_ahead_hourly(s, e))
probe("nyiso_rt", lambda: gs.NYISO().get_lmp_real_time_hourly(s, e))
probe("nyiso_load", lambda: gs.NYISO().get_load(e))
probe("isone_da", lambda: gs.ISONE().get_lmp_day_ahead_hourly(s, e))
probe("isone_rt", lambda: gs.ISONE().get_lmp_real_time_hourly(s, e))
probe("isone_load", lambda: gs.ISONE().get_load(e))
probe("spp_da", lambda: gs.SPP().get_lmp_day_ahead_hourly(s, e, location_type="HUB"))
probe("spp_rt5_hub", lambda: gs.SPP().get_lmp_real_time_5_min_by_location(e, location_type="HUB", use_daily_files=True))
probe("spp_load", lambda: gs.SPP().get_hourly_load(s, e))
# Non-ISO regions: EIA wholesale (ICE bilateral hubs) and EIA-930 hourly balance files, both public downloads.
def eia_ice():
    for y in [end.year, end.year - 1]:
        for nm in [f"ice_electric-{y}final.xlsx", f"ice_electric-{y}.xlsx"]:
            u = f"https://www.eia.gov/electricity/wholesale/xls/{nm}"
            r = requests.get(u, timeout=60)
            if r.ok and len(r.content) > 10000:
                df = pd.read_excel(io.BytesIO(r.content)); df["source_url"] = u; return df
    raise RuntimeError("no ICE file found")
probe("eia_ice_bilateral", eia_ice)
def eia930():
    h = "Jul_Dec" if end.month > 6 else "Jan_Jun"
    u = f"https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_{end.year}_{h}.csv"
    r = requests.get(u, timeout=120); r.raise_for_status(); return pd.read_csv(io.BytesIO(r.content), low_memory=False)
probe("eia930_balance", eia930)
(OUT / "report.json").write_text(json.dumps(report, indent=1, default=str))

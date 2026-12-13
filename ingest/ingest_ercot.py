"""ERCOT + weather ingestion for EnergyIQ (runs in GitHub Actions; no API keys needed).

Sources (all public):
- ERCOT NP4-180-ER historical DAM settlement point prices (hubs + load zones), via gridstatus
- ERCOT NP6-785-ER historical RTM settlement point prices (15-min), via gridstatus
- ERCOT MIS recent DAM/RTM SPPs for the last days (fills the gap after the annual files)
- ERCOT hourly load archive (load_hist), via gridstatus
- Open-Meteo Previous Runs API: temperature forecasts issued ~1 day ahead (for honest backtests)
- Open-Meteo Forecast API: next 7 days temperature
- Open-Meteo Archive (ERA5) hourly irradiance for a West Texas solar site (to model a solar PPA shape)

Every output gets a manifest entry with source URL, retrieval time (UTC) and row counts.
Each step is independent: a failure is logged in the manifest and the others still run.
"""
from __future__ import annotations
import json, sys, time, traceback
from datetime import datetime, timezone, timedelta
from pathlib import Path
import pandas as pd
import requests

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "data/ercot")
OUT.mkdir(parents=True, exist_ok=True)
LOCS = ["HB_HUBAVG", "HB_NORTH", "HB_HOUSTON", "HB_SOUTH", "HB_WEST", "LZ_NORTH", "LZ_HOUSTON", "LZ_SOUTH", "LZ_WEST"]
YEARS = [int(y) for y in (sys.argv[2].split(",") if len(sys.argv) > 2 else ["2024", "2025", "2026"])]
NOW = datetime.now(timezone.utc)
manifest = {"retrieved_utc": NOW.isoformat(timespec="seconds"), "steps": {}}
CITIES = {"Houston": (29.76, -95.37), "Dallas": (32.78, -96.80), "San_Antonio": (29.42, -98.49), "Midland": (31.99, -102.08)}
SOLAR_SITE = (30.89, -102.88)  # Fort Stockton area, West Texas (illustrative site location)


def step(name, src):
    def deco(fn):
        t0 = time.time()
        try:
            info = fn() or {}
            manifest["steps"][name] = {"ok": True, "source": src, "seconds": round(time.time() - t0, 1), **info}
        except Exception as e:  # keep going; record failure honestly
            manifest["steps"][name] = {"ok": False, "source": src, "error": f"{type(e).__name__}: {e}"[:500]}
            traceback.print_exc()
        return fn
    return deco


def _norm_spp(df, market):
    df = df[df["Location"].isin(LOCS)].copy()
    tcol = "Interval Start"
    df = df[[tcol, "Location", "SPP"]].rename(columns={tcol: "start", "Location": "loc", "SPP": "price"})
    df["start"] = pd.to_datetime(df["start"], utc=True)
    if market == "rt":  # 15-min -> hourly mean (hour-beginning, UTC)
        df["start"] = df["start"].dt.floor("h")
        df = df.groupby(["start", "loc"], as_index=False)["price"].mean()
    return df


def main():
    import gridstatus
    ercot = gridstatus.Ercot()

    for mk, fn_name, rid in (("da", "get_dam_spp", "NP4-180-ER"), ("rt", "get_rtm_spp", "NP6-785-ER")):
        @step(f"{mk}_annual", f"https://www.ercot.com/mp/data-products/data-product-details?id={rid}")
        def _():
            parts, got = [], []
            for y in YEARS:
                try:
                    parts.append(_norm_spp(getattr(ercot, fn_name)(y), mk)); got.append(y)
                except Exception as e:
                    print("year failed", mk, y, e)
            df = pd.concat(parts).drop_duplicates(["start", "loc"]).sort_values(["loc", "start"])
            df.to_csv(OUT / f"{mk}_hourly_annual.csv.gz", index=False)
            return {"rows": len(df), "years": got, "first": str(df.start.min()), "last": str(df.start.max())}

    @step("recent_spp", "https://www.ercot.com/mp/data-products (MIS NP4-190-CD DAM SPP, NP6-905-CD RTM SPP)")
    def _():
        end = pd.Timestamp.now(tz="US/Central").normalize() + pd.Timedelta(days=2)
        start = end - pd.Timedelta(days=12)
        info = {}
        for mk, market in (("da", "DAY_AHEAD_HOURLY"), ("rt", "REAL_TIME_15_MIN")):
            frames = []
            for lt in ("Trading Hub", "Load Zone"):
                try:
                    frames.append(ercot.get_spp(date=start, end=end, market=market, location_type=lt))
                except Exception as e:
                    print("recent", mk, lt, e)
            if not frames:
                continue
            df = _norm_spp(pd.concat(frames), mk)
            df.to_csv(OUT / f"{mk}_hourly_recent.csv.gz", index=False)
            info[mk] = {"rows": len(df), "first": str(df.start.min()), "last": str(df.start.max())}
        return info

    @step("load_hourly", "https://www.ercot.com/gridinfo/load/load_hist")
    def _():
        parts = []
        for y in YEARS:
            try:
                parts.append(ercot.get_hourly_load_post_settlements(f"{y}-01-01", f"{y}-12-31"))
            except Exception as e:
                print("load year failed", y, e)
        df = pd.concat(parts)
        tcol = "Interval Start" if "Interval Start" in df.columns else df.columns[0]
        keep = [c for c in df.columns if c in (tcol, "ERCOT", "COAST", "NORTH_C", "SOUTHERN", "WEST", "FAR_WEST", "SOUTH_C", "EAST", "NORTH")]
        df = df[keep].rename(columns={tcol: "start"})
        df["start"] = pd.to_datetime(df["start"], utc=True)
        df.drop_duplicates("start").sort_values("start").to_csv(OUT / "load_hourly.csv.gz", index=False)
        return {"rows": len(df), "columns": keep, "first": str(df.start.min()), "last": str(df.start.max())}

    @step("load_recent_and_forecast", "ERCOT MIS: actual system load; 7-day load forecast by forecast zone")
    def _():
        info = {}
        try:
            ld = ercot.get_load("today")
            ld.to_csv(OUT / "load_today_5min.csv.gz", index=False); info["load_today_rows"] = len(ld)
        except Exception as e:
            info["load_today_error"] = str(e)[:200]
        fc = ercot.get_load_forecast("latest")
        fc.to_csv(OUT / "load_forecast_latest.csv.gz", index=False)
        info["forecast_rows"] = len(fc); info["forecast_publish"] = str(fc.get("Publish Time", pd.Series([None])).iloc[0])
        return info

    @step("fuel_mix_today", "https://www.ercot.com/gridmktinfo/dashboards/fuelmix")
    def _():
        fm = ercot.get_fuel_mix("today")
        fm.to_csv(OUT / "fuel_mix_today_5min.csv.gz", index=False)
        return {"rows": len(fm), "columns": list(fm.columns)}

    @step("weather_forecast_issued_day_before", "https://open-meteo.com/en/docs/previous-runs-api")
    def _():
        rows = []
        start = f"{min(YEARS)}-01-01"
        endd = (NOW - timedelta(days=1)).date().isoformat()
        for city, (la, lo) in CITIES.items():
            r = requests.get("https://previous-runs-api.open-meteo.com/v1/forecast", params={
                "latitude": la, "longitude": lo, "hourly": "temperature_2m,temperature_2m_previous_day1",
                "start_date": start, "end_date": endd, "timezone": "UTC"}, timeout=120)
            r.raise_for_status(); h = r.json()["hourly"]
            d = pd.DataFrame({"start": pd.to_datetime(h["time"], utc=True), "temp_c": h["temperature_2m"], "temp_fc_d1_c": h["temperature_2m_previous_day1"]})
            d["city"] = city; rows.append(d)
        df = pd.concat(rows)
        df.to_csv(OUT / "weather_hourly.csv.gz", index=False)
        return {"rows": len(df), "first": str(df.start.min()), "last": str(df.start.max()),
                "fc_d1_coverage": float(df.temp_fc_d1_c.notna().mean())}

    @step("weather_next7d", "https://open-meteo.com/en/docs")
    def _():
        rows = []
        for city, (la, lo) in CITIES.items():
            r = requests.get("https://api.open-meteo.com/v1/forecast", params={"latitude": la, "longitude": lo, "hourly": "temperature_2m", "forecast_days": 8, "timezone": "UTC"}, timeout=60)
            r.raise_for_status(); h = r.json()["hourly"]
            d = pd.DataFrame({"start": pd.to_datetime(h["time"], utc=True), "temp_fc_c": h["temperature_2m"]}); d["city"] = city; rows.append(d)
        pd.concat(rows).to_csv(OUT / "weather_next7d.csv.gz", index=False)
        return {"issued_utc": NOW.isoformat(timespec="minutes")}

    @step("solar_site_irradiance", "https://open-meteo.com/en/docs/historical-weather-api (ERA5)")
    def _():
        la, lo = SOLAR_SITE
        r = requests.get("https://archive-api.open-meteo.com/v1/archive", params={
            "latitude": la, "longitude": lo, "hourly": "shortwave_radiation,direct_normal_irradiance,diffuse_radiation,temperature_2m,wind_speed_10m",
            "start_date": f"{min(YEARS)}-01-01", "end_date": (NOW - timedelta(days=6)).date().isoformat(), "timezone": "UTC"}, timeout=180)
        r.raise_for_status(); h = r.json()["hourly"]
        df = pd.DataFrame(h).rename(columns={"time": "start"})
        df.to_csv(OUT / "solar_site_weather.csv.gz", index=False)
        return {"rows": len(df), "site": SOLAR_SITE}

    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(json.dumps(manifest, indent=1))


if __name__ == "__main__":
    main()

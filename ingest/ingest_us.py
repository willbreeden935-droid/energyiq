"""Incremental ingest of US wholesale market prices (all ISOs except ERCOT, which has its own job),
plus EIA-930 hourly demand/fuel mix for every balancing authority, and Open-Meteo weather per region.

Usage: python ingest/ingest_us.py MARKET OUTDIR      MARKET in CAISO MISO PJM NYISO ISONE SPP EIA930
Prices are stored long-form (t_utc hour-beginning, loc, lmp) in OUTDIR/MARKET/{da,rt}.csv.gz.
Each run fetches recent days, then backfills older history toward START within a time budget, so the
first run is not required to finish everything. All sources are public; PJM needs a free API key
(env PJM_API_KEY). Nothing here is labelled live: manifest.json records retrieval and coverage times."""
from __future__ import annotations
import io, json, os, sys, time, traceback, warnings
from datetime import timedelta
from pathlib import Path
import pandas as pd
import requests

warnings.filterwarnings("ignore")
START = pd.Timestamp("2024-01-01", tz="UTC")
NOW = pd.Timestamp.now(tz="UTC")
BUDGET_S = float(os.environ.get("BUDGET_S", 2400))  # per market per run
CHUNK_DAYS = {"CAISO": 14, "MISO": 7, "PJM": 7, "NYISO": 14, "ISONE": 7, "SPP": 3}

# Region config: hubs/zones kept, a representative city for temperature, a solar site for PV profiles.
REGIONS = {
    "CAISO": {"name": "California (CAISO)", "tz": "US/Pacific", "city": ("Los Angeles", 34.05, -118.24), "city2": ("Sacramento", 38.58, -121.49), "solar": (35.05, -117.6),
              "locs": ["TH_NP15_GEN-APND", "TH_SP15_GEN-APND", "TH_ZP26_GEN-APND", "DLAP_PGAE-APND", "DLAP_SCE-APND", "DLAP_SDGE-APND"], "ba": "CISO"},
    "MISO": {"name": "Midwest & South (MISO)", "tz": "US/Eastern", "city": ("Chicago", 41.88, -87.63), "city2": ("New Orleans", 29.95, -90.07), "solar": (40.4, -87.0), "types": ["Hub"], "suffix": [".HUB"], "ba": "MISO"},
    "PJM": {"name": "Mid-Atlantic & Ohio Valley (PJM)", "tz": "US/Eastern", "city": ("Philadelphia", 39.95, -75.17), "city2": ("Columbus", 39.96, -83.0), "solar": (37.6, -77.9), "ba": "PJM"},
    "NYISO": {"name": "New York (NYISO)", "tz": "US/Eastern", "city": ("New York", 40.71, -74.01), "city2": ("Albany", 42.65, -73.75), "solar": (42.9, -74.6), "types": ["Zone"],
              "exclude": ["H Q", "NPX", "O H", "PJM"], "ba": "NYIS"},
    "ISONE": {"name": "New England (ISO-NE)", "tz": "US/Eastern", "city": ("Boston", 42.36, -71.06), "city2": ("Hartford", 41.76, -72.69), "solar": (42.4, -72.4), "types": ["HUB", "LOAD ZONE"], "ba": "ISNE"},
    "SPP": {"name": "Central Plains (SPP)", "tz": "US/Central", "city": ("Oklahoma City", 35.47, -97.52), "city2": ("Kansas City", 39.1, -94.58), "solar": (35.3, -99.5), "ba": "SWPP"},
}
# EIA-930 balancing authorities kept (ISOs for hourly carbon; vertically integrated utilities for non-market regions).
EIA_BAS = {
    "CISO": "CAISO", "MISO": "MISO", "PJM": "PJM", "NYIS": "NYISO", "ISNE": "ISO-NE", "SWPP": "SPP", "ERCO": "ERCOT",
    "SOCO": "Southern Company (GA, AL, MS)", "TVA": "Tennessee Valley Authority", "DUK": "Duke Energy Carolinas", "CPLE": "Duke Energy Progress East",
    "SC": "Santee Cooper", "SCEG": "Dominion SC", "FPL": "Florida Power & Light", "FPC": "Duke Energy Florida", "TEC": "Tampa Electric", "JEA": "JEA (Jacksonville)",
    "BPAT": "Bonneville Power (Pacific NW)", "PACW": "PacifiCorp West", "PACE": "PacifiCorp East", "PGE": "Portland General Electric", "PSEI": "Puget Sound Energy",
    "AVA": "Avista", "IPCO": "Idaho Power", "NWMT": "NorthWestern Montana", "PSCO": "Xcel Colorado", "WACM": "WAPA Rocky Mountain", "AZPS": "Arizona Public Service",
    "SRP": "Salt River Project", "TEPC": "Tucson Electric", "PNM": "PNM (New Mexico)", "EPE": "El Paso Electric", "NEVP": "NV Energy", "LDWP": "LA Dept of Water & Power",
    "BANC": "Balancing Authority of N. California", "LGEE": "LG&E and KU (Kentucky)", "AECI": "Associated Electric Coop",
}
NONMARKET = {  # region -> (BAs, city, solar site)
    "SOUTHEAST": {"name": "Southeast (no wholesale market)", "tz": "US/Eastern", "bas": ["SOCO", "TVA", "DUK", "CPLE", "SC", "SCEG", "FPL", "FPC", "TEC", "JEA", "LGEE"], "city": ("Atlanta", 33.75, -84.39), "city2": ("Charlotte", 35.23, -80.84), "solar": (32.6, -83.6)},
    "NORTHWEST": {"name": "Northwest (no wholesale market)", "tz": "US/Pacific", "bas": ["BPAT", "PACW", "PGE", "PSEI", "AVA", "IPCO", "NWMT"], "city": ("Portland", 45.52, -122.68), "city2": ("Seattle", 47.61, -122.33), "solar": (45.7, -120.6)},
    "SOUTHWEST": {"name": "Southwest & Rockies (no wholesale market)", "tz": "US/Mountain", "bas": ["AZPS", "SRP", "TEPC", "PNM", "EPE", "NEVP", "PACE", "PSCO", "WACM"], "city": ("Phoenix", 33.45, -112.07), "city2": ("Denver", 39.74, -104.99), "solar": (33.3, -112.6)},
}


def _hourly(df: pd.DataFrame) -> pd.DataFrame:
    df = df.rename(columns={"Interval Start": "t", "Location": "loc", "LMP": "lmp"})
    t = pd.to_datetime(df["t"], utc=True).dt.floor("h")
    out = pd.DataFrame({"t_utc": t, "loc": df["loc"].astype(str), "lmp": pd.to_numeric(df["lmp"], errors="coerce")})
    return out.groupby(["t_utc", "loc"], as_index=False)["lmp"].mean()


def _filter(df: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    if "types" in cfg and "Location Type" in df.columns:
        df = df[df["Location Type"].astype(str).isin(cfg["types"])]
    for x in cfg.get("exclude", []):
        df = df[~df["Location"].astype(str).str.startswith(x)]
    if "locs" in cfg:
        df = df[df["Location"].astype(str).isin(cfg["locs"])]
    if "suffix" in cfg:  # MISO hourly files carry no location-type column
        df = df[df["Location"].astype(str).str.endswith(tuple(cfg["suffix"]))]
    return df


def _get(url, params, timeout, tries=4):
    """GET with retries: Open-Meteo sometimes times out on long archive requests."""
    for k in range(tries):
        try:
            r = requests.get(url, params=params, timeout=timeout); r.raise_for_status(); return r
        except requests.RequestException:
            if k == tries - 1:
                raise
            time.sleep(15 * (k + 1))


def fetchers(mkt: str):
    import gridstatus as gs
    from gridstatus.base import Markets
    cfg = REGIONS[mkt]
    if mkt == "CAISO":
        c = gs.CAISO()
        return (lambda s, e: c.get_lmp(s, end=e, market=Markets.DAY_AHEAD_HOURLY, locations=cfg["locs"]),
                lambda s, e: c.get_lmp(s, end=e, market=Markets.REAL_TIME_15_MIN, locations=cfg["locs"]))
    if mkt == "MISO":
        m = gs.MISO()
        def rt(s, e):
            try:
                return m.get_lmp_real_time_hourly_final(s, e)
            except Exception:
                return m.get_lmp_real_time_hourly_prelim(s, e)
        return (lambda s, e: m.get_lmp_day_ahead_hourly(s, e), rt)
    if mkt == "PJM":
        p = gs.PJM(api_key=os.environ["PJM_API_KEY"])
        return (lambda s, e: p.get_lmp(s, end=e, market=Markets.DAY_AHEAD_HOURLY, locations="hubs"),
                lambda s, e: p.get_lmp(s, end=e, market=Markets.REAL_TIME_HOURLY, locations="hubs"))
    if mkt == "NYISO":
        n = gs.NYISO()
        return (lambda s, e: n.get_lmp_day_ahead_hourly(s, e), lambda s, e: n.get_lmp_real_time_hourly(s, e))
    if mkt == "ISONE":
        i = gs.ISONE()
        return (lambda s, e: i.get_lmp_day_ahead_hourly(s, e), lambda s, e: i.get_lmp_real_time_hourly(s, e))
    if mkt == "SPP":
        sp = gs.SPP()
        return (lambda s, e: sp.get_lmp_day_ahead_hourly(s, e, location_type="Hub"),
                lambda s, e: sp.get_lmp_real_time_5_min_by_location(s, e, location_type="Hub", use_daily_files=True))
    raise ValueError(mkt)


def update_prices(mkt: str, out: Path, kind: str, fn, t0: float, log: dict):
    path = out / f"{kind}.csv.gz"
    have = pd.read_csv(path, parse_dates=["t_utc"]) if path.exists() else pd.DataFrame(columns=["t_utc", "loc", "lmp"])
    cfg = REGIONS[mkt]
    if len(have):
        have["t_utc"] = pd.to_datetime(have["t_utc"], utc=True)
        if "suffix" in cfg:
            have = have[have["loc"].astype(str).str.endswith(tuple(cfg["suffix"]))]
    step = timedelta(days=CHUNK_DAYS[mkt]); got = []; errors = []
    end = (NOW + timedelta(days=2 if kind == "da" else 1)).normalize()
    recent_from = max(START, (have.t_utc.max() - timedelta(days=3)).normalize()) if len(have) else (NOW - timedelta(days=30)).normalize()
    spans = []
    a = recent_from
    while a < end:
        spans.append((a, min(end, a + step))); a += step
    lo = have.t_utc.min().normalize() if len(have) else recent_from
    b = lo
    while b > START:  # backfill newest-first
        spans.append((max(START, b - step), b)); b -= step
    for s, e in spans:
        if time.time() - t0 > BUDGET_S:
            log.setdefault("notes", []).append(f"{kind}: time budget reached, backfill continues next run"); break
        try:
            df = fn(s.strftime("%Y-%m-%d"), e.strftime("%Y-%m-%d"))
            df = _filter(df, cfg)
            if len(df):
                got.append(_hourly(df))
            print(mkt, kind, s.date(), e.date(), len(df), flush=True)
        except Exception as ex:  # keep going; record
            msg = f"{s.date()}..{e.date()}: {type(ex).__name__}: {str(ex)[:160]}"
            errors.append(msg); print(mkt, kind, "ERR", msg, flush=True)
            if len(errors) > 12:
                break
    allp = pd.concat([have] + got, ignore_index=True) if got else have
    if len(allp):
        allp = allp.drop_duplicates(["t_utc", "loc"], keep="last").sort_values(["loc", "t_utc"])
        allp["lmp"] = allp["lmp"].round(2)
        allp.to_csv(path, index=False, date_format="%Y-%m-%dT%H:%MZ")
    log[kind] = {"rows": int(len(allp)), "locations": sorted(allp["loc"].unique().tolist()) if len(allp) else [],
                 "first": str(allp.t_utc.min()) if len(allp) else None, "last": str(allp.t_utc.max()) if len(allp) else None,
                 "new_chunks": len(got), "errors": errors[:12]}


def weather(region: dict, out: Path, log: dict):
    """Observed temperature + temperature forecast issued one day ahead (two cities) and ERA5 irradiance at the solar site."""
    rows = []
    endd = (NOW - timedelta(days=1)).date().isoformat()
    for key in ["city", "city2"]:
        name, la, lo = region[key]
        r = _get("https://previous-runs-api.open-meteo.com/v1/forecast", {
            "latitude": la, "longitude": lo, "hourly": "temperature_2m,temperature_2m_previous_day1",
            "start_date": START.date().isoformat(), "end_date": endd, "timezone": "UTC"}, 180)
        h = r.json()["hourly"]
        d = pd.DataFrame({"start": pd.to_datetime(h["time"], utc=True), "temp_c": h["temperature_2m"], "temp_fc_d1_c": h["temperature_2m_previous_day1"]}); d["city"] = name; rows.append(d)
        r = _get("https://api.open-meteo.com/v1/forecast", {"latitude": la, "longitude": lo, "hourly": "temperature_2m", "forecast_days": 8, "timezone": "UTC"}, 60)
        h = r.json()["hourly"]
        f = pd.DataFrame({"start": pd.to_datetime(h["time"], utc=True), "temp_fc_c": h["temperature_2m"]}); f["city"] = name
        f.to_csv(out / f"weather_next7d_{key}.csv.gz", index=False)
    pd.concat(rows).to_csv(out / "weather_hourly.csv.gz", index=False)
    la, lo = region["solar"]
    r = _get("https://archive-api.open-meteo.com/v1/archive", {
        "latitude": la, "longitude": lo, "hourly": "shortwave_radiation,direct_normal_irradiance,diffuse_radiation,temperature_2m,wind_speed_10m",
        "start_date": START.date().isoformat(), "end_date": (NOW - timedelta(days=6)).date().isoformat(), "timezone": "UTC"}, 240)
    pd.DataFrame(r.json()["hourly"]).rename(columns={"time": "start"}).to_csv(out / "solar_site_weather.csv.gz", index=False)
    log["weather"] = {"ok": True, "cities": [region["city"][0], region["city2"][0]], "solar_site": region["solar"], "issued_utc": NOW.isoformat(timespec="minutes"),
                      "source": "https://open-meteo.com/ (Previous Runs, Forecast, ERA5 archive; CC BY 4.0)"}


FUELS = {"coal": "Coal", "gas": "Natural Gas", "nuclear": "Nuclear", "oil": "All Petroleum Products", "hydro": "Hydropower Excluding Pumped Storage",
         "solar": ["Solar without Integrated Battery Storage", "Solar with Integrated Battery Storage"], "wind": ["Wind without Integrated Battery Storage", "Wind with Integrated Battery Storage"],
         "storage": ["Pumped Storage", "Battery Storage", "Other Energy Storage", "Unknown Energy Storage"], "geothermal": "Geothermal", "other": ["Other Fuel Sources", "Unknown Fuel Sources"]}


def eia930(out: Path, log: dict):
    """EIA-930 six-month BALANCE files (public, no key): hourly demand, demand forecast and generation by fuel for each BA."""
    halves = []
    y, h = START.year, 1
    while pd.Timestamp(f"{y}-{1 if h == 1 else 7}-01", tz="UTC") <= NOW:
        halves.append((y, "Jan_Jun" if h == 1 else "Jul_Dec")); y, h = (y, 2) if h == 1 else (y + 1, 1)
    keep = []
    for y, hh in halves:
        cache = out / f"_raw_{y}_{hh}.ok"
        u = f"https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_{y}_{hh}.csv"
        r = requests.get(u, timeout=300); r.raise_for_status()
        df = pd.read_csv(io.BytesIO(r.content), low_memory=False, thousands=",")
        df = df[df["Balancing Authority"].isin(EIA_BAS)]
        t = pd.to_datetime(df["UTC Time at End of Hour"], utc=True) - pd.Timedelta(hours=1)
        o = pd.DataFrame({"t_utc": t, "ba": df["Balancing Authority"], "demand": pd.to_numeric(df.get("Demand (MW) (Adjusted)", df.get("Demand (MW)")), errors="coerce"),
                          "demand_fc": pd.to_numeric(df.get("Demand Forecast (MW)"), errors="coerce")})
        for k, cols in FUELS.items():
            cols = cols if isinstance(cols, list) else [cols]
            v = 0
            for c in cols:
                col = next((x for x in df.columns if x.startswith(f"Net Generation (MW) from {c}") and "(Adjusted)" in x), None) or f"Net Generation (MW) from {c}"
                if col in df.columns:
                    v = v + pd.to_numeric(df[col], errors="coerce").fillna(0)
            o[k] = v
        keep.append(o); print("EIA930", y, hh, len(o), flush=True); cache.touch()
    allb = pd.concat(keep).drop_duplicates(["t_utc", "ba"], keep="last").sort_values(["ba", "t_utc"])
    num = [c for c in allb.columns if c not in ("t_utc", "ba")]
    allb[num] = allb[num].round(0)
    allb.to_csv(out / "eia930_hourly.csv.gz", index=False, date_format="%Y-%m-%dT%H:%MZ")
    for f in out.glob("_raw_*.ok"):
        f.unlink()
    log["eia930"] = {"rows": int(len(allb)), "bas": sorted(allb.ba.unique().tolist()), "first": str(allb.t_utc.min()), "last": str(allb.t_utc.max()),
                     "source": "https://www.eia.gov/electricity/gridmonitor/ (EIA-930 six-month files)"}


def main():
    mkt, outdir = sys.argv[1], Path(sys.argv[2]); t0 = time.time()
    out = outdir / mkt; out.mkdir(parents=True, exist_ok=True)
    mpath = out / "manifest.json"
    log = {"market": mkt, "retrieved_utc": NOW.isoformat(timespec="minutes")}
    try:
        if mkt == "EIA930":
            eia930(out, log)
            for reg, cfg in NONMARKET.items():
                ro = outdir / reg; ro.mkdir(parents=True, exist_ok=True); rl = {"market": reg, "retrieved_utc": NOW.isoformat(timespec="minutes"), "name": cfg["name"], "bas": cfg["bas"]}
                try:
                    weather(cfg, ro, rl)
                except Exception as ex:
                    rl["weather"] = {"ok": False, "error": str(ex)[:300]}
                (ro / "manifest.json").write_text(json.dumps(rl, indent=1, default=str))
        else:
            cfg = REGIONS[mkt]; log["name"] = cfg["name"]
            if mkt == "PJM" and not os.environ.get("PJM_API_KEY"):
                log["blocked"] = "PJM_API_KEY secret not set (free key from https://dataminer2.pjm.com/)"
            else:
                da, rt = fetchers(mkt)
                update_prices(mkt, out, "da", da, t0, log)
                update_prices(mkt, out, "rt", rt, t0, log)
            try:
                weather(cfg, out, log)
            except Exception as ex:
                log["weather"] = {"ok": False, "error": str(ex)[:300]}
    except Exception:
        log["fatal"] = traceback.format_exc()[-1500:]
    log["seconds"] = round(time.time() - t0)
    mpath.write_text(json.dumps(log, indent=1, default=str))
    print(json.dumps({k: v for k, v in log.items() if k not in ("da", "rt")}, indent=1, default=str))
    for k in ("da", "rt"):
        if k in log:
            print(k, {x: y for x, y in log[k].items() if x != "locations"}, len(log[k]["locations"]), "locations")


if __name__ == "__main__":
    main()

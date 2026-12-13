"""Load ingested ERCOT/weather files into tidy, validated hourly frames (UTC index, hour-beginning)."""
from __future__ import annotations
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
D = ROOT / "data" / "ercot"
TZ = "US/Central"
LOCS = ["HB_HUBAVG", "HB_NORTH", "HB_HOUSTON", "HB_SOUTH", "HB_WEST", "LZ_NORTH", "LZ_HOUSTON", "LZ_SOUTH", "LZ_WEST"]


def prices(market: str) -> pd.DataFrame:
    """Wide hourly price table (UTC index) for 'da' or 'rt', annual files + recent MIS files (recent wins on overlap)."""
    a = pd.read_csv(D / f"{market}_hourly_annual.csv.gz", parse_dates=["start"])
    try:
        r = pd.read_csv(D / f"{market}_hourly_recent.csv.gz", parse_dates=["start"])
        a = pd.concat([a, r]).drop_duplicates(["start", "loc"], keep="last")
    except FileNotFoundError:
        pass
    w = a.pivot_table(index="start", columns="loc", values="price", aggfunc="mean").sort_index()
    validate_hourly(w.index)
    return w


def validate_hourly(idx: pd.DatetimeIndex) -> None:
    assert idx.tz is not None, "timestamps must be timezone-aware (UTC)"
    assert idx.is_unique, "duplicate timestamps"
    assert idx.is_monotonic_increasing


def full_index(w: pd.DataFrame) -> pd.DataFrame:
    idx = pd.date_range(w.index.min(), w.index.max(), freq="h", tz="UTC")
    return w.reindex(idx)


def weather() -> pd.DataFrame:
    w = pd.read_csv(D / "weather_hourly.csv.gz", parse_dates=["start"])
    t = w.pivot_table(index="start", columns="city", values=["temp_c", "temp_fc_d1_c"])
    t.columns = [f"{a}_{b}" for a, b in t.columns]
    return t


def load() -> pd.Series:
    l = pd.read_csv(D / "load_hourly.csv.gz", parse_dates=["start"]).set_index("start")["ERCOT"]
    return l[~l.index.duplicated()].sort_index()


def local(idx: pd.DatetimeIndex) -> pd.DatetimeIndex:
    """Convert UTC hour-beginning stamps to US/Central wall time (DST-aware)."""
    return idx.tz_convert(TZ)

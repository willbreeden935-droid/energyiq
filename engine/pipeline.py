"""Data pipeline: loads verified source files into a standard schema.

Standard schema (one row per market-day):
  market, date, price (wholesale day-ahead/real-time *daily average*, local currency/MWh),
  currency, price_type, demand_mwh, tmax_c, tmin_c, solar_mj_m2, rain_mm, neg_price_frac,
  holiday, school_day
"""
from __future__ import annotations
import pandas as pd
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"

SOURCES = {
    "AU-VIC1": {
        "file": "aemo_vic1_daily_2015_2020.csv",
        "currency": "AUD",
        "price_type": "wholesale_spot_daily_avg",  # AEMO regional reference price (RRP), demand-weighted daily average
        "publisher": "AEMO (prices, demand) + Australian Bureau of Meteorology (weather), compiled daily dataset",
    }
}


def load_market(market: str = "AU-VIC1") -> pd.DataFrame:
    meta = SOURCES[market]
    raw = pd.read_csv(RAW / meta["file"], parse_dates=["date"])
    df = pd.DataFrame({
        "market": market,
        "date": raw["date"],
        "price": raw["RRP"],
        "currency": meta["currency"],
        "price_type": meta["price_type"],
        "demand_mwh": raw["demand"],
        "tmax_c": raw["max_temperature"],
        "tmin_c": raw["min_temperature"],
        "solar_mj_m2": raw["solar_exposure"].interpolate(limit_direction="both"),
        "rain_mm": raw["rainfall"].fillna(0.0),
        "neg_price_frac": raw["frac_at_neg_RRP"],
        "holiday": (raw["holiday"] == "Y").astype(int),
        "school_day": (raw["school_day"] == "Y").astype(int),
    })
    validate(df)
    return df.sort_values("date").reset_index(drop=True)


def validate(df: pd.DataFrame) -> None:
    assert df["date"].is_unique, "duplicate dates"
    assert df[["price", "demand_mwh", "tmax_c"]].notna().all().all(), "missing core values"
    gaps = df["date"].diff().dt.days.dropna()
    assert (gaps == 1).all(), "non-contiguous daily series"
    assert (df["demand_mwh"] > 0).all()


def load_grid_intensity() -> pd.DataFrame:
    """Annual electricity carbon intensity (gCO2e/kWh) and renewables share by country (OWID, Ember-derived)."""
    d = pd.read_csv(RAW / "owid_energy_subset.csv")
    d = d.dropna(subset=["carbon_intensity_elec"])
    return d

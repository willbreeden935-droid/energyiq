"""Modelled solar PPA generation profile from ERA5 irradiance (Open-Meteo archive) with pvlib.
Single-axis tracker, 1 MWac, DC/AC 1.3, PVWatts DC/inverter models, 14% system losses. MODELLED, not metered."""
from __future__ import annotations
import pandas as pd
import numpy as np
from . import data


def profile(lat=30.89, lon=-102.88, path=None) -> pd.Series:
    import pvlib
    w = pd.read_csv(path or (data.D / "solar_site_weather.csv.gz"))
    # Open-Meteo radiation at time T is the mean of the PRECEDING hour -> relabel as hour-beginning T-1h
    w["start"] = pd.to_datetime(w["start"], utc=True) - pd.Timedelta(hours=1)
    w = w.set_index("start")
    mid = w.index + pd.Timedelta(minutes=30)  # sun position at mid-hour
    sp = pvlib.solarposition.get_solarposition(mid, lat, lon)
    trk = pvlib.tracking.singleaxis(sp["apparent_zenith"], sp["azimuth"], axis_azimuth=180, max_angle=60, backtrack=True, gcr=0.35)
    dni_extra = pvlib.irradiance.get_extra_radiation(mid)
    poa = pvlib.irradiance.get_total_irradiance(trk["surface_tilt"].fillna(0), trk["surface_azimuth"].fillna(180), sp["apparent_zenith"], sp["azimuth"],
                                                w["direct_normal_irradiance"].values, w["shortwave_radiation"].values, w["diffuse_radiation"].values,
                                                dni_extra=dni_extra, model="haydavies")
    tcell = pvlib.temperature.sapm_cell(poa["poa_global"].fillna(0), w["temperature_2m"].values, w["wind_speed_10m"].values / 3.6,
                                        **pvlib.temperature.TEMPERATURE_MODEL_PARAMETERS["sapm"]["open_rack_glass_polymer"])
    pdc = pvlib.pvsystem.pvwatts_dc(poa["poa_global"].fillna(0), tcell, pdc0=1.3, gamma_pdc=-0.0035) * (1 - 0.14)
    pac = pvlib.inverter.pvwatts(pdc, pdc0=1.0 / 0.96, eta_inv_nom=0.96).clip(lower=0, upper=1.0)
    s = pd.Series(np.asarray(pac), index=w.index).fillna(0)
    s.index = pd.DatetimeIndex(s.index)  # hour-beginning UTC
    return s

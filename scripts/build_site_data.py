"""Builds site/data.json from raw + processed outputs. Run from repo root after run_all.py."""
import json, pandas as pd
m = pd.read_csv('data/raw/aemo_vic1_daily_2015_2020.csv')
f = pd.read_csv('data/processed/forecast_oos.csv')
r = json.load(open('data/processed/results.json'))
ev = json.load(open('data/processed/events.json'))
gi = pd.read_csv('data/raw/owid_energy_subset.csv').dropna(subset=['carbon_intensity_elec'])
latest = gi.sort_values('year').groupby('country').tail(1)
countries = ['United States','Canada','Mexico','Brazil','United Kingdom','Ireland','France','Germany','Netherlands','Spain','Italy','Poland','Sweden','Norway','South Africa','India','China','Japan','Singapore','Australia']
grid = [{"c": c, "y": int(x.year), "ci": round(float(x.carbon_intensity_elec), 1), "re": round(float(x.renewables_share_elec), 1)}
        for c in countries for _, x in latest[latest.country == c].iterrows()]
d = {"dates": m.date.tolist(), "p": m.RRP.round(2).tolist(), "dem": (m.demand / 1000).round(1).tolist(), "tx": m.max_temperature.tolist(),
     "sol": m.solar_exposure.interpolate().round(1).tolist(), "neg": m.frac_at_neg_RRP.round(3).tolist(),
     "fc": {"d": f.date.tolist(), "a": f.actual.round(1).tolist(), "g": f.gbm.round(1).tolist(), "lo": f.cqr_lo.round(1).tolist(),
            "hi": f.cqr_hi.round(1).tolist(), "sp": f.spike_prob.round(3).tolist()},
     "res": r, "ev": ev, "grid": grid}
open('docs/data.json', 'w').write(json.dumps(d, separators=(',', ':')))

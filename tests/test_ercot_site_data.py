"""Sanity checks on the published browser data, so a bad ingest can't silently ship."""
import json
from pathlib import Path

D = Path(__file__).resolve().parents[1] / "docs" / "data" / "ercot"
LOCS = ["HB_HUBAVG", "HB_NORTH", "HB_HOUSTON", "HB_SOUTH", "HB_WEST", "LZ_NORTH", "LZ_HOUSTON", "LZ_SOUTH", "LZ_WEST"]


def test_price_files_aligned():
    common = json.loads((D / "common.json").read_text())
    n = common["n"]
    for loc in LOCS:
        p = json.loads((D / f"p_{loc}.json").read_text())
        assert p["t0"] == common["t0"] and len(p["da"]) == n and len(p["rt"]) == n
        rt = [v for v in p["rt"] if v is not None]
        assert len(rt) > 0.9 * n, loc
        assert -300 < min(rt) and max(rt) <= 5000, loc  # ERCOT price floor/cap bounds (approx.)


def test_forecast_metrics_honest():
    f = json.loads((D / "forecast.json").read_text())
    m = f["metrics"]
    for k in ["base_d1", "base_d7", "base_profile", "gbm"]:
        assert m[k]["mae"] > 0
    assert 0.6 < m["interval"]["cqr_coverage"] < 0.95
    nd = f["next_day"]
    assert len(nd["p50"]) == len(nd["hours"]) and all(lo <= mid <= hi for lo, mid, hi in zip(nd["p10"], nd["p50"], nd["p90"]))


def test_live_manifest_has_sources():
    lv = json.loads((D / "live.json").read_text())
    for name, step in lv["steps"].items():
        assert "ok" in step, name
        if step["ok"]:
            assert step.get("source"), name

"""Cross-checks the browser engine (docs/js/engine.js) against the Python engine on identical inputs."""
import json, subprocess, shutil
import numpy as np
import pytest
from engine.ercot.procure import battery_dispatch_day, energy_cost, Contract, vppa_settlement

NODE = shutil.which("node")


def run_js(expr):
    code = f"const E=require('./docs/js/engine.js');console.log(JSON.stringify({expr}))"
    return json.loads(subprocess.check_output([NODE, "-e", code], cwd=str(__import__('pathlib').Path(__file__).resolve().parents[1])))


@pytest.mark.skipif(NODE is None, reason="node not installed")
def test_battery_matches_python():
    p = [20]*6 + [15]*4 + [30]*4 + [80, 120, 60] + [25]*7
    js = run_js(f"Array.from(E.batteryDay({p},1,2,0.88,10))")
    py = battery_dispatch_day(np.array(p, float), 1, 2, 0.88, 10)
    assert np.allclose(js, py, atol=1e-9)


@pytest.mark.skipif(NODE is None, reason="node not installed")
def test_costs_match_python():
    rng = np.random.default_rng(0); L = rng.uniform(1, 3, 48); rt = rng.normal(30, 20, 48); g = np.clip(rng.normal(.3, .3, 48), 0, 1); hub = rt + rng.normal(0, 5, 48)
    js = run_js(f"[E.energyCost({L.tolist()},{rt.tolist()},0.4,45,6), E.vppa({g.tolist()},{hub.tolist()},2,30,true).settle]")
    assert abs(js[0] - energy_cost(L, rt, Contract(fixed_price=45, retail_adder=6, hedge=0.4))) < 1e-6
    assert abs(js[1] - vppa_settlement(g, hub, 2, 30, True).sum()) < 1e-6


@pytest.mark.skipif(NODE is None, reason="node not installed")
def test_dst_rule():
    # 2026-03-08 08:00 UTC = 03:00 CDT (DST starts); 07:59 UTC = 01:59 CST
    r = run_js("[E.isDST(Date.UTC(2026,2,8,8)),E.isDST(Date.UTC(2026,2,8,7,59)),E.isDST(Date.UTC(2026,10,1,6,59)),E.isDST(Date.UTC(2026,10,1,7))]")
    assert r == [True, False, True, False]

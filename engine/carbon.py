"""Scope 2 electricity emissions (GHG Protocol Scope 2 Guidance, 2015). Location-based uses grid average
intensity; market-based credits only contractual instruments the company retires (e.g. RECs/LGCs bundled
with a PPA). These are accounting figures, NOT proof of physical emission reductions."""


def scope2(load_mwh, grid_g_per_kwh, certificates_mwh=0.0, residual_mix_g_per_kwh=None):
    loc = load_mwh * grid_g_per_kwh / 1000.0  # tCO2e
    resid = grid_g_per_kwh if residual_mix_g_per_kwh is None else residual_mix_g_per_kwh
    covered = min(certificates_mwh, load_mwh)
    mkt = (load_mwh - covered) * resid / 1000.0
    return {"location_t": loc, "market_t": mkt, "certificates_mwh": covered,
            "note": "Residual mix unavailable: grid average used as residual-mix proxy (overstates market-based reductions slightly)." if residual_mix_g_per_kwh is None else ""}

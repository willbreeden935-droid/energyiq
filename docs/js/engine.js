/* EnergyIQ browser engine: pure functions, no DOM. Mirrors engine/ercot/procure.py (tested against it in tests/test_js_engine.py). */
(function (root) {
  const E = {};
  // ---------- time: US Central with DST (2nd Sun Mar 02:00 local -> 1st Sun Nov 02:00 local) ----------
  function nthSunday(y, m, n) { const d = new Date(Date.UTC(y, m, 1)); const first = (7 - d.getUTCDay()) % 7 + 1; return first + 7 * (n - 1); }
  // Time zone: standard UTC offset (hours) and whether US DST applies. Default US Central.
  E.TZ = { std: -6, dst: true, names: ['CST', 'CDT'] };
  E.setTZ = function (std, dst, names) { E.TZ = { std, dst, names }; };
  E.isDST = function (ms) {
    if (!E.TZ.dst) return false;
    const y = new Date(ms).getUTCFullYear(), std = -E.TZ.std;
    const start = Date.UTC(y, 2, nthSunday(y, 2, 2), 2 + std);      // 02:00 local standard time
    const end = Date.UTC(y, 10, nthSunday(y, 10, 1), 1 + std);      // 02:00 local daylight time
    return ms >= start && ms < end;
  };
  E.local = function (ms) {
    const off = E.TZ.std + (E.isDST(ms) ? 1 : 0); const d = new Date(ms + off * 3600e3);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), dow: (d.getUTCDay() + 6) % 7, off };
  };
  E.calendar = function (t0ms, n) {
    const out = { h: new Int8Array(n), dow: new Int8Array(n), m: new Int8Array(n), day: new Int32Array(n), key: [] };
    let dayId = -1, last = '';
    for (let i = 0; i < n; i++) {
      const L = E.local(t0ms + i * 3600e3); out.h[i] = L.h; out.dow[i] = L.dow; out.m[i] = L.m;
      const k = L.y + '-' + String(L.m).padStart(2, '0') + '-' + String(L.d).padStart(2, '0');
      if (k !== last) { dayId++; last = k; out.key.push(k); } out.day[i] = dayId;
    }
    return out;
  };
  // ---------- load ----------
  E.TYPES = {
    office: { label: 'Offices', base: 0.45, work: 0.55, w0: 7, w1: 19, weekend: 0.5, cool: 0.03, heat: 0.01 },
    industrial: { label: 'Factory / cold storage (24x7)', base: 0.85, work: 0.15, w0: 6, w1: 22, weekend: 0.9, cool: 0.012, heat: 0.004 },
    retail: { label: 'Retail stores', base: 0.35, work: 0.65, w0: 8, w1: 22, weekend: 1.0, cool: 0.025, heat: 0.01 },
    datacenter: { label: 'Data center', base: 0.97, work: 0.03, w0: 0, w1: 24, weekend: 1.0, cool: 0.004, heat: 0 }
  };
  E.syntheticLoad = function (type, annualMWh, temps, cal, idx) {
    const T = E.TYPES[type] || E.TYPES.office; const n = idx.length; const raw = new Float64Array(n); let s = 0;
    for (let j = 0; j < n; j++) {
      const i = idx[j]; const h = cal.h[i], we = cal.dow[i] >= 5; const t = temps[i] == null ? 20 : temps[i];
      let v = T.base + ((h >= T.w0 && h < T.w1) ? T.work * (we ? T.weekend : 1) : 0);
      v *= 1 + T.cool * Math.max(0, t - 22) + T.heat * Math.max(0, 10 - t); raw[j] = v; s += v;
    }
    const k = annualMWh * n / 8760 / s; for (let j = 0; j < n; j++) raw[j] *= k; return raw;
  };
  // CSV: "timestamp,kW" (local time). Returns map key "MM-DD HH" -> MW, plus stats.
  E.parseLoadCSV = function (text) {
    const rows = text.split(/\r?\n/).map(r => r.split(',')).filter(r => r.length >= 2); const map = new Map(); let bad = 0, n = 0;
    for (const r of rows) {
      const t = new Date(r[0].trim().replace(' ', 'T')); const v = parseFloat(r[1]);
      if (isNaN(t) || !isFinite(v)) { bad++; continue; }
      const k = String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0') + ' ' + String(t.getHours()).padStart(2, '0');
      const prev = map.get(k); map.set(k, prev ? [prev[0] + v / 1000, prev[1] + 1] : [v / 1000, 1]); n++;
    }
    for (const [k, [s, c]] of map) map.set(k, s / c);
    return { map, rows: n, skipped: bad };
  };
  E.loadFromCSV = function (parsed, cal, idx) {
    const out = new Float64Array(idx.length); let miss = 0; const vals = [...parsed.map.values()]; const avg = vals.reduce((a, b) => a + b, 0) / (vals.length || 1);
    for (let j = 0; j < idx.length; j++) {
      const i = idx[j]; const key = cal.key[cal.day[i]].slice(5) + ' ' + String(cal.h[i]).padStart(2, '0');
      const v = parsed.map.get(key); if (v == null) { miss++; out[j] = avg; } else out[j] = v;
    }
    return { load: out, missing: miss };
  };
  // ---------- costs ----------
  E.energyCost = (L, rt, hedge, fixed, adder) => { let c = 0; for (let j = 0; j < L.length; j++) c += L[j] * (hedge * fixed + (1 - hedge) * (rt[j] + adder)); return c; };
  E.vppa = function (gen, hub, mw, strike, curtailNeg) { let c = 0, mwh = 0, cap = 0; for (let j = 0; j < gen.length; j++) { let g = gen[j] * mw; if (curtailNeg && hub[j] < 0) g = 0; c += g * (hub[j] - strike); mwh += g; cap += g * hub[j]; } return { settle: c, mwh, capture: mwh ? cap / mwh : 0 }; };
  E.monthlyPeaks = function (L, cal, idx) { const p = new Map(); for (let j = 0; j < L.length; j++) { const k = cal.key[cal.day[idx[j]]].slice(0, 7); p.set(k, Math.max(p.get(k) || 0, L[j])); } return p; };
  E.demandCharge = (L, cal, idx, rate) => { let s = 0; for (const v of E.monthlyPeaks(L, cal, idx).values()) s += v * 1000 * rate; return s; };
  E.cvar = function (arr, a = 0.95) { const s = [...arr].sort((x, y) => x - y); const k = Math.max(1, Math.round(s.length * (1 - a))); const m = s.reduce((x, y) => x + y, 0) / s.length; return { mean: m, cvar: s.slice(-k).reduce((x, y) => x + y, 0) / k, p5: s[Math.floor(0.05 * (s.length - 1))], p95: s[Math.floor(0.95 * (s.length - 1))], sorted: s }; };
  // ---------- scenarios ----------
  E.scenarioBlocks = function (H, nScen = 300, days = 365, blockDays = 28, seed = 7) {
    let st = seed >>> 0; const rnd = () => ((st = (st * 1664525 + 1013904223) >>> 0) / 4294967296);
    const out = []; for (let s = 0; s < nScen; s++) { const idx = []; while (idx.length < days * 24) { const b = Math.floor(rnd() * (H - blockDays * 24) / 24) * 24; for (let k = 0; k < blockDays * 24; k++) idx.push(b + k); } out.push(idx.slice(0, days * 24)); } return out;
  };
  // ---------- optimiser (grid search; same objective as procure.optimise_cvar) ----------
  E.optimise = function (o) {
    // o: {Lfull, lz, hub, gen, scen, F, adder, strike, risk, minRen, recPrice, curtailNeg, ppaGrid, hedgeGrid}
    const S = o.scen.length; const I = new Float64Array(S), V = new Float64Array(S), LT = new Float64Array(S), G = new Float64Array(S);
    for (let s = 0; s < S; s++) { const ix = o.scen[s]; let a = 0, v = 0, l = 0, g = 0; for (const i of ix) { const L = o.Lfull[i]; const p = o.lz[i]; a += L * (p + o.adder); l += L; let gg = o.gen[i] || 0; if (o.curtailNeg && o.hub[i] < 0) gg = 0; v += gg * (o.hub[i] - o.strike); g += gg; } I[s] = a; V[s] = v; LT[s] = l; G[s] = g; }
    const Gm = G.reduce((a, b) => a + b, 0) / S, Lm = LT.reduce((a, b) => a + b, 0) / S; const res = [];
    for (const share of (o.ppaGrid || [0, .1, .2, .3, .4, .5, .6])) {
      const mw = Gm ? share * Lm / Gm : 0;
      for (const h of (o.hedgeGrid || [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1])) {
        const recs = Math.max(0, o.minRen - share) * Lm; const c = new Float64Array(S);
        for (let s = 0; s < S; s++) c[s] = (1 - h) * I[s] + h * o.F * LT[s] - mw * V[s] + recs * o.recPrice;
        const st = E.cvar(c); res.push({ hedge: h, ppaShare: share, mw, recs, mean: st.mean, cvar: st.cvar, p95: st.p95, score: st.mean + o.risk * (st.cvar - st.mean), dist: st.sorted });
      }
    }
    res.sort((a, b) => a.score - b.score); return res;
  };
  // ---------- storage + demand response ----------
  E.batteryDay = function (prices, P, Emax, rte, deg, steps = 40) {
    const n = prices.length; if (!(Emax > 0 && P > 0)) return new Float64Array(n); const step = Emax / steps; const mv = Math.floor(P / step + 1e-9); const eff = Math.sqrt(rte);
    let V = new Float64Array(steps + 1).fill(1e18); V[0] = 0; const ch = []; 
    for (let t = n - 1; t >= 0; t--) { const Vn = new Float64Array(steps + 1).fill(1e18), c = new Int16Array(steps + 1);
      for (let s = 0; s <= steps; s++) { let best = 1e18, arg = 0; for (let d = -mv; d <= mv; d++) { const s2 = s + d; if (s2 < 0 || s2 > steps || V[s2] >= 1e18) continue; const de = d * step; const grid = de > 0 ? de / eff : de * eff; const cost = grid * prices[t] + (de < 0 ? -de * deg : 0) + V[s2]; if (cost < best) { best = cost; arg = d; } } Vn[s] = best; c[s] = arg; }
      V = Vn; ch[t] = c; }
    const net = new Float64Array(n); let s = 0; for (let t = 0; t < n; t++) { const d = ch[t][s]; const de = d * step; net[t] = de > 0 ? de / eff : de * eff; s += d; } return net;
  };
  E.shiftDay = function (prices, load, mw, hours) {
    // move up to `mw` out of the `hours` most expensive hours into the cheapest hours of the same day (energy-neutral)
    const n = prices.length; const ord = [...Array(n).keys()].sort((a, b) => prices[b] - prices[a]); const out = Float64Array.from(load);
    const hi = ord.slice(0, hours), lo = ord.slice(-hours).reverse(); let saved = 0;
    for (let k = 0; k < hours; k++) { const a = hi[k], b = lo[k]; if (prices[a] <= prices[b]) break; const m = Math.min(mw, out[a]); out[a] -= m; out[b] += m; saved += m * (prices[a] - prices[b]); }
    return { load: out, saved };
  };
  E.peakShave = function (L, cal, idx, P, Emax) {
    // largest monthly peak reduction S (MW) achievable with power P and energy Emax (full daily recharge assumed)
    const months = new Map(); for (let j = 0; j < L.length; j++) { const k = cal.key[cal.day[idx[j]]].slice(0, 7); if (!months.has(k)) months.set(k, []); months.get(k).push(j); }
    let total = 0; const per = [];
    for (const [k, js] of months) { const pk = Math.max(...js.map(j => L[j])); let lo = 0, hi = Math.min(P, pk);
      for (let it = 0; it < 30; it++) { const S = (lo + hi) / 2; const cap = pk - S; const byDay = new Map(); for (const j of js) { const d = cal.day[idx[j]]; byDay.set(d, (byDay.get(d) || 0) + Math.max(0, L[j] - cap)); } const need = Math.max(...byDay.values()); if (need <= Emax) lo = S; else hi = S; }
      per.push({ month: k, peak: pk, shave: lo }); total += lo; }
    return { per, totalMWmonths: total };
  };
  E.scope2 = function (L, clean, recs, kg) { let tot = 0, match = 0, cl = 0; for (let j = 0; j < L.length; j++) { tot += L[j]; const c = clean ? clean[j] : 0; cl += c; match += Math.min(L[j], c); } return { loc: tot * kg / 1000, mkt: Math.max(0, tot - cl - recs) * kg / 1000, hourly: tot ? match / tot : 0, annual: tot ? Math.min(1, (cl + recs) / tot) : 0, clean: cl, total: tot }; };
  if (typeof module !== 'undefined') module.exports = E; else root.EIQ = E;
})(this);

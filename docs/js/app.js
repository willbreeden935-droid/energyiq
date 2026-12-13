/* EnergyIQ app: US electricity procurement desk (ERCOT, CAISO, MISO, PJM, NYISO, ISO-NE, SPP, and non-market regions). All computation runs in the browser; nothing is sent anywhere. */
(function () {
'use strict';
const E = window.EIQ, $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (x, d = 0) => (x == null || !isFinite(x)) ? '–' : Number(x).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const usd = x => (x == null || !isFinite(x)) ? '–' : (x < 0 ? '−' : '') + (Math.abs(x) >= 1e6 ? '$' + fmt(Math.abs(x) / 1e6, 2) + 'm' : Math.abs(x) >= 1e4 ? '$' + fmt(Math.abs(x) / 1e3, 0) + 'k' : '$' + fmt(Math.abs(x), 0));
const pm = (x, d = 1) => (x >= 0 ? '+' : '−') + '$' + fmt(Math.abs(x), d);
const sgn = x => (x >= 0 ? '+' : '−') + usd(Math.abs(x));
const pct = (x, d = 0) => fmt(x * 100, d) + '%';
const sum = a => { let s = 0; for (const v of a) s += v; return s; };
const mean = a => a.length ? sum(a) / a.length : NaN;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOWN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const ERCOT_LOCS = { HB_HUBAVG: 'Hub average', HB_NORTH: 'North hub', HB_HOUSTON: 'Houston hub', HB_SOUTH: 'South hub', HB_WEST: 'West hub', LZ_NORTH: 'North load zone', LZ_HOUSTON: 'Houston load zone', LZ_SOUTH: 'South load zone', LZ_WEST: 'West load zone' };
const BASE = 'data/ercot/';
const parseT = s => Date.parse(String(s).replace(' ', 'T').replace(/\+00:00$/, 'Z'));
function tz(ms) { return (E.TZ.names || ['ST', 'DT'])[E.isDST(ms) ? 1 : 0]; }
let LOCS = {}, MK = null, MKTS = [], FERCOT = null;
function fmtMs(ms, opt = {}) {
  if (!isFinite(ms)) return '–'; const L = E.local(ms); const mi = new Date(ms).getUTCMinutes();
  const date = (opt.dow ? DOWN[L.dow] + ' ' : '') + MON[L.m - 1] + ' ' + L.d + (opt.year ? ', ' + L.y : '');
  if (opt.dateOnly) return date;
  return date + ' ' + String(L.h).padStart(2, '0') + ':' + String(mi).padStart(2, '0') + ' ' + tz(ms);
}
const cF = c => c * 9 / 5 + 32;

// ---------------- state ----------------
const KEY = 'eiq-ercot-v1';
const SAMPLE = {
  zone: 'LZ_HOUSTON', area: 'choice',
  facs: [{ n: 'Office campus (sample)', t: 'office', mwh: 6000 }, { n: 'Cold storage plant (sample)', t: 'industrial', mwh: 14000 }],
  csv: null, csvName: '', fix: '', exp: '', hedge: 50, add: 6, tdu: 0, dem: 8, bud: '', risk: 1, ren: 30, rec: 3,
  ppa: { strike: 45, share: 30, hub: 'HB_WEST', term: 12, disc: 8, esc: 0, neg: true, rec: true },
  bat: { mw: 1, mwh: 2, rte: 88, deg: 10 }, dr: { mw: 0.5, h: 3 },
  al: { spend: 15, exp: 120, spk: 20, win: '14-20', quote: '' },
  watch: ['HB_HUBAVG', 'LZ_HOUSTON', 'HB_WEST'], lvLoc: 'HB_HUBAVG', lvH: '168', fcWin: '14'
};
function defExp() { const d = new Date(); d.setMonth(d.getMonth() + 3); return d.toISOString().slice(0, 10); }
let S; try { S = JSON.parse(localStorage.getItem(KEY)); } catch (e) { }
if (!S || !S.facs) { S = structuredClone(SAMPLE); S.exp = defExp(); }
for (const k in SAMPLE) if (S[k] == null && k !== 'csv') S[k] = structuredClone(SAMPLE[k]);
const UNDO = [];
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { } }
function change(fn) { UNDO.push(JSON.stringify(S)); if (UNDO.length > 40) UNDO.shift(); fn(); stashMarket(); save(); MEMO.clear(); render(); }
const OLD_SAMPLE = '[{"n":"Houston office campus (sample)","t":"office","mwh":6000},{"n":"Pasadena cold storage (sample)","t":"industrial","mwh":14000}]';
const isSample = () => !S.csv && (JSON.stringify(S.facs) === JSON.stringify(SAMPLE.facs) || JSON.stringify(S.facs) === OLD_SAMPLE);

// ---------------- data ----------------
let C, F, LV, N, T0, cal, lastRT, lastDA, W;
let P = {}, RTF = {};
const MEMO = new Map();
const memo = (k, f) => { if (!MEMO.has(k)) MEMO.set(k, f()); return MEMO.get(k); };
const getJ = (u, prog) => fetch(u).then(r => { if (!r.ok) throw new Error(u); return r.json(); }).then(j => { prog && prog(); return j; });
async function boot() {
  try { MKTS = (await getJ('data/markets.json')).markets.filter(m => !m.error); } catch (e) { MKTS = [{ id: 'ERCOT', name: 'Texas (ERCOT)', has_prices: true }]; }
  const ms = $('mkSel'); ms.innerHTML = MKTS.map(m => `<option value="${esc(m.id)}">${esc(m.name)}${m.has_prices ? '' : ' · no spot market'}</option>`).join('');
  ms.onchange = () => switchMarket(ms.value); $('lvMarket').innerHTML = ms.innerHTML; $('lvMarket').onchange = e => switchMarket(e.target.value);
  try { FERCOT = await getJ(BASE + 'forecast.json'); } catch (e) { }
  if (!MKTS.some(m => m.id === S.market)) S.market = 'ERCOT';
  await loadMarket(S.market);
  renderLanding(); render();
}
async function switchMarket(id) {
  if (id === MK?.id) return; stashMarket(); S.market = id; save(); $('main').classList.add('busy');
  try { await loadMarket(id); } catch (e) { console.error(e); S.market = 'ERCOT'; await loadMarket('ERCOT'); }
  $('main').classList.remove('busy'); MEMO.clear(); render();
}
function stashMarket() { if (!MK) return; S.per = S.per || {}; S.per[MK.id] = { zone: S.zone, hub: S.ppa.hub, lvLoc: S.lvLoc, watch: S.watch }; }
async function loadMarket(id) {
  const meta = MKTS.find(m => m.id === id) || { id }; let done = 0, files;
  const lo = $('loading'); const prog = () => { if (lo) { lo.hidden = false; lo.textContent = `Loading ${meta.name || id} data… ${done} of ${files.length} files`; } };
  P = {}; RTF = {}; LV = null; C = null;
  if (id === 'ERCOT') {
    files = ['common', 'forecast', 'live', ...Object.keys(ERCOT_LOCS).map(l => 'p_' + l)]; prog();
    const got = await Promise.all(files.map(f => getJ(BASE + f + '.json', () => { done++; prog(); })));
    [C, F, LV] = got; got.slice(3).forEach(p => { P[p.loc] = p; });
    MK = { id, name: 'Texas (ERCOT)', tz: { std: -6, dst: true, names: ['CST', 'CDT'] }, has_prices: true, model: true, locs: ERCOT_LOCS, ref: 'HB_HUBAVG',
      zones: ['LZ_HOUSTON', 'LZ_NORTH', 'LZ_SOUTH', 'LZ_WEST'], hubs: ['HB_WEST', 'HB_SOUTH', 'HB_NORTH', 'HB_HOUSTON'], zoneLabels: { LZ_HOUSTON: 'Houston', LZ_NORTH: 'North (Dallas–Fort Worth)', LZ_SOUTH: 'South (San Antonio, Corpus, Valley)', LZ_WEST: 'West (Midland, Abilene)' },
      city1: 'Houston', city2: 'Dallas', temp1: C.temp_houston, temp2: C.temp_dallas, solar: C.solar_west_mw_per_mw, load_gw: C.load_gw, co2: null,
      egrid: { kg: C.egrid_erct_kg_mwh, nb: C.egrid_erct_nonbaseload_kg_mwh }, retrieved: LV.retrieved_utc, t0: C.t0, n: C.n, solarSite: 'West Texas (30.9 N, 102.9 W)' };
  } else {
    const b = 'data/us/' + id + '/'; const m0 = await getJ(b + 'meta.json'); files = ['series', 'live', 'forecast', ...Object.values(m0.files)]; prog();
    const got = await Promise.all(files.map(f => getJ(b + (f.endsWith('.json') ? f : f + '.json'), () => { done++; prog(); })));
    const [sr, lv, fc] = got; got.slice(3).forEach(p => { P[p.loc] = p; }); F = fc;
    MK = { id, name: m0.name, tz: m0.tz, has_prices: m0.has_prices, model: false, locs: m0.locs, ref: m0.ref, zones: m0.zones, hubs: m0.hubs, zoneLabels: m0.locs,
      city1: m0.city1, city2: m0.city2, temp1: sr.temp1 || [], temp2: sr.temp2 || [], solar: sr.solar_mw_per_mw || [], load_gw: sr.load_gw || [], co2: sr.co2_kg_mwh || null, co2annual: sr.co2_annual_kg_mwh,
      egrid: null, live: lv, meta: m0, retrieved: m0.retrieved_utc, t0: sr.t0, n: sr.n, solarSite: `${m0.solar_site[0].toFixed(1)} N, ${Math.abs(m0.solar_site[1]).toFixed(1)} W`, bas: m0.bas };
  }
  LOCS = MK.locs; E.setTZ(MK.tz.std, MK.tz.dst, MK.tz.names);
  T0 = Date.parse(MK.t0); N = MK.n; cal = E.calendar(T0, N);
  if (MK.has_prices) { const h = P[MK.ref] || Object.values(P)[0]; MK.ref = h.loc; lastRT = N - 1; while (lastRT > 0 && h.rt[lastRT] == null) lastRT--; lastDA = N - 1; while (lastDA > 0 && h.da[lastDA] == null) lastDA--; }
  else { lastRT = N - 1; const lg = MK.load_gw; while (lastRT > 0 && lg[lastRT] == null) lastRT--; lastDA = lastRT; }
  for (const l in P) { const r = P[l].rt, d = P[l].da, o = new Float64Array(N); let prev = null; for (let i = 0; i < N; i++) { const v = r[i] != null ? r[i] : (d[i] != null && i > lastRT ? d[i] : prev); o[i] = v == null ? (d[i] || 0) : v; if (r[i] != null) prev = r[i]; } RTF[l] = o; }
  W = new Int32Array(8760); for (let j = 0; j < 8760; j++) W[j] = Math.max(0, lastRT - 8759 + j);
  const per = (S.per || {})[id] || {}; const zones = MK.zones || [], hubs = MK.hubs || [];
  S.zone = zones.includes(per.zone) ? per.zone : (zones.includes(S.zone) ? S.zone : (zones.includes(MK.ref) ? MK.ref : zones[0]) || null);
  S.ppa.hub = hubs.includes(per.hub) ? per.hub : (hubs[0] || null);
  S.lvLoc = MK.locs[per.lvLoc] ? per.lvLoc : MK.ref; S.watch = (per.watch || [MK.ref, S.zone]).filter((l, k, a) => l && MK.locs[l] && a.indexOf(l) === k);
  save(); MEMO.clear(); $('mkSel').value = id; $('lvMarket').value = id; if (lo) lo.hidden = true;
  const last = MK.has_prices ? `${MK.name} prices to ${fmtMs(tm(lastRT))}` : `${MK.name} demand to ${fmtMs(tm(lastRT))}`;
  $('sideFresh').innerHTML = `${esc(last)}<br>Fetched ${esc(fmtMs(parseT(MK.retrieved)))}`;
  $('lvLoc').innerHTML = '';
}
const tm = i => T0 + i * 3600e3;
const idxOf = ms => Math.round((ms - T0) / 3600e3);
function daily(arr, i0, i1) { const out = []; let k = -1, s = 0, c = 0, key = null; for (let i = i0; i <= i1; i++) { const d = cal.day[i]; if (d !== key) { if (key != null) out.push({ key: cal.key[key], v: c ? s / c : null, i: k }); key = d; s = 0; c = 0; k = i; } const v = arr[i]; if (v != null) { s += v; c++; } } if (key != null) out.push({ key: cal.key[key], v: c ? s / c : null, i: k }); return out; }
const dayLab = k => { const [y, m, d] = k.split('-'); return MON[+m - 1] + ' ' + (+d); };
function localMidnightIdx(dayKey) { const [y, m, d] = dayKey.split('-').map(Number); for (const off of [-6, -5]) { const ms = Date.UTC(y, m - 1, d, 0) - off * 3600e3; if (E.local(ms).h === 0 && E.local(ms).d === d) return idxOf(ms); } return null; }

// ---------------- company model ----------------
function temps() { return MK.id === 'ERCOT' && S.zone !== 'LZ_HOUSTON' ? MK.temp2 : MK.temp1; }
function loadFull() {
  return memo('L', () => {
    const all = new Int32Array(N); for (let i = 0; i < N; i++) all[i] = i;
    if (S.csv) { const r = E.loadFromCSV({ map: new Map(S.csv) }, cal, all); return { L: r.load, missing: r.missing }; }
    const L = new Float64Array(N); for (const f of S.facs) { const x = E.syntheticLoad(f.t, +f.mwh || 0, temps(), cal, all); for (let i = 0; i < N; i++) L[i] += x[i]; }
    return { L, missing: 0 };
  });
}
const LW = () => memo('LW', () => { const L = loadFull().L; return Float64Array.from(W, i => L[i]); });
const sl = (arr, idx) => Float64Array.from(idx, i => arr[i]);
function lwPrice(loc) { const L = LW(), p = RTF[loc]; let a = 0, b = 0; for (let j = 0; j < W.length; j++) { a += L[j] * p[W[j]]; b += L[j]; } return b ? a / b : 0; }
function fixedPrice() { return S.fix !== '' && S.fix != null && isFinite(+S.fix) ? { v: +S.fix, real: true } : { v: lwPrice(S.zone) * 1.10 + (+S.add || 0), real: false }; }
const scen = () => memo('scen', () => E.scenarioBlocks(lastRT + 1, 300, 365, 28, 7));
function runOpt(strike) {
  return memo('opt' + (strike ?? ''), () => {
    const noie = S.area === 'noie';
    return E.optimise({ Lfull: loadFull().L, lz: RTF[S.zone], hub: RTF[S.ppa.hub], gen: MK.solar, scen: scen(), F: fixedPrice().v, adder: +S.add || 0, strike: strike ?? +S.ppa.strike, risk: +S.risk, minRen: S.ren / 100, recPrice: +S.rec || 0, curtailNeg: !!S.ppa.neg, hedgeGrid: noie ? [1] : undefined });
  });
}
function stratLabel(r) { const p = []; if (S.area === 'noie') p.push('utility tariff'); else if (r.hedge >= 1) p.push('100% fixed'); else if (r.hedge <= 0) p.push('100% index'); else p.push(pct(r.hedge) + ' fixed, ' + pct(1 - r.hedge) + ' index'); if (r.ppaShare) p.push(pct(r.ppaShare) + ' solar VPPA'); if (r.recs > 0) p.push(fmt(r.recs) + ' MWh RECs'); return p.join(' + '); }
function solarW() { return memo('solW', () => sl(MK.solar, W)); }
function ppaMW(share) { return share * sum(LW()) / sum(solarW()); }

// ---------------- charts ----------------
const RO = new ResizeObserver(es => es.forEach(e => e.target._draw && e.target._draw()));
function chart(svg, o) { svg._draw = () => drawChart(svg, o); if (!svg._obs) { RO.observe(svg); svg._obs = 1; } svg._draw(); }
function nice(lo, hi, k = 4) { const span = hi - lo || 1, s0 = span / k, mag = 10 ** Math.floor(Math.log10(s0)); const st = [1, 2, 2.5, 5, 10].map(x => x * mag).find(x => x >= s0 - 1e-12); const a = Math.floor(lo / st + 1e-9) * st, t = []; for (let v = a; v <= hi + st * 0.999; v += st) t.push(+v.toFixed(8)); return { t, lo: a, hi: t[t.length - 1] }; }
const DASH = { dash: '7 4', dot: '2 3', long: '12 4 2 4' };
function drawChart(svg, o) {
  const Wd = svg.clientWidth || 640, H = svg.clientHeight || 260; const pl = o.pl || 56, pr = 16, pt = 18, pb = 30;
  const Sr = o.series || [], B = o.bars || []; const n = o.n || (Sr[0] || B[0]).y.length; const id = svg.id;
  const vals = []; Sr.forEach(s => s.y.forEach(v => { if (v != null && isFinite(v)) vals.push(v); })); B.forEach(b => b.y.forEach(v => { if (v != null && isFinite(v)) vals.push(v); }));
  if (o.band) [o.band.lo, o.band.hi].forEach(a => a.forEach(v => { if (v != null) vals.push(v); }));
  if (!vals.length) { svg.innerHTML = `<text x="20" y="40" fill="var(--sub)">No data</text>`; return; }
  let lo = Infinity, hi = -Infinity; for (const v of vals) { if (v < lo) lo = v; if (v > hi) hi = v; }
  let cap = null; if (o.cap) { const s = vals.slice().sort((a, b) => a - b); const q = s[Math.floor(0.98 * (s.length - 1))]; const c = Math.max(q * 1.3, o.capMin || 60); if (hi > c && hi > 2.2 * q) { cap = c; hi = c; } }
  if (B.length || o.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); } if (o.ymin != null) lo = Math.min(lo, o.ymin); if (o.ymax != null) hi = Math.max(hi, o.ymax);
  if (hi - lo < 1e-9) hi = lo + 1; const nt = nice(lo, hi); lo = nt.lo; hi = nt.hi;
  const iw = Wd - pl - pr, ih = H - pt - pb, bw = B.length ? iw / n : 0;
  const X = i => B.length ? pl + (i + .5) * bw : pl + (n <= 1 ? iw / 2 : i * iw / (n - 1));
  const Y = v => pt + ih - (Math.max(lo, Math.min(v, hi)) - lo) / (hi - lo) * ih;
  const tf = o.tf || (v => '$' + fmt(v, Math.abs(v) < 10 ? 1 : 0));
  let g = '<defs>' + B.map((b, k) => `<pattern id="${id}-p${k}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(${b.pat === 'hatch2' || b.negPat ? -45 : 45})"><rect width="6" height="6" fill="${b.nc || b.c}" fill-opacity=".18"/><line x1="0" y1="0" x2="0" y2="6" stroke="${b.nc || b.c}" stroke-width="3"/></pattern>`).join('') + '</defs>';
  for (const t of nt.t) { const y = Y(t); g += `<line x1="${pl}" x2="${Wd - pr}" y1="${y}" y2="${y}" stroke="var(--line)" ${t === 0 && lo < 0 ? 'stroke="var(--sub)" stroke-width="1.4"' : ''}/><text x="${pl - 8}" y="${y + 4}" text-anchor="end" font-size="12" fill="var(--sub)">${esc((o.yf || tf)(t))}</text>`; }
  if (lo < 0 && !B.length) g += `<line x1="${pl}" x2="${Wd - pr}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--ink)" stroke-width="1.2" stroke-dasharray="3 3"/><text x="${Wd - pr}" y="${Y(0) + 14}" text-anchor="end" font-size="11.5" fill="var(--sub)">below zero: paid to use power</text>`;
  if (o.shade) for (const [a, b] of o.shade) g += `<rect x="${X(a)}" y="${pt}" width="${Math.max(1, X(b) - X(a))}" height="${ih}" fill="var(--c2f)" fill-opacity=".1"/>`;
  if (o.band) { let d = ''; o.band.hi.forEach((v, i) => { d += (i ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(v).toFixed(1); }); for (let i = n - 1; i >= 0; i--) d += 'L' + X(i).toFixed(1) + ',' + Y(o.band.lo[i]).toFixed(1); g += `<path d="${d}Z" fill="${o.band.c || 'var(--c1)'}" fill-opacity=".16" stroke="${o.band.c || 'var(--c1)'}" stroke-opacity=".5" stroke-dasharray="3 3"/>`; }
  B.forEach((b, k) => { const w = bw * 0.82 / B.length; for (let i = 0; i < n; i++) { const v = b.y[i]; if (v == null) continue; const x = pl + i * bw + bw * 0.09 + k * w; const y1 = Y(Math.max(v, 0)), y2 = Y(Math.min(v, 0)); const pat = b.pat || (b.negPat && v < 0 ? 'neg' : null); const fill = (b.pat || (b.negPat && v < 0)) ? `url(#${id}-p${k})` : b.c; g += `<rect x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${Math.max(1, w - 1).toFixed(1)}" height="${Math.max(.5, y2 - y1).toFixed(1)}" fill="${fill}" stroke="${pat === 'neg' ? (b.nc || b.c) : b.c}" stroke-width="${pat ? 1 : 0}"/>`; } });
  Sr.forEach(s => { let d = '', pen = false; s.y.forEach((v, i) => { if (v == null || !isFinite(v)) { pen = false; return; } d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(v).toFixed(1); pen = true; }); g += `<path d="${d}" fill="none" stroke="${s.c}" stroke-width="${s.w || 2}" stroke-linejoin="round" ${s.dash ? `stroke-dasharray="${DASH[s.dash]}"` : ''}/>`; if (s.pts) s.y.forEach((v, i) => { if (v != null) g += `<circle cx="${X(i)}" cy="${Y(v)}" r="3.2" fill="${s.c}"/>`; }); });
  if (cap != null) { let best = null; Sr.forEach(s => s.y.forEach((v, i) => { if (v != null && v > cap) { g += `<text x="${X(i)}" y="${pt - 2}" text-anchor="middle" font-size="10" fill="${s.c}">▲</text>`; if (!best || v > best.v) best = { v, i, s }; } })); if (best) g += `<text x="${pl + 4}" y="${pt + 10}" font-size="11.5" fill="var(--sub)">▲ off scale, highest ${esc(best.s.name)} ${tf(best.v)}${o.x ? ' at ' + esc(o.x[best.i]) : ''}</text>`; }
  (o.marks || []).forEach(m => { g += `<text x="${X(m.i)}" y="${Y(m.v) + (m.dy || 0)}" text-anchor="${X(m.i) > Wd - 110 && (m.t || '').length > 3 ? 'end' : 'middle'}" font-size="${m.fs || 12}" font-weight="700" fill="${m.c || 'var(--ink)'}">${esc(m.t)}</text>`; });
  if (o.x) { const m = Math.min(n - 1, Math.max(2, Math.floor(iw / 100))); const seen = new Set(); for (let k = 0; k <= m; k++) { const i = Math.round(k * (n - 1) / m); if (seen.has(i)) continue; seen.add(i); g += `<text x="${X(i)}" y="${H - 8}" text-anchor="${k === 0 && !B.length ? 'start' : k === m && !B.length ? 'end' : 'middle'}" font-size="12" fill="var(--sub)">${esc(o.xs ? o.xs[i] : o.x[i])}</text>`; } }
  if (o.ylab) g += `<text x="${pl}" y="${11}" font-size="11.5" fill="var(--sub)">${esc(o.ylab)}</text>`;
  g += `<g class="hv"></g>`; svg.innerHTML = g; const hv = svg.lastChild;
  svg.onpointermove = e => { const r = svg.getBoundingClientRect(); const x = e.clientX - r.left; let i = B.length ? Math.floor((x - pl) / bw) : Math.round((x - pl) / iw * (n - 1)); i = Math.max(0, Math.min(n - 1, i));
    const lines = [o.x ? o.x[i] : '#' + i]; Sr.forEach(s => { if (s.y[i] != null) lines.push(s.name + ': ' + tf(s.y[i])); }); B.forEach(b => { if (b.y[i] != null) lines.push(b.name + ': ' + (b.tf || tf)(b.y[i])); }); if (o.band && o.band.lo[i] != null) lines.push('80% range: ' + tf(o.band.lo[i]) + '–' + tf(o.band.hi[i])); (o.extra || []).forEach(f => { const t = f(i); if (t) lines.push(t); });
    const tw = Math.max(...lines.map(l => l.length)) * 7.3 + 16, th = lines.length * 17 + 8; const xx = X(i); const bx = xx + 12 + tw > Wd ? xx - 12 - tw : xx + 12;
    hv.innerHTML = `<line x1="${xx}" x2="${xx}" y1="${pt}" y2="${pt + ih}" stroke="var(--sub)" stroke-dasharray="2 2"/><rect x="${bx}" y="${pt}" width="${tw}" height="${th}" rx="6" fill="var(--card)" stroke="var(--line)"/>` + lines.map((l, k) => `<text class="tip" x="${bx + 8}" y="${pt + 19 + k * 17}" ${k ? '' : 'font-weight="600"'}>${esc(l)}</text>`).join(''); };
  svg.onpointerleave = () => { hv.innerHTML = ''; };
}
function legend(el, items) { el.innerHTML = items.map(it => it.kind === 'line' ? `<span><i class="sw l ${it.dash || ''}" style="color:${it.c}"></i>${esc(it.name)}</span>` : `<span><i class="sw ${it.kind}"></i>${esc(it.name)}</span>`).join(''); }
function kpis(el, items) { el.innerHTML = items.map(k => `<div class="kpi"><b>${k.v}</b><span>${k.l}</span></div>`).join(''); }
function table(el, head, rows, opt = {}) { el.innerHTML = `<table><thead><tr>${head.map((h, k) => `<th class="${(opt.num || []).includes(k) ? 'n' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r, ri) => `<tr class="${(opt.best === ri) ? 'best' : ''}">${r.map((c, k) => `<td class="${(opt.num || []).includes(k) ? 'n' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`; }
function csv(name, head, rows) { const q = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }; const b = new Blob([[head, ...rows].map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
const hourLab = i => fmtMs(tm(i), { dow: true });
const shortH = i => { const L = E.local(tm(i)); return DOWN[L.dow] + ' ' + String(L.h).padStart(2, '0') + 'h'; };

// ---------------- 1 executive ----------------
const pad2 = v => String(v).padStart(2, '0');
function nextDay() {
  const nd = F && F.next_day; if (!nd) return null;
  if (nd.day) { const i0 = localMidnightIdx(nd.day); return { ...nd, i0 }; }
  const i0 = idxOf(parseT(nd.t0_utc)); const L = E.local(tm(i0));
  return { ...nd, i0, baseline: true, day: L.y + '-' + pad2(L.m) + '-' + pad2(L.d), hours: nd.p50.map((_, k) => E.local(tm(i0 + k)).h), spike: nd.p50.map(() => nd.base_rate_spike || 0) };
}
function renderExec() {
  const z = S.zone, da = P[z].da, rt = P[z].rt;
  const d = daily(da, lastRT - 34 * 24, lastRT), last7 = d.slice(-7).map(x => x.v).filter(v => v != null), prev28 = d.slice(-35, -7).map(x => x.v).filter(v => v != null);
  const ch = mean(last7) / mean(prev28) - 1;
  const nd = nextDay(), at = nd.attribution, grp = at ? Object.entries(at.groups).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])) : null;
  const m = F.metrics, imp = m.gbm ? 1 - m.gbm.mae / Math.min(m.base_d1.mae, m.base_profile.mae) : null;
  const opt = runOpt(), best = opt[0], cur = opt.find(r => Math.abs(r.hedge - (S.area === 'noie' ? 1 : S.hedge / 100)) < 1e-6 && r.ppaShare === 0) || opt[0];
  const fx = fixedPrice(); const al = evalAlerts().filter(a => a.on);
  const peakH = nd.p50.indexOf(Math.max(...nd.p50)), maxSp = Math.max(...nd.spike);
  $('exSrc').innerHTML = `Zone: <b>${esc(LOCS[z])}</b> · prices to ${esc(fmtMs(tm(lastRT)))} · ${MK.model ? 'forecast made ' + esc(fmtMs(parseT(F.fitted_utc || F.backtest_run_utc))) : 'baseline forecast only'} · ${isSample() ? '<span class="badge b-syn">Sample company</span>' : '<span class="badge b-asm">Your inputs</span>'}`;
  const qa = [
    ['What changed', `Day-ahead power in the ${esc(LOCS[z])} averaged <b>$${fmt(mean(last7), 1)}/MWh</b> over the last 7 days, <b>${ch >= 0 ? 'up' : 'down'} ${pct(Math.abs(ch))}</b> on the 4 weeks before.`, 'obs'],
    at ? ['Why', `Tomorrow's hub forecast is <b>${pm(at.pred_mean - at.typical_pred_mean)}</b> vs a typical recent day. Biggest push: <b>${esc(grp[0][0].toLowerCase())}</b> (${pm(grp[0][1])}). This is a model association, not a proven cause.`, 'mod'] : ['Why', `There is no explanation model for ${esc(MK.name)} yet. See <a href="#why">recent spikes</a> with the weather and demand at the time.`, 'obs'],
    ['What is predicted', `${esc(fmtMs(tm(nd.i0 ?? 0), { dow: true, dateOnly: true }))}: ${nd.baseline ? 'a simple baseline (' + bName() + ') puts ' + esc(LOCS[MK.ref]) + ' at' : 'hub average'} about <b>$${fmt(mean(nd.p50), 0)}</b> (80% range $${fmt(mean(nd.p10), 0)}–$${fmt(mean(nd.p90), 0)}). Priciest hour ${String(nd.hours[peakH]).padStart(2, '0')}:00. Spike chance peaks at <b>${pct(maxSp)}</b>.`, 'fc'],
    ['What to do', `${S.area === 'noie' ? 'Your utility sets your energy rate, so the choice is about VPPAs and RECs. ' : ''}Under your risk setting the cheapest mix is <b>${esc(stratLabel(best))}</b>.${al.length ? ` ${al.length} alert${al.length > 1 ? 's' : ''} need a look: <a href="#alerts">see alerts</a>.` : ''}`, 'mod', 'act'],
    ['Impact', `Versus your current mix (${esc(stratLabel(cur))}): average year <b>${sgn(best.mean - cur.mean)}</b>, bad year <b>${sgn(best.cvar - cur.cvar)}</b>. ${fx.real ? '' : 'Uses an illustrative fixed quote; <a href="#load">enter a real one</a>.'}`, 'mod'],
    !m.gbm ? ['How reliable', `Baseline only (${bName()}, the better of the simple rules): its typical error was $${fmt(m[bKey()].mae, 1)}/MWh over the last year. A trained model like the Texas one is planned. Scenarios use ${fmt(Math.floor((lastRT + 1) / 24 / 365 * 10) / 10, 1)} years of history.`, 'mod'] : ['How reliable', `Next-day forecast error is <b>${pct(imp)}</b> lower than the best simple rule, tested on ${fmt(m.n_hours)} unseen hours. The 80% range held ${pct(m.interval.cqr_coverage)} of the time. The scenarios cover ${fmt(Math.floor((lastRT + 1) / 24 / 365 * 10) / 10, 1)} years and miss a Winter Storm Uri-scale event.`, 'mod']
  ];
  $('exAns').innerHTML = qa.map(q => `<div class="q ${q[3] || ''}"><div class="k">${q[0]} <span class="badge b-${q[2]}">${{ obs: 'Observed', mod: 'Modelled', fc: 'Forecast' }[q[2]]}</span></div><div class="a">${q[1]}</div></div>`).join('');
  // chart: hub daily DA, RT, + tomorrow forecast
  const h = P[MK.ref], dd = daily(h.da, lastRT - 59 * 24, Math.min(lastDA, N - 1)), dr = daily(h.rt, lastRT - 59 * 24, Math.min(lastDA, N - 1));
  const x = dd.map(r => dayLab(r.key)), yDA = dd.map(r => r.v), yRT = dr.map(r => r.v);
  x.push(dayLab(nd.day) + ' (fcst)'); yDA.push(null); yRT.push(null); const fc = x.map(() => null); fc[fc.length - 1] = mean(nd.p50); fc[fc.length - 2] = yDA[yDA.length - 2];
  const lo = x.map(() => null), hi = x.map(() => null); lo[lo.length - 1] = mean(nd.p10); hi[hi.length - 1] = mean(nd.p90);
  document.querySelector('#v-exec .panel h3').innerHTML = `Daily average price at ${esc(LOCS[MK.ref])}, last 60 days, and the next-day ${nd.baseline ? 'baseline' : 'forecast'} <span class="badge b-obs">Observed</span> <span class="badge b-fc">Forecast</span>`;
  chart($('exChart'), { x, cap: true, series: [{ y: yDA, c: 'var(--c1)', name: 'Day-ahead' }, { y: yRT, c: 'var(--c3)', dash: 'dash', name: 'Real-time' }, { y: fc, c: 'var(--c2f)', dash: 'dot', w: 2.5, pts: true, name: 'Forecast' }], marks: [{ i: x.length - 1, v: hi[hi.length - 1], t: '80%: $' + fmt(lo[lo.length - 1]) + '–' + fmt(hi[hi.length - 1]), dy: -8, fs: 11, c: 'var(--fc)' }], ylab: '$/MWh, daily average' });
  legend($('exLeg'), [{ kind: 'line', c: 'var(--c1)', name: 'Day-ahead (solid)' }, { kind: 'line', dash: 'dash', c: 'var(--c3)', name: 'Real-time (dashed)' }, { kind: 'line', dash: 'dot', c: 'var(--c2f)', name: 'Forecast (dotted)' }]);
  $('exCsv').onclick = () => csv('energyiq_hub_daily.csv', ['date_local', 'da_avg_usd_mwh', 'rt_avg_usd_mwh'], dd.map((r, k) => [r.key, r.v?.toFixed(2), dr[k]?.v?.toFixed(2)]));
}

// ---------------- 2 live ----------------
function renderLive() {
  const short = MK.name.replace(/ \(no wholesale market\)/, '');
  $('lvTitle').innerHTML = MK.has_prices ? `${esc(short)} <em>prices</em>, load and fuel mix` : `${esc(short)} <em>demand</em> and fuel mix`;
  $('lvMarket').value = MK.id; const sel = $('lvLoc'); if (!sel.options.length) { sel.innerHTML = Object.entries(LOCS).map(([k, v]) => `<option value="${k}">${esc(v)} (${k})</option>`).join(''); }
  sel.value = S.lvLoc; $('lvH').value = S.lvH;
  $('lvK').hidden = $('lvChart').parentElement.hidden = sel.parentElement.hidden = $('lvH').parentElement.hidden = $('lvCsv').hidden = !MK.has_prices;
  $('lvNote').innerHTML = pxPending() ? `<b>Prices pending.</b> ` + PENDING_MSG(MK.name) : MK.has_prices ? `<b>Recent, not real-time.</b> Hourly prices published by ${esc(MK.name)}. Times are local (${esc(MK.tz.names.join('/'))}). Day-ahead prices for tomorrow are known today; real-time prices arrive after each hour.` : `<b>No wholesale spot market here.</b> In ${esc(MK.name.replace(' (no wholesale market)', ''))}, vertically integrated utilities set regulated rates, so there are no public hourly prices. Below: hourly demand and generation mix reported to the EIA by ${esc(Object.values(MK.bas || {}).slice(0, 4).join(', '))} and others.`;
  if (MK.has_prices) {
  const loc = S.lvLoc, H = +S.lvH, p = P[loc]; let x, xs, da, rt, ii;
  const end = H >= 8760 ? lastRT : lastDA, i0 = end - H + 1;
  if (H >= 8760) { const a = daily(p.da, i0, end), b = daily(p.rt, i0, end); x = a.map(r => dayLab(r.key)); da = a.map(r => r.v); rt = b.map(r => r.v); ii = a.map(r => r.i); }
  else { ii = []; for (let i = i0; i <= end; i++) ii.push(i); x = ii.map(hourLab); xs = ii.map(shortH); da = ii.map(i => p.da[i]); rt = ii.map(i => p.rt[i]); }
  const hr = []; for (let i = Math.max(0, lastRT - Math.min(H, 8760) + 1); i <= lastRT; i++) hr.push(i);
  const rtv = hr.map(i => p.rt[i]).filter(v => v != null), spr = hr.filter(i => p.rt[i] != null && p.da[i] != null).map(i => p.da[i] - p.rt[i]);
  const neg = rtv.filter(v => v < 0).length, spk = rtv.filter(v => v > 100).length, mx = Math.max(...rtv), mxi = hr.find(i => p.rt[i] === mx);
  const tomorrowDA = lastDA > lastRT ? mean(P[loc].da.slice(lastRT + 1, lastDA + 1).filter(v => v != null)) : null;
  kpis($('lvK'), [{ v: '$' + fmt(p.rt[lastRT], 1), l: 'latest real-time, ' + esc(fmtMs(tm(lastRT))) }, { v: tomorrowDA != null ? '$' + fmt(tomorrowDA, 1) : '–', l: 'day-ahead average, hours already cleared after that' }, { v: pm(mean(spr), 2), l: 'average day-ahead minus real-time in window' }, { v: fmt(neg), l: 'real-time hours below $0' }, { v: fmt(spk), l: 'real-time hours above $100' }, { v: '$' + fmt(mx, 0), l: 'highest real-time, ' + esc(fmtMs(tm(mxi))) }]);
  const marks = []; if (H <= 720) ii.forEach((i, k) => { if (rt[k] != null && rt[k] < 0) marks.push({ i: k, v: rt[k], t: '▼', dy: 14, fs: 10, c: 'var(--c3)' }); });
  chart($('lvChart'), { x, xs, cap: true, series: [{ y: da, c: 'var(--c1)', name: 'Day-ahead' }, { y: rt, c: 'var(--c3)', dash: 'dash', name: 'Real-time' }], marks, ylab: H >= 8760 ? '$/MWh, daily average' : '$/MWh, hourly' });
  legend($('lvLeg'), [{ kind: 'line', c: 'var(--c1)', name: 'Day-ahead (solid)' }, { kind: 'line', dash: 'dash', c: 'var(--c3)', name: 'Real-time (dashed)' }, { kind: 'x', name: '▼ negative real-time hour  ▲ off-scale spike' }]);
  $('lvCsv').onclick = () => csv(`${MK.id.toLowerCase()}_${loc}_${H}h.csv`, ['interval_start_utc', 'interval_start_local', 'da_usd_mwh', 'rt_usd_mwh'], ii.map((i, k) => [new Date(tm(i)).toISOString(), x[k], da[k], rt[k]]));
  }
  if (MK.id !== 'ERCOT') return renderLiveUS();
  // load today + ERCOT forecast (48h)
  document.querySelector('#v-live .cols .panel h3').innerHTML = 'System load today and ERCOT\'s forecast <span class="badge b-obs">Observed</span> <span class="badge b-fc">ERCOT forecast</span>';
  const lt = LV.load_today, lf = LV.load_forecast;
  if (lt && lf) { const ms0 = parseT(lt.data[0][1]); const h0 = idxOf(ms0); const act = new Array(48).fill(null), cnt = new Array(48).fill(0), fc = new Array(48).fill(null);
    lt.data.forEach(r => { const k = Math.floor((parseT(r[1]) - tm(h0)) / 3600e3); if (k >= 0 && k < 48) { act[k] = (act[k] || 0) + r[3]; cnt[k]++; } }); for (let k = 0; k < 48; k++) if (cnt[k]) act[k] = act[k] / cnt[k] / 1000;
    const ci = lf.columns.indexOf('System Total'); lf.data.forEach(r => { const k = Math.round((parseT(r[1]) - tm(h0)) / 3600e3); if (k >= 0 && k < 48) fc[k] = r[ci] / 1000; });
    const xl = [...Array(48).keys()].map(k => hourLab(h0 + k));
    chart($('lvLoad'), { x: xl, xs: [...Array(48).keys()].map(k => shortH(h0 + k)), series: [{ y: act, c: 'var(--c1)', name: 'Actual' }, { y: fc, c: 'var(--c2f)', dash: 'dash', name: 'ERCOT forecast' }], tf: v => fmt(v, Math.abs(v) >= 10 ? 0 : 1) + ' GW', ylab: 'GW' });
    $('lvLoadSrc').innerHTML = `Solid: actual (5-minute data averaged to hours). Dashed: ERCOT's 7-day load forecast published ${esc(fmtMs(parseT(LV.steps.load_recent_and_forecast?.forecast_publish)))}. <a href="${esc(LV.steps.load_recent_and_forecast?.source ? 'https://www.ercot.com/gridmktinfo/dashboards' : '#')}" target="_blank" rel="noopener">ERCOT</a>`; }
  const fm = LV.fuel_mix_today; if (fm) { const r = fm.data[fm.data.length - 1]; const items = fm.columns.slice(1).map((c, k) => [c, r[k + 1]]).sort((a, b) => b[1] - a[1]); const tot = sum(items.filter(a => a[1] > 0).map(a => a[1]));
    $('lvMix').innerHTML = items.map(([c, v]) => `<div class="b"><span class="k">${esc(c)}${v < 0 ? ' (charging)' : ''}</span><span class="t"><span class="f ${c === 'Wind' || c === 'Solar' ? 'hi' : ''}" style="width:${Math.max(0, v) / tot * 100}%"></span></span><span class="v">${fmt(v / 1000, 1)} GW · ${v > 0 ? pct(v / tot) : '–'}</span></div>`).join('');
    $('lvMixSrc').textContent = `Interval ending ${fmtMs(parseT(r[0]) + 300e3)}. Hatched bars: wind and solar. Source: ERCOT fuel mix report.`; }
  const wx = LV.weather_next7d; if (wx) { const cities = ['Houston', 'Dallas', 'San_Antonio', 'Midland'], cols = ['var(--c1)', 'var(--c3)', 'var(--c4)', 'var(--c5)'], dashes = [null, 'dash', 'dot', 'long']; const ts = [...new Set(wx.data.map(r => r[0]))].sort(); const xl = ts.map(t => fmtMs(parseT(t), { dow: true })), xs = ts.map(t => { const ms = parseT(t); const L = E.local(ms); return DOWN[L.dow] + ' ' + String(L.h).padStart(2, '0') + 'h'; });
    const ser = cities.map((c, k) => { const m = new Map(wx.data.filter(r => r[2] === c).map(r => [r[0], cF(r[1])])); return { y: ts.map(t => m.get(t) ?? null), c: cols[k], dash: dashes[k], name: c.replace('_', ' ') }; });
    chart($('lvWx'), { x: xl, xs, series: ser, tf: v => fmt(v, 0) + '°F', ylab: '°F' }); legend($('lvWxLeg'), ser.map(s => ({ kind: 'line', c: s.c, dash: s.dash || '', name: s.name + (s.dash ? ` (${s.dash === 'long' ? 'dash-dot' : s.dash === 'dot' ? 'dotted' : 'dashed'})` : ' (solid)') })));
    $('lvWxSrc').innerHTML = `Open-Meteo forecast issued ${esc(fmtMs(parseT(LV.steps.weather_next7d?.issued_utc)))}. Weather data by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0).`; }
  const NAMES = { da_annual: 'Day-ahead prices (annual archive)', rt_annual: 'Real-time prices (annual archive)', recent_spp: 'Day-ahead and real-time prices, last 12 days', load_hourly: 'System load, hourly', load_recent_and_forecast: 'System load today and 7-day forecast', fuel_mix_today: 'Fuel mix today', weather_forecast_issued_day_before: 'Temperature forecasts as issued the day before', weather_next7d: 'Temperature forecast, next 7 days', solar_site_irradiance: 'Sunshine at the West Texas solar site (ERA5)' };
  table($('lvFresh'), ['Dataset', 'Market time covered', 'Fetched', 'Status'], Object.entries(LV.steps).map(([k, s]) => [esc(NAMES[k] || k) + (s.source ? ` · <a href="${esc(String(s.source).split(' ')[0])}" target="_blank" rel="noopener">source</a>` : ''), s.first ? esc(fmtMs(parseT(s.first), { dateOnly: true, year: true })) + ' → ' + esc(fmtMs(parseT(s.last))) : (k === 'recent_spp' ? 'to ' + esc(fmtMs(parseT(LV.last_rt_utc))) + ' (RT), ' + esc(fmtMs(parseT(LV.last_da_utc))) + ' (DA)' : '–'), esc(fmtMs(parseT(LV.retrieved_utc))), s.ok ? '<span class="badge b-ok">OK</span>' : '<span class="badge b-bad">Failed</span>']).concat([['Price forecast model', 'decision 10:00 Central, day before', esc(fmtMs(parseT(F.fitted_utc || F.backtest_run_utc))), '<span class="badge b-mod">Modelled</span>']]));
}

function renderLiveUS() {
  const lv = MK.live || {}; const d = lv.demand;
  document.querySelector('#v-live .cols .panel h3').innerHTML = 'Hourly demand, last 8 days, and the operator\'s day-ahead forecast <span class="badge b-obs">Observed</span> <span class="badge b-fc">Operator forecast</span>';
  if (d) { const ii = d.t.map(t => idxOf(parseT(t))); chart($('lvLoad'), { x: ii.map(hourLab), xs: ii.map(shortH), series: [{ y: d.mw.map(v => v == null ? null : v / 1000), c: 'var(--c1)', name: 'Actual' }, { y: d.fc_mw.map(v => v == null ? null : v / 1000), c: 'var(--c2f)', dash: 'dash', name: 'Forecast' }], tf: v => fmt(v, Math.abs(v) >= 10 ? 0 : 1) + ' GW', ylab: 'GW' });
    $('lvLoadSrc').innerHTML = `Solid: actual demand. Dashed: day-ahead demand forecast. Source: <a href="https://www.eia.gov/electricity/gridmonitor/" target="_blank" rel="noopener">EIA Hourly Electric Grid Monitor (EIA-930)</a>, which lags by about a day. Balancing areas: ${esc(Object.keys(MK.bas || {}).join(', '))}.`; }
  const mx = lv.mix; if (mx) { const items = Object.entries(mx.mw).sort((a, b) => b[1] - a[1]); const tot = sum(items.filter(a => a[1] > 0).map(a => a[1])) || 1;
    $('lvMix').innerHTML = items.map(([c, v]) => `<div class="b"><span class="k">${esc(c)}${v < 0 ? ' (charging)' : ''}</span><span class="t"><span class="f ${c === 'Wind' || c === 'Solar' ? 'hi' : ''}" style="width:${Math.max(0, v) / tot * 100}%"></span></span><span class="v">${fmt(v / 1000, 1)} GW · ${v > 0 ? pct(v / tot) : '–'}</span></div>`).join('');
    $('lvMixSrc').textContent = `Hour starting ${fmtMs(parseT(mx.t))}. Hatched bars: wind and solar. Source: EIA-930.`; }
  const wx = lv.weather_next7d; if (wx && wx.data.length) { const cities = [MK.city1, MK.city2], cols = ['var(--c1)', 'var(--c3)'], dashes = [null, 'dash']; const ts = [...new Set(wx.data.map(r => r[0]))].sort();
    const ser = cities.map((c, k) => { const m = new Map(wx.data.filter(r => r[2] === c).map(r => [r[0], cF(r[1])])); return { y: ts.map(t => m.get(t) ?? null), c: cols[k], dash: dashes[k], name: c }; });
    chart($('lvWx'), { x: ts.map(t => fmtMs(parseT(t), { dow: true })), xs: ts.map(t => { const L = E.local(parseT(t)); return DOWN[L.dow] + ' ' + String(L.h).padStart(2, '0') + 'h'; }), series: ser, tf: v => fmt(v, 0) + '°F', ylab: '°F' });
    legend($('lvWxLeg'), ser.map(s => ({ kind: 'line', c: s.c, dash: s.dash || '', name: s.name + (s.dash ? ' (dashed)' : ' (solid)') })));
    $('lvWxSrc').innerHTML = `Open-Meteo forecast issued ${esc(fmtMs(parseT(MK.meta?.manifest?.weather?.issued_utc)))}. Weather data by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0).`; }
  const mf = MK.meta?.manifest || {}; const rows = [];
  if (mf.blocked) rows.push(['Prices', '–', '–', `<span class="badge b-bad">Blocked</span> ${esc(mf.blocked)}`]);
  ['da', 'rt'].forEach(k => { const x = mf[k]; if (x) rows.push([k === 'da' ? 'Day-ahead prices' : 'Real-time prices (hourly average)', x.first ? esc(fmtMs(parseT(x.first), { dateOnly: true, year: true })) + ' → ' + esc(fmtMs(parseT(x.last))) : '–', esc(fmtMs(parseT(MK.retrieved))), (x.errors && x.errors.length ? '<span class="badge b-asm">Partial</span>' : '<span class="badge b-ok">OK</span>') + (mf.notes ? ' ' + esc(mf.notes.join('; ')) : '')]); });
  if (d) rows.push(['Demand and fuel mix (EIA-930)', '2024 → ' + esc(fmtMs(parseT(lv.eia_last_utc))), esc(fmtMs(parseT(MK.retrieved))), '<span class="badge b-ok">OK</span>']);
  if (mf.weather) rows.push(['Weather: observed, forecast as issued, 7-day forecast, ERA5 sunshine', '2024 →', esc(fmtMs(parseT(mf.weather.issued_utc))), mf.weather.ok ? '<span class="badge b-ok">OK</span>' : '<span class="badge b-bad">Failed</span>']);
  rows.push(['Price forecast', F && F.metrics ? 'baselines only (no trained model yet)' : 'not available', '–', '<span class="badge b-asm">Partial</span>']);
  table($('lvFresh'), ['Dataset', 'Market time covered', 'Fetched', 'Status'], rows);
}

// ---------------- 3 why ----------------
const GTXT = { 'Weather forecast': 'forecast temperatures', 'Recent prices': 'prices already known that morning', 'System load': 'recent system demand', 'Calendar': 'day of week, month and holidays' };
function renderWhy() {
  document.querySelector('#v-why .panel h3').innerHTML = MK.model ? 'Tomorrow and the last 14 days, HB_HUBAVG day-ahead <span class="badge b-mod">Modelled</span>' : 'Price drivers <span class="badge b-asm">Not yet available</span>';
  if (!MK.model) $('whyList').innerHTML = `<p>The explanation model is trained for ERCOT so far. For ${esc(MK.name)}, the table below shows the biggest recent spikes with the weather and demand at the time. A trained model for this market is on the roadmap.</p>`;
  else renderWhyModel();
  renderWhyEvents();
}
function renderWhyModel() {
  const nd = F.next_day, days = [{ ...nd.attribution, day: nd.day, fc: true }, ...(F.attribution_recent || []).slice().reverse()];
  let mx = 1; days.forEach(d => { Object.values(d.groups).forEach(v => { mx = Math.max(mx, Math.abs(v)); }); if (d.actual_mean != null) mx = Math.max(mx, Math.abs(d.actual_mean - d.pred_mean)); });
  const bar = (k, v, note) => `<div class="div"><span class="k">${esc(k)}</span><span class="t"><span class="f ${v >= 0 ? 'up' : 'dn'}" style="width:${Math.min(50, Math.abs(v) / mx * 50)}%"></span></span><span class="v">${pm(v)}${note || ''}</span></div>`;
  $('whyList').innerHTML = `<div class="leg"><span><i class="sw s-hatch2"></i>pushed price up (hatched, right)</span><span><i class="sw s-solid"></i>pushed price down (solid, left)</span></div>` + days.map(d => { const g = Object.entries(d.groups).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])); const [y, m, dd] = d.day.split('-');
    const unexpl = d.actual_mean != null ? d.actual_mean - d.pred_mean : null;
    return `<div class="day"><h4>${MON[+m - 1]} ${+dd}${d.fc ? ' · tomorrow <span class="badge b-fc">Forecast</span>' : ''}</h4><p class="muted" style="margin:0 0 6px">Model expected <b>$${fmt(d.pred_mean, 1)}</b> vs <b>$${fmt(d.typical_pred_mean, 1)}</b> on a typical recent day${d.actual_mean != null ? `; it actually averaged <b>$${fmt(d.actual_mean, 1)}</b>` : ''}. Mostly ${esc(GTXT[g[0][0]] || g[0][0])} (${pm(g[0][1])}).</p>${g.map(([k, v]) => bar(k, v)).join('')}${unexpl != null ? bar('Unexplained', unexpl, '') : ''}</div>`; }).join('');
}
function renderWhyEvents() {
  document.querySelector('#v-why .panel:last-child h3').innerHTML = `Biggest real-time spikes in the last 90 days, ${esc(LOCS[MK.ref])} <span class="badge b-obs">Observed</span>`;
  const h = P[MK.ref]; const i0 = lastRT - 90 * 24; const byDay = new Map(); for (let i = i0; i <= lastRT; i++) { const v = h.rt[i]; if (v == null) continue; const d = cal.day[i]; if (!byDay.has(d) || v > h.rt[byDay.get(d)]) byDay.set(d, i); }
  const top = [...byDay.values()].sort((a, b) => h.rt[b] - h.rt[a]).slice(0, 8);
  const tH = MK.temp1, tD = MK.temp2, ld = MK.load_gw, sol = MK.solar;
  table($('whyEvents'), ['Hour', 'Real-time', 'Day-ahead', 'System load', `${MK.city1} / ${MK.city2} temp`, 'What was going on'], top.map(i => { const notes = []; if (h.da[i] != null && h.rt[i] > 2 * h.da[i] + 20) notes.push('real-time far above day-ahead: something changed after the day-ahead market cleared'); if (sol[i] < 0.05 && cal.h[i] >= 17) notes.push('after sunset, solar output gone'); if (ld[i] != null) { const pr = ld.slice(Math.max(0, i - 24 * 30), i).filter(v => v != null).sort((a, b) => a - b); if (pr.length && ld[i] >= pr[Math.floor(.9 * (pr.length - 1))]) notes.push('load in its top 10% for the month'); } return [esc(fmtMs(tm(i), { dow: true })), '$' + fmt(h.rt[i], 0), h.da[i] != null ? '$' + fmt(h.da[i], 0) : '–', ld[i] != null ? fmt(ld[i], 1) + ' GW' : 'not yet published', (tH[i] != null ? fmt(cF(tH[i])) : '–') + ' / ' + (tD[i] != null ? fmt(cF(tD[i])) : '–') + ' °F', esc(notes.join('; ') || 'no obvious signal in our data (outages and congestion are not tracked yet)')]; }), { num: [1, 2, 3] });
}

// ---------------- 4 forecast ----------------
const bKey = () => (F && F.next_day && F.next_day.baseline) || 'base_profile';
const bName = () => bKey() === 'base_d1' ? 'same hour of the latest day' : '28-day same-hour median';
const MNAME = { base_d1: 'Same hour yesterday', base_d7: 'Same hour last week', base_profile: '28-day median profile', ridge: 'Linear (ridge) regression', gbm: 'EnergyIQ gradient boosting' };
function renderForecast() {
  $('fcSpike').hidden = $('fcSpike').previousElementSibling.hidden = !MK.model;
  if (!MK.model) return renderForecastBaseline();
  const nd = nextDay(), m = F.metrics;
  $('fcSrc').innerHTML = `Model ${esc(F.model_version)} · trained ${esc(fmtMs(parseT(F.fitted_utc || F.backtest_run_utc)))} · target: HB_HUBAVG day-ahead price · inputs as known at 10:00 Central the day before · backtest ${esc(fmtMs(parseT(m.test_period[0]), { dateOnly: true, year: true }))} to ${esc(fmtMs(parseT(m.test_period[1]), { dateOnly: true, year: true }))}`;
  const pk = nd.p50.indexOf(Math.max(...nd.p50)), sp = Math.max(...nd.spike);
  kpis($('fcK'), [{ v: '$' + fmt(mean(nd.p50), 1), l: 'forecast average, ' + esc(dayLab(nd.day)) }, { v: '$' + fmt(mean(nd.p10), 0) + '–' + fmt(mean(nd.p90), 0), l: '80% range of the daily average' }, { v: String(nd.hours[pk]).padStart(2, '0') + ':00', l: 'priciest hour, about $' + fmt(nd.p50[pk], 0) }, { v: pct(sp), l: 'highest hourly chance of > $100' }]);
  const x = nd.hours.map(h => String(h).padStart(2, '0') + ':00'); const act = nd.hours.map((h, k) => { const i = nd.i0 != null ? nd.i0 + k : null; return i != null && i < N ? P.HB_HUBAVG.da[i] : null; });
  $('fcNextT').innerHTML = `${esc(fmtMs(tm(nd.i0 ?? 0), { dow: true, dateOnly: true, year: true }))}, hourly, Central time <span class="badge b-fc">Forecast</span>`;
  const ser = [{ y: nd.p50, c: 'var(--c1)', name: 'Median forecast' }]; if (act.some(v => v != null)) ser.push({ y: act, c: 'var(--ink)', dash: 'dot', name: 'Day-ahead actually cleared' });
  chart($('fcNext'), { x, series: ser, band: { lo: nd.p10, hi: nd.p90 }, ylab: '$/MWh' });
  legend($('fcLeg'), [{ kind: 'line', c: 'var(--c1)', name: 'Median forecast (solid)' }, { kind: 's-band', name: '80% range (shaded, dashed edge)' }].concat(act.some(v => v != null) ? [{ kind: 'line', dash: 'dot', c: 'var(--ink)', name: 'Cleared day-ahead price (dotted)' }] : [{ kind: 'x', name: 'ERCOT publishes the cleared price around 1:30 pm the day before' }]));
  chart($('fcSpike'), { x, bars: [{ y: nd.spike.map(v => v * 100), c: 'var(--c3)', pat: 'hatch2', name: 'Chance of > $100', tf: v => fmt(v, 1) + '%' }], tf: v => fmt(v, 0) + '%', ylab: '% chance', ymax: 10 });
  $('fcWin').value = S.fcWin; const o = F.oos;
  if (S.fcWin === '14') { const n = o.actual.length, k0 = n - 14 * 24, i0 = idxOf(Date.parse(o.t0)); const sl2 = a => a.slice(k0); const xl = sl2(o.actual).map((_, k) => hourLab(i0 + k0 + k));
    chart($('fcBt'), { x: xl, xs: sl2(o.actual).map((_, k) => shortH(i0 + k0 + k)), cap: true, series: [{ y: sl2(o.actual), c: 'var(--ink)', name: 'Actual' }, { y: sl2(o.gbm), c: 'var(--c1)', dash: 'dash', name: 'EnergyIQ' }, { y: sl2(o.base_d1), c: 'var(--c2f)', dash: 'dot', name: 'Same hour yesterday' }], band: { lo: sl2(o.p10), hi: sl2(o.p90) }, ylab: '$/MWh, hourly' }); }
  else { const i0 = idxOf(Date.parse(o.t0)); const n = o.actual.length; const keys = []; const agg = { a: [], g: [], b: [], l: [], h: [] }; let cur = null, acc = null;
    for (let k = 0; k < n; k++) { const d = cal.day[i0 + k]; if (d !== cur) { if (acc) { keys.push(cal.key[cur]); for (const q in agg) agg[q].push(mean(acc[q])); } cur = d; acc = { a: [], g: [], b: [], l: [], h: [] }; } [['a', o.actual], ['g', o.gbm], ['b', o.base_d1], ['l', o.p10], ['h', o.p90]].forEach(([q, arr]) => { if (arr[k] != null) acc[q].push(arr[k]); }); }
    if (acc) { keys.push(cal.key[cur]); for (const q in agg) agg[q].push(mean(acc[q])); }
    chart($('fcBt'), { x: keys.map(dayLab), cap: true, series: [{ y: agg.a, c: 'var(--ink)', name: 'Actual' }, { y: agg.g, c: 'var(--c1)', dash: 'dash', name: 'EnergyIQ' }, { y: agg.b, c: 'var(--c2f)', dash: 'dot', name: 'Same hour yesterday' }], band: { lo: agg.l, hi: agg.h }, ylab: '$/MWh, daily average' }); }
  legend($('fcBtLeg'), [{ kind: 'line', c: 'var(--ink)', name: 'Actual (solid)' }, { kind: 'line', dash: 'dash', c: 'var(--c1)', name: 'EnergyIQ (dashed)' }, { kind: 'line', dash: 'dot', c: 'var(--c2f)', name: 'Same hour yesterday (dotted)' }, { kind: 's-band', name: '80% range' }]);
  const keys = ['base_d1', 'base_d7', 'base_profile', 'ridge', 'gbm']; const bi = keys.indexOf('gbm');
  table($('fcMae'), ['Method', 'MAE', 'RMSE', 'Pinball', 'Top 2% MAE'], keys.map(k => [esc(MNAME[k]), '$' + fmt(m[k].mae, 2), '$' + fmt(m[k].rmse, 1), fmt(m[k].pinball50, 2), '$' + fmt(m.extreme_top2pct_mae[k], 0)]), { num: [1, 2, 3, 4], best: bi });
  const r = F.rt_next_hour, w = F.week_ahead;
  $('fcMaeNote').innerHTML = `Day-ahead, $/MWh, ${fmt(m.n_hours)} hours never used in training. Lower is better. <b>Next hour, real-time:</b> EnergyIQ MAE $${fmt(r.gbm.mae, 2)} vs $${fmt(r.persist.mae, 2)} for "same as last hour" and $${fmt(r.da.mae, 2)} for the day-ahead price. <b>Week ahead:</b> baselines only so far (rolling 28-day median MAE $${fmt(w.rolling_28d_median, 2)}); a week-ahead model is on the roadmap.`;
  const s5 = m['spike@0.5'], s3 = m['spike@0.3'];
  $('fcRel').innerHTML = `<ul><li><b>Range:</b> the 80% range contained the real price <b>${pct(m.interval.cqr_coverage, 1)}</b> of the time (target 80%). Before calibration it was ${pct(m.interval.raw_coverage)}. Average width $${fmt(m.interval.mean_width, 0)}.</li>
  <li><b>Spikes (> $100):</b> only ${fmt(s5.n_spike_hours)} spike hours in the test. At a 50% alarm level it caught <b>${pct(s5.recall)}</b> of them, and <b>${pct(s5.precision)}</b> of its alarms were right. At 30%: caught ${pct(s3.recall)}, right ${pct(s3.precision)}. Ranking skill (AUC) ${fmt(m.spike_auc, 2)}.</li>
  <li><b>Extremes:</b> in the 2% most expensive hours the error is still about $${fmt(m.extreme_top2pct_mae.gbm, 0)}/MWh. Treat spike forecasts as a warning, not a number.</li>
  <li><b>Weather:</b> trained and tested on forecasts as they were issued the day before, not on what the weather turned out to be.</li></ul>`;
  $('fcCsv').onclick = () => csv('energyiq_next_day_forecast.csv', ['date_local', 'hour_local', 'p10', 'p50', 'p90', 'p_spike_gt_100'], nd.hours.map((h, k) => [nd.day, h, nd.p10[k], nd.p50[k], nd.p90[k], nd.spike[k]]));
}

function renderForecastBaseline() {
  const nd = nextDay(), m = F.metrics, ref = MK.ref, h = P[ref];
  $('fcSrc').innerHTML = `<b>No trained model for ${esc(MK.name)} yet.</b> This page shows a simple baseline at ${esc(LOCS[ref])}: the ${bName()}, chosen because it had the lower error over the last year, with the 10th–90th percentile of that rule's past errors as its range. The trained model (as used for Texas) is on the roadmap.`;
  const pk = nd.p50.indexOf(Math.max(...nd.p50));
  kpis($('fcK'), [{ v: '$' + fmt(mean(nd.p50), 1), l: 'baseline average, ' + esc(dayLab(nd.day)) }, { v: '$' + fmt(mean(nd.p10), 0) + '–' + fmt(mean(nd.p90), 0), l: 'typical error range of the rule' }, { v: pad2(nd.hours[pk]) + ':00', l: 'priciest hour, about $' + fmt(nd.p50[pk], 0) }, { v: pct(nd.base_rate_spike || 0, 1), l: 'share of hours above $100 in the last year (base rate)' }]);
  const x = nd.hours.map(hh => pad2(hh) + ':00');
  $('fcNextT').innerHTML = `${esc(fmtMs(tm(nd.i0), { dow: true, dateOnly: true, year: true }))}, hourly, local time <span class="badge b-asm">Baseline</span>`;
  chart($('fcNext'), { x, series: [{ y: nd.p50, c: 'var(--c1)', name: 'Baseline' }], band: { lo: nd.p10, hi: nd.p90 }, ylab: '$/MWh' });
  legend($('fcLeg'), [{ kind: 'line', c: 'var(--c1)', name: 'Baseline: ' + bName() + ' (solid)' }, { kind: 's-band', name: 'Typical error range (shaded)' }]);
  $('fcWin').value = S.fcWin; const days = S.fcWin === '14' ? 14 : 120; const i1 = lastDA, i0 = i1 - days * 24 + 1;
  const act = [], d1 = [], pr = []; for (let i = i0; i <= i1; i++) { act.push(h.da[i]); d1.push(h.da[i - 24]); const v = []; for (let k = 1; k <= 28; k++) { const y = h.da[i - 24 * k]; if (y != null) v.push(y); } v.sort((a, b) => a - b); pr.push(v.length ? v[Math.floor(v.length / 2)] : null); }
  if (days === 14) { const ii = act.map((_, k) => i0 + k); chart($('fcBt'), { x: ii.map(hourLab), xs: ii.map(shortH), cap: true, series: [{ y: act, c: 'var(--ink)', name: 'Actual' }, { y: pr, c: 'var(--c1)', dash: 'dash', name: '28-day median' }, { y: d1, c: 'var(--c2f)', dash: 'dot', name: 'Same hour yesterday' }], ylab: '$/MWh, hourly' }); }
  else {
    const byDay = (arr) => { const m = new Map(); arr.forEach((v, k) => { const d = cal.day[i0 + k]; if (v == null) return; const e = m.get(d) || [0, 0]; e[0] += v; e[1]++; m.set(d, e); }); return [...m.entries()].map(([d, e]) => [d, e[0] / e[1]]); };
    const A = byDay(act), B = new Map(byDay(pr)), D = new Map(byDay(d1));
    chart($('fcBt'), { x: A.map(([d]) => dayLab(cal.key[d])), cap: true, series: [{ y: A.map(r => r[1]), c: 'var(--ink)', name: 'Actual' }, { y: A.map(([d]) => B.get(d) ?? null), c: 'var(--c1)', dash: 'dash', name: '28-day median' }, { y: A.map(([d]) => D.get(d) ?? null), c: 'var(--c2f)', dash: 'dot', name: 'Same hour yesterday' }], ylab: '$/MWh, daily average' }); }
  legend($('fcBtLeg'), [{ kind: 'line', c: 'var(--ink)', name: 'Actual day-ahead (solid)' }, { kind: 'line', dash: 'dash', c: 'var(--c1)', name: '28-day median (dashed)' }, { kind: 'line', dash: 'dot', c: 'var(--c2f)', name: 'Same hour yesterday (dotted)' }]);
  const keys = ['base_d1', 'base_d7', 'base_profile']; const best = keys.reduce((a, k) => m[k].mae < m[a].mae ? k : a, keys[0]);
  table($('fcMae'), ['Method', 'MAE', 'RMSE'], keys.map(k => [esc(MNAME[k]), '$' + fmt(m[k].mae, 2), '$' + fmt(m[k].rmse, 1)]), { num: [1, 2], best: keys.indexOf(best) });
  $('fcMaeNote').innerHTML = `Day-ahead at ${esc(LOCS[ref])}, last 12 months (${fmt(m.n_hours)} hours). These simple rules are the bar a trained model has to beat.`;
  $('fcRel').innerHTML = `<ul><li><b>Not a model.</b> These are rules a buyer could apply by hand. They carry no weather or demand information, so they miss heat waves and cold snaps.</li><li><b>Range:</b> the shaded band is the spread of this rule's own past errors, not a calibrated forecast interval.</li><li><b>Already known:</b> the day-ahead market clears the day before, so tomorrow's actual day-ahead prices often appear in <a href="#live">Live markets</a> by early afternoon.</li></ul>`;
  $('fcCsv').onclick = () => csv(`${MK.id.toLowerCase()}_baseline_next_day.csv`, ['date_local', 'hour_local', 'baseline_p50', 'p10', 'p90'], nd.hours.map((hh, k) => [nd.day, hh, nd.p50[k], nd.p10[k], nd.p90[k]]));
}

// ---------------- 5 load ----------------
function bindInputs() {
  const num = (id, path, f = v => v) => { const el = $(id); el.addEventListener('change', () => change(() => { const v = el.value === '' ? '' : f(+el.value); setPath(path, v); })); };
  const setPath = (p, v) => { const ks = p.split('.'); let o = S; for (let k = 0; k < ks.length - 1; k++) o = o[ks[k]]; o[ks[ks.length - 1]] = v; };
  const getPath = p => p.split('.').reduce((o, k) => o?.[k], S);
  const binds = [['cFix', 'fix'], ['cAdd', 'add'], ['cTdu', 'tdu'], ['cDem', 'dem'], ['cBud', 'bud'], ['cRec', 'rec'], ['pStrike', 'ppa.strike'], ['pTerm', 'ppa.term'], ['pDisc', 'ppa.disc'], ['pEsc', 'ppa.esc'], ['bMW', 'bat.mw'], ['bMWh', 'bat.mwh'], ['bRte', 'bat.rte'], ['bDeg', 'bat.deg'], ['dMW', 'dr.mw'], ['dH', 'dr.h'], ['aSpend', 'al.spend'], ['aExp', 'al.exp'], ['aSpk', 'al.spk'], ['aQuote', 'al.quote']];
  binds.forEach(([id, p]) => num(id, p));
  [['cZone', 'zone'], ['cArea', 'area'], ['pHub', 'ppa.hub'], ['aWin', 'al.win'], ['cExp', 'exp']].forEach(([id, p]) => $(id).addEventListener('change', e => change(() => setPath(p, e.target.value))));
  [['cHedge', 'hedge', 'cHedgeO', v => v + '% fixed'], ['cRisk', 'risk', 'cRiskO', v => ['not at all', 'a little', 'balanced', 'a lot', 'very much'][Math.round(v / 0.75)] || v], ['cRen', 'ren', 'cRenO', v => v + '%'], ['pShare', 'ppa.share', 'pShareO', v => v + '%']].forEach(([id, p, o, f]) => { const el = $(id); el.addEventListener('input', () => { $(o).textContent = f(+el.value); }); el.addEventListener('change', () => change(() => setPath(p, +el.value))); });
  [['pNeg', 'ppa.neg'], ['pRec', 'ppa.rec']].forEach(([id, p]) => $(id).addEventListener('change', e => change(() => setPath(p, e.target.checked))));
  $('aWin').innerHTML = ['6-10', '14-20', '15-21', '16-20', '17-21'].map(w => `<option value="${w}">${w.replace('-', ':00 to ')}:00</option>`).join('');
  $('lvLoc').addEventListener('change', e => { S.lvLoc = e.target.value; save(); renderLive(); });
  $('lvH').addEventListener('change', e => { S.lvH = e.target.value; save(); renderLive(); });
  $('fcWin').addEventListener('change', e => { S.fcWin = e.target.value; save(); renderForecast(); });
  $('addFac').onclick = () => change(() => S.facs.push({ n: 'New site', t: 'office', mwh: 2000 }));
  $('undo').onclick = () => { if (!UNDO.length) return; S = JSON.parse(UNDO.pop()); save(); MEMO.clear(); render(); };
  $('reset').onclick = () => change(() => { const keep = { watch: S.watch }; S = structuredClone(SAMPLE); S.exp = defExp(); S.watch = keep.watch; });
  $('csvIn').addEventListener('change', async e => { const f = e.target.files[0]; if (!f) return; const txt = await f.text(); const r = E.parseLoadCSV(txt); if (r.rows < 24 * 7) { $('csvNote').textContent = `Only ${r.rows} usable rows found. Need at least a week of hourly "timestamp,kW" rows.`; return; } change(() => { S.csv = [...r.map]; S.csvName = `${f.name}: ${r.rows} rows, ${r.skipped} skipped`; }); });
  $('csvClear').onclick = () => change(() => { S.csv = null; S.csvName = ''; });
  $('alClear').onclick = () => { localStorage.removeItem(KEY + '-alerts'); renderAlerts(); };
  $('printBtn').onclick = () => window.print();
  $('facs').addEventListener('change', e => { const el = e.target, k = +el.dataset.k, f = el.dataset.f; if (f == null) return; change(() => { S.facs[k][f] = f === 'mwh' ? Math.max(0, +el.value) : el.value; }); });
  $('facs').addEventListener('click', e => { const b = e.target.closest('button[data-del]'); if (b) change(() => S.facs.splice(+b.dataset.del, 1)); });
  window.__fill = () => { binds.forEach(([id, p]) => { const v = getPath(p); $(id).value = v ?? ''; }); [['cZone', 'zone'], ['cArea', 'area'], ['pHub', 'ppa.hub'], ['aWin', 'al.win'], ['cExp', 'exp']].forEach(([id, p]) => $(id).value = getPath(p) ?? '');
    $('cHedge').value = S.hedge; $('cHedgeO').textContent = S.hedge + '% fixed'; $('cRisk').value = S.risk; $('cRiskO').textContent = ['not at all', 'a little', 'balanced', 'a lot', 'very much'][Math.round(S.risk / 0.75)]; $('cRen').value = S.ren; $('cRenO').textContent = S.ren + '%'; $('pShare').value = S.ppa.share; $('pShareO').textContent = S.ppa.share + '%'; $('pNeg').checked = S.ppa.neg; $('pRec').checked = S.ppa.rec; $('cHedge').disabled = S.area === 'noie'; };
}
function fillSel(el, codes, labels) { const v = codes.map(c => `<option value="${esc(c)}">${esc(labels[c] || c)}</option>`).join(''); if (el.innerHTML !== v) el.innerHTML = v; }
function renderLoad() {
  document.querySelector('label[for=cZone]').textContent = !MK.has_prices ? 'Region' : MK.id === 'ERCOT' ? 'ERCOT load zone' : 'Price zone or hub where you buy';
  fillSel($('cZone'), MK.zones && MK.zones.length ? MK.zones : ['none'], MK.zones && MK.zones.length ? (MK.zoneLabels || {}) : { none: 'Whole region (no price zones)' });
  $('cArea').options[0].textContent = MK.id === 'ERCOT' ? 'Retail choice area (can pick a supplier)' : 'Can choose a competitive supplier';
  $('cArea').options[1].textContent = MK.id === 'ERCOT' ? 'Municipal or co-op utility (Austin Energy, CPS, etc.)' : 'Utility-only supply (no supplier choice)';
  window.__fill();
  $('facs').innerHTML = S.csv ? `<p class="muted">Using your uploaded meter data. Facilities below are ignored until you remove the upload.</p>` : S.facs.map((f, k) => `<div class="fac"><div><label for="fn${k}">Name</label><input type="text" id="fn${k}" data-k="${k}" data-f="n" value="${esc(f.n)}"></div><div><label for="ft${k}">Type</label><select id="ft${k}" data-k="${k}" data-f="t">${Object.entries(E.TYPES).map(([t, T]) => `<option value="${t}" ${t === f.t ? 'selected' : ''}>${esc(T.label)}</option>`).join('')}</select></div><button class="ghost" type="button" data-del="${k}" aria-label="Remove ${esc(f.n)}">✕</button><div style="grid-column:1/3"><label for="fm${k}">Annual use, MWh</label><input type="number" id="fm${k}" data-k="${k}" data-f="mwh" value="${f.mwh}" min="0" step="100"></div></div>`).join('');
  $('csvNote').textContent = S.csvName || 'Optional. One row per hour (or 15 minutes), local time, kW. Missing hours are filled with your average.'; $('csvClear').hidden = !S.csv;
  $('siteBadge').innerHTML = isSample() ? '<span class="badge b-syn">Sample company</span> Replace it with your sites or a meter file.' : S.csv ? '<span class="badge b-obs">Your meter data</span>' : '<span class="badge b-asm">Your sites, modelled load shape</span>';
  const L = LW(), tot = sum(L), pk = Math.max(...L), PR = MK.has_prices;
  const z = PR ? RTF[S.zone] : Float64Array.from(MK.co2 || [], v => v == null ? (MK.co2annual || 0) : v);
  const U = PR ? { f: v => '$' + fmt(v, 2), n: 'real-time price', hi: 'priciest', unit: '$/MWh', cost: 'energy cost' } : { f: v => fmt(v) + ' kg', n: 'grid CO2 intensity', hi: 'dirtiest', unit: 'kg CO2/MWh', cost: 'emissions' };
  let lw = 0; for (let j = 0; j < W.length; j++) lw += L[j] * (z[W[j]] || 0); lw /= tot; const flat = mean(Array.from(W, i => z[i] || 0));
  const dem = E.demandCharge(L, cal, W, +S.dem || 0);
  kpis($('ldK'), [{ v: fmt(tot) + ' MWh', l: 'use over the last 12 months' }, { v: fmt(pk, 2) + ' MW', l: 'highest hour' }, { v: pct(tot / 8760 / pk), l: 'load factor (average ÷ peak)' }, { v: U.f(lw), l: PR ? 'your load-weighted real-time price in ' + esc(LOCS[S.zone]) : 'your load-weighted grid CO2 per MWh' }, { v: usd(dem), l: 'demand charges at $' + fmt(+S.dem, 1) + '/kW-month' }]);
  $('ldBadge').className = 'badge ' + (S.csv ? 'b-obs' : 'b-asm'); $('ldBadge').textContent = S.csv ? 'Your data' : 'Modelled from facility types';
  const wk = new Array(24).fill(0), we = new Array(24).fill(0), cw = new Array(24).fill(0), ce = new Array(24).fill(0), ph = new Array(24).fill(0), pc = new Array(24).fill(0), lh = new Array(24).fill(0);
  for (let j = 0; j < W.length; j++) { const i = W[j], h = cal.h[i]; if (cal.dow[i] >= 5) { we[h] += L[j]; ce[h]++; } else { wk[h] += L[j]; cw[h]++; } ph[h] += z[i]; pc[h]++; lh[h] += L[j]; }
  const x = [...Array(24).keys()].map(h => String(h).padStart(2, '0') + ':00');
  chart($('ldShape'), { x, series: [{ y: wk.map((v, h) => v / cw[h]), c: 'var(--c1)', name: 'Weekday' }, { y: we.map((v, h) => v / ce[h]), c: 'var(--c3)', dash: 'dash', name: 'Weekend' }], tf: v => fmt(v, 2) + ' MW', ymin: 0, ylab: 'MW' });
  legend($('ldLeg'), [{ kind: 'line', c: 'var(--c1)', name: 'Weekday (solid)' }, { kind: 'line', dash: 'dash', c: 'var(--c3)', name: 'Weekend (dashed)' }]);
  const avgP = ph.map((v, h) => v / pc[h]); const top4 = avgP.map((v, h) => [v, h]).sort((a, b) => b[0] - a[0]).slice(0, 4).map(a => a[1]); const share4 = sum(top4.map(h => lh[h])) / tot;
  chart($('ldHour'), { x, bars: [{ y: avgP.map((v, h) => top4.includes(h) ? null : v), c: 'var(--c1)', name: 'Average ' + U.n }, { y: avgP.map((v, h) => top4.includes(h) ? v : null), c: 'var(--c2f)', pat: 'hatch', name: U.hi + ' 4 hours' }], extra: [i => 'Your use: ' + pct(lh[i] / tot, 1) + ' of the day'], tf: PR ? undefined : v => fmt(v) + ' kg', ylab: U.unit + ', average by hour' });
  $('ldHour').closest('.panel').querySelector('h3').textContent = PR ? 'When you use power vs when it\'s expensive' : 'When you use power vs when the grid is dirtiest';
  legend($('ldHourLeg'), [{ kind: 's-solid', name: 'Average ' + U.n + ' by hour' }, { kind: 's-hatch', name: `${U.hi[0].toUpperCase() + U.hi.slice(1)} 4 hours: ${pct(share4)} of your use` }]);
  const prices = Array.from(W, i => z[i]); const cost = L.map((l, j) => l * prices[j]); const sc = Float64Array.from(cost).sort().reverse(); const top1 = sum(sc.slice(0, 88)) / sum(cost);
  const flags = [`Your load shape averages <b>${U.f(lw)}</b> per MWh (${U.n}) vs <b>${U.f(flat)}</b> for a flat load: ${lw > flat ? 'you use more in the ' + U.hi + ' hours' : 'your timing helps a little'}.`, `The worst 1% of hours (88 hours) made up <b>${pct(top1)}</b> of the year's ${U.cost}.${PR ? ' That is where hedging or flexibility earns its keep.' : ''}`, `<b>${pct(share4)}</b> of your use falls in the 4 ${U.hi} hours of the day (${top4.sort((a, b) => a - b).map(h => h + ':00').join(', ')}).`];
  if (S.csv && loadFull().missing) flags.push(`${fmt(loadFull().missing)} hours had no meter reading and were filled with your average.`);
  if (!S.csv && MK.id === 'ERCOT' && S.zone !== 'LZ_HOUSTON') flags.push('Temperatures for this zone use Dallas weather as a proxy (an assumption).');
  if (!S.csv && MK.id !== 'ERCOT') flags.push(`Load shapes use ${esc(MK.city1)} temperatures for every site (an assumption).`);
  if (!PR) flags.push('No wholesale spot market here, so costs follow your utility tariff; this page shows carbon timing instead of price timing.');
  if (S.area === 'noie') flags.push('In a municipal or co-op area you usually cannot choose a retail supplier, so fixed vs index choices do not apply. Financial deals (VPPAs, RECs) still do.');
  $('ldFlags').innerHTML = flags.map(f => `<li>${f}</li>`).join('');
}

// ---------------- 6 optimizer ----------------
function renderOptimizer() {
  const res = runOpt(), best = res[0], fx = fixedPrice(); const noie = S.area === 'noie';
  const pick = (h, s) => res.find(r => Math.abs(r.hedge - h) < 1e-6 && Math.abs(r.ppaShare - s) < 1e-6);
  const cur = pick(noie ? 1 : S.hedge / 100, 0);
  const list = noie ? [['Utility tariff + RECs only', pick(1, 0)], ['Tariff + 30% solar VPPA', pick(1, .3)], ['Recommended', best]] : [['Your current mix', cur], ['100% fixed', pick(1, 0)], ['100% index (market)', pick(0, 0)], ['50 / 50', pick(.5, 0)], ['Index + 30% solar VPPA', pick(0, .3)], ['Recommended', best]];
  $('opNoie').innerHTML = noie ? `<div class="note"><b>Retail access:</b> municipal, co-op and utility-only customers generally can't switch suppliers, so only financial options are compared. Enter your utility's energy rate as the "fixed-price quote".</div>` : '';
  const mx = Math.max(...list.map(([, r]) => r.cvar)); const MWh = sum(LW()); const del = (+S.tdu || 0) * MWh + E.demandCharge(LW(), cal, W, +S.dem || 0);
  $('opHead').innerHTML = `<b>Recommended: ${esc(stratLabel(best))}.</b> Average year ${usd(best.mean)} for energy (${'$' + fmt(best.mean / MWh, 2)}/MWh), bad year ${usd(best.cvar)}. ${cur ? `Your current mix: ${usd(cur.mean)} average, ${usd(cur.cvar)} bad year.` : ''} Delivery and demand charges of about ${usd(del)} are the same for every option and not shown. Fixed quote: $${fmt(fx.v, 2)}/MWh ${fx.real ? '<span class="badge b-obs">Your quote</span>' : '<span class="badge b-asm">Illustrative</span>'}`;
  $('opBars').innerHTML = list.map(([n, r]) => `<div class="b ${n === 'Recommended' ? 'pick' : ''}"><span class="k">${esc(n)}<br><span class="muted">${esc(stratLabel(r))}</span></span><span class="t" style="height:auto;background:none;display:grid;gap:3px"><span style="display:block;height:11px;background:var(--card2);border-radius:99px;overflow:hidden"><span class="f" style="display:block;width:${r.mean / mx * 100}%"></span></span><span style="display:block;height:11px;background:var(--card2);border-radius:99px;overflow:hidden"><span class="f hi" style="display:block;width:${r.cvar / mx * 100}%"></span></span></span><span class="v">${usd(r.mean)}<br>${usd(r.cvar)}</span></div>`).join('');
  const idx = pick(noie ? 1 : 0, 0), fixd = pick(1, 0), vp = pick(noie ? 1 : 0, .3), MWhm = idx ? idx.mean : 0;
  const cap = (() => { const g = solarW(), hb = Array.from(W, i => RTF[S.ppa.hub][i]); const r = E.vppa(g, hb, 1, +S.ppa.strike, S.ppa.neg); return r.capture; })();
  const why = [];
  if (!noie) why.push(`Buying at market prices averaged ${usd(idx.mean)} in the simulations vs ${usd(fixd.mean)} for 100% fixed at $${fmt(fx.v, 2)}. Fixed costs ${fixd.mean > idx.mean ? 'more on average but' : 'less on average and'} ${fixd.cvar < idx.cvar ? 'protects you in a bad year (' + usd(idx.cvar - fixd.cvar) + ' less in the worst 5%).' : 'does not cut the bad-year cost here.'}`);
  why.push(`Your risk setting (${S.risk}) adds ${S.risk} × the gap between the bad-year and average cost to each option's score. ${S.risk == 0 ? 'At 0 only the average matters.' : 'Raise it and the advice moves toward fixed prices.'}`);
  why.push(`A solar VPPA at ${esc(LOCS[S.ppa.hub])} would have earned a capture price of $${fmt(cap, 2)}/MWh vs your $${fmt(+S.ppa.strike, 2)} strike, so each MWh ${cap > S.ppa.strike ? 'paid you' : 'cost you'} about $${fmt(Math.abs(cap - S.ppa.strike), 2)}. ${vp ? `With 30% VPPA the average year is ${usd(vp.mean)}.` : ''}`);
  if (S.ren > 0) why.push(`Your ${S.ren}% renewable goal is met with ${best.ppaShare ? 'the VPPA plus ' : ''}${fmt(best.recs)} MWh of unbundled RECs at $${fmt(+S.rec, 2)}, about ${usd(best.recs * S.rec)} a year.`);
  why.push(`Scenarios: 300 years stitched from 28-day blocks of real ${esc(MK.name)} hours since Jan 2024. <b>They miss older extremes such as Winter Storm Uri (Feb 2021) and Elliott (Dec 2022)</b>, so the bad-year numbers understate true tail risk.`);
  why.push(`Contract prices are illustrative unless you typed a quote. Nothing here is a trade or an offer.`);
  $('opWhy').innerHTML = why.map(w => `<li>${w}</li>`).join('');
  const A = (cur || fixd).dist, Bd = best.dist; const lo = Math.min(A[0], Bd[0]), hi = Math.max(A[A.length - 1], Bd[Bd.length - 1]); const nb = 24, bw = (hi - lo) / nb || 1; const hA = new Array(nb).fill(0), hB = new Array(nb).fill(0); A.forEach(v => hA[Math.min(nb - 1, Math.floor((v - lo) / bw))]++); Bd.forEach(v => hB[Math.min(nb - 1, Math.floor((v - lo) / bw))]++);
  chart($('opDist'), { x: hA.map((_, k) => usd(lo + (k + .5) * bw)), bars: [{ y: hA, c: 'var(--c1)', name: 'Current mix', tf: v => v + ' years' }, { y: hB, c: 'var(--c2f)', pat: 'hatch', name: 'Recommended', tf: v => v + ' years' }], tf: v => fmt(v), ylab: 'simulated years' });
  legend($('opDistLeg'), [{ kind: 's-solid', name: 'Current mix (solid)' }, { kind: 's-hatch', name: 'Recommended (hatched)' }]);
  $('opCsv').onclick = () => csv('energyiq_strategies.csv', ['fixed_share', 'vppa_share_of_load', 'vppa_mw', 'unbundled_recs_mwh', 'mean_cost_usd', 'cvar95_cost_usd', 'p95_cost_usd', 'score'], res.map(r => [r.hedge, r.ppaShare, r.mw.toFixed(2), r.recs.toFixed(0), r.mean.toFixed(0), r.cvar.toFixed(0), r.p95.toFixed(0), r.score.toFixed(0)]));
}

// ---------------- 7 PPA ----------------
function ppaYear(idx, mw, strike, hub, neg) { const g = Float64Array.from(idx, i => MK.solar[i]), hb = Float64Array.from(idx, i => RTF[hub][i]); const r = E.vppa(g, hb, mw, strike, neg); return { ...r, hubAvg: mean(hb) }; }
function renderPPA() {
  fillSel($('pHub'), MK.hubs, MK.id === 'ERCOT' ? { HB_WEST: 'West hub (most solar)', HB_SOUTH: 'South hub', HB_NORTH: 'North hub', HB_HOUSTON: 'Houston hub' } : LOCS);
  window.__fill();
  const pp = S.ppa, share = pp.share / 100, mw = ppaMW(share), hub = pp.hub; const y = ppaYear(W, mw, +pp.strike, hub, pp.neg); const recV = pp.rec ? y.mwh * (+S.rec || 0) : 0;
  const hb = Array.from(W, i => RTF[hub][i]); const negH = hb.filter(v => v < 0).length; const z = RTF[S.zone]; let basis = 0; for (let j = 0; j < W.length; j++) { let g = MK.solar[W[j]] * mw; if (pp.neg && hb[j] < 0) g = 0; basis += g * (z[W[j]] - hb[j]); }
  kpis($('pK'), [{ v: fmt(mw, 1) + ' MW', l: 'project share needed (AC)' }, { v: fmt(y.mwh) + ' MWh', l: 'solar output in the last 12 months' }, { v: '$' + fmt(y.capture, 2), l: 'capture price (what solar hours paid)' }, { v: '$' + fmt(y.hubAvg, 2), l: 'simple hub average' }, { v: usd(y.settle), l: 'settlement you ' + (y.settle >= 0 ? 'received' : 'paid') }, { v: '$' + fmt(y.capture, 2), l: 'break-even strike' }]);
  $('pTxt').innerHTML = `<p>Solar hours earned <b>${pct(y.capture / y.hubAvg)}</b> of the average hub price, because solar output already floods midday hours on this grid. At a $${fmt(+pp.strike, 2)} strike you would have ${y.settle >= 0 ? 'received' : 'paid'} <b>${usd(Math.abs(y.settle))}</b>${pp.rec ? `, while getting ${fmt(y.mwh)} RECs worth about ${usd(recV)} at $${fmt(+S.rec, 2)}` : ''}.</p><p class="muted">${fmt(negH)} hours at this hub were below $0${pp.neg ? ' and the project was assumed to stop then' : ', and you pay strike + |price| in those hours'}. Basis: your load zone was ${basis >= 0 ? 'pricier' : 'cheaper'} than the hub during solar hours by ${usd(Math.abs(basis))} in total, a cost the VPPA does not hedge.</p>`;
  const months = new Map(); for (let j = 0; j < W.length; j++) { const i = W[j]; const k = cal.key[cal.day[i]].slice(0, 7); let g = MK.solar[i] * mw; if (pp.neg && hb[j] < 0) g = 0; months.set(k, (months.get(k) || 0) + g * (hb[j] - pp.strike)); }
  const mk = [...months.keys()], mv = [...months.values()];
  chart($('pMonth'), { x: mk.map(k => MON[+k.slice(5) - 1] + ' ' + k.slice(2, 4)), bars: [{ y: mv, c: 'var(--c1)', nc: 'var(--c3)', pat: null, negPat: true, name: 'Settlement' }], tf: usd, ylab: 'USD per month' });
  const yrs = []; for (const yr of [2024, 2025]) { const a = idxOf(Date.UTC(yr, 0, 1, 6)), b = idxOf(Date.UTC(yr + 1, 0, 1, 6)) - 1; if (a >= 0 && b <= lastRT) { const ix = []; for (let i = a; i <= b; i++) ix.push(i); yrs.push([String(yr), ix]); } } yrs.push(['Last 12 months', Array.from(W)]);
  const npv = (yy) => { let v = 0; for (let t = 1; t <= pp.term; t++) { const k = pp.strike * (1 + pp.esc / 100) ** (t - 1); const settle = yy.mwh * (yy.capture - k) + (pp.rec ? yy.mwh * (+S.rec || 0) : 0); v += settle / (1 + pp.disc / 100) ** t; } return v; };
  const rows = yrs.map(([n, ix]) => { const yy = ppaYear(ix, mw, +pp.strike, hub, pp.neg); return [n, yy, npv(yy)]; });
  table($('pNpv'), ['Year replayed', 'Capture', 'Hub avg', 'Year 1', `NPV, ${pp.term} yrs${pp.rec ? ' + RECs' : ''}`], rows.map(([n, yy, v]) => [esc(n), '$' + fmt(yy.capture, 2), '$' + fmt(yy.hubAvg, 2), usd(yy.settle), usd(v)]), { num: [1, 2, 3, 4] });
  const base = rows[rows.length - 1][1]; const sens = [['Base case (last 12 months)', base.capture, base.mwh, pp.strike], ['Strike −$10', base.capture, base.mwh, pp.strike - 10], ['Strike +$10', base.capture, base.mwh, pp.strike + 10], ['Capture price −20% (more solar built)', base.capture * .8, base.mwh, pp.strike], ['Output −10% (curtailment, weather)', base.capture, base.mwh * .9, pp.strike]];
  table($('pSens'), ['Case', 'Year 1', 'NPV'], sens.map(([n, c, m, k]) => { const yy = { capture: c, mwh: m }; const save = pp.strike; pp.strike = k; const v = npv(yy); pp.strike = save; return [esc(n), usd(m * (c - k)), usd(v)]; }), { num: [1, 2] });
  $('pCsv').onclick = () => csv('energyiq_vppa_monthly.csv', ['month', 'settlement_usd'], mk.map((k, j) => [k, mv[j].toFixed(0)]));
}

// ---------------- 8 flex ----------------
function renderFlex() {
  window.__fill();
  const z = RTF[S.zone], L = LW(), b = S.bat, d = S.dr, expo = S.area === 'noie' ? 0 : 1 - S.hedge / 100;
  const r = memo('flex', () => { const days = new Map(); for (let j = 0; j < W.length; j++) { const dd = cal.day[W[j]]; if (!days.has(dd)) days.set(dd, []); days.get(dd).push(j); }
    let arb = 0, wear = 0, dr = 0, bestDay = null, bestSpread = -1; const mBat = new Map(), mDr = new Map();
    for (const [dd, js] of days) { const pr = js.map(j => z[W[j]]); const net = E.batteryDay(pr, +b.mw, +b.mwh, b.rte / 100, +b.deg); let a = 0, w = 0; net.forEach((q, k) => { a -= q * pr[k]; if (q < 0) w += -q * b.deg; }); arb += a; wear += w;
      const sh = E.shiftDay(pr, js.map(j => L[j]), +d.mw, +d.h); dr += sh.saved; const mk = cal.key[dd].slice(0, 7); mBat.set(mk, (mBat.get(mk) || 0) + a - w); mDr.set(mk, (mDr.get(mk) || 0) + sh.saved);
      const sp = Math.max(...pr) - Math.min(...pr); if (sp > bestSpread) { bestSpread = sp; bestDay = { dd, js, pr, net }; } }
    const ps = E.peakShave(L, cal, W, +b.mw, +b.mwh); return { arb, wear, dr, bestDay, mBat, mDr, ps }; });
  const dem = r.ps.totalMWmonths * 1000 * (+S.dem || 0);
  kpis($('flK'), [{ v: usd(r.arb - r.wear), l: 'battery price arbitrage, wholesale, after wear' }, { v: usd((r.arb - r.wear) * expo), l: `reaches your bill (${pct(expo)} on index)` }, { v: usd(dem), l: 'demand-charge savings if used for peaks instead' }, { v: usd(r.dr), l: 'demand response, wholesale' }, { v: usd(r.dr * expo), l: 'demand response on your bill' }]);
  $('flTxt').innerHTML = `<div class="note">Battery value uses perfect hindsight for each day, so real results will be lower. Arbitrage and peak shaving compete for the same battery. ${expo === 0 ? 'You buy everything at a fixed price, so none of the wholesale value reaches your bill unless your contract shares it.' : ''} ERCOT's 4CP transmission charges, which batteries often target, are not modelled yet.</div>`;
  const bd = r.bestDay; const x = bd.js.map(j => hourLab(W[j]));
  $('flDayT').textContent = `Battery on the widest-spread day, ${fmtMs(tm(W[bd.js[0]]), { dow: true, dateOnly: true, year: true })}`;
  const marks = []; bd.net.forEach((q, k) => { if (q > 1e-6) marks.push({ i: k, v: bd.pr[k], t: 'C', dy: 16, c: 'var(--c1)' }); if (q < -1e-6) marks.push({ i: k, v: bd.pr[k], t: 'D', dy: -8, c: 'var(--c3)' }); });
  chart($('flDay'), { x, xs: bd.js.map(j => String(cal.h[W[j]]).padStart(2, '0') + 'h'), cap: true, series: [{ y: bd.pr, c: 'var(--ink)', name: 'Real-time price' }], marks, extra: [k => bd.net[k] > 1e-6 ? 'Battery charging ' + fmt(bd.net[k], 2) + ' MW' : bd.net[k] < -1e-6 ? 'Battery discharging ' + fmt(-bd.net[k], 2) + ' MW' : 'Battery idle'], ylab: '$/MWh' });
  legend($('flDayLeg'), [{ kind: 'line', c: 'var(--ink)', name: 'Real-time price' }, { kind: 'x', name: 'C = charging hour, D = discharging hour' }]);
  const mk = [...r.mBat.keys()];
  chart($('flChart'), { x: mk.map(k => MON[+k.slice(5) - 1] + ' ' + k.slice(2, 4)), bars: [{ y: mk.map(k => r.mBat.get(k)), c: 'var(--c1)', name: 'Battery' }, { y: mk.map(k => r.mDr.get(k)), c: 'var(--c2f)', pat: 'hatch', name: 'Demand response' }], tf: usd, ylab: 'USD per month, wholesale' });
}

// ---------------- 9 carbon ----------------
function carbonLoc(L) { const co2 = MK.co2, avg = MK.egrid ? MK.egrid.kg : MK.co2annual; let t = 0; for (let j = 0; j < W.length; j++) { const c = co2 && co2[W[j]] != null ? co2[W[j]] : avg; t += L[j] * c; } return t / 1000; }
function renderCarbon() {
  const L = LW(), pp = S.ppa, mw = ppaMW(pp.share / 100), hb = pp.hub ? RTF[pp.hub] : null; const g = Float64Array.from(W, i => { let v = (MK.solar[i] || 0) * mw; if (hb && pp.neg && hb[i] < 0) v = 0; return v; });
  const hourly = !!MK.co2, kg = MK.egrid ? MK.egrid.kg : MK.co2annual; const tot = sum(L); const ppaMWh = sum(g); const owned = pp.rec ? ppaMWh : 0; const recs = Math.max(0, S.ren / 100 * tot - Math.min(owned, tot));
  const s = E.scope2(L, pp.rec ? g : null, recs, kg); const loc = hourly ? carbonLoc(L) : s.loc;
  let avoided, avoidNote; if (MK.egrid) { avoided = ppaMWh * MK.egrid.nb / 1000; avoidNote = 'PPA output × ERCOT non-baseload rate (eGRID), a rough stand-in for what solar displaces.'; }
  else { let t = 0; for (let j = 0; j < W.length; j++) { const c = MK.co2[W[j]]; t += g[j] * (c == null ? kg : c); } avoided = t / 1000; avoidNote = 'PPA output × the grid\'s average intensity in the same hours. Average, not marginal, so it likely understates what solar displaces.'; }
  const where = MK.has_prices ? `at ${esc(LOCS[pp.hub] || '')}` : `in ${esc(MK.name.replace(' (no wholesale market)', ''))} (a utility deal or green tariff here, since there is no spot market)`;
  const basisLoc = hourly ? `Your use × the grid's emission rate <b>each hour</b>, from the real generation mix (EIA-930) and EIA's 2023 CO2 rates per fuel (coal 2.31, gas 0.96, oil 2.46 lb/kWh).` : 'Your use × ERCOT average emission rate. Every company in Texas reports this way too.';
  const rows = [['Location-based Scope 2', fmt(loc) + ' t', basisLoc, hourly ? '<span class="badge b-mod">Hourly, EIA-930</span>' : '<span class="badge b-obs">eGRID2023</span>'],
    ['Market-based Scope 2', fmt(s.mkt) + ' t', `Subtracts ${fmt(Math.min(owned, tot))} MWh of PPA RECs${recs ? ` and ${fmt(recs)} MWh of bought RECs` : ''}. Uses the grid's average rate (${fmt(kg)} kg/MWh) as a stand-in for the residual mix.`, '<span class="badge b-asm">Residual mix proxy</span>'],
    ['Annual matching', pct(s.annual), 'Certificates you hold ÷ your annual use. The basis of most "100% renewable" claims.', '<span class="badge b-mod">Modelled</span>'],
    ['Hourly matching', pct(s.hourly), pp.rec ? 'Share of each hour\'s use covered by the PPA\'s solar output that same hour. Unbundled RECs do not count.' : 'Zero because the RECs stay with the seller.', '<span class="badge b-mod">Modelled</span>'],
    ['Avoided emissions (estimate)', fmt(avoided) + ' t', avoidNote + ' Not part of Scope 2.', '<span class="badge b-asm">Proxy</span>']];
  table($('coTab'), ['Measure', 'Value', 'What it means', 'Basis'], rows, { num: [1] });
  $('coSrc').innerHTML = `Last 12 months, ${fmt(tot)} MWh in ${esc(MK.name)}. ${MK.egrid ? `ERCOT (ERCT) total output rate ${fmt(kg, 1)} kg CO2e/MWh and non-baseload ${fmt(MK.egrid.nb, 1)} kg/MWh from <a href="https://www.epa.gov/egrid" target="_blank" rel="noopener">EPA eGRID2023</a>.` : `Hourly CO2 from <a href="https://www.eia.gov/electricity/gridmonitor/" target="_blank" rel="noopener">EIA-930</a> generation by fuel × <a href="https://www.eia.gov/tools/faqs/faq.php?id=74&t=11" target="_blank" rel="noopener">EIA CO2 per kWh (2023)</a>; CO2 only, combustion only.`} Solar: ${fmt(pp.share)}% of load ${where}, modelled at ${esc(MK.solarSite)}, RECs ${pp.rec ? 'to you' : 'kept by the seller'}.`;
  const lh = new Array(24).fill(0), gh = new Array(24).fill(0), ch = new Array(24).fill(0), cc = new Array(24).fill(0), c = new Array(24).fill(0);
  for (let j = 0; j < W.length; j++) { const i = W[j], h = cal.h[i]; lh[h] += L[j]; gh[h] += g[j]; c[h]++; if (MK.co2 && MK.co2[i] != null) { ch[h] += MK.co2[i]; cc[h]++; } }
  const x = [...Array(24).keys()].map(h => pad2(h) + ':00');
  const extra = MK.co2 ? [i => 'Grid: ' + fmt(ch[i] / cc[i]) + ' kg CO2/MWh'] : [];
  chart($('coHour'), { x, series: [{ y: lh.map((v, h) => v / c[h]), c: 'var(--c1)', name: 'Your use' }, { y: gh.map((v, h) => v / c[h]), c: 'var(--c2f)', dash: 'dash', name: 'PPA solar' }], extra, tf: v => fmt(v, 2) + ' MW', ymin: 0, ylab: 'MW, average hour' });
  const clean = MK.co2 ? ch.map((v, h) => [v / cc[h], h]).sort((a, b) => a[0] - b[0]) : null;
  legend($('coHourLeg'), [{ kind: 'line', c: 'var(--c1)', name: 'Your use (solid)' }, { kind: 'line', dash: 'dash', c: 'var(--c2f)', name: 'PPA solar (dashed)' }].concat(clean ? [{ kind: 'x', name: `Cleanest hours on average: ${clean.slice(0, 3).map(r => pad2(r[1]) + ':00').join(', ')} (${fmt(clean[0][0])} kg/MWh); dirtiest ${pad2(clean[23][1])}:00 (${fmt(clean[23][0])} kg/MWh)` }] : []));
  $('coCsv').onclick = () => csv('energyiq_scope2.csv', ['measure', 'value', 'basis'], [['location_based_t', loc.toFixed(1), hourly ? 'hourly EIA-930 x EIA fuel CO2 rates' : 'eGRID2023 ERCT'], ['market_based_t', s.mkt.toFixed(1), 'residual mix proxy = grid average'], ['annual_match', s.annual.toFixed(3), ''], ['hourly_match', s.hourly.toFixed(3), ''], ['avoided_t', avoided.toFixed(1), 'proxy']]);
}

// ---------------- 10 alerts ----------------
function evalAlerts() {
  return memo('alerts', () => {
    if (!MK.has_prices) { const days = S.exp ? Math.round((Date.parse(S.exp) - tm(lastRT)) / 864e5) : null;
      return [{ key: 'expiry', on: days != null && days <= S.al.exp, title: 'Contract or tariff review date', ev: days == null ? 'No date entered.' : `Your contract or tariff review is in ${days} days (${S.exp}).`, imp: '', unc: '', todo: 'Ask your utility about tariff options, green tariffs and any large-customer programs.' },
        { key: 'prices', on: false, off: true, title: 'Price alerts', ev: pxPending() ? `Not available yet: ${MK.name} prices need a free data key that has not been added.` : `Not available: ${MK.name} has no wholesale spot market, so there are no public hourly prices to watch.`, imp: '', unc: '', todo: '' }]; }
    const out = [], a = S.al, L = loadFull().L, z = RTF[S.zone], expo = S.area === 'noie' ? 0 : 1 - S.hedge / 100;
    const win = (i0, i1) => { let c = 0; for (let i = i0; i <= i1; i++) c += L[i] * (z[i] + (+S.add || 0)); return c; };
    const now = win(lastRT - 719, lastRT), ly = win(lastRT - 719 - 8760, lastRT - 8760); const chg = now / ly - 1;
    const bud = +S.bud > 0 ? +S.bud / 12 : null; const fx = fixedPrice().v; const mwh30 = sum(L.slice(lastRT - 719, lastRT + 1));
    const cost30 = expo * now + (1 - expo) * fx * mwh30;
    out.push({ key: 'spend', on: chg > a.spend / 100 || (bud && cost30 > bud * (1 + a.spend / 100)), title: 'Energy spend vs last year', ev: `Last 30 days at index prices: ${usd(now)} vs ${usd(ly)} for the same 30 days a year earlier (${chg >= 0 ? '+' : ''}${pct(chg)}).${bud ? ` Monthly budget ${usd(bud)}; estimated spend with your hedge ${usd(cost30)}.` : ''}`, imp: `You buy ${pct(expo)} at index, so about ${usd(expo * (now - ly))} of the change reaches your bill.`, unc: 'Uses modelled load unless you uploaded meter data; actual invoices include fees not modelled here.', todo: 'Check whether the increase is price or volume, and compare with your supplier invoice.' });
    const days = S.exp ? Math.round((Date.parse(S.exp) - tm(lastRT)) / 864e5) : null; const opt = runOpt(); const idx = opt.find(r => r.hedge === 0 && r.ppaShare === 0);
    out.push({ key: 'expiry', on: days != null && days <= a.exp, title: 'Contract expiry', ev: days == null ? 'No contract end date entered.' : `Your contract ends in ${days} days (${S.exp}).`, imp: idx ? `If it rolled to index pricing, a typical year would cost about ${usd(idx.mean)} and a bad year ${usd(idx.cvar)} (simulated).` : '', unc: 'Rollover terms vary by supplier; many default to higher month-to-month rates.', todo: 'Request fixed and index quotes now, then enter them in Load analysis to re-run the optimizer.' });
    const [w0, w1] = a.win.split('-').map(Number), nd = nextDay(); const inWin = nd.hours.map((h, k) => [h, nd.spike[k], nd.p50[k]]).filter(([h]) => h >= w0 && h < w1); const mx = Math.max(...inWin.map(r => r[1])); const m = F.metrics['spike@0.3'] || null;
    const avgOut = mean(nd.p50.filter((_, k) => !(nd.hours[k] >= w0 && nd.hours[k] < w1))), avgIn = mean(inWin.map(r => r[2]));
    out.push({ key: 'spike', on: mx * 100 >= a.spk, title: `Price spike risk in your flexible hours (${a.win.replace('-', ':00–')}:00)`, ev: `Tomorrow (${nd.day}) the highest spike chance in that window is ${pct(mx, 1)}; median forecast there $${fmt(avgIn, 0)} vs $${fmt(avgOut, 0)} outside it.`, imp: `Shifting ${S.dr.mw} MW for ${w1 - w0} hours would move about ${fmt(S.dr.mw * (w1 - w0), 1)} MWh; at median prices that is worth ${usd(S.dr.mw * (w1 - w0) * Math.max(0, avgIn - avgOut) * expo)} on your bill.`, unc: m ? `In testing, about ${pct(m.precision)} of spike warnings at a 30% chance were right, and they caught ${pct(m.recall)} of spikes.` : 'No trained spike model for this market yet: the chance shown is just how often prices topped $100 over the last year.', todo: 'Check ' + MK.name + ' conditions and the cleared day-ahead price after 1:30 pm before committing operations changes.' });
    if (+a.quote > 0) { const q = runOpt(+a.quote)[0], b = opt[0]; out.push({ key: 'ppa', on: q.ppaShare !== b.ppaShare || q.hedge !== b.hedge, title: 'New PPA quote vs your preferred portfolio', ev: `At a $${fmt(+a.quote, 2)} strike the best mix is "${stratLabel(q)}"; at your current assumption ($${fmt(+S.ppa.strike, 2)}) it is "${stratLabel(b)}".`, imp: `Average-year cost ${usd(q.mean)} vs ${usd(b.mean)}.`, unc: 'Based on replayed history, not a forward curve; solar capture prices have been falling.', todo: 'Ask the developer for a settlement-hub basis estimate and curtailment terms, then test them in the PPA analyzer.' }); }
    else out.push({ key: 'ppa', on: false, title: 'New PPA quote vs your preferred portfolio', ev: 'Enter a quoted strike above to test whether it changes the recommended mix.', imp: '', unc: '', todo: '' });
    out.push({ key: 'renew', on: false, off: true, title: 'Renewable forecast revisions', ev: 'Not available yet: operator wind and solar forecasts are not in the data pipeline. Planned.', imp: '', unc: '', todo: '' });
    return out;
  });
}
function renderAlerts() {
  window.__fill();
  const al = evalAlerts(); const HK = KEY + '-alerts'; let hist = []; try { hist = JSON.parse(localStorage.getItem(HK)) || []; } catch (e) { }
  const today = new Date().toISOString().slice(0, 10); al.filter(a => a.on).forEach(a => { if (!hist.some(h => h.key === a.key && h.day === today)) hist.unshift({ key: a.key, day: today, title: a.title, ev: a.ev }); }); hist = hist.slice(0, 50); try { localStorage.setItem(HK, JSON.stringify(hist)); } catch (e) { }
  $('alList').innerHTML = al.map(a => `<div class="alert ${a.on ? '' : a.off ? 'off' : 'info'}"><h4>${a.on ? '<span class="badge b-bad">Triggered</span>' : a.off ? '<span class="badge b-syn">Not available</span>' : '<span class="badge b-ok">Quiet</span>'} ${esc(a.title)}</h4><dl><dt>Evidence</dt><dd>${esc(a.ev)}</dd>${a.imp ? `<dt>Money</dt><dd>${esc(a.imp)}</dd>` : ''}${a.unc ? `<dt>Uncertainty</dt><dd>${esc(a.unc)}</dd>` : ''}${a.todo ? `<dt>Look into</dt><dd>${esc(a.todo)}</dd>` : ''}</dl></div>`).join('');
  table($('alHist'), ['Date', 'Alert', 'Evidence'], hist.map(h => [esc(h.day), esc(h.title), esc(h.ev)]));
  $('watch').innerHTML = Object.keys(LOCS).map(l => `<button type="button" class="pill" aria-pressed="${S.watch.includes(l)}" data-l="${l}">${esc(LOCS[l])}</button>`).join('');
  $('watch').onclick = e => { const b = e.target.closest('button[data-l]'); if (!b) return; const l = b.dataset.l; S.watch = S.watch.includes(l) ? S.watch.filter(x => x !== l) : [...S.watch, l]; save(); renderAlerts(); };
  table($('watchTab'), ['Location', 'Latest RT', 'DA 7-day', 'vs 4 wks before', 'Hrs < $0'], S.watch.map(l => { const p = P[l]; const d = daily(p.da, lastRT - 35 * 24 + 1, lastRT).map(r => r.v); const a7 = mean(d.slice(-7)), a28 = mean(d.slice(-35, -7)); let ng = 0; for (let i = lastRT - 167; i <= lastRT; i++) if (p.rt[i] != null && p.rt[i] < 0) ng++; return [esc(LOCS[l]), '$' + fmt(p.rt[lastRT], 1), '$' + fmt(a7, 1), (a7 >= a28 ? '▲ +' : '▼ −') + pct(Math.abs(a7 / a28 - 1)), fmt(ng)]; }), { num: [1, 2, 3, 4] });
}

// ---------------- 11 methodology ----------------
function renderMethod() {
  const rows = [['ERCOT day-ahead and real-time settlement point prices', 'ERCOT NP4-180-ER, NP6-785-ER, MIS reports, via gridstatus', 'Hourly, 9 hubs and load zones', 'Jan 2024 → today', 'Public ERCOT data', 'Daily (scheduled)'],
    ['ERCOT system load', 'ERCOT load archive and MIS', 'Hourly; 5-minute today', '2024 →', 'Public ERCOT data', 'Daily'], ['ERCOT 7-day load forecast', 'ERCOT MIS', 'Hourly by forecast zone', 'next 7 days', 'Public ERCOT data', 'Daily'], ['ERCOT fuel mix', 'ERCOT dashboard', '5-minute, today', 'today', 'Public ERCOT data', 'Daily'],
    ['Temperature forecasts as issued the day before', 'Open-Meteo Previous Runs API', 'Hourly, Houston, Dallas, San Antonio, Midland', '2024 →', 'CC BY 4.0, non-commercial free tier', 'Daily'], ['Temperature forecast, 7 days', 'Open-Meteo Forecast API', 'Hourly, 4 cities', 'next 7 days', 'CC BY 4.0', 'Daily'],
    ['Solar irradiance at a West Texas site', 'Open-Meteo Archive (ERA5)', 'Hourly at 30.89, −102.88', '2024 →', 'CC BY 4.0 (Copernicus)', 'Daily'], ['Grid emission factors', 'EPA eGRID2023 (ERCT)', 'Annual', '2023', 'US public domain', 'Manual'], ['Victoria research case', 'AEMO / BOM via Kaggle compilation', 'Daily', '2015–2020', 'See research case', 'Frozen'],
    ['CAISO, MISO, NYISO, ISO-NE, SPP, PJM day-ahead and real-time prices (hubs and zones)', 'Each operator\'s public reports via gridstatus (PJM needs a free Data Miner key)', 'Hourly (real-time averaged to the hour)', 'Jan 2024 → (backfilled over several runs)', 'Public market data', 'Daily'],
    ['Demand, demand forecast and generation by fuel, every balancing authority', 'EIA-930 Hourly Electric Grid Monitor', 'Hourly', '2024 →, about 1 day behind', 'US public domain', 'Daily'],
    ['CO2 per kWh by fuel (coal, gas, oil)', 'EIA FAQ 74 (2023 values)', 'Annual', '2023', 'US public domain', 'Manual'],
    ['Regional weather (2 cities per region) and solar-site sunshine', 'Open-Meteo Previous Runs, Forecast and ERA5 archive', 'Hourly', '2024 →', 'CC BY 4.0', 'Daily']];
  table($('mCat'), ['Dataset', 'Source', 'Resolution', 'Coverage', 'Licence', 'Refresh'], rows.map(r => r.map(esc)));
}

// ---------------- landing ----------------
const FEATS = [['exec', 'Executive dashboard', 'What changed, why, what is predicted, what to do, the money, and how reliable, on one page.'], ['live', 'Live markets', 'Day-ahead and real-time prices at nine Texas hubs and zones, load, fuel mix, weather and data freshness.'], ['why', 'Why prices moved', 'Each day\'s price split into weather, recent prices, load and calendar, with what the model could not explain.'], ['forecast', 'Price forecasts', 'Tomorrow hour by hour with an 80% range and spike chance, scored against simple rules on unseen data.'],
  ['load', 'Load analysis', 'Your sites or meter file: shape, peaks and how much of your use lands in expensive hours.'], ['optimizer', 'Procurement optimizer', 'Fixed, index, VPPA and RECs tested through 300 simulated years, with a bad-year view.'], ['ppa', 'PPA analyzer', 'Replay a solar VPPA on real prices: capture price, break-even strike, NPV and sensitivities.'], ['flex', 'Demand response & storage', 'What a battery or flexible load would have earned, and how much reaches your bill.'],
  ['carbon', 'Carbon-aware buying', 'Location-based, market-based, hourly and annual matching, and avoided emissions, kept apart.'], ['alerts', 'Alerts & watchlist', 'Spend, contract expiry, spike risk and PPA quotes, each with evidence and uncertainty.'], ['method', 'Methodology', 'Every dataset, model and limitation, in plain words.']];
function renderLanding() {
  $('featList').innerHTML = FEATS.map((f, k) => `<a class="feat" href="#${f[0]}"><div class="mono" style="color:var(--amberd);font-size:13px;margin-bottom:10px">${String(k + 1).padStart(2, '0')}</div><h3>${esc(f[1])}</h3><p>${esc(f[2])}</p></a>`).join('');
  const FF = FERCOT || (MK && MK.model ? F : null); if (!FF) { $('landStats').innerHTML = ''; return; }
  const m = FF.metrics, imp = 1 - m.gbm.mae / Math.min(m.base_d1.mae, m.base_profile.mae);
  $('landStats').innerHTML = `<div><b>${pct(imp)}</b><span>lower next-day price error than the best simple rule, on ${fmt(m.n_hours)} unseen Texas hours</span></div><div><b>${pct(m.interval.cqr_coverage)}</b><span>of real prices landed inside the 80% forecast range</span></div><div><b>${MKTS.length || 1}</b><span>US markets and regions, with prices back to January 2024 where a market exists</span></div><div><b>300</b><span>simulated years behind each procurement option</span></div>`;
  $('chipData').innerHTML = [`${MKTS.filter(m => m.has_prices).length} US power markets + ${MKTS.filter(m => !m.has_prices).length} non-market regions`, 'Forecasts tested on unseen data', 'Colour-blind-safe charts', 'Your data stays in your browser'].map(c => `<span class="chip">${esc(c)}</span>`).join('');
}

// ---------------- routing ----------------
const VIEWS = { exec: renderExec, live: renderLive, why: renderWhy, forecast: renderForecast, load: renderLoad, optimizer: renderOptimizer, ppa: renderPPA, flex: renderFlex, carbon: renderCarbon, alerts: renderAlerts, method: renderMethod };
const ALIAS = { company: 'load', advisor: 'optimizer', risk: 'optimizer', whatif: 'optimizer', market: 'live', history: 'forecast' };
function view() { let h = location.hash.slice(1) || 'home'; h = ALIAS[h] || h; return VIEWS[h] ? h : 'home'; }
function render() {
  const v = view(); const land = v === 'home'; document.body.classList.toggle('landing', land); globeOn(land);
  if (land) { const h = location.hash.slice(1); if (h && h !== 'home') document.getElementById(h)?.scrollIntoView(); return; }
  document.querySelectorAll('section.v').forEach(s => { s.hidden = s.id !== 'v-' + v; });
  document.querySelectorAll('.side a.nv').forEach(a => a.setAttribute('aria-current', a.getAttribute('href') === '#' + v ? 'page' : 'false'));
  if (innerWidth <= 900) document.querySelector('.side a.nv[aria-current=page]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  document.title = 'EnergyIQ · ' + (FEATS.find(f => f[0] === v)?.[1] || '');
  if (!MK) return;
  const sec = $('v-' + sec0(v)); sec.querySelectorAll('.nomsg').forEach(x => x.remove()); const blocked = !MK.has_prices && NEEDS_PRICES.includes(v); sec.classList.toggle('nomkt', blocked);
  if (blocked) { const d = document.createElement('div'); d.className = 'nomsg panel'; d.innerHTML = noMarketMsg(v); sec.querySelector('.ptop').after(d); return; }
  try { (!MK.has_prices && v === 'exec' ? renderExecNoMkt : VIEWS[v])(); } catch (e) { console.error(e); const s = $('v-' + v); const p = document.createElement('div'); p.className = 'note'; p.textContent = 'Something went wrong drawing this section: ' + e.message; s.prepend(p); }
}
const sec0 = v => v;
const pxPending = () => !!(MK && MK.meta && MK.meta.manifest && MK.meta.manifest.blocked);
const PENDING_MSG = n => `${esc(n)} runs a wholesale market, but its prices need a free data key from the operator that has not been added yet. Demand, fuel mix and hourly carbon below come from the EIA in the meantime.`;
const NEEDS_PRICES = ['why', 'forecast', 'optimizer', 'ppa', 'flex'];
function noMarketMsg(v) {
  if (pxPending()) return `<h3>${esc(MK.name)} prices are not loaded yet</h3><p>${PENDING_MSG(MK.name)}</p><p>What works now: <a href="#load">load analysis</a>, <a href="#carbon">hourly carbon</a> and <a href="#live">demand and fuel mix</a>.</p>`;
  const region = esc(MK.name.replace(' (no wholesale market)', ''));
  const what = { why: 'explain hourly price moves', forecast: 'forecast hourly prices', optimizer: 'compare fixed and market-priced supply', ppa: 'replay a PPA against local hub prices', flex: 'value batteries and demand response against hourly prices' }[v];
  return `<h3>No wholesale spot market in ${region}</h3><p>Here, utilities such as ${esc(Object.values(MK.bas || {}).slice(0, 3).join(', '))} own generation and sell power at regulated rates, so there are no public hourly prices to ${what} with. Large buyers usually work with their utility's tariffs, green tariffs or special contracts, or sign a virtual PPA in a nearby market.</p><p>What still works here: <a href="#load">load analysis</a>, <a href="#carbon">hourly carbon</a> from the real generation mix, and <a href="#live">demand and fuel mix</a>. To study a virtual PPA, switch the market selector to a nearby market such as ${{ SOUTHEAST: 'PJM, MISO or ERCOT', NORTHWEST: 'California (CAISO)', SOUTHWEST: 'California (CAISO) or SPP' }[MK.id] || 'a neighbouring ISO'}.</p>`;
}
function renderExecNoMkt() {
  const L = LW(), lg = MK.load_gw, co2 = MK.co2; const d = daily(lg, lastRT - 34 * 24, lastRT); const l7 = mean(d.slice(-7).map(x => x.v).filter(v => v != null)), l28 = mean(d.slice(-35, -7).map(x => x.v).filter(v => v != null));
  const c7 = co2 ? mean(Array.from({ length: 168 }, (_, k) => co2[lastRT - k]).filter(v => v != null)) : null;
  $('exSrc').innerHTML = `Region: <b>${esc(MK.name)}</b> · demand to ${esc(fmtMs(tm(lastRT)))} · ${isSample() ? '<span class="badge b-syn">Sample company</span>' : '<span class="badge b-asm">Your inputs</span>'}`;
  const qa = [['What changed', `Grid demand averaged <b>${fmt(l7, 1)} GW</b> over the last 7 days, ${l7 >= l28 ? 'up' : 'down'} ${pct(Math.abs(l7 / l28 - 1))} on the 4 weeks before.`, 'obs'],
    ['Prices', pxPending() ? PENDING_MSG(MK.name) : `There is no wholesale spot market here, so no hourly price to report. Your bill follows your utility's regulated tariff.`, 'obs'],
    ['Carbon', co2 ? `The grid averaged <b>${fmt(c7)} kg CO2/MWh</b> over the last week (from the real hourly fuel mix). Your use over 12 months: about <b>${fmt(carbonLoc(L))} t CO2</b>.` : 'No hourly fuel-mix data.', 'mod'],
    ['What to do', `Compare your utility's tariff and green-tariff options, and look at <a href="#carbon">which hours are cleanest</a> if you can shift load.`, 'mod', 'act']];
  $('exAns').innerHTML = qa.map(q => `<div class="q ${q[3] || ''}"><div class="k">${q[0]} <span class="badge b-${q[2]}">${{ obs: 'Observed', mod: 'Modelled' }[q[2]]}</span></div><div class="a">${q[1]}</div></div>`).join('');
  document.querySelector('#v-exec .panel h3').innerHTML = 'Daily average grid demand, last 60 days <span class="badge b-obs">Observed</span>';
  const dd = daily(lg, lastRT - 59 * 24, lastRT); chart($('exChart'), { x: dd.map(r => dayLab(r.key)), series: [{ y: dd.map(r => r.v), c: 'var(--c1)', name: 'Demand' }], tf: v => fmt(v, Math.abs(v) >= 10 ? 0 : 1) + ' GW', ylab: 'GW, daily average' });
  legend($('exLeg'), [{ kind: 'line', c: 'var(--c1)', name: 'Demand (EIA-930)' }]);
  $('exCsv').onclick = () => csv(`${MK.id.toLowerCase()}_demand_daily.csv`, ['date_local', 'demand_gw'], dd.map(r => [r.key, r.v?.toFixed(2)]));
}
let lastView = null;
window.addEventListener('hashchange', () => { const v = view(); render(); if (v !== lastView && v !== 'home') { window.scrollTo(0, 0); $('main').focus?.(); } lastView = v; });

// ---------------- globe ----------------
let G = null, gOn = false;
function globeOn(v) { gOn = v; if (v && !G) initGlobe(); if (v && G && !G.run) { G.run = true; requestAnimationFrame(G.tick); } }
function initGlobe() {
  if (!window.THREE) { window.addEventListener('load', () => { if (gOn && !G && window.THREE) initGlobe(); }, { once: true }); return; }
  const T = window.THREE, cv = $('globe'); let r; try { r = new T.WebGLRenderer({ canvas: cv, antialias: true, alpha: true }); } catch (e) { return; }
  r.setPixelRatio(Math.min(2, devicePixelRatio)); const sc = new T.Scene(), cam = new T.PerspectiveCamera(32, 1, .1, 100); cam.position.z = 5.2;
  const ld = new T.TextureLoader(); const vs = 'varying vec2 vUv;varying vec3 vN;void main(){vUv=uv;vN=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}';
  const mat = new T.ShaderMaterial({ uniforms: { dayT: { value: ld.load('img/earth_day.jpg') }, nightT: { value: ld.load('img/earth_lights.jpg') } }, vertexShader: vs,
    fragmentShader: 'uniform sampler2D dayT,nightT;varying vec2 vUv;varying vec3 vN;void main(){vec3 d=texture2D(dayT,vUv).rgb;vec3 n=texture2D(nightT,vUv).rgb;float rim=pow(1.0-max(dot(vN,vec3(0.,0.,1.)),0.),2.5);vec3 c=d*vec3(.07,.11,.17)+pow(n,vec3(1.3))*vec3(1.6,.95,.45)*1.5+rim*vec3(.15,.4,.75)*.7;gl_FragColor=vec4(c,1.);}' });
  const grp = new T.Group(); const earth = new T.Mesh(new T.SphereGeometry(1, 96, 96), mat); grp.add(earth);
  const atm = new T.Mesh(new T.SphereGeometry(1.14, 64, 64), new T.ShaderMaterial({ vertexShader: vs, fragmentShader: 'varying vec3 vN;void main(){float i=pow(max(.72-dot(vN,vec3(0.,0.,1.)),0.),3.);gl_FragColor=vec4(.35,.65,1.,1.)*i;}', side: T.BackSide, blending: T.AdditiveBlending, transparent: true })); grp.add(atm);
  grp.rotation.x = .5; earth.rotation.y = 1.25; sc.add(grp); // North America (Texas) facing the viewer
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function size() { const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return; r.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); if (w > 760) { grp.position.set(w / h * .95, -.05, 0); grp.scale.setScalar(1.25); } else { grp.position.set(0, -1.55, 0); grp.scale.setScalar(1.15); } r.render(sc, cam); }
  new ResizeObserver(size).observe(cv);
  G = { run: false, tick: () => { if (!gOn) { G.run = false; return; } if (!still) earth.rotation.y += .0009; r.render(sc, cam); if (still) { G.run = false; return; } requestAnimationFrame(G.tick); } }; size(); G.run = true; requestAnimationFrame(G.tick);
}

// ---------------- PWA ----------------
let bip = null;
if ('serviceWorker' in navigator && location.protocol === 'https:' && !location.hostname.endsWith('claude.ai') && !location.hostname.includes('claudeusercontent')) navigator.serviceWorker.register('sw.js').catch(() => { });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); bip = e; const b = $('install'); b.style.display = 'inline-flex'; b.onclick = async () => { bip.prompt(); await bip.userChoice.catch(() => { }); b.style.display = 'none'; }; });

bindInputs(); renderLanding(); render();
boot().catch(e => { console.error(e); $('loading').textContent = 'Could not load the market data files (' + e.message + '). Check your connection and reload.'; });
})();

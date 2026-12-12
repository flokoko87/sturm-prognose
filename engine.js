// Dixon-Coles fit + Monte-Carlo-Simulation österr. Bundesliga 2026/27
const E = {};
E.fit = function (matches, teams, refDate, o = {}) {
  const xi = o.xi ?? 0.007, lam = o.lam ?? 15, n = teams.length, idx = {};
  teams.forEach((t, i) => (idx[t] = i));
  const ref = Date.parse(refDate);
  const ms = matches.filter(m => Date.parse(m.date) < ref && idx[m.home] !== undefined && idx[m.away] !== undefined)
    .map(m => ({ h: idx[m.home], a: idx[m.away], x: m.hg, y: m.ag, w: Math.exp(-xi * (ref - Date.parse(m.date)) / 864e5) }));
  let att = new Float64Array(n), def = new Float64Array(n), mu = 0.25, home = 0.25;
  // Newton-artige Koordinatenschritte (Poisson-Teil), Ridge-Prior auf att/def
  for (let it = 0; it < 300; it++) {
    const gA = new Float64Array(n), hA = new Float64Array(n), gD = new Float64Array(n), hD = new Float64Array(n);
    let gm = 0, hm = 0, gh = 0, hh = 0;
    for (const m of ms) {
      const l1 = Math.exp(mu + home + att[m.h] - def[m.a]), l2 = Math.exp(mu + att[m.a] - def[m.h]);
      const r1 = m.w * (m.x - l1), r2 = m.w * (m.y - l2);
      gA[m.h] += r1; hA[m.h] += m.w * l1; gA[m.a] += r2; hA[m.a] += m.w * l2;
      gD[m.a] -= r1; hD[m.a] += m.w * l1; gD[m.h] -= r2; hD[m.h] += m.w * l2;
      gm += r1 + r2; hm += m.w * (l1 + l2); gh += r1; hh += m.w * l1;
    }
    for (let i = 0; i < n; i++) {
      att[i] += 0.7 * (gA[i] - lam * att[i]) / (hA[i] + lam);
      def[i] += 0.7 * (gD[i] - lam * def[i]) / (hD[i] + lam);
    }
    mu += 0.7 * gm / hm; home += 0.7 * gh / hh;
    const ma = att.reduce((s, v) => s + v, 0) / n, md = def.reduce((s, v) => s + v, 0) / n;
    for (let i = 0; i < n; i++) { att[i] -= ma; def[i] -= md; }
    mu += ma - md;
  }
  // rho per Gitter
  let best = -1e18, rho = 0;
  for (let r = -0.2; r <= 0.1001; r += 0.01) {
    let ll = 0;
    for (const m of ms) {
      if (m.x > 1 || m.y > 1) continue;
      const l1 = Math.exp(mu + home + att[m.h] - def[m.a]), l2 = Math.exp(mu + att[m.a] - def[m.h]);
      ll += m.w * Math.log(Math.max(1e-9, E.tau(m.x, m.y, l1, l2, r)));
    }
    if (ll > best) { best = ll; rho = r; }
  }
  return { teams, att: [...att], def: [...def], mu, home, rho, n: ms.length };
};
E.tau = (x, y, l1, l2, r) => x === 0 && y === 0 ? 1 - l1 * l2 * r : x === 0 && y === 1 ? 1 + l1 * r : x === 1 && y === 0 ? 1 + l2 * r : x === 1 && y === 1 ? 1 - r : 1;
const MAXG = 10;
function pois(l) { const p = [Math.exp(-l)]; for (let k = 1; k <= MAXG; k++) p[k] = p[k - 1] * l / k; return p; }
E.lambdas = (P, h, a, neutral) => [Math.exp(P.mu + (neutral ? 0 : P.home) + P.att[h] - P.def[a]), Math.exp(P.mu + P.att[a] - P.def[h])];
E.scoreCdf = function (l1, l2, rho) {
  const p1 = pois(l1), p2 = pois(l2), c = new Float64Array((MAXG + 1) ** 2); let s = 0, k = 0;
  for (let x = 0; x <= MAXG; x++) for (let y = 0; y <= MAXG; y++) { s += p1[x] * p2[y] * E.tau(x, y, l1, l2, rho); c[k++] = s; }
  for (let i = 0; i < c.length; i++) c[i] /= s;
  return c;
};
E.probs = function (P, h, a) {
  const [l1, l2] = E.lambdas(P, h, a), c = E.scoreCdf(l1, l2, P.rho); let H = 0, D = 0, A = 0, prev = 0, k = 0;
  for (let x = 0; x <= MAXG; x++) for (let y = 0; y <= MAXG; y++) { const p = c[k] - prev; prev = c[k++]; if (x > y) H += p; else if (x === y) D += p; else A += p; }
  return { H, D, A, l1, l2 };
};
function draw(c, u) { let lo = 0, hi = c.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (c[m] < u) lo = m + 1; else hi = m; } return [Math.floor(lo / (MAXG + 1)), lo % (MAXG + 1)]; }
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function gauss(r) { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
function poisDraw(l, r) { const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; }
// Phasen bestimmen: erstes Aufeinandertreffen einer (Heim,Gast)-Paarung = Grunddurchgang, zweites = Finaldurchgang
E.split = function (played, n) {
  const seen = new Set(), reg = [], fin = [];
  for (const m of played.slice().sort((p, q) => (p.d || '').localeCompare(q.d || ''))) {
    const k = m.h * 64 + m.a; if (seen.has(k)) fin.push(m); else { seen.add(k); reg.push(m); }
  }
  const regKeys = new Set(reg.map(m => m.h * 64 + m.a)), remReg = [];
  for (let h = 0; h < n; h++) for (let a = 0; a < n; a++) if (h !== a && !regKeys.has(h * 64 + a)) remReg.push({ h, a });
  let groups = null, remFin = [];
  if (!remReg.length) {
    const st = new Int32Array(n * 3); for (const m of reg) addRes(st, m.h, m.a, m.x, m.y);
    const o = rank([...Array(n).keys()], st, null); groups = [o.slice(0, 6), o.slice(6)];
    const finKeys = new Set(fin.map(m => m.h * 64 + m.a));
    for (const g of groups) for (const h of g) for (const a of g) if (h !== a && !finKeys.has(h * 64 + a)) remFin.push({ h, a });
  }
  return { reg, fin, remReg, remFin, groups };
};
// played: [{h,a,x,y,d}] (Indizes). Optionen: n, seed, fixed {"r:h-a"|"f:h-a": [x,y]}
E.simulate = function (P, played, o = {}) {
  const n = P.teams.length, N = o.n ?? 10000, r = rng(o.seed ?? 12345), sd = o.sd ?? 0.07;
  const S = E.split(played, n);
  const res = { n: N, pos: Array.from({ length: n }, () => new Float64Array(n)), pts: Array.from({ length: n }, () => new Int32Array(140)),
    meister: new Float64Array(n), top6: new Float64Array(n), euro: new Float64Array(n), playoff: new Float64Array(n), abstieg: new Float64Array(n), ptsSum: new Float64Array(n) };
  const base = new Int32Array(n * 3);
  for (const m of S.reg) addRes(base, m.h, m.a, m.x, m.y);
  for (const m of S.fin) addRes(base, m.h, m.a, m.x, m.y);
  const fixed = o.fixed || {};
  const K = o.k ?? 100, draws = [];
  for (let k = 0; k < K; k++) {
    const att = new Float64Array(n), def = new Float64Array(n);
    for (let i = 0; i < n; i++) { att[i] = P.att[i] + sd * gauss(r); def[i] = P.def[i] + sd * gauss(r); }
    draws.push({ Q: { ...P, att, def }, cache: new Map() });
  }
  const st = new Int32Array(n * 3);
  let Q, cache, ph;
  const finDone = new Set(S.fin.map(m => m.h * 64 + m.a));
  for (let s = 0; s < N; s++) {
    ({ Q, cache } = draws[s % K]); st.set(base);
    const play = (h, a) => {
      const f = fixed[ph + h + '-' + a]; if (f) { addRes(st, h, a, f[0], f[1]); return; }
      const key = h * 64 + a; let c = cache.get(key);
      if (!c) { const [l1, l2] = E.lambdas(Q, h, a); c = E.scoreCdf(l1, l2, P.rho); cache.set(key, c); }
      const [x, y] = draw(c, r()); addRes(st, h, a, x, y);
    };
    ph = 'r:'; for (const m of S.remReg) play(m.h, m.a);
    ph = 'f:';
    let top, bot;
    if (S.groups) { [top, bot] = S.groups; for (const m of S.remFin) play(m.h, m.a); }
    else {
      const order = rank([...Array(n).keys()], st, r); top = order.slice(0, 6); bot = order.slice(6);
      for (const g of [top, bot]) for (const h of g) for (const a of g) if (h !== a && !finDone.has(h * 64 + a)) play(h, a);
    }
    const T = rank(top, st, r), B = rank(bot, st, r), fin = T.concat(B);
    fin.forEach((t, p) => { res.pos[t][p]++; });
    for (let i = 0; i < n; i++) { const p = st[i * 3]; res.pts[i][Math.min(139, p)]++; res.ptsSum[i] += p; }
    res.meister[T[0]]++; T.forEach(t => res.top6[t]++); res.abstieg[B[5]]++;
    res.euro[T[0]]++; res.euro[T[1]]++;
    [B[0], T[3], T[2]].forEach(t => res.playoff[t]++);
    const sf = ko1(Q, B[0], T[3], r), fw = ko2(Q, T[2], sf, r); res.euro[fw]++;
  }
  return res;
};
function addRes(st, h, a, x, y) { st[h * 3 + 1] += x - y; st[h * 3 + 2] += x; st[a * 3 + 1] += y - x; st[a * 3 + 2] += y; if (x > y) st[h * 3] += 3; else if (x < y) st[a * 3] += 3; else { st[h * 3]++; st[a * 3]++; } }
function rank(ids, st, r) { const tb = new Map(ids.map(i => [i, r ? r() : -i])); return ids.slice().sort((p, q) => st[q * 3] - st[p * 3] || st[q * 3 + 1] - st[p * 3 + 1] || st[q * 3 + 2] - st[p * 3 + 2] || tb.get(q) - tb.get(p)); }
function goals(Q, h, a, r, neutral, f = 1) { const [l1, l2] = E.lambdas(Q, h, a, neutral); return [poisDraw(l1 * f, r), poisDraw(l2 * f, r)]; }
function ko1(Q, h, a, r) { let [x, y] = goals(Q, h, a, r); if (x === y) { const [p, q] = goals(Q, h, a, r, false, 1 / 3); x += p; y += q; if (x === y) return r() < 0.5 ? h : a; } return x > y ? h : a; }
function ko2(Q, t, u, r) { const [a1, b1] = goals(Q, t, u, r); let [b2, a2] = goals(Q, u, t, r); let A = a1 + a2, B = b1 + b2; if (A === B) { const [p, q] = goals(Q, u, t, r, false, 1 / 3); B += p; A += q; if (A === B) return r() < 0.5 ? t : u; } return A > B ? t : u; }
if (typeof module !== 'undefined') module.exports = E; else window.E = E;

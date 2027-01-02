// Aktualisiert data.json: Ergebnisse sammeln, Stärken schätzen, Verlauf berechnen.
// Aufruf: node scripts/update.mjs [--offline]
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const E = require('./engine.js');
const ROOT = new URL('.', import.meta.url).pathname;
const rd = p => fs.readFileSync(ROOT + p, 'utf8');
const offline = process.argv.includes('--offline');
const SEASON = '2026/27', SEASON_FD = '2026/2027', START = '2026-07-31';

const TEAMS = ['Austria Lustenau', 'Austria Wien', 'FC Salzburg', 'Grazer AK', 'LASK Linz', 'Rapid Wien', 'SCR Altach', 'SV Ried', 'Sturm Graz', 'TSV Hartberg', 'WSG Tirol', 'Wolfsberger AC'];
// Namensvarianten verschiedener Quellen -> einheitlicher Name
const ALIAS = {
  'austria lustenau': 0, 'a. lustenau': 0, 'lustenau': 0, 'sc austria lustenau': 0,
  'austria wien': 1, 'austria vienna': 1, 'fk austria wien': 1, 'a. wien': 1,
  'fc salzburg': 2, 'salzburg': 2, 'rb salzburg': 2, 'red bull salzburg': 2, 'fc red bull salzburg': 2,
  'grazer ak': 3, 'gak': 3, 'grazer ak 1902': 3,
  'lask linz': 4, 'lask': 4,
  'rapid wien': 5, 'rapid vienna': 5, 'sk rapid': 5, 'sk rapid wien': 5, 'rapid': 5,
  'scr altach': 6, 'altach': 6, 'rheindorf altach': 6, 'sc rheindorf altach': 6,
  'sv ried': 7, 'ried': 7, 'sv josko ried': 7, 'josko ried': 7, 'sv oberbank ried': 7, 'sv guntamatic ried': 7,
  'sturm graz': 8, 'sk sturm graz': 8, 'sturm': 8,
  'tsv hartberg': 9, 'hartberg': 9,
  'wsg tirol': 10, 'tirol': 10, 'wsg wattens': 10, 'wsg swarovski tirol': 10,
  'wolfsberger ac': 11, 'sk sturm': 8, 'sk austria lustenau': 0, 'linz ask': 4,  'wolfsberger': 11, 'wolfsberg': 11, 'wac': 11, 'rz pellets wac': 11,
};
const unknown = new Set();
const canon = s => { const i = ALIAS[String(s).trim().toLowerCase()]; if (i === undefined) { unknown.add(s); return null; } return TEAMS[i]; };

// 1) Quellen einlesen
const manual = rd('results-2026-27.csv').trim().split(/\r?\n/).slice(1).filter(l => l.trim() && !l.startsWith('#')).map(l => {
  const [d, h, a, x, y] = l.split(/[;,]/).map(s => s.trim());
  return { d, h: canon(h), a: canon(a), x: +x, y: +y, src: 'manuell' };
}).filter(m => m.h && m.a && Number.isFinite(m.x) && Number.isFinite(m.y));

async function get(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'sturm-prognose/1.0' } });
  if (!r.ok) throw new Error(url + ' -> HTTP ' + r.status);
  return r.text();
}
let fdText = null;
async function footballData() {
  const t = await get('https://www.football-data.co.uk/new/AUT.csv'); fdText = t;
  const [head, ...rows] = t.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const H = head.split(',').map(s => s.trim()), c = k => H.indexOf(k);
  const iS = c('Season'), iD = c('Date'), iH = c('Home'), iA = c('Away'), iHG = c('HG'), iAG = c('AG');
  if ([iS, iD, iH, iA, iHG, iAG].includes(-1)) throw new Error('football-data: unerwartete Spalten ' + head);
  return rows.map(l => l.split(',')).filter(f => f[iS] === SEASON_FD && f[iHG] !== '').map(f => {
    const [dd, mm, yy] = f[iD].split('/'); const y4 = yy.length === 2 ? '20' + yy : yy;
    return { d: `${y4}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`, h: canon(f[iH]), a: canon(f[iA]), x: +f[iHG], y: +f[iAG], src: 'football-data' };
  }).filter(m => m.h && m.a);
}
async function openfootball() {
  const t = await get('https://raw.githubusercontent.com/openfootball/austria/master/2026-27/1-bundesliga.txt');
  const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  let date = null, year = 2026; const out = [];
  for (const l of t.split('\n')) {
    let m = l.match(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\w{3}) (\d+)(?: (\d{4}))?/);
    if (m) { if (m[4]) year = +m[4]; date = `${year}-${String(MON[m[2]]).padStart(2, '0')}-${m[3].padStart(2, '0')}`; continue; }
    m = l.match(/^\s+(?:\d\d:\d\d)?\s+(.+?)\s{2,}(\d+)-(\d+)(?: \(.*?\))?\s+(.+?)\s*$/);
    if (m && date) { const h = canon(m[1]), a = canon(m[4]); if (h && a) out.push({ d: date, h, a, x: +m[2], y: +m[3], src: 'openfootball' }); }
  }
  return out;
}
// ESPN-Scoreboard: schnellste Quelle (meist wenige Minuten nach Abpfiff), Tag für Tag der letzten 21 Tage
async function espn() {
  const out = [], days = 21, now = Date.now();
  for (let k = 0; k <= days; k++) {
    const d = new Date(now - k * 864e5), ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
    let j; try { j = JSON.parse(await get(`https://site.api.espn.com/apis/site/v2/sports/soccer/aut.1/scoreboard?dates=${ymd}`)); } catch (e) { if (k === 0) throw e; continue; }
    for (const ev of j.events || []) {
      const c = ev.competitions?.[0]; if (!c?.status?.type?.completed) continue;
      const home = c.competitors.find(t => t.homeAway === 'home'), away = c.competitors.find(t => t.homeAway === 'away');
      if (!home || !away) continue;
      const h = canon(home.team.displayName), a = canon(away.team.displayName); if (!h || !a) continue;
      const local = new Date(c.date || ev.date).toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' });
      out.push({ d: local, h, a, x: +home.score, y: +away.score, src: 'espn' });
    }
  }
  const seen = new Set(); return out.filter(m => { const k = m.d + m.h + m.a; if (seen.has(k)) return false; seen.add(k); return true; });
}
// Anstoßzeiten kommender Spiele (ESPN, nächste 35 Tage)
async function espnUpcoming() {
  const out = [];
  for (let k = 0; k <= 35; k++) {
    const ymd = new Date(Date.now() + k * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
    let j; try { j = JSON.parse(await get(`https://site.api.espn.com/apis/site/v2/sports/soccer/aut.1/scoreboard?dates=${ymd}`)); } catch (e) { if (k === 0) throw e; continue; }
    for (const ev of j.events || []) {
      const c = ev.competitions?.[0]; if (!c || c.status?.type?.completed) continue;
      const home = c.competitors.find(t => t.homeAway === 'home'), away = c.competitors.find(t => t.homeAway === 'away');
      if (!home || !away) continue;
      const h = canon(home.team.displayName), a = canon(away.team.displayName); if (!h || !a) continue;
      out.push({ h, a, t: c.date || ev.date, tbd: !!c.status?.type?.detail?.match?.(/TBD/i) });
    }
  }
  return out;
}
let upcoming = [];
const sources = [manual], log = [`manuell: ${manual.length} Spiele`];
if (!offline) { try { upcoming = await espnUpcoming(); log.push(`Anstoßzeiten: ${upcoming.length} kommende Spiele`); } catch (e) { log.push('Anstoßzeiten: FEHLER ' + e.message); } }
if (!offline) for (const [name, fn] of [['espn', espn], ['football-data', footballData], ['openfootball', openfootball]]) {
  try { const r = await fn(); sources.push(r); log.push(`${name}: ${r.length} Spiele`); } catch (e) { log.push(`${name}: FEHLER ${e.message}`); }
}

// 2) Zusammenführen: gleiche Paarung innerhalb von 4 Tagen = dasselbe Spiel; manuell hat Vorrang
const merged = [], conflicts = [];
const DAY = 864e5, near = (p, q) => Math.abs(Date.parse(p) - Date.parse(q)) <= 4 * DAY;
for (const src of sources) for (const m of src) {
  if (m.d < START) continue;
  const ex = merged.find(o => o.h === m.h && o.a === m.a && near(o.d, m.d));
  if (!ex) merged.push(m);
  else if (ex.x !== m.x || ex.y !== m.y) conflicts.push(`${m.d} ${m.h}–${m.a}: ${ex.src} ${ex.x}:${ex.y} vs ${m.src} ${m.x}:${m.y}`);
}
merged.sort((p, q) => p.d.localeCompare(q.d));
// Plausibilität: jede Paarung höchstens zweimal, kein Team gegen sich selbst
const cnt = {}; for (const m of merged) { if (m.h === m.a) throw new Error('Heim = Gast: ' + JSON.stringify(m)); const k = m.h + '|' + m.a; cnt[k] = (cnt[k] || 0) + 1; if (cnt[k] > 2) throw new Error('Paarung mehr als zweimal: ' + k); }
log.push(`zusammengeführt: ${merged.length} Spiele`);
if (unknown.size) log.push('Unbekannte Teamnamen (ignoriert): ' + [...unknown].join(', '));
if (conflicts.length) log.push('Abweichungen zwischen Quellen (manuell/erste Quelle gilt):\n  ' + conflicts.join('\n  '));

// 3) Runden zuordnen (Grunddurchgang laut Spielplan, Finaldurchgang nach Wochenenden)
const I = Object.fromEntries(TEAMS.map((t, i) => [t, i]));
const fixtures = JSON.parse(rd('fixtures-2026-27.json'));
const S = E.split(merged.map(m => ({ h: I[m.h], a: I[m.a], x: m.x, y: m.y, d: m.d, m })), TEAMS.length);
for (const g of S.reg) { const f = fixtures.find(f => f.h === g.m.h && f.a === g.m.a); g.m.r = f ? f.r : null; g.m.ph = 'r'; }
const finDates = [...new Set(S.fin.map(g => g.m.d))].sort(); let fr = 22, last = null;
for (const d of finDates) { if (!last || Date.parse(d) - Date.parse(last) > 2 * DAY) fr++; last = d; for (const g of S.fin) if (g.m.d === d) { g.m.r = fr; g.m.ph = 'f'; } }

// 4) Stärken + Verlauf
// Modell (Backtest 2013–2026): Halbwertszeit ~1 Jahr, 5 Saisonen Historie, Aufsteiger starten leicht unter Ligaschnitt
const MODEL = { xi: 0.002, lam: 10, window: 1850, promo: 0.15 };
const hist = JSON.parse(rd('history.json'));
const prevSeasonTeams = new Set(hist.filter(m => m.s === '2025-26').flatMap(m => [m.h, m.a]));
const all = hist.concat(merged).map(m => ({ date: m.d, home: m.h, away: m.a, hg: m.x, ag: m.y }));
const today = new Date().toISOString().slice(0, 10);
const fitAt = d => ({ ...E.fit(all, TEAMS, d, { ...MODEL, prevTeams: prevSeasonTeams }), teams: TEAMS });
const P = fitAt(today);
const rounds = [...new Set(merged.map(m => m.r).filter(Boolean))].sort((p, q) => p - q);
const cuts = [{ label: 'Start', date: START, incl: () => false }];
for (const r of rounds) {
  const ds = merged.filter(m => m.r === r).map(m => m.d).sort(); let d = ds[0];
  for (const x of ds) { if (Date.parse(x) - Date.parse(d) > 5 * DAY) break; d = x; }
  cuts.push({ label: 'R' + r, date: d });
}
const complete = r => merged.filter(m => m.r === r).length >= 6;
if (rounds.length && !complete(rounds.at(-1))) cuts.at(-1).label = 'Jetzt';
const verlauf = [];
for (const c of cuts) {
  const ref = new Date(Date.parse(c.date) + DAY).toISOString().slice(0, 10);
  const pl = merged.filter(m => m.d < ref && c.label !== 'Start');
  const Pc = fitAt(c.label === 'Start' ? START : ref);
  const R = E.simulate(Pc, pl.map(m => ({ h: I[m.h], a: I[m.a], x: m.x, y: m.y, d: m.d })), { n: 10000, seed: 7 });
  const f = a => [...a].map(v => +(100 * v / R.n).toFixed(1));
  const idx = TEAMS.map((_, i) => +(Math.exp(Pc.mu + Pc.home / 2 + Pc.att[i]) - Math.exp(Pc.mu + Pc.home / 2 - Pc.def[i])).toFixed(3));
  verlauf.push({ label: c.label, date: c.date, strength: idx, meister: f(R.meister), top6: f(R.top6), euro: f(R.euro), abstieg: f(R.abstieg) });
}

// 4b) Elo- und Pi-Ratings (für die 1/X/2-Anzeige als Mittelwert mit Dixon-Coles)
const OUT = (x, y) => x > y ? 0 : x === y ? 1 : 2;
function runElo(ms, o = {}) { // ms chronologisch: {s,d,h,a,x,y}
  const K = 15, HA = 50, carry = 0.9, d0 = 0.27, c = 0.7, promo = 1450, R = {}, pre = []; let last = null, prev = new Set();
  const seasonTeams = s => new Set(ms.filter(m => m.s === s).flatMap(m => [m.h, m.a]));
  for (const m of ms) {
    if (m.s !== last) { const cur = seasonTeams(m.s); for (const t of cur) R[t] = (R[t] === undefined || !prev.has(t)) ? promo : 1500 + carry * (R[t] - 1500); prev = cur; last = m.s; }
    const dr = R[m.h] + HA - R[m.a], Ex = 1 / (1 + 10 ** (-dr / 400)), pD = d0 * Math.exp(-c * (dr / 400) ** 2);
    let p = [Math.max(0.01, Ex - pD / 2), pD, Math.max(0.01, 1 - Ex - pD / 2)]; const sm = p[0] + p[1] + p[2]; p = p.map(v => v / sm); pre.push(p);
    const S = m.x > m.y ? 1 : m.x === m.y ? 0.5 : 0, gd = Math.abs(m.x - m.y), mult = gd <= 1 ? 1 : gd === 2 ? 1.5 : (11 + gd) / 8, dl = K * mult * (S - Ex);
    R[m.h] += dl; R[m.a] -= dl;
  }
  return { pre, ratings: { r: R, HA, d0, c, promo } };
}
function runPi(ms) {
  const lr = 0.02, gr = 0.5, carry = 0.8, promo = -0.2, R = {}, pre = [], H = [];
  const gdOf = r => Math.sign(r) * (10 ** (Math.abs(r) / 3) - 1), sg = v => 1 / (1 + Math.exp(-v));
  const probs = (x, t) => { const pA = sg(t.c1 - t.a * x), pAD = sg(t.c2 - t.a * x); return [1 - pAD, pAD - pA, pA]; };
  let t = { a: 0.9, c1: -0.35, c2: 0.75 }, last = null;
  for (const m of ms) {
    if (m.s !== last) {
      for (const k in R) { R[k].h *= carry; R[k].a *= carry; } last = m.s;
      if (H.length > 200) { let best = 1e18; for (const a of [0.6, 0.8, 1, 1.2, 1.4, 1.7, 2]) for (const c1 of [-0.9, -0.75, -0.6, -0.45, -0.3, -0.15]) for (const c2 of [0.5, 0.65, 0.8, 0.95]) { let ll = 0; for (const z of H.slice(-1500)) ll -= Math.log(Math.max(1e-9, probs(z.x, { a, c1, c2 })[z.o])); if (ll < best) { best = ll; t = { a, c1, c2 }; } } }
    }
    for (const k of [m.h, m.a]) if (!R[k]) R[k] = { h: promo, a: promo };
    const A = R[m.h], B = R[m.a], x = gdOf(A.h) - gdOf(B.a);
    pre.push(probs(x, t)); H.push({ x, o: OUT(m.x, m.y) });
    const err = (m.x - m.y) - x, e = Math.sign(err) * 3 * Math.log10(1 + Math.abs(err)), hh = A.h, aa = B.a;
    A.h += e * lr; A.a += (A.h - hh) * gr; B.a -= e * lr; B.h += (B.a - aa) * gr;
  }
  const r4 = v => +v.toFixed(4);
  return { pre, ratings: { r: Object.fromEntries(Object.entries(R).map(([k, v]) => [k, { h: r4(v.h), a: r4(v.a) }])), t, promo: { h: promo, a: promo } } };
}
const chrono = hist.concat(merged.map(m => ({ s: '2026-27', d: m.d, h: m.h, a: m.a, x: m.x, y: m.y }))).sort((p, q) => p.d.localeCompare(q.d));
const eloR = runElo(chrono).ratings, piR = runPi(chrono).ratings;
eloR.r = Object.fromEntries(TEAMS.map(t => [t, +(eloR.r[t] ?? eloR.promo).toFixed(1)]));
piR.r = Object.fromEntries(TEAMS.map(t => [t, piR.r[t] ?? piR.promo]));

// 4c) Quoten-Test: wie gut ist das Modell im Vergleich zu den Wettquoten? (football-data.co.uk, alle Saisonen)
const RPS = (p, o) => { const e = [0, 0, 0]; e[o] = 1; return ((p[0] - e[0]) ** 2 + (p[0] + p[1] - e[0] - e[1]) ** 2) / 2; };
function oddsBacktest(text) {
  const [head, ...lines] = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const Hd = head.split(',').map(s => s.trim()), col = k => Hd.indexOf(k);
  const triples = [['PSCH', 'PSCD', 'PSCA'], ['AvgCH', 'AvgCD', 'AvgCA'], ['B365CH', 'B365CD', 'B365CA'], ['MaxCH', 'MaxCD', 'MaxCA'], ['PSH', 'PSD', 'PSA'], ['AvgH', 'AvgD', 'AvgA'], ['B365H', 'B365D', 'B365A']].filter(t => t.every(k => col(k) >= 0));
  if (!triples.length) throw new Error('keine Quotenspalten gefunden: ' + head);
  const iS = col('Season'), iD = col('Date'), iH = col('Home'), iA = col('Away'), iHG = col('HG'), iAG = col('AG');
  const ms = lines.map(l => l.split(',')).filter(f => f[iHG] !== '' && f[iHG] !== undefined).map(f => {
    const [dd, mm, yy] = f[iD].split('/'); const d = `${yy.length === 2 ? '20' + yy : yy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
    let odds = null; for (const t of triples) { const q = t.map(k => +f[col(k)]); if (q.every(v => v > 1)) { const inv = q.map(v => 1 / v), s = inv[0] + inv[1] + inv[2]; odds = inv.map(v => v / s); break; } }
    const sy = f[iS] || ''; const s = sy.includes('/') ? sy.slice(0, 4) + '-' + sy.slice(-2) : sy;
    return { s, d, h: f[iH].trim(), a: f[iA].trim(), x: +f[iHG], y: +f[iAG], odds };
  }).sort((p, q) => p.d.localeCompare(q.d));
  const elo = runElo(ms).pre, pi = runPi(ms).pre;
  const asFit = ms.map(m => ({ date: m.d, home: m.h, away: m.a, hg: m.x, ag: m.y }));
  const seasons = [...new Set(ms.map(m => m.s))], prevOf = s => new Set(ms.filter(m => m.s === seasons[seasons.indexOf(s) - 1]).flatMap(m => [m.h, m.a]));
  const res = { markt: 0, alt: 0, neu: 0, ens: 0, qr: 0, mix: 0 }, perSeason = {}; let n = 0;
  const dates = [...new Set(ms.map(m => m.d))];
  const firstTest = seasons[Math.min(2, seasons.length - 1)];
  // Quoten-Rating: Teamstärken aus impliziten Quoten früherer Spiele (gewichtete Kleinste Quadrate auf ln(pH/pA))
  const qrFit = (d, teams) => {
    const ref = Date.parse(d), rows = ms.filter(m => m.odds && m.d < d && ref - Date.parse(m.d) < 730 * 864e5).map(m => ({ h: m.h, a: m.a, y: Math.log(m.odds[0] / m.odds[2]), w: Math.exp(-0.005 * (ref - Date.parse(m.d)) / 864e5) }));
    const r = {}; for (const m of rows) { r[m.h] = r[m.h] || 0; r[m.a] = r[m.a] || 0; } let c = 0.3;
    for (let it = 0; it < 30; it++) {
      let g = 0, w = 0; for (const m of rows) { g += m.w * (m.y - c - r[m.h] + r[m.a]); w += m.w; } c += g / w;
      const G = {}, W = {}; for (const m of rows) { const e = m.y - c - r[m.h] + r[m.a]; G[m.h] = (G[m.h] || 0) + m.w * e; W[m.h] = (W[m.h] || 0) + m.w; G[m.a] = (G[m.a] || 0) - m.w * e; W[m.a] = (W[m.a] || 0) + m.w; }
      for (const t in r) r[t] += G[t] / (W[t] + 2);
    }
    return { r, c };
  };
  const hq = []; let qt = { a: 0.75, c1: -0.45, c2: 0.65 }, lastS = null; const sg = v => 1 / (1 + Math.exp(-v));
  const qprobs = (x, t) => { const pA = sg(t.c1 - t.a * x), pAD = sg(t.c2 - t.a * x); return [1 - pAD, pAD - pA, pA]; };
  let k = 0;
  for (const d of dates) {
    const today = ms.filter(m => m.d === d), s = today[0].s;
    if (s !== lastS) { lastS = s; if (hq.length > 200) { let best = 1e18; for (const a of [0.5, 0.65, 0.8, 0.95, 1.1]) for (const c1 of [-0.7, -0.55, -0.4, -0.25]) for (const c2 of [0.4, 0.55, 0.7, 0.85]) { let ll = 0; for (const z of hq.slice(-1500)) ll -= Math.log(Math.max(1e-9, qprobs(z.x, { a, c1, c2 })[z.o])); if (ll < best) { best = ll; qt = { a, c1, c2 }; } } } }
    const test = s >= firstTest;
    const teams = [...new Set(today.flatMap(m => [m.h, m.a]))];
    const Pn = test ? { ...E.fit(asFit, teams, d, { ...MODEL, prevTeams: prevOf(s) }), teams } : null;
    const Pa = test ? { ...E.fit(asFit, teams, d, { xi: 0.007, lam: 15, window: 450 }), teams } : null;
    const Q = qrFit(d, teams);
    for (const m of today) {
      const i = ms.indexOf(m, k); k = i + 1;
      const x = Q.c + (Q.r[m.h] ?? -0.3) - (Q.r[m.a] ?? -0.3), o = OUT(m.x, m.y);
      if (test && m.odds) {
        const pn = E.probs(Pn, teams.indexOf(m.h), teams.indexOf(m.a)), pa = E.probs(Pa, teams.indexOf(m.h), teams.indexOf(m.a));
        const dn = [pn.H, pn.D, pn.A], da = [pa.H, pa.D, pa.A], en = [0, 1, 2].map(j => (dn[j] + elo[i][j] + pi[i][j]) / 3), qr = qprobs(x, qt), mix = [0, 1, 2].map(j => (en[j] + qr[j]) / 2);
        const v = { markt: RPS(m.odds, o), alt: RPS(da, o), neu: RPS(dn, o), ens: RPS(en, o), qr: RPS(qr, o), mix: RPS(mix, o) };
        for (const key in v) res[key] += v[key]; n++;
        const ps = perSeason[s] = perSeason[s] || { n: 0, markt: 0, ens: 0 }; ps.n++; ps.markt += v.markt; ps.ens += v.ens;
      }
      if (m.odds) hq.push({ x: Math.log(m.odds[0] / m.odds[2]), o });
    }
  }
  for (const key in res) res[key] = +(res[key] / n).toFixed(4);
  for (const s in perSeason) { const ps = perSeason[s]; ps.markt = +(ps.markt / ps.n).toFixed(4); ps.ens = +(ps.ens / ps.n).toFixed(4); }
  return { n, von: firstTest, quoten: triples[0].join('/'), rps: res, saisonen: perSeason, berechnet: today };
}
let backtest = null;
try { backtest = JSON.parse(rd('data.json')).backtest || null; } catch {}
const btAge = backtest ? (Date.now() - Date.parse(backtest.berechnet)) / 864e5 : 1e9;
if (fdText && (btAge > 6 || process.argv.includes('--backtest'))) {
  try { const t0 = Date.now(); backtest = oddsBacktest(fdText); log.push(`Quoten-Test neu berechnet (${backtest.n} Spiele, ${((Date.now() - t0) / 1000).toFixed(0)} s): RPS Markt ${backtest.rps.markt}, App alt ${backtest.rps.alt}, Modell neu ${backtest.rps.neu}, Mittelwert ${backtest.rps.ens}, Quoten-Rating ${backtest.rps.qr}, Mix ${backtest.rps.mix}`); }
  catch (e) { log.push('Quoten-Test: FEHLER ' + e.message); }
}

// 4d) Quoten-Rating für die aktuelle Anzeige + Export der historischen Quoten (odds.json) für Analysen
let qrR = null;
if (fdText) {
  try {
    const [head, ...lines] = fdText.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    const Hd = head.split(',').map(x => x.trim()), col = k => Hd.indexOf(k);
    const tri = [['PSCH', 'PSCD', 'PSCA'], ['AvgCH', 'AvgCD', 'AvgCA'], ['B365CH', 'B365CD', 'B365CA'], ['PSH', 'PSD', 'PSA'], ['AvgH', 'AvgD', 'AvgA']].filter(t => t.every(k => col(k) >= 0));
    const iS = col('Season'), iD = col('Date'), iH = col('Home'), iA = col('Away'), iHG = col('HG'), iAG = col('AG');
    const NAME = x => { const c = ALIAS[String(x).trim().toLowerCase()]; return c === undefined ? String(x).trim() : TEAMS[c]; };
    const rows = lines.map(l => l.split(',')).filter(f => f[iHG] !== '' && f[iHG] !== undefined).map(f => {
      const [dd, mm, yy] = f[iD].split('/'), d = `${yy.length === 2 ? '20' + yy : yy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
      let p = null; for (const t of tri) { const q = t.map(k => +f[col(k)]); if (q.every(v => v > 1)) { const inv = q.map(v => 1 / v), sm = inv[0] + inv[1] + inv[2]; p = inv.map(v => +(v / sm).toFixed(4)); break; } }
      const sy = f[iS] || '';
      return { s: sy.includes('/') ? sy.slice(0, 4) + '-' + sy.slice(-2) : sy, d, h: NAME(f[iH]), a: NAME(f[iA]), x: +f[iHG], y: +f[iAG], p };
    }).filter(m => m.p).sort((p, q) => p.d.localeCompare(q.d));
    fs.writeFileSync(ROOT + 'odds.json', JSON.stringify(rows));
    // Stärken aus den Quoten der letzten zwei Jahre (gewichtete Kleinste Quadrate auf ln(pH/pA))
    const ref = Date.now(), use = rows.filter(m => ref - Date.parse(m.d) < 730 * 864e5).map(m => ({ h: m.h, a: m.a, y: Math.log(m.p[0] / m.p[2]), w: Math.exp(-0.005 * (ref - Date.parse(m.d)) / 864e5) }));
    const r = {}; for (const m of use) { r[m.h] = r[m.h] || 0; r[m.a] = r[m.a] || 0; } let c = 0.3;
    for (let it = 0; it < 30; it++) {
      let g = 0, w = 0; for (const m of use) { g += m.w * (m.y - c - r[m.h] + r[m.a]); w += m.w; } c += g / w;
      const G = {}, W = {}; for (const m of use) { const e = m.y - c - r[m.h] + r[m.a]; G[m.h] = (G[m.h] || 0) + m.w * e; W[m.h] = (W[m.h] || 0) + m.w; G[m.a] = (G[m.a] || 0) - m.w * e; W[m.a] = (W[m.a] || 0) + m.w; }
      for (const t in r) r[t] += G[t] / (W[t] + 2);
    }
    // Abbildung Quoten-Rating -> 1/X/2 (geordnetes Logit auf den letzten 1500 Spielen)
    const sg = v => 1 / (1 + Math.exp(-v)), pr = (x, t) => { const pA = sg(t.c1 - t.a * x), pAD = sg(t.c2 - t.a * x); return [1 - pAD, pAD - pA, pA]; };
    const hz = rows.slice(-1500).map(m => ({ x: Math.log(m.p[0] / m.p[2]), o: OUT(m.x, m.y) }));
    let t = null, best = 1e18;
    for (const a of [0.5, 0.65, 0.8, 0.95, 1.1]) for (const c1 of [-0.7, -0.55, -0.4, -0.25]) for (const c2 of [0.4, 0.55, 0.7, 0.85]) { let ll = 0; for (const z of hz) ll -= Math.log(Math.max(1e-9, pr(z.x, { a, c1, c2 })[z.o])); if (ll < best) { best = ll; t = { a, c1, c2 }; } }
    qrR = { r: Object.fromEntries(TEAMS.map(k => [k, +(r[k] ?? -0.3).toFixed(4)])), c: +c.toFixed(4), t, promo: -0.3 };
    log.push(`Quoten-Rating: ${use.length} Spiele mit Quoten (${tri[0] ? tri[0].join('/') : '?'}), odds.json mit ${rows.length} Spielen geschrieben`);
  } catch (e) { log.push('Quoten-Rating: FEHLER ' + e.message); }
}
if (!qrR) { try { qrR = JSON.parse(rd('data.json')).ratings?.qr || null; } catch {} }

// 5) offene Spiele des Grunddurchgangs mit Termin
const playedKey = new Set(S.reg.map(g => g.m.h + '|' + g.m.a));
const remaining = fixtures.filter(f => !playedKey.has(f.h + '|' + f.a)).sort((p, q) => p.r - q.r || p.d.localeCompare(q.d));

const r4 = x => +x.toFixed(4);
const data = {
  stand: today, updated: new Date().toISOString(), teams: TEAMS,
  params: { att: P.att.map(r4), def: P.def.map(r4), mu: r4(P.mu), home: r4(P.home), rho: r4(P.rho) },
  played: merged.map(m => ({ r: m.r, d: m.d, h: m.h, a: m.a, x: m.x, y: m.y })),
  remaining: remaining.map(f => { const u = upcoming.find(x => x.h === f.h && x.a === f.a); return u ? { r: f.r, d: new Date(u.t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' }), t: u.t, h: f.h, a: f.a } : { r: f.r, d: f.d, h: f.h, a: f.a }; }), verlauf, log,
  ratings: { elo: eloR, pi: piR, qr: qrR }, model: MODEL, backtest,
};
fs.writeFileSync(ROOT + 'data.json', JSON.stringify(data));
console.log(log.join('\n'));
console.log(`data.json geschrieben: ${merged.length} Spiele, ${verlauf.length} Verlaufspunkte, Sturm Top 6 aktuell ${verlauf.at(-1).top6[I['Sturm Graz']]} %`);

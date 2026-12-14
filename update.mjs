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
async function footballData() {
  const t = await get('https://www.football-data.co.uk/new/AUT.csv');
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
const sources = [manual], log = [`manuell: ${manual.length} Spiele`];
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
const hist = JSON.parse(rd('history-2025-26.json'));
const all = hist.concat(merged).map(m => ({ date: m.d, home: m.h, away: m.a, hg: m.x, ag: m.y }));
const today = new Date().toISOString().slice(0, 10);
const P = { ...E.fit(all, TEAMS, today), teams: TEAMS };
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
  const Pc = { ...E.fit(all, TEAMS, c.label === 'Start' ? START : ref), teams: TEAMS };
  const R = E.simulate(Pc, pl.map(m => ({ h: I[m.h], a: I[m.a], x: m.x, y: m.y, d: m.d })), { n: 10000, seed: 7 });
  const f = a => [...a].map(v => +(100 * v / R.n).toFixed(1));
  const idx = TEAMS.map((_, i) => +(Math.exp(Pc.mu + Pc.home / 2 + Pc.att[i]) - Math.exp(Pc.mu + Pc.home / 2 - Pc.def[i])).toFixed(3));
  verlauf.push({ label: c.label, date: c.date, strength: idx, meister: f(R.meister), top6: f(R.top6), euro: f(R.euro), abstieg: f(R.abstieg) });
}

// 5) offene Spiele des Grunddurchgangs mit Termin
const playedKey = new Set(S.reg.map(g => g.m.h + '|' + g.m.a));
const remaining = fixtures.filter(f => !playedKey.has(f.h + '|' + f.a)).sort((p, q) => p.r - q.r || p.d.localeCompare(q.d));

const r4 = x => +x.toFixed(4);
const data = {
  stand: today, updated: new Date().toISOString(), teams: TEAMS,
  params: { att: P.att.map(r4), def: P.def.map(r4), mu: r4(P.mu), home: r4(P.home), rho: r4(P.rho) },
  played: merged.map(m => ({ r: m.r, d: m.d, h: m.h, a: m.a, x: m.x, y: m.y })),
  remaining: remaining.map(f => ({ r: f.r, d: f.d, h: f.h, a: f.a })), verlauf, log,
};
fs.writeFileSync(ROOT + 'data.json', JSON.stringify(data));
console.log(log.join('\n'));
console.log(`data.json geschrieben: ${merged.length} Spiele, ${verlauf.length} Verlaufspunkte, Sturm Top 6 aktuell ${verlauf.at(-1).top6[I['Sturm Graz']]} %`);

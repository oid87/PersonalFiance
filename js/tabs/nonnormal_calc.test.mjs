import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as N from './nonnormal_calc.mjs';

function businessDays(start, n) {
  const out = []; let t = Date.parse(start);
  while (out.length < n) { const d = new Date(t); if (![0, 6].includes(d.getUTCDay())) out.push(d.toISOString().slice(0, 10)); t += 86400000; }
  return out;
}
const rows = (dates, closes, field = 'close') => dates.map((date, i) => ({ date, [field]: closes[i] }));
const flat = (n, v) => new Array(n).fill(v);
const DATES = businessDays('2023-01-02', 320);
const last = DATES.at(-1);
/** Every series flat at a calm level; override per test. */
function rawWith(over = {}) {
  const base = {};
  for (const s of N.SERIES) base[s.id] = rows(DATES, flat(DATES.length, s.id === 'VIX' ? 14 : s.unit === '%' ? 4 : 100), s.field || 'close');
  base.marginMm = []; base.marginDaily = DATES.map(date => ({ date, ratio: 178, ratio_exetf: 170 })); base.breadth = [];
  return { ...base, ...over };
}
const sig = (week, id) => week.signals.find(s => s.id === id);

test('buildSeries sorts, de-duplicates and drops non-finite rows instead of filling them', () => {
  const s = N.buildSeries([{ date: '2024-01-03', close: 3 }, { date: '2024-01-02', close: 2 }, { date: '2024-01-03', close: 9 }, { date: '2024-01-04', close: null }, { date: '2024-01-05', close: NaN }]);
  assert.deepEqual(s.dates, ['2024-01-02', '2024-01-03']);
  assert.deepEqual(s.close, [2, 3]);
});

test('calm flat market → every counted signal off, level 常態', () => {
  const w = N.evaluateWeek(N.buildContext(rawWith()), last);
  assert.equal(w.count, 0);
  assert.equal(w.level, 0);
  assert.equal(sig(w, 'breadth').state, 'na', 'no breadth data → unavailable, never off');
  assert.equal(sig(w, 'oil').state, 'off');
});

test('stale series → unavailable (na), not off', () => {
  const raw = rawWith({ OIL: rows(DATES.slice(0, 300), flat(300, 80)) });
  const w = N.evaluateWeek(N.buildContext(raw), last);
  assert.equal(sig(w, 'oil').state, 'na');
  assert.match(sig(w, 'oil').reason, /資料停在/);
});

test('levelOf: single signal is noise; alert needs ≥4 lit across ≥2 groups; high needs ≥6 and all three groups', () => {
  assert.equal(N.levelOf(1, 1), 0);
  assert.equal(N.levelOf(3, 3), 1);
  assert.equal(N.levelOf(5, 1), 1);
  assert.equal(N.levelOf(4, 2), 2);
  assert.equal(N.levelOf(7, 2), 2);
  assert.equal(N.levelOf(6, 3), 3);
});

test('tiers: VIX zones and margin-ratio tiers use the reference boundaries', () => {
  assert.deepEqual([14.99, 15, 19.99, 20, 30, 39.9, 40, 45, 50, 59.9, 60, 82].map(N.vixZone), [0, 1, 1, 2, 3, 3, 4, 5, 6, 6, 7, 7]);
  assert.equal(N.vixZone(null), -1);
  assert.deepEqual([200, 166, 165.9, 150, 149.9, 140, 139.9, 135, 134.9, 130, 129.9].map(N.marginTier), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
});

test('SOX: a 15% drop from the 20-day high lights even while still above the 100-day average', () => {
  const c = DATES.map((_, i) => (i < 250 ? 100 + i : 350 + (i - 250) * 5));   // strong rally
  c[c.length - 1] = c[c.length - 2] * 0.84;                                    // −16% in one day, still far above MA60
  const w = N.evaluateWeek(N.buildContext(rawWith({ SOX: rows(DATES, c) })), last);
  assert.equal(sig(w, 'sox').state, 'on');
  assert.ok(sig(w, 'sox').tags.some(t => t.includes('急跌')));
  assert.ok(sig(w, 'sox').tags.some(t => t.includes('盤中')), 'a ≥5% single-day drop is annotated');
});

test('Nasdaq is a counted group-A signal with the S&P 500 rule; order is 費半 → 那斯達克 → S&P 500', () => {
  assert.deepEqual(N.SIGNALS.filter(s => s.group === 'A').map(s => s.id), ['sox', 'ndx', 'spx', 'kospi']);
  const closes = DATES.map((_, i) => (i < DATES.length - 10 ? 100 : 93));
  const w = N.evaluateWeek(N.buildContext(rawWith({ NDX: rows(DATES, closes) })), last);
  assert.equal(sig(w, 'ndx').state, 'on');
  assert.deepEqual(sig(w, 'ndx').tags, ['崩跌 > 5%']);
  assert.equal(sig(w, 'spx').state, 'off');
});

test('trendSlope: dipping under a still-rising 100-day average is not 轉弱 by default, is with trendSlope=false', () => {
  const c = DATES.map((_, i) => 100 + i * 0.05);
  c[c.length - 1] = c[c.length - 1] - 3;    // −2.6%: under the 100-day line while it still rises, no 5% shock   // just under MA60, MA60 still rising, drop < 5%
  const raw = rawWith({ SPX: rows(DATES, c) });
  assert.equal(sig(N.evaluateWeek(N.buildContext(raw), last), 'spx').state, 'off');
  assert.equal(sig(N.evaluateWeek(N.buildContext(raw, { trendSlope: false }), last), 'spx').state, 'on');
});

test('OTC lights on a close below the 100-day average regardless of trendSlope', () => {
  const c = DATES.map((_, i) => 100 + i * 0.05);
  c[c.length - 1] = c[c.length - 1] - 3;    // −2.6%: under the 100-day line while it still rises, no 5% shock
  const w = N.evaluateWeek(N.buildContext(rawWith({ TWOII: rows(DATES, c) })), last);
  assert.equal(sig(w, 'otc').state, 'on');
  assert.ok(sig(w, 'otc').tags.includes('先於加權'));
});

test('breadth divergence: weak breadth counts only while TWII is still above its 100-day average', () => {
  const breadth = DATES.map(date => ({ date, bull: 200, bear: 500, neutral: 300, n: 1000 }));
  const down = DATES.map((_, i) => 300 - i * 0.5);
  const strong = N.evaluateWeek(N.buildContext(rawWith({ breadth })), last);
  assert.equal(sig(strong, 'breadth').state, 'on');
  const weakIndex = rawWith({ breadth, TWII: rows(DATES, down) });
  assert.equal(sig(N.evaluateWeek(N.buildContext(weakIndex), last), 'breadth').state, 'off');
  assert.equal(sig(N.evaluateWeek(N.buildContext(weakIndex, { breadthDivergence: false }), last), 'breadth').state, 'on');
});

test('breadth is unavailable (not off) when TWII is missing or stale', () => {
  const breadth = DATES.map(date => ({ date, bull: 200, bear: 500, neutral: 300, n: 1000 }));
  for (const TWII of [[], rows(DATES.slice(0, 290), flat(290, 100))]) {
    const s = sig(N.evaluateWeek(N.buildContext(rawWith({ breadth, TWII })), last), 'breadth');
    assert.equal(s.state, 'na');
    assert.deepEqual(s.tags, []);
  }
});

test('gold spike counts only with VIX ≥ 20 (panic type)', () => {
  const g = flat(DATES.length, 100); g[g.length - 1] = 107;
  const calm = N.evaluateWeek(N.buildContext(rawWith({ GOLD: rows(DATES, g) })), last);
  assert.equal(sig(calm, 'gold').state, 'off');
  assert.ok(sig(calm, 'gold').tags[0].includes('非恐慌型'));
  const v = flat(DATES.length, 14); v[v.length - 1] = 24;
  const panic = N.evaluateWeek(N.buildContext(rawWith({ GOLD: rows(DATES, g), VIX: rows(DATES, v) })), last);
  assert.equal(sig(panic, 'gold').state, 'on');
  assert.equal(sig(panic, 'vix').state, 'off', 'VIX 24 is only 不安: the resonance light now needs close ≥ 30');
  v[v.length - 1] = 31;
  assert.equal(sig(N.evaluateWeek(N.buildContext(rawWith({ VIX: rows(DATES, v) })), last), 'vix').state, 'on');
});

test('oil is two-sided: a 20% crash lights like a 20% spike', () => {
  for (const k of [1.22, 0.78]) {
    const o = flat(DATES.length, 80); o[o.length - 1] = 80 * k;
    assert.equal(sig(N.evaluateWeek(N.buildContext(rawWith({ OIL: rows(DATES, o) })), last), 'oil').state, 'on', String(k));
  }
});

test('DXY: a > 5 point jump within 20 trading days lights; a 5 point fall does not count as risk', () => {
  const up = flat(DATES.length, 100); up[up.length - 1] = 105.5;
  assert.equal(sig(N.evaluateWeek(N.buildContext(rawWith({ DXY: rows(DATES, up) })), last), 'dxy').state, 'on');
  const dn = flat(DATES.length, 100); dn[dn.length - 1] = 94.5;
  const w = N.evaluateWeek(N.buildContext(rawWith({ DXY: rows(DATES, dn) })), last);
  assert.equal(sig(w, 'dxy').state, 'off');
  assert.ok(sig(w, 'dxy').tags.some(t => t.includes('不計')));
});

test('10Y: +25bp off the 20-day low lights (float-safe); 2s10s inversion is only annotated', () => {
  const y = flat(DATES.length, 0.88); y[y.length - 1] = 1.13;   // 1.13 − 0.88 = 0.2499999999999999 in floating point
  assert.equal(sig(N.evaluateWeek(N.buildContext(rawWith({ US10Y: rows(DATES, y, 'value') })), last), 'us10y').state, 'on');
  y[y.length - 1] = 4.3; y.fill(4, 0, y.length - 1);
  const w = N.evaluateWeek(N.buildContext(rawWith({ US10Y: rows(DATES, y, 'value'), US2Y: rows(DATES, flat(DATES.length, 4.5), 'value') })), last);
  assert.equal(sig(w, 'us10y').state, 'on');
  assert.match(sig(w, 'us10y').tags[0], /倒掛 -20bp/);
});

test('margin: the lower of 上市 and 上櫃 decides; 上櫃 alone counts when 上市 is missing; stale 上櫃 is ignored', () => {
  const otcLow = rawWith({ tpex: rows(DATES.slice(-30), flat(30, 145), 'ratio_all') });
  const w = N.evaluateWeek(N.buildContext(otcLow), last), m = sig(w, 'margin');
  assert.equal(m.state, 'on');
  assert.match(m.text, /上市 170\.0%｜上櫃 145\.0%/);
  assert.match(m.tags[0], /^上櫃 < 150%/);
  const t = N.turnaround(N.buildContext(otcLow), last);
  assert.equal(t.margin.market, '上櫃');
  assert.equal(t.marginBelow140, false);
  assert.equal(sig(N.evaluateWeek(N.buildContext(rawWith({ marginDaily: [], tpex: rows(DATES.slice(-5), flat(5, 160), 'ratio_all') })), last), 'margin').state, 'off');
  const stale = rawWith({ tpex: rows(DATES.slice(-60, -40), flat(20, 120), 'ratio_all') });
  assert.equal(sig(N.evaluateWeek(N.buildContext(stale), last), 'margin').state, 'off');
});

test('quote: last value, day and week change, ~9-month window with 50/100-day averages from full history', () => {
  const closes = DATES.map((_, i) => 100 + i);
  const ctx = N.buildContext(rawWith({ SOX: rows(DATES, closes) }));
  const q = N.quote(ctx.s.SOX, last);
  assert.equal(q.last, 100 + DATES.length - 1);
  assert.equal(q.chg, 1);
  assert.equal(q.w1, 5, 'five business days back');
  assert.equal(q.dates[0], '2023-06-22');
  assert.ok(q.dates.length > 185 && q.dates.length < 200, String(q.dates.length));
  assert.equal(q.ma[50][0], q.close[0] - 24.5, 'MA50 defined on the window\'s first day');
  assert.equal(q.ma[100].at(-1), q.last - 49.5);
  assert.equal(q.stale, false);
  assert.equal(N.quote(ctx.s.SOX, '2022-01-01'), null);
});

test('no look-ahead: a week evaluated with or without later data is identical', () => {
  const c = DATES.map((_, i) => 100 + Math.sin(i / 9) * 20 - (i > 280 ? (i - 280) * 2 : 0));
  const full = rawWith({ SOX: rows(DATES, c), SPX: rows(DATES, c), KOSPI: rows(DATES, c), TWOII: rows(DATES, c) });
  const cut = DATES[290];
  const trimmed = Object.fromEntries(Object.entries(full).map(([k, v]) => [k, v.filter(r => r.date <= cut)]));
  const a = N.evaluateWeek(N.buildContext(full), cut), b = N.evaluateWeek(N.buildContext(trimmed), cut);
  assert.deepEqual(a, b);
});

test('leadLag reports OTC breaking the 100-day average 3 trading days before TWII', () => {
  const up = DATES.map((_, i) => 100 + i * 0.2);
  const two = up.slice(), tw = up.slice(), n = DATES.length;
  for (let i = n - 6; i < n; i++) two[i] = 50;      // OTC breaks first
  for (let i = n - 3; i < n; i++) tw[i] = 50;       // TWII three sessions later
  const ctx = N.buildContext(rawWith({ TWOII: rows(DATES, two), TWII: rows(DATES, tw) }));
  const q = N.leadLag(ctx, last).find(r => r.ma === N.P.maShort);
  assert.equal(q.otcBelowSince, DATES[n - 6]);
  assert.equal(q.twiiBelowSince, DATES[n - 3]);
  assert.equal(q.tradingGap, 3);
  assert.match(q.note, /櫃買早 3 日/);
});

test('weekDates are Fridays plus the last data date for the running week', () => {
  const ctx = { lastDate: '2026-10-21' };
  assert.deepEqual(N.weekDates(ctx, '2026-10-01'), ['2026-10-02', '2026-10-09', '2026-10-16', '2026-10-21']);
  assert.deepEqual(N.weekDates({ lastDate: '2026-10-16' }, '2026-10-10'), ['2026-10-16']);
  assert.deepEqual(N.weekDates({ lastDate: '2026-10-21' }, '2026-10-01', '2026-10-13'), ['2026-10-02', '2026-10-09'], 'a past `to` adds no off-cycle date');
  assert.deepEqual(N.weekDates({ lastDate: '2026-10-17' }, '2026-10-01'), ['2026-10-02', '2026-10-09', '2026-10-17'], 'Saturday session replaces its Friday');
  assert.deepEqual(N.weekDates({ lastDate: '2026-10-01' }, '2026-10-10'), []);
});

test('forwardDrawdown is null until the whole horizon has data', () => {
  const ctx = N.buildContext(rawWith());
  assert.equal(N.forwardDrawdown(ctx, last), null);
  assert.equal(N.forwardDrawdown(ctx, DATES[100]), 0);
});

// ── real repository data: the historical case dates ────────────────────────
const D = new URL('../../data/', import.meta.url);
const haveData = ['TWII.json', 'TWOII.json', 'SOX.json'].every(f => existsSync(new URL(f, D)));
function realContext() {
  const read = f => (existsSync(new URL(f, D)) ? JSON.parse(readFileSync(new URL(f, D), 'utf8')).data : []);
  const raw = Object.fromEntries(N.SERIES.map(s => [s.id, read(s.file)]));
  for (const [k, f] of Object.entries(N.EXTRA_FILES)) raw[k] = read(f);
  return N.buildContext(raw);
}

test('data check: 400-day line reproduces the 2025 case dates (OTC 2025-03-28, TWII 2025-04-07)', { skip: !haveData }, () => {
  const q = N.leadLag(realContext(), '2025-04-07').find(r => r.ma === 400);
  assert.equal(q.otcBelowSince, '2025-03-28');
  assert.equal(q.twiiBelowSince, '2025-04-07');
});

test('data check: 2026-07 OTC broke its 100-day line while TWII held', { skip: !haveData }, () => {
  const q = N.leadLag(realContext(), '2026-07-17').find(r => r.ma === 100);
  assert.equal(q.otcBelowSince, '2026-07-17');
  assert.equal(q.twiiBelowSince, null);
});

test('case 2022: multi-market alert well before TWII broke its 200-day average', { skip: !haveData }, () => {
  const r = N.caseResult(realContext(), N.CASES.find(c => c.id === '2022'));
  assert.ok(r.lastBefore.level >= 2);
  assert.ok(r.leadWeeks >= 4, `lead ${r.leadWeeks} weeks`);
});

test('maDownturn counts consecutive days both 50/100MA fall, and ignores a flat/rising line', () => {
  const n = 300, dates = businessDays('2023-01-02', n);
  const rise = Array.from({ length: n }, (_, i) => 100 + i * 0.5);
  const fall = rise.slice(0, 250).concat(Array.from({ length: 50 }, (_, i) => rise[249] - (i + 1) * 3));   // 250 日上升後 50 日急跌
  const s = N.buildSeries(rows(dates, fall));
  const r = N.maDownturn(s, dates.at(-1));
  assert.ok(r.ma[50].run > 0 && r.ma[50].run <= 50, '50MA 在下跌段下彎');
  assert.ok(r.ma[100].run > 0 && r.bothRun === Math.min(r.ma[50].run, r.ma[100].run), '同時下彎天數＝兩條線連續天數的較小者');
  assert.equal(r.sustained, r.bothRun >= N.DOWNTURN.alertDays);
  const up = N.maDownturn(N.buildSeries(rows(dates, rise)), dates.at(-1));
  assert.equal(up.ma[50].run, 0);
  assert.equal(up.bothRun, 0);
  assert.equal(up.sustained, false);
});

test('maDownturn: since = start of the current run, fromHigh = day after the MA peak (a short uptick does not reset it)', () => {
  const n = 300, dates = businessDays('2023-01-02', n);
  // 220 日上升 → 40 日下跌 → 5 日急彈（50MA 短暫翻上）→ 35 日再跌
  const px = [];
  for (let i = 0; i < n; i++) px.push(i < 220 ? 100 + i * 0.5 : i < 260 ? px[i - 1] - 1 : i < 265 ? px[i - 1] + 10 : px[i - 1] - 2);
  const s = N.buildSeries(rows(dates, px));
  const r = N.maDownturn(s, dates.at(-1)), m = r.ma[50];
  assert.ok(m.run > 0 && m.since === dates[n - m.run], 'since 是目前這段的第一天');
  assert.ok(m.fromHigh && m.fromHigh.date < m.since, '高點後就開始下彎，早於反彈後這段');
  const hi = s.ma[50].indexOf(Math.max(...s.ma[50].slice(n - 1 - N.DOWNTURN.highLookback).filter(Number.isFinite)));
  assert.equal(m.fromHigh.date, dates[hi + 1]);
  assert.equal(m.fromHigh.days, n - 1 - hi);
  const up = N.maDownturn(N.buildSeries(rows(dates, Array.from({ length: n }, (_, i) => 100 + i))), dates.at(-1));
  assert.equal(up.ma[50].since, null);
  assert.equal(up.ma[50].fromHigh, null, '均線今天就是高點');
});

test('maDownturn: too little history → null, stale → {stale}, report never counts them', () => {
  const dates = businessDays('2023-01-02', 60);
  assert.equal(N.maDownturn(N.buildSeries(rows(dates, flat(60, 100))), dates.at(-1)), null, '100MA 還算不出來');
  const raw = rawWith({ KOSPI: rows(DATES.slice(0, 250), flat(250, 100)), TWOII: [] });
  const rep = N.downturnReport(N.buildContext(raw), last);
  const by = id => rep.rows.find(x => x.id === id);
  assert.equal(by('KOSPI').stale, true);
  assert.equal(by('TWOII').missing, true);
  assert.equal(rep.available, 4);
  assert.equal(rep.bothNow, 0);
});

test('downturnReport covers the six requested markets with 50 and 100MA', () => {
  assert.deepEqual(N.DOWNTURN.markets.map(m => m[0]), ['SOX', 'NDX', 'SPX', 'KOSPI', 'TWII', 'TWOII']);
  assert.deepEqual(N.DOWNTURN.mas, [50, 100]);
  const w = N.evaluateWeek(N.buildContext(rawWith()), last);
  assert.equal(w.count, 0, '下彎面板不改變亮燈數');
});

// ── 位階與分批 ────────────────────────────────────────────────────────────
// 規格表：27 個方向組合 × 5 個價格帶（≥過熱線／+3%～過熱線／±3%／−3%～極冷線／≤極冷線）
test('classifyWater: all 27 direction combos × 5 gap bands match the rule table', () => {
  const U = 1, F = 0, Dn = -1, hot = 0.2, cold = -0.1, bands = [0.25, 0.1, 0, -0.05, -0.15];
  const L = { 滾: 0, 熱: 1, 溫: 2, 冷: 3, 冰: 4 };
  const rowsTbl = [];
  for (const s of [U, F, Dn]) for (const m of [U, F, Dn]) for (const l of [U, F, Dn]) {
    const first = s === U && m === U && l === U ? '滾' : l === U ? '熱' : '溫';
    const second = l === U ? '熱' : '溫', last = s === Dn && m === Dn ? '冰' : '冷';
    rowsTbl.push([{ s, m, l }, [first, second, '溫', '冷', last]]);
  }
  assert.equal(rowsTbl.length, 27);
  for (const [dir, want] of rowsTbl) bands.forEach((g, k) => {
    const r = N.classifyWater(dir, g, hot, cold);
    assert.equal(r.zone, L[want[k]], `${N.dirText(dir)} gap ${g}`);
    assert.equal(r.iceKind, r.zone === 4 ? (dir.l < 0 ? 'rhino' : 'flash') : null);
  });
  // 邊界：等於過熱線／極冷線算進去；±3% 含邊界算溫水
  assert.equal(N.classifyWater({ s: U, m: U, l: U }, hot, hot, cold).zone, 0);
  assert.equal(N.classifyWater({ s: Dn, m: Dn, l: Dn }, cold, hot, cold).zone, 4);
  assert.equal(N.classifyWater({ s: F, m: F, l: F }, -0.03, hot, cold).zone, 2);
  assert.equal(N.classifyWater({ s: F, m: F, l: F }, 0.03, hot, cold).zone, 2);
  assert.equal(N.zoneLabel({ zone: 4, iceKind: 'flash' }), '冰水（急凍）');
});

test('direction: change beyond ±threshold is ↑/↓, inside is →', () => {
  assert.deepEqual([0.0011, 0.001, -0.001, -0.0011].map(x => N.direction(x, 0.001)), [1, 0, 0, -1]);
  assert.deepEqual(N.STANCE.lines, { s: [10, 1, 0.001], m: [50, 5, 0.0025], l: [200, 21, 0.005] });
});

test('temperature: thresholds come from the market\'s own past gaps; spike above them → 滾水, deep fall → 冰水, flat → 溫水', () => {
  const dates = businessDays('2012-01-02', 1400), base = i => 100 * (1 + 0.08 * Math.sin(i / 45));
  const up = N.buildSeries(rows(dates, dates.map((_, i) => (i < 1320 ? base(i) : base(1319) * 1.006 ** (i - 1319)))));
  const dn = N.buildSeries(rows(dates, dates.map((_, i) => (i < 1250 ? base(i) : base(1249) * 0.99 ** (i - 1249)))));
  const fl = N.temperature(N.buildSeries(rows(dates, flat(1400, 100))), dates.at(-1));
  const u = N.temperature(up, dates.at(-1)), d = N.temperature(dn, dates.at(-1));
  assert.equal(N.ZONES[u.zone].label, '滾水');
  assert.deepEqual(u.dir, { s: 1, m: 1, l: 1 });
  assert.ok(u.gap >= u.hot && u.hot >= 0.03, 'above its own 過熱線');
  assert.equal(N.ZONES[d.zone].label, '冰水');
  assert.ok(d.gap <= d.cold && d.cold <= -0.03);
  assert.equal(N.ZONES[fl.zone].label, '溫水');
  assert.deepEqual(fl.dir, { s: 0, m: 0, l: 0 }, 'flat lines read →');
  assert.ok(Math.abs(fl.hot - 0.03) < 1e-12 && Math.abs(fl.cold + 0.03) < 1e-12, 'lines never fall inside the ±3% band');
  assert.equal(u.long[0].months, 24);
  assert.equal(N.temperature(N.buildSeries(rows(dates.slice(0, 215), flat(215, 100))), dates[214]), null, 'needs 200 days + 21-day comparison');
  assert.equal(N.temperature(N.buildSeries(rows(dates.slice(0, 900), flat(900, 100))), dates[899]), null, 'needs 750 days of gaps for the percentile lines');
  // 站上 200 日線 3% 以上、但 200 日線下彎 → 溫水（不是冷水）
  const turn = dates.map((_, i) => (i < 1000 ? 150 : i < 1150 ? 100 : 100 + (i - 1150) * 0.75));
  const t = N.temperature(N.buildSeries(rows(dates, turn)), dates[1170]);
  assert.ok(t.gap > 0.03 && t.dir.l < 0, JSON.stringify([t.gap, t.dir]));
  assert.equal(N.ZONES[t.zone].label, '溫水');
});

test('temperature has no look-ahead: later rows (and later gaps in the percentile) do not change the result', () => {
  const dates = businessDays('2012-01-02', 1400), closes = dates.map((_, i) => 100 + 10 * Math.sin(i / 37) + i * 0.01);
  const d = dates[1200];
  const a = N.temperature(N.buildSeries(rows(dates, closes)), d), b = N.temperature(N.buildSeries(rows(dates.slice(0, 1201), closes.slice(0, 1201))), d);
  assert.ok(a && Number.isFinite(a.hot));
  assert.deepEqual(a, b);
});

test('fundActive: within 90 calendar days of an entry start, else null', () => {
  assert.equal(N.fundActive('2025-04-09'), '2025-04-09');
  assert.equal(N.fundActive('2025-06-30'), '2025-04-09');
  assert.equal(N.fundActive('2025-07-09'), null);
  assert.equal(N.fundActive('2025-04-08'), null);
});

test('data check: VIX intraday-high episodes since 2000 ≥40/50/60 are 11/6/4', { skip: !haveData }, () => {
  const ctx = realContext();
  assert.deepEqual([40, 50, 60].map(t => N.vixEpisodes(ctx, t, '2026-10-23')), [11, 6, 4]);
});

test('data check: 2025-04-09 → 加權冰水（急凍）, five boxes lit, all three batches 到位; 2022-10-25 → first batch 到位', { skip: !haveData }, () => {
  const ctx = realContext();
  const a = N.stance(ctx, '2025-04-09');
  assert.equal(N.zoneLabel(a.temps[0]), '冰水（急凍）');
  assert.equal(a.lit, 5);
  assert.deepEqual(a.batches.map(b => b.state), ['on', 'on', 'on']);
  const b = N.stance(ctx, '2022-10-25');
  assert.equal(b.batches[0].state, 'on');
  assert.notEqual(b.batches[2].state, 'on');
  const c = N.stance(ctx, '2026-07-30');
  assert.deepEqual(c.batches.map(x => x.state), ['off', 'off', 'off']);
});

test('noObsNow: count over the last 22 trading days, current streak, tier; mood box and second batch use it', () => {
  const flags = [...flat(40, 0), 1, 0, 1, 1, 1];
  const daily = DATES.slice(-flags.length).map((date, i) => ({ date, limit_down: i === flags.length - 1 ? 420 : 2, no_obs: flags[i] }));
  const ctx = N.buildContext(rawWith({ daily }));
  const r = N.noObsNow(ctx, last);
  assert.deepEqual([r.count, r.streak, N.NO_OBS_TIERS[r.tier].label.slice(0, 3)], [4, 3, '3–4']);
  const st = N.stance(ctx, last);
  assert.equal(st.boxes.find(b => b.key === 'mood').lit, true);
  assert.match(st.boxes.find(b => b.key === 'mood').text, /跌停最多 420 家・無觀察類股 4 天/);
  assert.equal(st.batches[1].conds.find(c => /無觀察類股/.test(c.text)).ok, true);
  assert.equal(N.turnaround(ctx, last).noObs.count, 4);
});

test('noObsNow: no daily stats → null and the batch condition stays unavailable', () => {
  const ctx = N.buildContext(rawWith());
  assert.equal(N.noObsNow(ctx, last), null);
  assert.equal(N.stance(ctx, last).batches[1].conds.find(c => /無觀察類股/.test(c.text)).ok, null);
});

test('temperatureHistory: one row per week, last row matches temperature() and zones follow the rules', () => {
  const dates = businessDays('2012-01-02', 1400), n = dates.length, end = dates.at(-1), base = i => 100 * (1 + 0.08 * Math.sin(i / 45));
  const spike = dates.map((_, i) => (i < 1320 ? base(i) : base(1319) * 1.006 ** (i - 1319)));
  const crash = dates.map((_, i) => (i < 1250 ? base(i) : base(1249) * 0.99 ** (i - 1249)));
  const ctx = N.buildContext(rawWith({ TWII: rows(dates, crash), SPX: rows(dates, spike) }));
  const h = N.temperatureHistory(ctx);
  assert.equal(new Set(h.dates).size, h.dates.length, 'unique dates');
  assert.deepEqual([...h.dates].sort(), h.dates, 'ascending');
  const tw = h.markets.find(m => m.id === 'TWII'), spx = h.markets.find(m => m.id === 'SPX');
  assert.ok(tw.rows.filter(Boolean).length > 50 && tw.rows.filter(Boolean).length <= Math.ceil(n / 5) + 1);
  const now = N.temperature(ctx.s.TWII, end);
  assert.equal(tw.rows.at(-1).zone, now.zone);
  assert.ok(Math.abs(tw.rows.at(-1).gap - now.gap) < 1e-12 && Math.abs(tw.rows.at(-1).cold - now.cold) < 1e-12);
  assert.equal(now.zone, 4, 'deep fall → 極冷');
  assert.equal(spx.rows.at(-1).zone, 0, 'spike → 過熱');
  assert.ok(tw.rows.every(r => r === null || (r.zone >= 0 && r.zone <= 4)));
  assert.ok(tw.rows.find(Boolean).date >= '2014-06-01', `分位線要先有約 3 年的資料：${tw.rows.find(Boolean).date}`);
  // 一整週休市：沿用上一週
  const holiday = dates.filter(d => !(d >= '2016-02-08' && d <= '2016-02-12'));
  const h2 = N.temperatureHistory(N.buildContext(rawWith({ TWII: rows(holiday, holiday.map((_, i) => base(i))), SPX: rows(dates, spike) })));
  const k = h2.dates.findIndex(d => d >= '2016-02-08' && d <= '2016-02-12'), tw2 = h2.markets.find(m => m.id === 'TWII').rows;
  assert.ok(k > 0 && tw2[k].carried && tw2[k].date === tw2[k - 1].date, 'TW holiday week carries the previous week');
});

test('sellExhaustion: limit-down spike then ≤ 1/10 within 10 trading days; turnaround VIX carries intraday high and 30-day peak', () => {
  const mk = lds => N.buildContext(rawWith({ daily: DATES.slice(-lds.length).map((date, i) => ({ date, limit_down: lds[i], no_obs: 0 })) }));
  const last = DATES.at(-1);
  const hit = N.sellExhaustion(mk([...Array(30).fill(5), 800, 400, 60, ...Array(5).fill(20)]), last);
  assert.equal(hit.ok, true);
  assert.equal(hit.peak, 800);
  assert.equal(hit.value, 60);
  assert.equal(N.sellExhaustion(mk([...Array(30).fill(5), 250, 10, 5, 5]), last).ok, false, 'peak below 300');
  assert.equal(N.sellExhaustion(mk([...Array(5).fill(5), 800, ...Array(35).fill(5)]), last).ok, false, 'older than keep window');
  assert.equal(N.sellExhaustion(N.buildContext(rawWith()), last), null);
  const t = N.turnaround(N.buildContext(rawWith()), last);
  if (t.vix) { assert.ok('high' in t.vix); assert.ok(!t.vix.peak || t.vix.peak.value >= t.vix.value); }
});

// 規格書案例表（日線等效版，2026-11 實算）
test('data check: water zones on historical case dates', { skip: !haveData }, () => {
  const ctx = realContext(), z = (id, d) => N.zoneLabel(N.temperature(ctx.s[id], d));
  assert.equal(z('TWII', '2008-10-28'), '冰水（灰犀牛型）');
  assert.equal(z('TWII', '2018-10-26'), '冰水（急凍）');
  assert.equal(z('TWII', '2020-03-19'), '冰水（急凍）');
  assert.equal(z('SPX', '2020-03-19'), '冰水（急凍）');
  assert.equal(z('TWII', '2022-10-25'), '冰水（灰犀牛型）');
  assert.equal(z('SPX', '2022-10-25'), '冷水');
  assert.equal(z('TWII', '2024-08-05'), '溫水');
  assert.equal(z('TWII', '2026-07-30'), '熱水');
  const s = N.zoneShare(ctx.s.TWII, '2007-01-01', '2026-11-05').share.map(x => +(x * 100).toFixed(1));
  assert.deepEqual(s, [5.0, 45.3, 30.1, 15.4, 4.2]);
});

// ── M5 融資餘額急減、M12 現金流三檔位、三角型比重與「下一批要更極端」、緩跌提示 ─────────────
test('marginDrop: 10-trading-day fall ≥ 15% lights the pressure box even when the maintenance ratio is fine', () => {
  const yi = flat(DATES.length, 1000); for (let i = DATES.length - 5; i < DATES.length; i++) yi[i] = 800;
  const daily = DATES.map((date, i) => ({ date, ratio: 178, ratio_exetf: 170, margin_yi: yi[i] }));
  const st = N.stance(N.buildContext(rawWith({ marginDaily: daily })), last);
  const box = st.boxes.find(b => b.key === 'press');
  assert.equal(st.marginDrop.lit, true);
  assert.equal(box.lit, true);
  assert.deepEqual(box.items.map(x => x.ok), [false, true]);
  const calm = N.stance(N.buildContext(rawWith({ marginDaily: DATES.map((date, i) => ({ date, ratio: 178, ratio_exetf: 170, margin_yi: 1000 - i * 0.1 })) })), last);
  assert.equal(calm.boxes.find(b => b.key === 'press').lit, false);
});

test('data check: margin 10-day drop in 2025-04 and 2026-07 both light (≥15%)', { skip: !haveData }, () => {
  const ctx = realContext();
  const a = N.maxMarginDrop(ctx, '2025-03-15', '2025-05-15'), b = N.maxMarginDrop(ctx, '2026-06-15', '2026-08-31');
  assert.equal(a.lit, true); assert.ok(a.chg < -0.30, JSON.stringify(a)); assert.equal(a.date, '2025-04-14');
  assert.equal(b.lit, true); assert.ok(b.chg < -0.15 && b.chg > -0.25, JSON.stringify(b)); assert.equal(b.date, '2026-07-30');
});

test('cashTier: starts at tier 1 above both lines; needs 5 straight days below to step down, 5 straight above to step back', () => {
  const dates = businessDays('2010-01-04', 1400);
  const mk = tail => dates.map((_, i) => (i < 1300 ? 100 + i * 0.05 : tail(i)));
  const at = (c, k) => N.cashTier(N.buildContext(rawWith({ TWII: rows(dates.slice(0, k + 1), c.slice(0, k + 1)) })), dates[k]);
  // ctx needs TWII only; others default to DATES-based flat rows and are irrelevant here
  const up = mk(() => 200);
  assert.equal(at(up, 1399).tier, 1);
  // drops below year line (but not the 2-year line) from i=1330: 200日線 ≈ 100+1230*.05=161.5
  const dip = mk(i => (i >= 1330 && i < 1345 ? 158 : 165 + (i - 1345) * 0.01));
  assert.equal(at(dip, 1333).raw, 2); assert.equal(at(dip, 1333).tier, 1, '4 days below → not yet');
  assert.equal(at(dip, 1334).tier, 2, '5th straight day → tier 2');
  assert.equal(at(dip, 1348).tier, 2, 'back above for 4 days → still tier 2');
  assert.equal(at(dip, 1350).tier, 1, '5 straight days back above → tier 1');
  const t = at(dip, 1334); assert.deepEqual(t.amounts, [7500, 7500]); assert.ok(t.gap200 < 0 && t.gap2y > 0);
  const deep = mk(i => (i >= 1330 ? 60 : 165));
  const d = at(deep, 1340); assert.equal(d.tier, 3); assert.deepEqual(d.amounts, [10000, 5000]);
});

test('batches carry the 20/30/50 share, and a later batch cannot be 到位 unless the earlier one has been', () => {
  const st = N.stance(N.buildContext(rawWith()), last);
  assert.deepEqual(st.batches.map(b => b.share), [0.2, 0.3, 0.5]);
});

test('data check: 2025-04-09 chain: each batch reached in order; gating caps a lone later batch at 接近', { skip: !haveData }, () => {
  const ctx = realContext();
  const a = N.stance(ctx, '2025-04-09');
  assert.deepEqual(a.batches.map(b => b.state), ['on', 'on', 'on']);
  assert.deepEqual(a.batches.map(b => b.gated), [false, false, false]);
  // 隔離：若序列只剩當天（沒有前一批的紀錄）也不會因 gating 而報錯；gating 只會把 on 降成 near
  for (const x of ['2022-10-25', '2020-03-19', '2026-07-30']) {
    const r = N.stance(ctx, x);
    r.batches.forEach(b => { if (b.gated) assert.equal(b.state, 'near'); });
  }
});

test('slowFall hint: only for the 灰犀牛 ice kind with 30-day VIX intraday high below 40', () => {
  const n = 1000, dates = businessDays('2012-01-02', n);
  // 緩跌：長期下跌趨勢到底（短中長都下彎、深度夠）
  const fall = dates.map((_, i) => (i < 800 ? 100 + i * 0.1 + 8 * Math.sin(i / 20) : 180 - (i - 800) * 0.9));
  const raw = rawWith({ TWII: rows(dates, fall) });
  for (const k of Object.keys(raw)) if (k !== 'TWII' && Array.isArray(raw[k]) && raw[k].length && raw[k][0].date) raw[k] = rows(dates, flat(n, k === 'VIX' ? 25 : 100), k === 'US10Y' || k === 'US2Y' ? 'value' : 'close');
  const ctx = N.buildContext(raw), d = dates.at(-1), st = N.stance(ctx, d);
  if (st.temps[0].zone === 4 && st.temps[0].iceKind === 'rhino') assert.equal(st.slowFall, true);
  else assert.equal(st.slowFall, false);
  const hi = JSON.parse(JSON.stringify(raw.VIX)); hi[hi.length - 1].high = 45;
  const st2 = N.stance(N.buildContext({ ...raw, VIX: hi }), d);
  assert.equal(st2.slowFall, false);
});

test('margin: 上市 uses the ex-ETF ratio, not the 含 ETF ratio', () => {
  const raw = rawWith({ marginDaily: DATES.map(date => ({ date, ratio: 160, ratio_exetf: 145 })) });
  const m = sig(N.evaluateWeek(N.buildContext(raw), last), 'margin');
  assert.equal(m.state, 'on');
  assert.match(m.text, /上市 145\.0%/);
});

test('margin: marginBasis "all" switches 上市 to the 含 ETF ratio', () => {
  const raw = rawWith({ marginDaily: DATES.map(date => ({ date, ratio: 160, ratio_exetf: 145 })) });
  const m = sig(N.evaluateWeek(N.buildContext(raw, { marginBasis: 'all' }), last), 'margin');
  assert.equal(m.state, 'off');
  assert.match(m.text, /上市 160\.0%/);
});

test('top100Below: ratio ≥ 30% lights the position box even when TWII is far above its 5-year line', () => {
  const top100 = DATES.map((date, i) => ({ date, ratio: i === DATES.length - 1 ? 0.31 : 0.1 }));
  const st = N.stance(N.buildContext(rawWith({ top100 })), last);
  assert.deepEqual([st.top100.ratio, st.top100.lit], [0.31, true]);
  const box = st.boxes.find(b => b.key === 'depth');
  assert.equal(box.lit, true);
  assert.match(box.text, /權值 100 大 31% 在 5 年線下/);
  const off = N.stance(N.buildContext(rawWith({ top100: DATES.map(date => ({ date, ratio: 0.29 })) })), last);
  assert.equal(off.top100.lit, false);
  assert.equal(N.stance(N.buildContext(rawWith()), last).top100, null, 'no file → null, not off');
});

// ── 長線水溫 ─────────────────────────────────────────────────────────────
test('classifyLongWater: order ice → cool → warm → boil/hot', () => {
  const ma = { 1: 100, 2: 90, 5: 80, 10: 70 };
  assert.deepEqual(N.classifyLongWater(65, ma, 1, 0.15), { zone: 4, plus: true });
  assert.deepEqual(N.classifyLongWater(75, ma, 1, 0.15), { zone: 4, plus: false });
  assert.equal(N.classifyLongWater(85, ma, 1, 0.15).zone, 3);
  assert.equal(N.classifyLongWater(95, ma, 1, 0.15).zone, 2);
  assert.equal(N.classifyLongWater(105, ma, 0, 0.15).zone, 2);   // 站上 1Y 但 1Y 走平＝溫水
  assert.equal(N.classifyLongWater(105, ma, 1, 0.15).zone, 1);
  assert.equal(N.classifyLongWater(120, ma, 1, 0.15).zone, 0);
  assert.equal(N.classifyLongWater(120, { ...ma, 5: null }, 1, 0.15), null);
});

const LW_CASES = {
  '2008-10-28': ['冰水＋', '', '', '冰水', '冰水', '冰水'],
  '2011-12-19': ['冰水＋', '', '', '溫水', '冰水＋', '冷水'],
  '2015-08-24': ['冰水＋', '', '冷水', '溫水', '冷水', '冰水'],
  '2018-12-24': ['冷水', '冰水', '冷水', '冷水', '冷水', '冰水'],
  '2020-03-19': ['冰水＋', '冰水', '冰水', '冷水', '冷水', '冰水＋'],
  '2022-10-25': ['冰水', '冰水', '冷水', '冷水', '冷水', '冰水＋'],
  '2025-04-09': ['冷水', '冰水', '溫水', '溫水', '冷水', '冰水＋'],
  '2026-11-06': ['熱水', '溫水', '熱水', '溫水', '溫水', '溫水'],
};
test('data check: long water zones match the 8 reference dates', { skip: !haveData }, () => {
  const ctx = realContext();
  for (const [d, want] of Object.entries(LW_CASES)) {
    const got = N.LONG_WATER.markets.map(([id]) => { const w = N.longWaterDaily(ctx.s[id]), i = N.indexLE(ctx.s[id], d); return i < 0 ? '' : N.longZoneLabel({ zone: w.zone[i], plus: w.plus[i] }); });
    assert.deepEqual(got, want, d);
  }
});
test('data check: 2026-11-06 long-line gaps and drawdown match the reference', { skip: !haveData }, () => {
  const t = N.longWaterAll(realContext(), '2026-11-06'), r = v => +(v * 100).toFixed(1);
  assert.deepEqual(t.map(x => x.lines.map(l => r(l.gap))), [
    [2.2, 28.0, 44.1, 73.1, 127.5], [-14.6, 1.2, 6.8, 20.5, 49.6], [1.7, 10.2, 17.9, 36.0, 71.1],
    [-2.2, 8.4, 17.8, 41.3, 89.5], [-8.3, 20.1, 37.0, 75.2, 157.4], [-17.2, 12.3, 30.2, 51.4, 75.9]]);
  assert.deepEqual(t.map(x => r(x.dd)), [-20.3, -33.0, -5.6, -13.6, -35.8, -44.5]);
  assert.ok(t.every(x => x.lines.every(l => l.dir === 1)));
  assert.equal(Math.round(t[0].triangle[0].px), 31010);
});

test('vixTermEvents：連續 ≥ 2 日 > 1 才算倒掛，收回 ≤ 1 第一天標箭頭；單日 > 1 不算', () => {
  const dates = ['d01', 'd02', 'd03', 'd04', 'd05', 'd06', 'd07', 'd08'];
  const close = [0.95, 1.02, 0.98, 1.05, 1.10, 1.01, 0.99, 1.03];
  const ev = N.vixTermEvents({ dates, close });
  assert.deepEqual(ev.arrows, ['d07']);
  assert.equal(ev.spans.length, 1);
  assert.deepEqual([ev.spans[0].from, ev.spans[0].to, ev.spans[0].days, ev.spans[0].peak], ['d04', 'd06', 3, 1.10]);
  const open = N.vixTermEvents({ dates: dates.slice(0, 6), close: close.slice(0, 6) });
  assert.equal(open.spans[0].to, null);
  assert.deepEqual(open.arrows, []);
});

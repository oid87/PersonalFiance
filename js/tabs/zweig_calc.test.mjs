import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from './zweig_calc.mjs';

const day = i => new Date(Date.UTC(2020, 0, 1) + i * 86400000).toISOString().slice(0, 10);
// 由上漲佔比（%）造一個市場；收盤每天 +1。
const market = ratios => C.buildMarket(ratios.map((r, i) => ({ date: day(i), up: r * 10, down: 1000 - r * 10 })),
  ratios.map((_, i) => ({ date: day(i), close: 100 + i })));
const flat = (n, v = 50) => Array(n).fill(v);

test('buildMarket: drops empty rows, sorts, carries missing close forward', () => {
  const m = C.buildMarket([{ date: '2020-01-03', up: 30, down: 70 }, { date: '2020-01-02', up: 65, down: 35 }, { date: '2020-01-04', up: 0, down: 0 }, { date: '2020-01-05', up: null, down: 3 }],
    [{ date: '2020-01-02', close: 10 }]);
  assert.deepEqual(m.dates, ['2020-01-02', '2020-01-03']);
  assert.deepEqual(m.ratio, [65, 30]);
  assert.deepEqual(m.close, [10, 10]);
});

test('ema uses 2/(n+1) seeded with the first value', () => {
  const z = C.ema([50, 61, 50], 10);
  assert.equal(z[0], 50);
  assert.ok(Math.abs(z[1] - 52) < 1e-12);
  assert.ok(Math.abs(z[2] - (52 - 4 / 11)) < 1e-12);
});

test('thrust fires once per round inside the window, countdown resets on a new low', () => {
  const m = market([...flat(35), ...flat(4, 10), ...flat(20, 90)]);
  const r = C.runZweig(m);
  assert.equal(r.events.length, 1);
  const e = r.events[0];
  assert.ok(r.z[e.i] >= 61.5 && r.z[e.i - 1] < 61.5);
  assert.equal(e.days, e.i - e.from);
  assert.ok(r.z[e.from] < 40 && r.z[e.from + 1] >= 40);
  assert.equal(r.stage[e.i], 0);                       // 成立後倒數結束
  assert.ok(e.low <= r.z[e.from]);
});

test('too slow = no thrust; stages go 1 → 2 → 3 → 0', () => {
  const m = market([...flat(35), ...flat(4, 10), ...flat(30, 60)]);
  const r = C.runZweig(m, { hi: 59.9 });
  assert.equal(r.events.length, 0);
  const from = r.z.findLastIndex(x => x < 40);
  assert.deepEqual(r.stage.slice(from, from + 12), [1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 0]);
});

test('window boundary: day win counts, day win+1 does not', () => {
  const m = market([...flat(35), ...flat(4, 10), ...flat(20, 90)]);
  const d = C.runZweig(m).events[0].days;
  assert.equal(C.runZweig(m, { win: d }).events.length, 1);
  assert.equal(C.runZweig(m, { win: d - 1 }).events.length, 0);
});

test('warm-up: no signal in the first len*3 rows', () => {
  assert.equal(C.runZweig(market([...flat(5, 10), ...flat(20, 95)])).events.length, 0);
});

test('neededRatio lands exactly on the high line', () => {
  const p = C.DEFAULTS, need = C.neededRatio(52.3, p, 3);
  assert.ok(Math.abs(C.ema([52.3, need, need, need], p.len).at(-1) - p.hi) < 1e-9);
  assert.equal(C.neededRatio(52, p, 0), null);
});

test('currentStatus: countdown / fired / expired / idle', () => {
  const base = [...flat(35), ...flat(4, 10), ...flat(20, 90)];
  const at = n => { const m = market(base.slice(0, n)); return C.currentStatus(m, C.runZweig(m)); };
  const e = C.runZweig(market(base)).events[0];
  assert.equal(at(e.i + 1).state, 'fired');
  assert.equal(at(e.i + 2).state, 'idle');
  assert.equal(at(e.i + 2).sinceEvent, 1);
  const c = at(e.i);
  assert.equal(c.state, 'countdown');
  assert.equal(c.remain, 10 - (e.days - 1));
  const slow = [...flat(35), ...flat(4, 10), ...flat(30, 60)], m = market(slow), r = C.runZweig(m), from = r.z.findLastIndex(x => x < 40);
  const m2 = market(slow.slice(0, from + 11));
  assert.equal(C.currentStatus(m2, C.runZweig(m2)).state, 'expired');
});

test('stats, scan, runs', () => {
  const m = market([...flat(35), ...flat(4, 10), ...flat(40, 90)]), r = C.runZweig(m), e = r.events[0];
  const s = C.eventStats(m, r, 20);
  assert.equal(s.n, 1);
  assert.ok(Math.abs(s.median - 20 / m.close[e.i]) < 1e-12);
  assert.equal(s.base.n, m.dates.length - 20 - r.first);
  assert.equal(C.eventStats(m, r, 120).median, null);
  assert.deepEqual(C.scanHigh(m, { ...C.DEFAULTS, hi: 60 }, 20, [55, 60]).map(x => x.hi), [55, 60]);
  assert.deepEqual(C.stageRuns([0, 1, 1, 2, 0, 3]), [[1, 2, 1], [3, 3, 2], [5, 5, 3]]);
  assert.equal(C.median([1, 2, 3, 4]), 2.5);
});

// 用 repo 的真實資料核對（只看已固定的歷史區間；日後新增資料不會讓這裡失敗）。
const read = f => JSON.parse(readFileSync(new URL(`../../data/${f}`, import.meta.url))).data;
test('real data: TW events with original thresholds up to 2026-12-24', () => {
  const cut = rows => rows.filter(r => r.date <= '2026-12-24');
  const tw = C.buildMarket(cut(read('tw_daily_stats.json')), read('TWII.json'));
  const r = C.runZweig(tw);
  assert.deepEqual(r.events.map(e => e.date), ['2015-09-03', '2020-04-07', '2021-02-22', '2025-04-29']);
  assert.equal(C.runZweig(tw, { hi: 58 }).events.length, 14);
  const s = C.currentStatus(tw, r);
  assert.deepEqual([s.state, s.remain, s.lastLowDate], ['countdown', 3, '2026-12-15']);
});

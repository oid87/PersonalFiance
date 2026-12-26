// Zweig 廣度推力（Zweig Breadth Thrust）純計算，不碰 DOM。
// 上漲佔比 = 上漲家數 ÷（上漲＋下跌），平盤不計；Zweig 線 = 上漲佔比的 N 日 EMA（α = 2/(N+1)，第一筆當起點）。
// 跌破低檔線開始倒數（途中再跌破就重新算），期限內升到高檔線以上＝推力成立，一輪只算一次。
export const DEFAULTS = Object.freeze({ len: 10, lo: 40, hi: 61.5, win: 10 });
export const HORIZONS = Object.freeze([20, 60, 120]);
export const HI_SCAN = Object.freeze([55, 56, 57, 58, 59, 60, 61.5]);
const finite = v => typeof v === 'number' && Number.isFinite(v);

/** rows: [{date, up, down}]；px: [{date, close}]。沒有漲跌家數的日子丟掉；缺收盤沿用前一日。 */
export function buildMarket(rows, px) {
  const close = new Map((px ?? []).filter(r => finite(r?.close) && r.close > 0).map(r => [r.date, r.close]));
  const m = { dates: [], up: [], down: [], ratio: [], close: [] };
  let last = null;
  for (const r of [...(rows ?? [])].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    if (!finite(r?.up) || !finite(r?.down) || r.up + r.down <= 0) continue;
    last = close.get(r.date) ?? last;
    m.dates.push(r.date); m.up.push(r.up); m.down.push(r.down);
    m.ratio.push(r.up / (r.up + r.down) * 100); m.close.push(last);
  }
  return m;
}

export function ema(xs, n) {
  const a = 2 / (n + 1), out = [];
  for (const x of xs) out.push(out.length ? out.at(-1) + a * (x - out.at(-1)) : x);
  return out;
}

/** 逐日狀態：count＝離最後一次低於低檔線幾個交易日；stage 1／2／3＝倒數前／中／後段，0＝沒有倒數。 */
export function runZweig(m, params = DEFAULTS) {
  const p = { ...DEFAULTS, ...params }, z = ema(m.ratio, p.len), first = p.len * 3;
  const count = [], stage = [], events = [];
  let c = Infinity, done = true, armedAt = null, low = null;
  for (let i = 0; i < z.length; i++) {
    if (i >= first) {
      if (z[i] < p.lo) {
        if (done || c > p.win) low = null;
        c = 0; done = false; armedAt = i; low = low == null ? z[i] : Math.min(low, z[i]);
      } else c++;
      if (!done && c <= p.win && z[i] >= p.hi) { events.push({ i, date: m.dates[i], from: armedAt, days: c, low, z: z[i] }); done = true; }
    }
    const remain = p.win - c;
    count.push(c);
    stage.push(done || c > p.win ? 0 : remain > p.win * 2 / 3 ? 1 : remain > p.win / 3 ? 2 : 3);
  }
  return { params: p, z, first, count, stage, events };
}

/** 剩 remain 天、平均每天要有多少 % 股票上漲，才會剛好在最後一天升到 hi。 */
export function neededRatio(z, p, remain) {
  if (remain <= 0) return null;
  const k = (1 - 2 / (p.len + 1)) ** remain;
  return (p.hi - z * k) / (1 - k);
}

export function currentStatus(m, r) {
  const i = m.dates.length - 1;
  if (i < 0) return null;
  const p = r.params, ev = r.events.at(-1) ?? null, armed = r.stage[i] > 0;
  const remain = armed ? p.win - r.count[i] : 0;
  let lastLow = null;
  for (let k = i; k >= r.first; k--) if (r.z[k] < p.lo) { lastLow = k; break; }
  return { i, date: m.dates[i], z: r.z[i], ratio: m.ratio[i], up: m.up[i], down: m.down[i], armed, remain,
    state: ev?.i === i ? 'fired' : armed ? (remain > 0 ? 'countdown' : 'expired') : 'idle',
    needed: armed ? neededRatio(r.z[i], p, remain) : null,
    lastLowDate: lastLow == null ? null : m.dates[lastLow], lastLowZ: lastLow == null ? null : r.z[lastLow],
    lastEvent: ev, sinceEvent: ev ? i - ev.i : null };
}

/** 倒數色塊：把連續同一階段的日子併成一段 [起, 迄, 階段]。 */
export function stageRuns(stage) {
  const out = [];
  for (let i = 0; i < stage.length; i++) {
    if (!stage[i]) continue;
    const l = out.at(-1);
    if (l && l[1] === i - 1 && l[2] === stage[i]) l[1] = i; else out.push([i, i, stage[i]]);
  }
  return out;
}

export function forwardReturn(m, i, h) {
  const a = m.close[i], b = m.close[i + h];
  return finite(a) && finite(b) ? b / a - 1 : null;
}
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
}
const summary = xs => ({ n: xs.length, median: median(xs), up: xs.filter(x => x > 0).length, min: xs.length ? Math.min(...xs) : null });

/** 成立後 h 個交易日報酬（成立日收盤起算），與「同期間隨便哪一天」比較。 */
export function eventStats(m, r, h) {
  const ret = r.events.map(e => forwardReturn(m, e.i, h)).filter(finite), base = [];
  for (let i = r.first; i + h < m.close.length; i++) { const x = forwardReturn(m, i, h); if (x != null) base.push(x); }
  return { ...summary(ret), base: summary(base) };
}

/** 只換高檔線，其他參數不變：看結果是不是只在某一個門檻才好看。 */
export function scanHigh(m, params, h, his = HI_SCAN) {
  return [...new Set([...his, params.hi])].filter(hi => hi > params.lo).sort((a, b) => a - b).map(hi => {
    const r = runZweig(m, { ...params, hi });
    return { hi, events: r.events.length, ...eventStats(m, r, h) };
  });
}

/** 倒數開始過幾輪、Zweig 線有幾 % 的日子在高／低檔線外。 */
export function occupancy(r) {
  const zs = r.z.slice(r.first), n = zs.length || 1;
  let rounds = 0, open = -Infinity;
  for (let i = r.first; i < r.z.length; i++) if (r.z[i] < r.params.lo) { if (i - open > r.params.win) rounds++; open = i; }
  return { below: zs.filter(x => x < r.params.lo).length / n, above: zs.filter(x => x >= r.params.hi).length / n, rounds };
}

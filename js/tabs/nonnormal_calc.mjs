// 極端狀態儀表板 — 純函式引擎（無 DOM、無 fetch）。js/tabs/nonnormal.js 與 scripts/research/backtest_nonnormal.mjs 共用。
// 每個閾值都標 src：'ref'（常見的市場經驗門檻）或 'project'（本專案定義），
// 自訂部分的理由見 docs/research/nonnormal-dashboard.md。描述性風險儀表板，不產生買賣指令。
//
// 防未來函數：每週的評估日只用「評估日當天或之前」的資料（lookup ≤ date）；均線、20 日高低點都以
// 該序列自己的交易日往回算。序列最新一筆距評估日超過 staleDays 個日曆日 → 該訊號 unavailable，
// 不當成未亮燈。
import { mergeRatio } from './marginalert_calc.mjs';

const DAY = 86400000;
const finite = v => typeof v === 'number' && Number.isFinite(v);
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const iso = t => new Date(t).toISOString().slice(0, 10);

export const P = Object.freeze({
  maShort: 100,       // 短均線（100 個交易日）。使用者偏好 100/200/400（也可用季線／年線／兩年線 60/240/480）
  maLong: 200,        // 長均線（200 個交易日）
  ma2y: 400,          // 超長均線（400 個交易日）
  window: 20,         // 「急跌／急漲／一個月內」的計算期間：20 個交易日內的高低點（本專案定義）
  slopeLag: 20,       // 均線方向：與 20 個交易日前的均線比較（本專案定義）
  soxShock: 0.15,     // 費半急跌 > 15–20%（取下緣）
  soxDayDrop: 0.05,   // 費半盤中跌 5% → 隔天台股大機率受牽動（只當註記）
  spxShock: 0.05,     // S&P 500 崩跌 > 5%
  yieldJump: 0.25,    // 本專案：10Y 在 20 個交易日內自低點上升 ≥ 25bp（經驗上只說「快速上升」）
  dxyPoints: 5,       // 美元指數一個月內移動 > 5 點
  goldJump: 0.05,     // 黃金急漲 > 5%
  oilMove: 0.20,      // 油價急漲／急跌 > 20%
  vix: [15, 20, 30, 40], // VIX 五個區間的分界
  margin: [166, 150, 140, 130], // 融資維持率分層
  staleDays: 10,      // 本專案：資料比評估日舊超過 10 個日曆日即 unavailable
  horizonWeeks: 13,   // 回測：亮燈後看 13 週（約一季）的加權最大跌幅
  ddHit: 0.10,        // 回測：13 週內最大跌幅 ≥ 10% 算「之後真的出現明顯下跌」
});

// 資料檔。ref:true 只顯示、不計入共振。
export const SERIES = [
  { id: 'SOX', file: 'SOX.json', label: '費半（^SOX）' },
  { id: 'SPX', file: 'VOO.json', label: 'S&P 500（VOO）' },
  { id: 'NDX', file: 'QQQ.json', label: '那斯達克 100（QQQ）' },
  { id: 'KOSPI', file: 'KS11.json', label: '韓國綜合指數' },
  { id: 'N225', file: 'N225.json', label: '日經 225', ref: true },
  { id: 'HSI', file: 'HSI.json', label: '恆生指數', ref: true },
  { id: 'SSE', file: 'SSE.json', label: '上證指數', ref: true },
  { id: 'STOXX50E', file: 'STOXX50E.json', label: '歐洲 Stoxx 50', ref: true },
  { id: 'US10Y', file: 'US10Y.json', label: '美國 10 年期殖利率', field: 'value', unit: '%' },
  { id: 'US2Y', file: 'US2Y.json', label: '美國 2 年期殖利率', field: 'value', unit: '%', ref: true },
  { id: 'DXY', file: 'DXY.json', label: '美元指數' },
  { id: 'GOLD', file: 'GCF.json', label: '黃金期貨' },
  { id: 'OIL', file: 'BRENT.json', label: '布蘭特原油' },
  { id: 'VIX', file: 'VIX.json', label: 'VIX' },
  { id: 'VXN', file: 'VXN.json', label: 'VXN', ref: true },
  { id: 'VIX_TERM', file: 'vix_term.json', label: 'VIX／VIX3M 期限結構', field: 'ts_ratio', ref: true },
  { id: 'FG', file: 'fear_greed.json', label: 'CNN 恐懼貪婪指數', field: 'value', ref: true },
  { id: 'US_BREADTH20', file: 'breadth.json', label: 'S&P 500 成分股站上 20 日線比例', field: 'above20_pct', ref: true },
  { id: 'US_BREADTH', file: 'breadth.json', label: '美股市場廣度（S&P 500 成分股站上 200 日線比例）', field: 'above200_pct', ref: true },
  { id: 'BTC', file: 'BTC.json', label: '比特幣', ref: true },
  { id: 'MARGIN_DIST', file: 'tw_margin_stock_dist.json', label: '個股融資維持率低於 150% 的融資金額占比（估算）', field: 'lt150', ref: true },
  { id: 'TWII', file: 'TWII.json', label: '加權指數' },
  { id: 'TWOII', file: 'TWOII.json', label: '櫃買指數' },
];
export const EXTRA_FILES = { marginMm: 'taiwan_margin_ratio_mm.json', marginDaily: 'taiwan_margin_ratio.json', tpex: 'tpex_margin.json', breadth: 'tw_breadth_ls.json', daily: 'tw_daily_stats.json', top100: 'tw_top100_ma5y.json' };

// 兩個本專案的定義選擇，預設值在看歷史案例前依原則決定；回測 CLI 會列出四種組合的敏感度。
//   trendSlope：國際股市「轉弱」＝跌破短均線「且均線下彎」（費半趨勢：跌破均線且長期向下）。
//               false＝只看跌破。櫃買不受影響：櫃買「跌破均線」就提高警覺。
//   breadthDivergence：廣度收窄只在「加權仍在短均線上」時成立（指數強、個股弱）。false＝偏空多於偏多即成立。
//   marginBasis：上市融資維持率口徑，'ex'＝排除 ETF（預設，規則原文的分層以此口徑講）、'all'＝含 ETF。
export const DEFAULT_OPTS = Object.freeze({ trendSlope: true, breadthDivergence: true, marginBasis: 'ex' });
export const MARGIN_BASIS = { ex: '排除 ETF', all: '含 ETF' };

// ── VIX／VIX3M 期限結構（不計分）────────────────────────────────────────────
// 比值 > 1＝倒掛（近 30 日比近 3 個月更恐慌）。「真的倒掛」＝連續 ≥ 2 個交易日收盤 > 1；之後第一個收盤 ≤ 1 的日子＝解除（綠箭頭）。
export const VIX_TERM = Object.freeze({ inv: 1, flat: 0.9, minDays: 2, recent: 10 });
/** s＝VIX_TERM 序列。回傳 { spans:[{from,to,days,peak}], arrows:[date] }；最後一段若尚未解除，to＝null。 */
export function vixTermEvents(s) {
  const spans = [], arrows = [];
  if (!s) return { spans, arrows };
  let start = -1;
  for (let i = 0; i <= s.close.length; i++) {
    const on = i < s.close.length && s.close[i] > VIX_TERM.inv;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      const n = i - start;
      if (n >= VIX_TERM.minDays) {
        const seg = s.close.slice(start, i);
        spans.push({ from: s.dates[start], to: i < s.close.length ? s.dates[i - 1] : null, days: n, peak: Math.max(...seg) });
        if (i < s.close.length) arrows.push(s.dates[i]);
      }
      start = -1;
    }
  }
  return { spans, arrows };
}
/** 目前狀態：key＝inv（倒掛）／inv1（倒掛第 1 天，尚未確認）／cleared（近 10 個交易日內剛解除）／flat（0.9–1 趨平）／normal。 */
export function vixTermState(s, d) {
  const i = s ? indexLE(s, d) : -1;
  if (i < 0) return null;
  const v = s.close[i], ev = vixTermEvents({ dates: s.dates.slice(0, i + 1), close: s.close.slice(0, i + 1) });
  const last = ev.spans.at(-1), arrow = ev.arrows.at(-1);
  const ago = arrow ? i - s.dates.indexOf(arrow) : Infinity;
  const key = last && last.to === null ? 'inv' : v > VIX_TERM.inv ? 'inv1' : ago < VIX_TERM.recent ? 'cleared' : v >= VIX_TERM.flat ? 'flat' : 'normal';
  return { key, value: v, date: s.dates[i], arrow, last, ...ev };
}

// ── series features ───────────────────────────────────────────────────────
function rollingMean(c, len) {
  const out = new Array(c.length).fill(null);
  let s = 0;
  for (let i = 0; i < c.length; i++) {
    s += c[i];
    if (i >= len) s -= c[i - len];
    if (i >= len - 1) out[i] = s / len;
  }
  return out;
}
function rollingExtreme(c, len, pick) {
  const out = new Array(c.length).fill(null);
  for (let i = 0; i < c.length; i++) {
    let v = c[i];
    for (let j = Math.max(0, i - len + 1); j < i; j++) v = pick(v, c[j]);
    out[i] = v;
  }
  return out;
}

/** rows [{date, close|value, low?}] → feature series. Rows with a non-finite value are dropped, never filled. */
export function buildSeries(rows = [], field = 'close') {
  const pts = rows.filter(r => r && typeof r.date === 'string' && finite(r[field]))
    .map(r => ({ date: r.date, v: r[field], low: finite(r.low) ? r.low : null, high: finite(r.high) ? r.high : null }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .filter((r, i, a) => i === 0 || r.date !== a[i - 1].date);
  const close = pts.map(p => p.v);
  return {
    dates: pts.map(p => p.date), close, low: pts.map(p => p.low), high: pts.map(p => p.high),
    ma: { [P.maShort]: rollingMean(close, P.maShort), [P.maLong]: rollingMean(close, P.maLong), [P.ma2y]: rollingMean(close, P.ma2y) },
    hi: rollingExtreme(close, P.window, Math.max), lo: rollingExtreme(close, P.window, Math.min),
  };
}

/** Index of the last row with date ≤ d, or -1. */
export function indexLE(s, d) {
  let lo = 0, hi = s.dates.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (s.dates[m] <= d) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}

/** Feature snapshot of series s as of date d. null = no data yet; {stale:true} = last row too old. */
export function at(s, d) {
  if (!s) return null;
  const i = indexLE(s, d);
  if (i < 0) return null;
  if (days(s.dates[i], d) > P.staleDays) return { stale: true, date: s.dates[i] };
  const c = s.close[i], ma = k => s.ma[k][i];
  return {
    i, date: s.dates[i], close: c, maS: ma(P.maShort), maL: ma(P.maLong), maXL: ma(P.ma2y),
    maSPrev: i >= P.slopeLag ? s.ma[P.maShort][i - P.slopeLag] : null,
    hi20: s.hi[i], lo20: s.lo[i],
    ddHigh: s.hi[i] > 0 ? c / s.hi[i] - 1 : null,   // 距 20 日高點（負值＝跌幅）
    upLow: s.lo[i] > 0 ? c / s.lo[i] - 1 : null,    // 距 20 日低點（正值＝漲幅）
  };
}
const usable = f => f && !f.stale;
const below = (f, k = 'maS') => (usable(f) && finite(f[k]) ? f.close < f[k] : null);
/** 國際股市「轉弱」：跌破短均線；opts.trendSlope 時另需短均線比 20 個交易日前低。null＝均線方向還算不出來。 */
function weakTrend(ctx, f) {
  if (!(f.close < f.maS)) return false;
  if (!ctx.opts.trendSlope) return true;
  return finite(f.maSPrev) ? f.maS < f.maSPrev : null;
}
const trendText = (ctx, f) => `${f.close < f.maS ? '低於' : '高於'} ${P.maShort} 日線 ${pct(f.close / f.maS - 1)}${finite(f.maSPrev) ? `｜均線${f.maS < f.maSPrev ? '下彎' : '上揚'}` : ''}`;

/** % change of s from the last close on/before (d − n calendar days) to the last close on/before d. */
export function changeSince(s, d, n) {
  const a = at(s, d), b = s ? indexLE(s, iso(Date.parse(d) - n * DAY)) : -1;
  if (!usable(a) || b < 0 || !(s.close[b] > 0)) return null;
  return a.close / s.close[b] - 1;
}
/** Worst single-day (low ÷ previous close − 1) in the 7 calendar days ending d. */
export function worstDayDrop(s, d) {
  const i = indexLE(s, d);
  let worst = null;
  for (let j = i; j > 0 && days(s.dates[j], d) < 7; j--) {
    const low = finite(s.low[j]) ? s.low[j] : s.close[j], r = low / s.close[j - 1] - 1;
    if (worst === null || r < worst) worst = r;
  }
  return worst;
}

// ── context ───────────────────────────────────────────────────────────────
/** raw: { SOX:[rows], SPX:[rows], …, marginMm:[rows], marginDaily:[rows], breadth:[rows] } (JSON .data arrays). */
export function buildContext(raw = {}, opts = {}) {
  const s = {};
  for (const def of SERIES) s[def.id] = buildSeries(raw[def.id] || [], def.field || 'close');
  const merged = mergeRatio(raw.marginMm || [], raw.marginDaily || []).rows;
  // 上市維持率採「排除 ETF」口徑（分子去掉 ETF、分母不變）：規則原文的 166／150／140／130 是以排除 ETF 的數據商口徑講的。
  // 歷史取 _mm 檔，每日增量取 taiwan_margin_ratio.json 的 ratio_exetf（2026-11 起才有），同日以每日檔為準。
  const exRows = new Map();
  for (const r of [...(raw.marginMm || []), ...(raw.marginDaily || [])]) if (finite(r?.ratio_exetf)) exRows.set(r.date, { date: r.date, ratio_exetf: r.ratio_exetf });
  s.MARGIN_EX = buildSeries([...exRows.values()].sort((a, b) => (a.date < b.date ? -1 : 1)), 'ratio_exetf');
  s.MARGIN_ALL = buildSeries(merged, 'ratio');
  s.MARGIN = opts.marginBasis === 'all' ? s.MARGIN_ALL : s.MARGIN_EX;
  s.MARGIN_YI = buildSeries(raw.marginDaily || [], 'margin_yi');   // 上市融資餘額（億元）
  s.MARGIN_OTC = buildSeries(raw.tpex || [], 'ratio_all');   // 上櫃（含 ETF），分母 2026-08-24 起才有
  const breadth = (raw.breadth || []).filter(r => finite(r?.bull) && finite(r?.bear)).sort((a, b) => (a.date < b.date ? -1 : 1));
  s.BREADTH = { dates: breadth.map(r => r.date), rows: breadth };
  s.BREADTH_PCT = buildSeries(breadth.filter(r => r.bull + r.bear > 0).map(r => ({ date: r.date, close: (r.bull / (r.bull + r.bear)) * 100 })));
  // 台股每日統計（上市＋上櫃）：跌停家數、近 22 個交易日的無觀察類股天數。儀表板只用 NO_OBS.from 起（更早的在「過往觀察」頁）
  const daily = (raw.daily || []).filter(r => typeof r?.date === 'string' && finite(r.limit_down)).sort((a, b) => (a.date < b.date ? -1 : 1));
  s.LIMIT_DOWN = buildSeries(daily.filter(r => r.date >= NO_OBS.from).map(r => ({ date: r.date, close: r.limit_down })));
  const obs = daily.filter(r => finite(r.no_obs));
  const noObs = obs.map((r, i) => ({ date: r.date, close: obs.slice(Math.max(0, i - NO_OBS.window + 1), i + 1).reduce((a, x) => a + x.no_obs, 0), flag: r.no_obs }))
    .filter(r => r.date >= NO_OBS.from);
  s.NO_OBS = buildSeries(noObs);
  s.NO_OBS.flags = noObs.map(r => r.flag);
  // 權值 100 大收盤低於 5 年線的比例（0–1；成分＝現在的市值前 100 檔，有存活者偏差，見 docs）
  s.TOP100 = buildSeries(raw.top100 || [], 'ratio');
  const last = s.TWII.dates.at(-1) || null, lastUs = s.SPX.dates.at(-1) || null;
  return { s, opts: { ...DEFAULT_OPTS, ...opts }, lastDate: [last, lastUs].filter(Boolean).sort().at(-1) || null };
}
function breadthAt(ctx, d) {
  const b = ctx.s.BREADTH, i = indexLE(b, d);
  if (i < 0) return null;
  if (days(b.dates[i], d) > P.staleDays) return { stale: true, date: b.dates[i] };
  return b.rows[i];
}

// ── zones / tiers ───────────────────────────────────────────────────────
export const VIX_ZONES = [
  { max: 15, label: '< 15 極度平靜', action: '正常策略' },
  { max: 20, label: '15–20 正常', action: '正常策略' },
  { max: 30, label: '20–30 不安', action: '注意資金' },
  { max: 40, label: '30–40 恐慌', action: '先不亂賣；突破 30 準備資金' },
  { max: 45, label: '40–45 明顯恐慌', action: '極端情境 1 的條件之一' },
  { max: 50, label: '45–50', action: '極端情境 2 的條件之一' },
  { max: 60, label: '50–60 極度恐慌', action: '極端情境 3 的條件之一' },
  { max: Infinity, label: '≥ 60 歷史級崩跌', action: '極罕見' },
];
export const vixZone = v => (finite(v) ? VIX_ZONES.findIndex(z => v < z.max) : -1);

export const MARGIN_TIERS = [
  { min: 166, label: '≥ 166% 無壓力' },
  { min: 150, label: '150–166%' },
  { min: 140, label: '< 150% 承壓' },
  { min: 135, label: '< 140% 接近追繳' },
  { min: 130, label: '< 135% 追繳擴大' },
  { min: -Infinity, label: '< 130% 斷頭（強烈反向）' },
];
export const marginTier = r => (finite(r) ? MARGIN_TIERS.findIndex(t => r >= t.min) : -1);

// 無觀察類股：近 22 個交易日（約一個月）裡，沒有任何「帶量創短期新高」族群、且這類股票占比落在過去一年最低 4% 的天數（定義見 scripts/fetch_tw_daily_stats.py）。
export const NO_OBS = Object.freeze({ window: 22, start: 3, limitDownExtreme: 300, from: '2020-01-01' });
export const NO_OBS_TIERS = [
  { min: 0, label: '0 天 正常' },
  { min: 1, label: '1 天 提高注意' },
  { min: 2, label: '2 天 檢視 ETF 的走勢與位階' },
  { min: 3, label: '3–4 天 極端情境 2 的條件之一' },
  { min: 5, label: '≥ 5 天（約四分之一的交易日）極度恐慌' },
];
export const noObsTier = n => (finite(n) ? NO_OBS_TIERS.findLastIndex(t => n >= t.min) : -1);
/** 近 22 個交易日無觀察類股天數、目前連續天數與資料日。null＝沒有資料或過期。 */
export function noObsNow(ctx, d) {
  const s = ctx.s.NO_OBS, f = at(s, d);
  if (!usable(f)) return null;
  let streak = 0;
  for (let j = f.i; j >= 0 && s.flags[j] === 1; j--) streak++;
  return { count: f.close, streak, date: f.date, tier: noObsTier(f.close) };
}

// ── signals ───────────────────────────────────────────────────────────────
const pct = (x, d = 1) => (finite(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)}%` : '—');
const na = (f, why) => ({ state: 'na', reason: f?.stale ? `資料停在 ${f.date}` : why || '尚無資料' });
const on = b => (b ? 'on' : 'off');
/** 美股大盤（S&P 500、那斯達克）：20 日內自高點跌 ≥ 5% 或轉弱。 */
function usStock(ctx, s, d) {
  const f = at(s, d);
  if (!usable(f) || !finite(f.maS)) return na(f);
  const shock = f.ddHigh <= -P.spxShock, weak = weakTrend(ctx, f), tags = [];
  if (weak === null && !shock) return na(null, '均線方向尚無法計算');
  if (shock) tags.push('崩跌 > 5%');
  return { state: on(shock || weak), asOf: f.date, value: f.close, text: `距 20 日高 ${pct(f.ddHigh)}｜${trendText(ctx, f)}`, tags };
}

export const GROUPS = { A: '國際股市', B: '金融市場訊號', C: '台股內部' };

export const SIGNALS = [
  {
    id: 'sox', short: '費半', group: 'A', label: '費半轉弱／急跌', series: 'SOX',
    rule: '跌破 100 日線且均線下彎，或 20 日內自高點跌 ≥ 15%',
    thresholds: [['急跌 > 15–20%（取 15%）', 'ref'], ['跌破均線且長期向下＝趨勢轉空', 'ref'], ['期間＝20 個交易日；均線＝100 日線', 'project'], ['單日盤中跌 ≥ 5% 只註記', 'ref']],
    eval(ctx, d) {
      const s = ctx.s.SOX, f = at(s, d);
      if (!usable(f) || !finite(f.maS)) return na(f);
      const shock = f.ddHigh <= -P.soxShock, weak = weakTrend(ctx, f), day = worstDayDrop(s, d), tags = [];
      if (weak === null && !shock) return na(null, '均線方向尚無法計算');
      if (shock) tags.push('急跌');
      if (finite(f.maL) && f.close < f.maL) tags.push('破 200 日線');
      if (finite(day) && day <= -P.soxDayDrop) tags.push(`單日盤中 ${pct(day)}`);
      return { state: on(shock || weak), asOf: f.date, value: f.close, text: `距 20 日高 ${pct(f.ddHigh)}｜${trendText(ctx, f)}`, tags };
    },
  },
  {
    id: 'ndx', short: '那斯達克', group: 'A', label: '那斯達克轉弱／崩跌', series: 'NDX',
    rule: '跌破 100 日線且均線下彎，或 20 日內自高點跌 ≥ 5%',
    thresholds: [['比照 S&P 500：崩跌 > 5%、轉弱＝跌破下彎的 100 日線', 'project'], ['用 QQQ 代表那斯達克 100', 'project']],
    eval: (ctx, d) => usStock(ctx, ctx.s.NDX, d),
  },
  {
    id: 'spx', short: 'S&P 500', group: 'A', label: 'S&P 500 轉弱／崩跌', series: 'SPX',
    rule: '跌破 100 日線且均線下彎，或 20 日內自高點跌 ≥ 5%',
    thresholds: [['崩跌 > 5%', 'ref'], ['期間＝20 個交易日', 'project'], ['轉弱＝跌破 100 日線且均線下彎', 'project']],
    eval: (ctx, d) => usStock(ctx, ctx.s.SPX, d),
  },
  {
    id: 'kospi', short: '韓股', group: 'A', label: '韓股轉弱', series: 'KOSPI',
    rule: '跌破 100 日線且均線下彎',
    thresholds: [['韓股先轉弱、台股未跌要提高警覺', 'ref'], ['轉弱＝跌破 100 日線且均線下彎', 'project']],
    eval(ctx, d) {
      const f = at(ctx.s.KOSPI, d), tw = at(ctx.s.TWII, d);
      if (!usable(f) || !finite(f.maS)) return na(f);
      const weak = weakTrend(ctx, f), tags = [];
      if (weak === null) return na(null, '均線方向尚無法計算');
      if (weak && below(tw) === false) tags.push('韓先弱、加權未破');
      return { state: on(weak), asOf: f.date, value: f.close, text: trendText(ctx, f), tags };
    },
  },
  {
    id: 'us10y', short: '美債 10Y', group: 'B', label: '美債 10Y 快速上升', series: 'US10Y',
    rule: '20 日內自低點上升 ≥ 25bp',
    thresholds: [['快速上升＝科技股估值壓力', 'ref'], ['20 日 ≥ 25bp', 'project'], ['2Y > 10Y 倒掛只註記', 'ref']],
    eval(ctx, d) {
      const f = at(ctx.s.US10Y, d), y2 = at(ctx.s.US2Y, d);
      if (!usable(f)) return na(f);
      const rise = Math.round((f.close - f.lo20) * 1e6) / 1e6, tags = [];   // 殖利率是兩位小數，避免 0.2499999 這類浮點誤差
      const spread = usable(y2) ? f.close - y2.close : null;
      if (finite(spread) && spread < 0) tags.push(`倒掛 ${(spread * 100).toFixed(0)}bp（不計）`);
      return { state: on(rise >= P.yieldJump), asOf: f.date, value: f.close, text: `${f.close.toFixed(2)}%｜20 日自低點 +${(rise * 100).toFixed(0)}bp${finite(spread) ? `｜10Y−2Y ${(spread * 100).toFixed(0)}bp` : ''}`, tags };
    },
  },
  {
    id: 'dxy', short: '美元', group: 'B', label: '美元走強', series: 'DXY',
    rule: '站上 100 日線且均線上揚，或 20 日內自低點漲 > 5 點',
    thresholds: [['一個月內移動 > 5 點', 'ref'], ['期間＝20 個交易日', 'project'], ['站上上揚的 100 日線＝走強', 'project']],
    eval(ctx, d) {
      const f = at(ctx.s.DXY, d);
      if (!usable(f) || !finite(f.maS) || !finite(f.maSPrev)) return na(f);
      const jump = f.close - f.lo20 > P.dxyPoints, fall = f.close - f.hi20 < -P.dxyPoints;
      const trend = f.close > f.maS && f.maS > f.maSPrev, tags = [];
      if (jump) tags.push('急漲 > 5 點');
      if (fall) tags.push('急跌 > 5 點（不計）');
      return { state: on(trend || jump), asOf: f.date, value: f.close, text: `${f.close.toFixed(1)}｜20 日 +${(f.close - f.lo20).toFixed(1)}／${(f.close - f.hi20).toFixed(1)} 點｜均線${f.maS > f.maSPrev ? '上揚' : '下彎'}`, tags };
    },
  },
  {
    id: 'gold', short: '黃金', group: 'B', label: '黃金恐慌型急漲', series: 'GOLD',
    rule: '20 日內自低點急漲 ≥ 5%，且 VIX ≥ 20',
    thresholds: [['急漲 > 5% → 觀察 VIX', 'ref'], ['期間＝20 個交易日', 'project'], ['VIX ≥ 20 才算恐慌型', 'project']],
    eval(ctx, d) {
      const f = at(ctx.s.GOLD, d), v = at(ctx.s.VIX, d);
      if (!usable(f) || !usable(v)) return na(usable(f) ? v : f);
      const jump = f.upLow >= P.goldJump, panic = jump && v.close >= P.vix[1], tags = [];
      if (jump && !panic) tags.push('非恐慌型（不計）');
      return { state: on(panic), asOf: f.date, value: f.close, text: `20 日自低點 ${pct(f.upLow)}｜VIX ${v.close.toFixed(1)}`, tags };
    },
  },
  {
    id: 'oil', short: '原油', group: 'B', label: '原油急漲／急跌', series: 'OIL',
    rule: '布蘭特 20 日內自低點急漲 ≥ 20% 或自高點急跌 ≥ 20%',
    thresholds: [['急漲／急跌 > 20%（雙面訊號）', 'ref'], ['期間＝20 個交易日', 'project'], ['用布蘭特', 'project']],
    eval(ctx, d) {
      const f = at(ctx.s.OIL, d);
      if (!usable(f)) return na(f, '布蘭特 2007-07 起');
      const up = f.upLow >= P.oilMove, down = f.ddHigh <= -P.oilMove, tags = [];
      if (up) tags.push('急漲');
      if (down) tags.push('急跌');
      return { state: on(up || down), asOf: f.date, value: f.close, text: `${f.close.toFixed(1)}｜20 日自低點 ${pct(f.upLow)}／自高點 ${pct(f.ddHigh)}`, tags };
    },
  },
  {
    id: 'vix', short: 'VIX', group: 'B', label: 'VIX 升高', series: 'VIX',
    rule: '收盤 ≥ 30',
    thresholds: [['規則原文速查表：VIX > 30 恐慌（20–30 只是不安，不亮）', 'ref']],
    eval(ctx, d) {
      const f = at(ctx.s.VIX, d);
      if (!usable(f)) return na(f);
      return { state: on(f.close >= P.vix[2]), asOf: f.date, value: f.close, text: `${f.close.toFixed(1)}｜${VIX_ZONES[vixZone(f.close)].label}`, tags: [] };
    },
  },
  {
    id: 'otc', short: '櫃買', group: 'C', label: '櫃買轉弱', series: 'TWOII',
    rule: '收盤跌破 100 日線',
    thresholds: [['櫃買先跌破均線要提高警覺', 'ref'], ['均線＝100 日線', 'project']],
    eval(ctx, d) {
      const f = at(ctx.s.TWOII, d), tw = at(ctx.s.TWII, d);
      if (!usable(f) || !finite(f.maS)) return na(f, '櫃買 2013-03 起');
      const weak = f.close < f.maS, tags = [];
      if (weak && below(tw) === false) tags.push('先於加權');
      if (finite(f.maL) && f.close < f.maL) tags.push('破 200 日線');
      if (finite(f.maXL) && f.close < f.maXL) tags.push('破 400 日線');
      return { state: on(weak), asOf: f.date, value: f.close, text: `${weak ? '低於' : '高於'} ${P.maShort} 日線 ${pct(f.close / f.maS - 1)}`, tags };
    },
  },
  {
    id: 'margin', short: '融資維持率', group: 'C', label: '融資維持率承壓', series: 'MARGIN',
    rule: '上市或上櫃融資維持率 < 150%',
    thresholds: [['150% 以下承壓', 'ref'], ['上市口徑可切換：排除 ETF（預設）／含 ETF；上櫃只有含 ETF 資料', 'project'], ['上櫃也計入（2026-08-24 起有資料）', 'project']],
    eval(ctx, d) {
      const m = marginNow(ctx, d);
      if (!m) return na(at(ctx.s.MARGIN, d), '重建維持率 2004-02 起');
      const tags = m.value < P.margin[1] ? [`${m.market} ${MARGIN_TIERS[marginTier(m.value)].label}`] : [];
      const text = [m.listed && `上市 ${m.listed.close.toFixed(1)}%`, m.otc && `上櫃 ${m.otc.close.toFixed(1)}%`].filter(Boolean).join('｜');
      return { state: on(m.value < P.margin[1]), asOf: m.asOf, value: m.value, text, tags };
    },
  },
  {
    id: 'breadth', short: '廣度', group: 'C', label: '廣度收窄', series: 'BREADTH',
    rule: '加權仍在 100 日線上，但偏空家數 > 偏多家數',
    thresholds: [['指數強、個股弱＝廣度收窄', 'ref'], ['用本站多空家數近似；指數強＝加權在 100 日線上', 'project']],
    eval(ctx, d) {
      const b = breadthAt(ctx, d), tw = at(ctx.s.TWII, d);
      if (!b || b.stale) return na(b, '多空家數 2024-04 起');
      if (!usable(tw) || !finite(tw.maS)) return na(tw, '判斷「指數強」需要加權資料');
      const weak = b.bear > b.bull, strong = below(tw) === false, tags = [];
      if (weak && strong) tags.push('指數強、個股弱');
      if (weak && !strong) tags.push('全面轉弱' + (ctx.opts.breadthDivergence ? '（不計）' : ''));
      const lit = weak && (strong || !ctx.opts.breadthDivergence);
      return { state: on(lit), asOf: b.date, value: b.bear - b.bull, text: `偏多 ${b.bull}／偏空 ${b.bear}（${b.n} 檔）`, tags };
    },
  },
];

/** 上市／上櫃融資維持率取較低者（各自過期就不用）。null＝兩者都沒有可用資料。 */
function marginNow(ctx, d) {
  const a = at(ctx.s.MARGIN, d), b = at(ctx.s.MARGIN_OTC, d);
  const listed = usable(a) ? a : null, otc = usable(b) ? b : null;
  if (!listed && !otc) return null;
  const low = !otc || (listed && listed.close <= otc.close) ? listed : otc;
  return { listed, otc, value: low.close, market: low === listed ? '上市' : '上櫃', asOf: [listed?.date, otc?.date].filter(Boolean).sort().at(-1) };
}

// ── levels ────────────────────────────────────────────────────────────────
export const LEVELS = [
  { label: '常態', desc: '0–1 個訊號亮燈：單一訊號視為雜訊' },
  { label: '留意', desc: '2–3 個訊號，或 4 個以上但都集中在同一組' },
  { label: '警戒', desc: '4 個以上、且橫跨至少 2 組（多市場同向）' },
  { label: '高度警戒', desc: '6 個以上、且三組都有亮燈' },
];
export function levelOf(count, groups) {
  if (count >= 6 && groups >= 3) return 3;
  if (count >= 4 && groups >= 2) return 2;
  if (count >= 2) return 1;
  return 0;
}

export function evaluateWeek(ctx, date) {
  const signals = SIGNALS.map(def => {
    const r = def.eval(ctx, date);
    return { id: def.id, group: def.group, label: def.label, ...r, tags: r.tags || [] };
  });
  const lit = signals.filter(x => x.state === 'on');
  const groups = new Set(lit.map(x => x.group)).size;
  return { date, signals, lit: lit.map(x => x.id), count: lit.length, available: signals.filter(x => x.state !== 'na').length, groups, level: levelOf(lit.length, groups) };
}

/** Week-end evaluation dates: every Friday in [from, min(to, ctx.lastDate)]. The running week (ctx.lastDate after the
 *  last Friday) is evaluated at ctx.lastDate; a Saturday make-up session replaces its own week's Friday. */
export function weekDates(ctx, from, to = ctx.lastDate) {
  const end = [to, ctx.lastDate].filter(Boolean).sort()[0];
  if (!from || !end || from > end) return [];
  const out = [];
  let t = Date.parse(from);
  while (new Date(t).getUTCDay() !== 5) t += DAY;
  for (; iso(t) <= end; t += 7 * DAY) out.push(iso(t));
  if (end === ctx.lastDate && (!out.length || out.at(-1) < end)) {
    if (out.length && new Date(Date.parse(end)).getUTCDay() === 6 && days(out.at(-1), end) === 1) out[out.length - 1] = end;
    else out.push(end);
  }
  return out;
}
export const history = (ctx, from, to) => weekDates(ctx, from, to).map(d => evaluateWeek(ctx, d));

// ── TWII vs TWOII time lag ───────────────────────────────────────────────
/** First date of the current streak below MA k (null when above / unknown). */
export function belowSince(s, k, d) {
  let i = indexLE(s, d);
  const m = s.ma[k];
  if (i < 0 || !finite(m[i]) || !(s.close[i] < m[i])) return null;
  while (i > 0 && finite(m[i - 1]) && s.close[i - 1] < m[i - 1]) i--;
  return s.dates[i];
}
export function leadLag(ctx, d) {
  const tw = ctx.s.TWII, two = ctx.s.TWOII;
  return [[P.maShort, '100 日線'], [P.maLong, '200 日線'], [P.ma2y, '400 日線']].map(([k, label]) => {
    const a = belowSince(two, k, d), b = belowSince(tw, k, d);
    const tradingGap = a && b ? indexLE(tw, b) - indexLE(tw, a) : null;
    let note = '';
    if (a && !b) note = '櫃買先破、加權未破';
    else if (!a && b) note = '加權破、櫃買抗跌';
    else if (a && b) note = tradingGap > 0 ? `櫃買早 ${tradingGap} 日` : tradingGap < 0 ? `加權早 ${-tradingGap} 日` : '同日';
    else note = '都在線上';
    return { ma: k, label, otcBelowSince: a, twiiBelowSince: b, tradingGap, note };
  });
}

// ── 50／100 日線下彎（描述性預警，不計入訊號數與等級）────────────────────
export const DOWNTURN = Object.freeze({
  markets: [['SOX', '費半'], ['NDX', '那斯達克'], ['SPX', 'S&P 500'], ['KOSPI', '韓股'], ['TWII', '加權'], ['TWOII', '櫃買']],
  mas: [50, 100],
  alertDays: 5,   // 兩條線同時下彎連續 ≥ 5 個交易日才標「持續」；更短的多半幾天內就翻回（見 docs/research/nonnormal-dashboard.md）
  highLookback: 189,   // 找均線「近 9 個月高點」的交易日數（與報價卡 9 個月走勢同窗）
});

/** 下彎＝今天的均線值 < 該序列前一個交易日的均線值。回傳每條線目前連續下彎幾個交易日（0＝沒有下彎）、這段的起日 since，
 *  以及從近 9 個月均線高點算起的起跌日 fromHigh（中間短暫翻上不重算；均線今天就是高點時為 null）。 */
export function maDownturn(s, d) {
  const i = s ? indexLE(s, d) : -1;
  if (i < 1) return null;
  if (days(s.dates[i], d) > P.staleDays) return { stale: true, date: s.dates[i] };
  const m = Object.fromEntries(DOWNTURN.mas.map(k => [k, (s.ma[k] ??= rollingMean(s.close, k))]));
  if (!DOWNTURN.mas.every(k => finite(m[k][i]) && finite(m[k][i - 1]))) return null;
  const down = (k, j) => finite(m[k][j]) && finite(m[k][j - 1]) && m[k][j] < m[k][j - 1];
  const run = pred => { let n = 0; for (let j = i; j > 0 && pred(j); j--) n++; return n; };
  const high = k => {
    let h = i;
    for (let j = i - 1; j >= Math.max(1, i - DOWNTURN.highLookback); j--) if (finite(m[k][j]) && m[k][j] > m[k][h]) h = j;
    return h < i ? { date: s.dates[h + 1], days: i - h } : null;
  };
  const per = Object.fromEntries(DOWNTURN.mas.map(k => {
    const n = run(j => down(k, j));
    return [k, { run: n, since: n > 0 ? s.dates[i - n + 1] : null, fromHigh: high(k), chg: m[k][i] / m[k][i - 1] - 1 }];
  }));
  const bothRun = run(j => DOWNTURN.mas.every(k => down(k, j)));
  return { date: s.dates[i], ma: per, bothRun, sustained: bothRun >= DOWNTURN.alertDays };
}
/** 六個市場的下彎狀況；bothNow＝兩條線今天都在下彎的市場數。 */
export function downturnReport(ctx, d) {
  const rows = DOWNTURN.markets.map(([id, label]) => ({ id, label, ...(maDownturn(ctx.s[id], d) || { missing: true }) }));
  const ok = rows.filter(r => !r.missing && !r.stale);
  return {
    rows, available: ok.length,
    bothNow: ok.filter(r => r.bothRun > 0).length,
    sustained: ok.filter(r => r.sustained).length,
  };
}

// ── quote cards (principle 3: look at every market's reaction) ──────────
/** Card data for series s as of d: last value, change vs the previous row and vs ~1 week ago, and a window of the last
 *  `span` calendar days with moving averages (computed on the full history, so they exist from the window's first day). */
export function quote(s, d, { span = 274, mas = [50, 100] } = {}) {
  const i = s ? indexLE(s, d) : -1;
  if (i < 0) return null;
  for (const k of mas) s.ma[k] ??= rollingMean(s.close, k);
  const from = iso(Date.parse(s.dates[i]) - span * DAY);
  let j = i;
  while (j > 0 && s.dates[j - 1] >= from) j--;
  const last = s.close[i], prev = i > 0 ? s.close[i - 1] : null, w = indexLE(s, iso(Date.parse(s.dates[i]) - 7 * DAY));
  return {
    date: s.dates[i], from, stale: days(s.dates[i], d) > P.staleDays, last, prev,
    chg: finite(prev) ? last - prev : null, chgPct: prev > 0 ? last / prev - 1 : null,
    w1: w >= 0 ? last - s.close[w] : null, w1Pct: w >= 0 && s.close[w] > 0 ? last / s.close[w] - 1 : null,
    dates: s.dates.slice(j, i + 1), close: s.close.slice(j, i + 1),
    ma: Object.fromEntries(mas.map(k => [k, s.ma[k].slice(j, i + 1)])),
  };
}

// ── turnaround panel ──────────────────────────────────────────
// 只放資料能自動判斷的項目；要看新聞、財報或公告才知道的（不對稱機會、政策止血、族群被錯殺、公司派低點買回）不列。
export function turnaround(ctx, d) {
  const v = at(ctx.s.VIX, d), m = marginNow(ctx, d), ok = usable(v);
  const hi = ok ? ctx.s.VIX.high[indexLE(ctx.s.VIX, d)] : null, peak = ok ? recentExtreme(ctx.s.VIX, d, (a, b) => a > b, 'high') : null;
  return {
    // 區間看收盤；盤中高點與近 30 日盤中最高另外標（極端情境的 VIX 條件看盤中最高）
    vix: ok ? { value: v.close, zone: vixZone(v.close), asOf: v.date, high: finite(hi) ? hi : null, peak: peak && { ...peak, zone: vixZone(peak.value) } } : null,
    margin: m ? { value: m.value, market: m.market, listed: m.listed?.close ?? null, otc: m.otc?.close ?? null, tier: marginTier(m.value), asOf: m.asOf } : null,
    exhaustion: sellExhaustion(ctx, d),                         // 賣壓衰竭（跌停家數）
    marginBelow140: m ? m.value < P.margin[2] : null,           // 多燈同亮條件之一（上市、上櫃取低者）
    noObs: noObsNow(ctx, d),                                    // 無觀察類股（近 22 個交易日天數）
  };
}

/** 賣壓衰竭（本專案定義）：某天跌停 ≥ peak 家後，within 個交易日內跌停家數降到該峰值的 ratio 以下；成立後保留 keep 個交易日。
 *  2015 起成立日：2015-08-25、2018-10-12、2020-01-31、2020-03-20、2024-08-06、2025-04-10、2025-04-22（多在波段低點隔天）。 */
export const EXHAUST = Object.freeze({ peak: NO_OBS.limitDownExtreme, within: 10, ratio: 0.1, keep: 20 });
export function sellExhaustion(ctx, d) {
  const s = ctx.s.LIMIT_DOWN, end = s ? indexLE(s, d) : -1;
  if (end < 0 || days(s.dates[end], d) > P.staleDays) return null;
  for (let j = end; j >= Math.max(1, end - EXHAUST.keep + 1); j--) {
    let k = j - 1;
    for (let i = k - 1; i >= Math.max(0, j - EXHAUST.within); i--) if (s.close[i] > s.close[k]) k = i;
    if (s.close[k] >= EXHAUST.peak && s.close[j] <= s.close[k] * EXHAUST.ratio) {
      let f = k + 1;   // 顯示該峰值之後第一次降到門檻以下的那天
      while (s.close[f] > s.close[k] * EXHAUST.ratio) f++;
      return { ok: true, date: s.dates[f], value: s.close[f], peakDate: s.dates[k], peak: s.close[k] };
    }
  }
  return { ok: false };
}

// ── 位階與極端情境（大跌時「跌多深、到第幾個極端情境」；描述性，不計入上方訊號數與等級）────────────
// 水溫（日線等效）：規則原文是 10 日、10 週、10 月三條均線的方向＋價格相對長均的位置。本專案改用日線
// 10／50／200 日線，各和 1／5／21 個交易日前的均線比，避免週初、月初切換期別時跳動。只用當天以前的資料。
// 長期均線（2／5／10 年線）仍用月線 24／60／120 個月。門檻的出處與理由見 docs。
export const STANCE = Object.freeze({
  markets: [['TWII', '加權'], ['TWOII', '櫃買'], ['SPX', 'S&P 500'], ['NDX', '那斯達克'], ['SOX', '費半'], ['KOSPI', '韓股']],
  // 三條均線：[長度（交易日）, 和幾個交易日前的均線比, 「→」門檻]。長度與比較天數＝本專案定義（規則原文 10 日／10 週／10 月）；
  // 「→」門檻＝本專案定義：約是加權各均線變化率絕對值的第 20 百分位（2007 起實算 0.09%／0.21%／0.56%），約兩成時間判成走平
  lines: { s: [10, 1, 0.001], m: [50, 5, 0.0025], l: [200, 21, 0.005] },
  hotQ: 0.95,         // 過熱線＝該市場「當天以前」所有交易日離 200 日線的 95% 分位（本專案定義）
  coldQ: 0.15,        // 極冷線＝同上的 15% 分位（本專案定義）。這組讓冰水、滾水各約占 4–6%，最接近規則原文「兩端各約 5%」
  pctMin: 750,        // 分位至少要 750 個交易日（約 3 年）的歷史，不夠＝資料不足
  nearGap: 0.03,      // 貼近 200 日線 ±3% ＝溫水（本專案定義；規則原文只說「貼近」）
  longMas: [[24, '2 年線'], [60, '5 年線'], [120, '10 年線']],
  touch: 0.03,        // 「到位」：收盤不高於該均線 3%（含跌破）
  ddLookback: 250,    // 距一年高點：250 個交易日內的最高收盤
  recentDays: 30,     // VIX 盤中最高、融資維持率最低：看近 30 個日曆日
  fundDays: 90,       // 護盤基金進場後 90 個日曆日內算「已進場」
  // 融資餘額急減（本專案定義）：融資餘額（億元）比 10 個交易日前減少 ≥ 15% 即亮；與「維持率 < 150%」任一成立，壓力格就亮。
  // 回測核對：2025-04 最大 10 日減幅 −33.7%（2025-04-14）、2026-07 −19.8%（2026-07-30），兩段都亮（測試有鎖）。
  marginDrop: { days: 10, th: 0.15 },
  // 權值 100 大落在 5 年線之下的比例 ≥ 30% 即亮（規則原文「3–4 成以上落入長均之下」取下緣；長均取 5 年線＝本專案定義，
  // 和位置格本來就看的 5 年線一致）。與「加權到 5 年線」任一成立，位置格就亮。
  top100: { th: 0.30 },
  // 現金流三檔位（金額＝規則原文舉例，單位元：[定期定額, 儲備]）。年線＝加權 200 日線，兩年線＝月線 24 個月均線。
  // 升檔（往第 3 檔）要連續 5 個交易日都在較低檔位的條件下、降檔（往第 1 檔）要連續 5 個交易日都站回（連續天數＝本專案定義）。
  cash: { confirm: 5, amounts: [[5000, 10000], [7500, 7500], [10000, 5000]] },
  // 三角型配置比重（規則原文配置）；「下一批要更極端」：前一批在 chainDays 個日曆日內曾到位，後一批才可判到位（回看天數＝本專案定義）。
  share: [0.2, 0.3, 0.5],
  chainDays: 180,
  slowFallVix: 40,    // 緩跌提示：冰水灰犀牛型且近 30 日 VIX 盤中最高低於此值
});
// index 0 最熱、4 最冷。冰水再分兩型（iceKind）：長線也下彎＝灰犀牛型；長線走平或上揚＝急凍。
export const ZONES = [
  { id: 'boil', label: '滾水', desc: '短中長三條均線都上揚，且價格站上過熱線（該市場歷史上離 200 日線最遠的 5%）' },
  { id: 'hot', label: '熱水', desc: '價格在 200 日線 3% 以上，且 200 日線上揚' },
  { id: 'warm', label: '溫水', desc: '價格貼近 200 日線（±3%）；或站上 3% 以上但 200 日線還沒翻上' },
  { id: 'cool', label: '冷水', desc: '價格跌破 200 日線 3% 以上' },
  { id: 'ice', label: '冰水', desc: '短、中均線都下彎，且價格跌破極冷線（該市場歷史上低於 200 日線最深的 15%）。長線也下彎＝灰犀牛型；長線還沒下彎＝急凍' },
];
export const ICE_KINDS = { rhino: '灰犀牛型', flash: '急凍' };
export const ARROWS = { 1: '↑', 0: '→', '-1': '↓' };
export const dirText = dir => (dir ? ['s', 'm', 'l'].map(k => ARROWS[dir[k]]).join('') : '');
/** 變化率 → 1（↑）／0（→）／−1（↓）。 */
export const direction = (x, th) => (x > th ? 1 : x < -th ? -1 : 0);
/** 依序判斷，先成立的優先。dir＝{s,m,l}（1／0／−1），gap＝收盤 ÷ 200 日線 − 1。回傳 { zone, iceKind }。 */
export function classifyWater(dir, gap, hot, cold, near = STANCE.nearGap) {
  if (dir.s < 0 && dir.m < 0 && gap <= cold) return { zone: 4, iceKind: dir.l < 0 ? 'rhino' : 'flash' };
  if (dir.s > 0 && dir.m > 0 && dir.l > 0 && gap >= hot) return { zone: 0, iceKind: null };
  if (gap < -near) return { zone: 3, iceKind: null };
  if (Math.abs(gap) <= near) return { zone: 2, iceKind: null };
  return { zone: dir.l > 0 ? 1 : 2, iceKind: null };
}
export const zoneLabel = t => (t ? ZONES[t.zone].label + (t.iceKind ? `（${ICE_KINDS[t.iceKind]}）` : '') : '');

// 國家金融安定基金進場期間的第一天（宣布多在前一晚）。資料：歷次公告整理；2022、2025 兩次另以新聞核對。
export const STABILIZATION_FUND = ['2000-03-16', '2000-10-03', '2004-05-20', '2008-09-19', '2011-12-20', '2015-08-25', '2020-03-19', '2022-07-13', '2025-04-09', '2026-11-06'];

const ymKey = d => d.slice(0, 7);
function weekKey(d) {   // ISO 週（以週四所在日期判斷年份）
  const t = new Date(Date.parse(d)), day = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - day + 3);
  return iso(t.getTime());
}
/** 每日索引 → 週／月期別，以及每期最後一筆收盤。快取在序列上。 */
function periods(s, kind) {
  const k = kind === 'w' ? '_wk' : '_mo';
  if (s[k]) return s[k];
  const key = kind === 'w' ? weekKey : ymKey, idx = new Int32Array(s.dates.length), close = [];
  let prev = null;
  s.dates.forEach((d, i) => { const q = key(d); if (q !== prev) { close.push(s.close[i]); prev = q; } else close[close.length - 1] = s.close[i]; idx[i] = close.length - 1; });
  return (s[k] = { idx, close });
}
/** n 期均線（截至每日索引 i：前 n−1 期收盤＋當天收盤）與上一期收完時的 n 期均線。 */
function periodMa(s, kind, i, n) {
  const { idx, close } = periods(s, kind), p = idx[i];
  if (p < n) return null;
  let sum = 0;
  for (let j = p - n + 1; j < p; j++) sum += close[j];
  const now = (sum + s.close[i]) / n;
  return { now, prev: (sum + close[p - n]) / n };
}
const LINE_KEYS = ['s', 'm', 'l'];
/** 三條均線（快取在序列上）。 */
function waterMas(s) {
  for (const k of LINE_KEYS) { const n = STANCE.lines[k][0]; s.ma[n] ??= rollingMean(s.close, n); }
  return LINE_KEYS.map(k => s.ma[STANCE.lines[k][0]]);
}
/** 第 i 天三條均線的變化率；任何一條還算不出來＝null。 */
function lineChanges(s, i) {
  const mas = waterMas(s), out = {};
  for (let j = 0; j < 3; j++) {
    const [, lag] = STANCE.lines[LINE_KEYS[j]], a = mas[j][i], b = i - lag >= 0 ? mas[j][i - lag] : null;
    if (!finite(a) || !finite(b)) return null;
    out[LINE_KEYS[j]] = a / b - 1;
  }
  return out;
}
/** 每天的離 200 日線（gap），三條均線方向都算得出來的那天起才有值。快取在序列上。 */
function gapSeries(s) {
  if (s._gap) return s._gap;
  const g = new Float64Array(s.dates.length).fill(NaN), ma = waterMas(s)[2];
  for (let i = 0; i < g.length; i++) if (lineChanges(s, i)) g[i] = s.close[i] / ma[i] - 1;
  return (s._gap = g);
}
const quantile = (sorted, q) => { const x = (sorted.length - 1) * q, lo = Math.floor(x); return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (x - lo); };
/** 過熱線／極冷線：第 i 天用「第 i 天以前」所有交易日的 gap 分位（不含當天，不偷看）。快取在序列上。 */
export function gapThresholds(s, hotQ = STANCE.hotQ, coldQ = STANCE.coldQ) {
  const key = `${hotQ}|${coldQ}`;
  if (s._thr?.key === key) return s._thr;
  const g = gapSeries(s), n = g.length, hot = new Float64Array(n).fill(NaN), cold = new Float64Array(n).fill(NaN), sorted = [];
  for (let i = 0; i < n; i++) {
    // 過熱線至少 +3%、極冷線至多 −3%（不會落在「貼近 200 日線」的溫水帶裡）
    if (sorted.length >= STANCE.pctMin) { hot[i] = Math.max(quantile(sorted, hotQ), STANCE.nearGap); cold[i] = Math.min(quantile(sorted, coldQ), -STANCE.nearGap); }
    if (Number.isFinite(g[i])) {
      let lo = 0, hi = sorted.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < g[i]) lo = mid + 1; else hi = mid; }
      sorted.splice(lo, 0, g[i]);
    }
  }
  return (s._thr = { key, hot, cold });
}
/** 第 i 天的水溫核心：三條均線方向、離 200 日線多遠、落在哪一區（classifyWater）。null＝資料不足。 */
function tempCore(s, i, q = {}) {
  const ch = lineChanges(s, i);
  if (!ch) return null;
  const thr = gapThresholds(s, q.hotQ, q.coldQ), hot = thr.hot[i], cold = thr.cold[i];
  if (!finite(hot) || !finite(cold)) return null;
  const c = s.close[i], ma200 = waterMas(s)[2][i], gap = c / ma200 - 1;
  const dir = { s: direction(ch.s, STANCE.lines.s[2]), m: direction(ch.m, STANCE.lines.m[2]), l: direction(ch.l, STANCE.lines.l[2]) };
  return { close: c, dir, change: ch, ma200, gap, hot, cold, ...classifyWater(dir, gap, hot, cold) };
}
/** 每日水溫（給走勢圖）：{ dates, close, ma200, zone, iceKind }，資料不足＝null。快取在序列上。 */
export function waterDaily(s) {
  if (s._water) return s._water;
  const n = s.dates.length, ma = waterMas(s)[2], zone = new Array(n).fill(null), ice = new Array(n).fill(null);
  for (let i = 0; i < n; i++) { const t = tempCore(s, i); if (t) { zone[i] = t.zone; ice[i] = t.iceKind; } }
  return (s._water = { dates: s.dates, close: s.close, ma200: ma, zone, iceKind: ice });
}
/** [from, to] 之間每區的天數占比（只算有水溫的日子）。 */
export function zoneShare(s, from = '0000', to = '9999') {
  const w = waterDaily(s), cnt = [0, 0, 0, 0, 0];
  let n = 0, first = null;
  w.zone.forEach((z, i) => { if (z !== null && w.dates[i] >= from && w.dates[i] <= to) { cnt[z]++; n++; first ??= w.dates[i]; } });
  return { from: first, days: n, share: cnt.map(c => (n ? c / n : null)) };
}
/** 單一市場的水溫與長期均線位階。null＝資料不足（200 日線＋21 日比較，加上 750 日的分位歷史）。 */
export function temperature(s, d) {
  const i = s ? indexLE(s, d) : -1;
  if (i < 1) return null;
  if (days(s.dates[i], d) > P.staleDays) return { stale: true, date: s.dates[i] };
  const t = tempCore(s, i);
  if (!t) return null;
  const { close: c } = t;
  const long = STANCE.longMas.map(([k, label]) => {
    const v = periodMa(s, 'm', i, k)?.now ?? null;
    return { months: k, label, ma: v, gap: finite(v) ? c / v - 1 : null, touch: finite(v) ? c <= v * (1 + STANCE.touch) : null };
  });
  let hi = c;
  for (let j = Math.max(0, i - STANCE.ddLookback + 1); j < i; j++) hi = Math.max(hi, s.close[j]);
  return { date: s.dates[i], ...t, long, dd1y: c / hi - 1 };
}
/** 水溫走勢：每週一筆（各市場該週最後一個交易日的水溫），給走勢圖與五市場熱度條。
 *  dates＝每週各市場最後交易日中最晚的一天；rows[k]＝該市場第 k 週的 {date, close, ma200, gap, zone, iceKind, dir}。
 *  整週休市（例如台股農曆年）沿用上一週並標 carried: true；開始有資料之前＝null。 */
export function temperatureHistory(ctx, q = {}) {
  const byWeek = new Map();
  for (const [id] of STANCE.markets) {
    const s = ctx.s[id];
    if (!s) continue;
    const wk = periods(s, 'w').idx;   // 每天屬於第幾週（已快取），省掉逐日算週別
    for (let i = 1; i < s.dates.length; i++) {
      if (i + 1 < s.dates.length && wk[i + 1] === wk[i]) continue;
      const t = tempCore(s, i, q);
      if (!t) continue;
      const d = s.dates[i], k = weekKey(d);
      let w = byWeek.get(k);
      if (!w) byWeek.set(k, (w = { date: d, by: {} }));
      if (d > w.date) w.date = d;
      w.by[id] = { date: d, ...t };
    }
  }
  const keys = [...byWeek.keys()].sort();
  const fill = id => { let last = null; return keys.map(k => { const r = byWeek.get(k).by[id]; if (r) return (last = r); return last && { ...last, carried: true }; }); };
  return { dates: keys.map(k => byWeek.get(k).date), markets: STANCE.markets.map(([id, label]) => ({ id, label, rows: fill(id) })) };
}
/** 近 recentDays 個日曆日內的極值：VIX 用盤中最高（缺就用收盤），融資維持率取上市／上櫃中較低的最低值。 */
function recentExtreme(s, d, pick, field = 'close') {
  const i = s ? indexLE(s, d) : -1, from = iso(Date.parse(d) - STANCE.recentDays * DAY);
  if (i < 0 || s.dates[i] < from) return null;
  let v = null, date = null;
  for (let j = i; j >= 0 && s.dates[j] >= from; j--) {
    const x = finite(s[field]?.[j]) ? s[field][j] : s.close[j];
    if (v === null || pick(x, v)) { v = x; date = s.dates[j]; }
  }
  return { value: v, date };
}
export const fundActive = d => STABILIZATION_FUND.filter(x => x <= d && days(x, d) <= STANCE.fundDays).at(-1) || null;
/** VIX 盤中最高 ≥ th 的「次數」：自上次 ≥ th 起隔 60 個交易日以上才算新的一次（2000 起的資料）。 */
export function vixEpisodes(ctx, th, d = ctx.lastDate) {
  const s = ctx.s.VIX, end = indexLE(s, d);
  let n = 0, last = -Infinity;
  for (let i = 0; i <= end; i++) {
    const x = finite(s.high[i]) ? s.high[i] : s.close[i];
    if (x >= th) { if (i - last > 60) n++; last = i; }
  }
  return n;
}
const batchState = conds => {
  const ok = conds.filter(c => c.ok !== null), met = ok.filter(c => c.ok).length, r = ok.length ? met / ok.length : 0;
  return { conds, met, available: ok.length, state: r >= 0.75 ? 'on' : r >= 0.5 ? 'near' : 'off' };
};
// 極端情境 1～3：指數（大盤 ETF）可以考慮進場的時機，越後面越極端（內部名稱仍叫 batches）
export const BATCHES = [{ label: '極端情境 1' }, { label: '極端情境 2' }, { label: '極端情境 3' }];
export const BOX_VERDICT = n => (n >= 3 ? '強烈訊號' : n >= 1 ? '提高警覺' : '尚未轉冷');

/** 加權為主的位階報告：各市場水溫、五格（定位／位置／壓力／情緒／外部）與指數三個極端情境的條件。
 *  情境狀態：可判斷的條件中到位 ≥ 75%＝到位、≥ 50%＝接近（本專案定義；歷史上條件很少同時全部成立）。 */
function stanceCore(ctx, d) {
  const temps = STANCE.markets.map(([id, label]) => ({ id, label, ...(temperature(ctx.s[id], d) || { missing: true }) }));
  const tw = temps[0].missing || temps[0].stale ? null : temps[0];
  const vix = recentExtreme(ctx.s.VIX, d, (a, b) => a > b, 'high');
  const lows = [['上市', ctx.s.MARGIN], ['上櫃', ctx.s.MARGIN_OTC]].map(([m, s]) => { const r = recentExtreme(s, d, (a, b) => a < b); return r && { ...r, market: m }; }).filter(Boolean);
  const margin = lows.length ? lows.reduce((a, b) => (b.value < a.value ? b : a)) : null;
  const fund = fundActive(d);
  const intl = ['sox', 'ndx', 'spx', 'kospi'].map(id => SIGNALS.find(x => x.id === id).eval(ctx, d)).filter(r => r.state === 'on').length;
  const y5 = tw?.long[1], y2 = tw?.long[0], y10 = tw?.long[2];
  const v = th => (vix ? vix.value >= th : null), mg = th => (margin ? margin.value < th : null);
  const no = noObsNow(ctx, d), ld = recentExtreme(ctx.s.LIMIT_DOWN, d, (a, b) => a > b);
  const moodLit = [v(30), no ? no.count >= NO_OBS.start : null, ld ? ld.value >= NO_OBS.limitDownExtreme : null];
  const drop = marginDrop(ctx, d), top = top100Below(ctx, d);
  const ratioOk = mg(P.margin[1]), dropOk = drop ? drop.lit : null;
  const pressLit = ratioOk === null && dropOk === null ? null : !!(ratioOk || dropOk);
  const pressItems = [
    { text: margin ? `維持率 < ${P.margin[1]}%：近 30 日最低 ${margin.value.toFixed(1)}%（${margin.market}）` : `維持率 < ${P.margin[1]}%：無資料`, ok: ratioOk },
    { text: drop ? `融資餘額 ${STANCE.marginDrop.days} 日減幅 ≥ ${STANCE.marginDrop.th * 100}%：${pct(drop.chg)}（${drop.date.slice(5)}）` : `融資餘額 ${STANCE.marginDrop.days} 日減幅 ≥ ${STANCE.marginDrop.th * 100}%：無資料`, ok: dropOk },
  ];
  const boxes = [
    { key: 'pos', label: '定位', what: '水溫', lit: tw ? tw.zone === 4 : null, text: tw ? zoneLabel(tw) : '無資料' },
    { key: 'depth', label: '位置', what: '跌多深', lit: [y5?.touch ?? null, top?.lit ?? null].every(x => x === null) ? null : !!(y5?.touch || top?.lit),
      text: [y5 && finite(y5.gap) && `距 5 年線 ${pct(y5.gap, 0)}`, top && `權值 100 大 ${(top.ratio * 100).toFixed(0)}% 在 5 年線下`].filter(Boolean).join('・') || '無資料' },
    { key: 'press', label: '壓力', what: '融資', lit: pressLit, text: margin ? `近 30 日最低 ${margin.value.toFixed(1)}%（${margin.market}）` : '無資料', items: pressItems },
    { key: 'mood', label: '情緒', what: 'VIX・觀察類股・跌停', lit: moodLit.every(x => x === null) ? null : moodLit.some(Boolean),
      text: [vix && `VIX 盤中最高 ${vix.value.toFixed(1)}`, ld && `跌停最多 ${ld.value} 家`, no && `無觀察類股 ${no.count} 天（近 22 日）`].filter(Boolean).join('・') || '無資料' },
    { key: 'ext', label: '外部', what: '國際與護盤', lit: intl >= 2 || !!fund, text: `4 個國際股市有 ${intl} 個轉弱${fund ? `；護盤基金 ${fund} 進場` : ''}` },
  ];
  const lit = boxes.filter(b => b.lit).length;
  const c = (text, ok, extra) => ({ text, ok: ok ?? null, ...extra });
  const litNames = boxes.filter(b => b.lit).map(b => b.label);
  const dd = th => (tw ? tw.dd1y <= -th : null);
  const batches = [
    [c('VIX 盤中破 40', v(40)), c('距一年高點跌 30%', dd(0.30)), c('跌破 2 年線', y2 && finite(y2.gap) ? y2.gap < 0 : null), c('五格總覽至少亮 1 格', lit >= 1, { boxes: litNames })],
    [c('VIX 盤中破 45', v(45)), c('融資維持率 < 140%', mg(P.margin[2])), c('距一年高點跌 40%', dd(0.40)), c('到 5 年線（±3%）', y5?.touch ?? null), c(`近 22 個交易日無觀察類股 ≥ ${NO_OBS.start} 天`, no ? no.count >= NO_OBS.start : null)],
    [c('VIX 盤中 ≥ 50', v(50)), c('融資維持率 < 135%', mg(135)), c('護盤基金進場', !!fund), c('到 10 年線（±3%）', y10?.touch ?? null), c('五格總覽至少亮 4 格', lit >= 4, { boxes: litNames })],
  ].map((conds, k) => ({ ...BATCHES[k], share: STANCE.share[k], ...batchState(conds) }));
  const slowFall = !!(tw && tw.zone === 4 && tw.iceKind === 'rhino' && vix && vix.value < STANCE.slowFallVix);
  return { date: d, temps, boxes, lit, verdict: BOX_VERDICT(lit), batches, vix, margin, fund, intl, noObs: no, limitDown: ld, marginDrop: drop, top100: top, slowFall };
}
/** 權值 100 大收盤低於 5 年線的比例（評估日或之前最後一筆）；lit＝達門檻。null＝無資料或過期。 */
export function top100Below(ctx, d) {
  const s = ctx.s.TOP100, i = s ? indexLE(s, d) : -1;
  if (i < 0 || days(s.dates[i], d) > P.staleDays) return null;
  return { ratio: s.close[i], date: s.dates[i], lit: s.close[i] >= STANCE.top100.th };
}
/** 融資餘額急減：最後一筆相對 days 個交易日前的變化；lit＝減幅達門檻。null＝無資料或過期。 */
export function marginDrop(ctx, d) {
  const s = ctx.s.MARGIN_YI, i = s ? indexLE(s, d) : -1;
  if (i < STANCE.marginDrop.days || days(s.dates[i], d) > P.staleDays) return null;
  const chg = s.close[i] / s.close[i - STANCE.marginDrop.days] - 1;
  return { chg, date: s.dates[i], lit: chg <= -STANCE.marginDrop.th };
}
/** 滾動 days 個交易日內融資餘額最大 10 日減幅（回測核對用）。 */
export function maxMarginDrop(ctx, from, to) {
  const s = ctx.s.MARGIN_YI, n = STANCE.marginDrop.days;
  let best = null;
  for (let i = n; i < s.dates.length; i++) {
    if (s.dates[i] < from || s.dates[i] > to) continue;
    const chg = s.close[i] / s.close[i - n] - 1;
    if (!best || chg < best.chg) best = { chg, date: s.dates[i], lit: chg <= -STANCE.marginDrop.th };
  }
  return best;
}

/** 現金流三檔位（加權收盤 vs 200 日線、月線 24 個月均線）。1＝都在線上、2＝跌破年線、3＝跌破兩年線。有遲滯：
 *  升檔需連續 confirm 個交易日原始檔位都比目前高（取這幾天最低的一檔）、降檔需連續 confirm 日都比目前低（取最高的一檔）。 */
export function cashTier(ctx, d) {
  const s = ctx.s.TWII, i = s ? indexLE(s, d) : -1;
  if (i < 0) return null;
  if (days(s.dates[i], d) > P.staleDays) return { stale: true, date: s.dates[i] };
  if (!s._cash) {
    const n = s.dates.length, ma = waterMas(s)[2], raw = new Array(n).fill(null), tier = new Array(n).fill(null), since = new Array(n).fill(null), y2 = new Array(n).fill(null);
    for (let k = 0; k < n; k++) {
      const m2 = periodMa(s, 'm', k, STANCE.longMas[0][0])?.now ?? null;
      if (!finite(ma[k]) || !finite(m2)) continue;
      y2[k] = m2;
      raw[k] = s.close[k] < m2 ? 3 : s.close[k] < ma[k] ? 2 : 1;
    }
    let cur = null, start = null;
    for (let k = 0; k < n; k++) {
      if (raw[k] === null) continue;
      if (cur === null) { cur = raw[k]; start = s.dates[k]; }
      else {
        const w = raw.slice(k - STANCE.cash.confirm + 1, k + 1);
        if (w.length === STANCE.cash.confirm && w.every(x => x !== null && x > cur)) { cur = Math.min(...w); start = s.dates[k]; }
        else if (w.length === STANCE.cash.confirm && w.every(x => x !== null && x < cur)) { cur = Math.max(...w); start = s.dates[k]; }
      }
      tier[k] = cur; since[k] = start;
    }
    s._cash = { raw, tier, since, y2, ma };
  }
  const c = s._cash;
  if (c.tier[i] === null) return null;
  const close = s.close[i];
  return { date: s.dates[i], tier: c.tier[i], raw: c.raw[i], since: c.since[i], close, ma200: c.ma[i], ma2y: c.y2[i],
    gap200: close / c.ma[i] - 1, gap2y: close / c.y2[i] - 1, amounts: STANCE.cash.amounts[c.tier[i] - 1] };
}

/** 極端情境 1～3 加上「下一批要更極端」：後一批只在前一批於 chainDays 個日曆日內（含當天）曾到位後，才可判「到位」，否則最多「接近」。 */
export function stance(ctx, d) {
  const cur = stanceCore(ctx, d), s = ctx.s.TWII, from = iso(Date.parse(d) - STANCE.chainDays * DAY);
  const reached = [false, false, false];
  const sample = s ? s.dates.filter(x => x >= from && x < d) : [];
  const apply = r => r.batches.map((b, k) => {
    const gated = k > 0 && b.state === 'on' && !reached[k - 1];
    const state = gated ? 'near' : b.state;
    if (state === 'on') reached[k] = true;
    return { ...b, state, gated, prevReached: k === 0 ? null : reached[k - 1] };
  });
  for (const x of sample) apply(stanceCore(ctx, x));
  return { ...cur, batches: apply(cur) };
}

// ── backtest helpers ─────────────────────────────────────────────────────
export const CASES = [
  { id: '2022', label: '2022 年空頭', from: '2021-10-01', event: '2022-03-07', eventText: '加權跌破年線',
    note: '加權 3 月才跌破年線，但 2022 年 1 月已多市場轉弱（那斯達克、費半、S&P 500 1 月下旬轉中性偏空；10Y 上升；韓股、櫃買 1 月轉弱）' },
  { id: '2025', label: '2025 年 4 月關稅崩跌', from: '2024-10-01', event: '2025-04-02', eventText: '對等關稅宣布（台股 4/7 崩跌）',
    note: '崩跌前已累積：廣度收窄、融資維持率約 143%、櫃買長期在年線下、美股 2 月開始下跌' },
  { id: '2026', label: '2026 年 7 月櫃買斷頭', from: '2026-04-01', event: '2026-07-17', eventText: '加權跌破季線（7/30 到年線）',
    note: '櫃買 7/14 先跌破季線，加權 7/17 跟破，7/30 來到年線' },
];

/** Worst TWII close over the next `weeks` weeks relative to the close on d (decline from the start, not peak-to-trough).
 *  null until TWII itself has data through the end of the window. */
export function forwardDrawdown(ctx, d, weeks = P.horizonWeeks) {
  const s = ctx.s.TWII, i = indexLE(s, d), end = iso(Date.parse(d) + weeks * 7 * DAY);
  if (i < 0 || !(s.dates.at(-1) >= end)) return null;
  let worst = 0;
  for (let j = i + 1; j < s.dates.length && s.dates[j] <= end; j++) worst = Math.min(worst, s.close[j] / s.close[i] - 1);
  return worst;
}

/** Per historical case: week-by-week levels up to the event, the alert run in force at the event, and lead time. */
export function caseResult(ctx, c, minLevel = 2) {
  const weeks = history(ctx, c.from, iso(Date.parse(c.event) + 21 * DAY));
  const before = weeks.filter(w => w.date < c.event);
  const last = before.at(-1) || null;
  let runStart = null;
  if (last && last.level >= minLevel) {
    let k = before.length - 1;
    while (k > 0 && before[k - 1].level >= minLevel) k--;
    runStart = before[k].date;
  }
  const firstAny = before.find(w => w.level >= minLevel)?.date || null;
  const peak = before.reduce((m, w) => (w.count > (m?.count ?? -1) ? w : m), null);
  return {
    ...c, weeks, lastBefore: last, runStart, firstAny,
    leadWeeks: runStart ? Math.round(days(runStart, c.event) / 7) : null,
    peakBefore: peak,
    maxLevel8w: before.slice(-8).reduce((m, w) => Math.max(m, w.level), 0),
  };
}

/** Base rates over all weeks in [from, to]: share per level and forward TWII drawdown, plus alert-run hit rate. */
export function baseRates(ctx, from, to = ctx.lastDate, minLevel = 2) {
  const weeks = history(ctx, from, to);
  const share = LEVELS.map((_, k) => weeks.filter(w => w.level === k).length);
  const runs = [];
  for (let i = 0; i < weeks.length; i++) {
    if (weeks[i].level >= minLevel && (i === 0 || weeks[i - 1].level < minLevel)) {
      let j = i;
      while (j + 1 < weeks.length && weeks[j + 1].level >= minLevel) j++;
      runs.push({ start: weeks[i].date, end: weeks[j].date, weeks: j - i + 1, maxLevel: Math.max(...weeks.slice(i, j + 1).map(w => w.level)), fwd: forwardDrawdown(ctx, weeks[i].date) });
    }
  }
  const fwdAll = weeks.map(w => forwardDrawdown(ctx, w.date)).filter(finite);
  const fwdAlert = weeks.filter(w => w.level >= minLevel).map(w => forwardDrawdown(ctx, w.date)).filter(finite);
  const hit = arr => (arr.length ? arr.filter(x => x <= -P.ddHit).length / arr.length : null);
  const done = runs.filter(r => finite(r.fwd));
  return { from, to, weeks: weeks.length, share, runs, hitAll: hit(fwdAll), hitAlert: hit(fwdAlert), nAll: fwdAll.length, nAlert: fwdAlert.length,
    runHit: done.length ? done.filter(r => r.fwd <= -P.ddHit).length / done.length : null, runsComplete: done.length };
}

// ── 長線水溫（1／2／3／5／10 年線位階；本專案定義，規則原文見 docs）────────────────────────────
// 年線一律 240 日制：1Y＝240、2Y＝480、3Y＝720、5Y＝1200、10Y＝2400 日均線（日線，不用月線）。
// 方向＝本期均線 ÷ 21 個交易日前的均線 − 1，超過 +門檻 ↑、低於 −門檻 ↓、其他 →；越長越平滑，門檻遞減。
// 五區依序判斷（先成立的優先）：冰水（< 5Y；也 < 10Y 標冰水＋）→ 冷水（< 2Y）→ 溫水（< 1Y，或 1Y 不是 ↑）
// → 滾水（1Y ↑ 且離 1Y ≥ 當天以前的 95 分位，至少 750 筆、下限 +15%）→ 熱水。只用當天以前的資料。
export const LONG_WATER = Object.freeze({
  markets: [['TWII', '加權'], ['TWOII', '櫃買'], ['SPX', 'S&P 500'], ['NDX', '那斯達克'], ['SOX', '費半'], ['KOSPI', '韓股']],
  year: 240,
  years: [1, 2, 3, 5, 10],
  th: { 1: 0.005, 2: 0.003, 3: 0.002, 5: 0.0015, 10: 0.001 },
  lag: 21,
  hotQ: 0.95, hotMin: 0.15, pctMin: 750,
  from: '2007',          // 分區從 2007 起才算（和參考回測同口徑）
  ddDays: 480,           // 回檔＝收盤 ÷ 近 480 日最高收盤 − 1
  drops: [0.3, 0.4],     // 三角型的跌幅點位
});
export const LONG_ZONES = [
  { id: 'boil', label: '滾水', desc: '1 年線上揚，且離 1 年線達自身歷史 95 分位（下限 +15%）' },
  { id: 'hot', label: '熱水', desc: '站上 1 年線且 1 年線上揚' },
  { id: 'warm', label: '溫水', desc: '跌破 1 年線但守 2 年線；或站上 1 年線但 1 年線沒有上揚' },
  { id: 'cool', label: '冷水', desc: '跌破 2 年線、守 5 年線' },
  { id: 'ice', label: '冰水', desc: '跌破 5 年線；也跌破 10 年線標「冰水＋」' },
];
export const longZoneLabel = t => (t && t.zone !== null ? LONG_ZONES[t.zone].label + (t.plus ? '＋' : '') : '');
/** 長線五區（依序判斷）。ma＝{1,2,5,10: 均線}，dir1＝1 年線方向，hq＝滾水門檻。回傳 { zone, plus } 或 null（5 年線還算不出來）。 */
export function classifyLongWater(c, ma, dir1, hq) {
  if (!finite(ma[5])) return null;
  if (c < ma[5]) return { zone: 4, plus: finite(ma[10]) && c < ma[10] };
  if (c < ma[2]) return { zone: 3, plus: false };
  if (c < ma[1] || dir1 !== 1) return { zone: 2, plus: false };
  return { zone: c / ma[1] - 1 >= hq ? 0 : 1, plus: false };
}
/** 每日長線水溫（快取在序列上）：{ dates, close, ma: {y: []}, dir: {y: []}, zone, plus, hq }。 */
export function longWaterDaily(s) {
  if (s._lw) return s._lw;
  const L = LONG_WATER, n = s.dates.length, ma = {}, dir = {};
  for (const y of L.years) {
    ma[y] = rollingMean(s.close, y * L.year);
    dir[y] = ma[y].map((m, i) => (finite(m) && i >= L.lag && finite(ma[y][i - L.lag]) ? direction(m / ma[y][i - L.lag] - 1, L.th[y]) : null));
  }
  const zone = new Array(n).fill(null), plus = new Array(n).fill(false), hq = new Array(n).fill(null), sorted = [];
  for (let i = 0; i < n; i++) {
    const m1 = ma[1][i];
    if (!finite(m1)) continue;
    const g = s.close[i] / m1 - 1;
    if (sorted.length >= L.pctMin && s.dates[i] >= L.from) {
      // 分位取「當天以前」排序後第 floor(0.95 × (n−1)) 筆（和參考實作一致，不內插）
      hq[i] = Math.max(sorted[Math.floor(L.hotQ * (sorted.length - 1))], L.hotMin);
      const z = classifyLongWater(s.close[i], { 1: m1, 2: ma[2][i], 5: ma[5][i], 10: ma[10][i] }, dir[1][i], hq[i]);
      if (z) { zone[i] = z.zone; plus[i] = z.plus; }
    }
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < g) lo = mid + 1; else hi = mid; }
    sorted.splice(lo, 0, g);
  }
  return (s._lw = { dates: s.dates, close: s.close, ma, dir, zone, plus, hq });
}
/** 文字分層：跌破哪幾條、守住哪幾條年線。 */
export function longLayer(lines) {
  const br = lines.filter(l => finite(l.ma) && l.gap < 0).map(l => `${l.y}Y`), ok = lines.filter(l => finite(l.ma) && l.gap >= 0).map(l => `${l.y}Y`);
  if (!br.length) return '站上全部年線';
  return `跌破 ${br.join('/')}` + (ok.length ? `，守 ${ok.join('/')}` : '');
}
/** 單一市場 d 當天（≤ d 最後一筆）的長線水溫、年線位階、回檔與三角型距離。null＝無資料。 */
export function longWater(s, d) {
  const i = s ? indexLE(s, d) : -1;
  if (i < 0) return null;
  if (days(s.dates[i], d) > P.staleDays) return { stale: true, date: s.dates[i] };
  const w = longWaterDaily(s), L = LONG_WATER, c = s.close[i];
  const lines = L.years.map(y => { const m = w.ma[y][i]; return { y, ma: m, gap: finite(m) ? c / m - 1 : null, dir: w.dir[y][i] }; });
  let hi = c;
  for (let j = Math.max(0, i - L.ddDays + 1); j < i; j++) hi = Math.max(hi, s.close[j]);
  const lv = y => lines.find(l => l.y === y).ma;
  const pt = (label, px, kind) => ({ label, kind, px: finite(px) ? px : null, dist: finite(px) ? px / c - 1 : null });
  const triangle = [pt('破 2 年線', lv(2), 'ma'), pt('跌 30%', hi * (1 - L.drops[0]), 'drop'), pt('破 5 年線', lv(5), 'ma'), pt('跌 40%', hi * (1 - L.drops[1]), 'drop'), pt('破 10 年線', lv(10), 'ma')];
  return { date: s.dates[i], close: c, lines, hi, dd: c / hi - 1, zone: w.zone[i], plus: w.plus[i], hq: w.hq[i], layer: longLayer(lines), triangle };
}
export const longWaterAll = (ctx, d) => LONG_WATER.markets.map(([id, label]) => ({ id, label, ...(longWater(ctx.s[id], d) || { missing: true }) }));
/** 各區天數占比（冰水＋另計）。 */
export function longZoneShare(s, from = '0000', to = '9999') {
  const w = longWaterDaily(s), cnt = [0, 0, 0, 0, 0];
  let n = 0, plus = 0, first = null;
  w.zone.forEach((z, i) => { if (z !== null && w.dates[i] >= from && w.dates[i] <= to) { cnt[z]++; n++; if (w.plus[i]) plus++; first ??= w.dates[i]; } });
  return { from: first, days: n, share: cnt.map(x => (n ? x / n : null)), plus: n ? plus / n : null };
}

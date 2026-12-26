// Zweig 廣度推力 — 台股（上市＋上櫃，參數可調）＋ S&P 500 對照（固定原版參數）。
// 版面：現在狀態兩張卡 → 台股參數與圖（指數／Zweig 線兩格）→ 成立後報酬、換高檔線、明細 → S&P 500 圖與明細 → 口徑。
// 計算：js/tabs/zweig_calc.mjs；資料：tw_daily_stats.json（up／down 已含漲停、跌停）、TWII.json、sp500_ad.json、SP500.json。
import { isLight, echartsBase, PALETTE, mob } from '../utils/theme.js';
import { requestJSON } from '../utils/data.js';
import { bindOnce, chipPicker } from '../utils/dom.js';
import { preserveChartState, captureChartState, restoreChartState } from '../utils/chartLifecycle.js';
import * as C from './zweig_calc.mjs';

const byId = id => document.getElementById('zweig-' + id);
const finite = v => typeof v === 'number' && Number.isFinite(v);
const RED = '#ef4444', ORANGE = '#f0883e', BLUE = '#58a6ff';
const STAGE_OPACITY = { 1: 0.12, 2: 0.24, 3: 0.4 };
const PRESETS = { orig: { ...C.DEFAULTS }, tw: { ...C.DEFAULTS, hi: 58 } };
const range = (a, b, step) => Array.from({ length: Math.round((b - a) / step) + 1 }, (_, k) => +(a + k * step).toFixed(1));
const OPTIONS = { lo: range(30, 48, 1), hi: range(50, 70, 0.5), win: range(5, 20, 1), len: [5, 8, 10, 12, 15, 20] };
const MARKETS = {
  tw: { label: '台股', card: '台股（上市＋上櫃）', index: '加權指數' },
  us: { label: 'S&P 500', card: 'S&P 500（不是原版的紐約證交所）', index: 'S&P 500' },
};

let data = null, loadedAt = 0, params = { ...C.DEFAULTS }, study = {}, charts = {};

function node(tag, text, attrs = {}) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}
const pct = x => (!finite(x) ? '—' : Math.abs(x) < 5e-4 ? '0.0%' : `${x > 0 ? '+' : ''}${(x * 100).toFixed(1)}%`);
const pct0 = x => (finite(x) ? `${(x * 100).toFixed(0)}%` : '—');
const val = x => (finite(x) ? `${x.toFixed(1)}%` : '—');
const signed = x => node('span', pct(x), { class: !finite(x) || Math.abs(x) < 5e-4 ? '' : x > 0 ? 'zweig-up' : 'zweig-down' });
const wins = s => (s.n ? `${pct0(s.up / s.n)}（${s.up}／${s.n}）` : '—');

function table(id, headers, rows, activeRow = -1) {
  const t = node('table'), thead = node('thead'), htr = node('tr'), tb = node('tbody');
  for (const h of headers) htr.append(node('th', h));
  thead.append(htr);
  rows.forEach((row, k) => {
    const tr = node('tr', null, k === activeRow ? { class: 'zweig-on' } : {});
    row.forEach((v, i) => {
      const cell = node(i === 0 ? 'th' : 'td');
      if (v instanceof Node) cell.append(v); else cell.textContent = v ?? '—';
      tr.append(cell);
    });
    tb.append(tr);
  });
  t.append(thead, tb);
  byId(id).replaceChildren(t);
}

// ── data ────────────────────────────────────────────────────────────────
async function load(context) {
  const get = f => requestJSON(`data/${f}.json`, { signal: context.signal });
  const [tw, twii, ad, spx] = await Promise.all(['tw_daily_stats', 'TWII', 'sp500_ad', 'SP500'].map(get));
  if (context.signal?.aborted || context.isCurrent?.() === false) return false;
  const next = {
    tw: C.buildMarket(tw?.data, twii?.data),
    us: C.buildMarket((ad?.data ?? []).map(r => ({ date: r.date, up: r.advances, down: r.declines })), spx?.data),
  };
  for (const [k, m] of Object.entries(next)) if (m.dates.length < 100) throw new Error(`${MARKETS[k].label}漲跌家數資料不足`);
  data = next;
  return true;
}

// ── 現在狀態 ────────────────────────────────────────────────────────────
function statusCard(key) {
  const s = C.currentStatus(data[key], study[key]), p = study[key].params;
  const title = { fired: '推力剛成立', countdown: `倒數中，剩 ${s.remain} 個交易日`, expired: '期限已到，沒有成立', idle: '沒有在倒數' }[s.state];
  const card = node('div', null, { class: `zweig-card zweig-card--${s.state}` });
  const line = (...parts) => { const d = node('div'); d.append(...parts); card.append(d); };
  card.append(node('h3', `${MARKETS[key].card}・${s.date} 收盤・門檻 ${p.lo}／${p.hi}`), node('div', title, { class: 'zweig-state' }));
  line('Zweig 線 ', node('b', val(s.z)), `；當天 ${s.up} 檔漲、${s.down} 檔跌（${val(s.ratio)} 上漲）。`);
  if (s.state === 'countdown') {
    line(`${s.lastLowDate} 跌到 ${val(s.lastLowZ)} 開始倒數。`, s.needed > 100 ? `剩下的天數就算全部股票都漲，也到不了 ${p.hi}%。`
      : `要成立，剩下 ${s.remain} 天平均約要 ${s.needed.toFixed(0)}% 的股票上漲。`);
  } else if (s.state === 'fired') {
    line(`${s.lastLowDate} 還在 ${val(s.lastLowZ)}，${s.lastEvent.days} 個交易日就升到 ${val(s.lastEvent.z)}。`);
  } else line(`最近一次低於 ${p.lo}%：${s.lastLowDate ?? '沒有'}。`);
  const prev = s.state === 'fired' ? study[key].events.at(-2) : s.lastEvent;
  line(prev ? `${s.state === 'fired' ? '再上一次' : '上一次'}成立：${prev.date}。` : '資料期間內沒有成立過。');
  return card;
}

// ── 圖：指數／Zweig 線兩格 ──────────────────────────────────────────────
function drawMarket(key) {
  const chart = charts[key] ??= echarts.init(byId(`${key}-chart`), isLight() ? null : 'dark');
  const m = data[key], r = study[key], p = r.params, L = mob() ? 48 : 60, R = mob() ? 26 : 30;
  const fired = new Map(r.events.map(e => [e.i, e]));
  const lines = r.events.map(e => ({ xAxis: e.date, lineStyle: { type: 'solid', width: 1.5, color: RED, opacity: 0.8 }, label: { show: false } }));
  // 每段往後多畫一格，單日的倒數也看得到寬度。
  const areas = C.stageRuns(r.stage).map(([a, b, st]) => [{ xAxis: m.dates[a], itemStyle: { color: ORANGE, opacity: STAGE_OPACITY[st] } },
    { xAxis: m.dates[Math.min(b + 1, m.dates.length - 1)] }]);
  // 門檻數字寫在格子標題，不放在線上，免得蓋住 Zweig 線。
  const level = y => ({ yAxis: y, lineStyle: { type: 'dashed', width: 1.2, color: PALETTE.text2 }, label: { show: false } });
  const axisLine = { lineStyle: { color: PALETTE.muted } };
  const name = { nameLocation: 'end', nameGap: 8, nameTextStyle: { color: PALETTE.text, fontSize: 12, fontWeight: 600, align: 'left', padding: [0, 0, 0, -L + 4] } };
  chart.setOption(echartsBase({
    animation: false,
    legend: { show: false },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'line' }, textStyle: { color: PALETTE.text, fontSize: 13 },
      formatter(items) {
        const i = items?.[0]?.dataIndex; if (i == null) return '';
        const tag = fired.has(i) ? `　<b style="color:${RED}">推力成立</b>` : r.stage[i] ? `　倒數，剩 ${p.win - r.count[i]} 天` : '';
        return [`<b>${m.dates[i]}</b>${tag}`, `${MARKETS[key].index} ${finite(m.close[i]) ? m.close[i].toLocaleString('en-US', { maximumFractionDigits: 0 }) : '—'}`,
          `Zweig 線 ${val(r.z[i])}`, `當天 ${m.up[i]} 漲／${m.down[i]} 跌（${val(m.ratio[i])}）`].join('<br>');
      },
    },
    grid: [{ left: L, right: R, top: 28, height: '40%' }, { left: L, right: R, top: '56%', bottom: 58 }],
    xAxis: [0, 1].map(k => ({ type: 'category', gridIndex: k, data: m.dates, boundaryGap: false, axisTick: { show: false }, axisLine,
      axisLabel: { show: k === 1, color: PALETTE.muted, fontSize: 11, hideOverlap: true, formatter: d => d.slice(0, 7),
        interval: i => i > 0 && m.dates[i].slice(0, 7) !== m.dates[i - 1].slice(0, 7) && (+m.dates[i].slice(5, 7) - 1) % (mob() ? 6 : 3) === 0 } })),
    yAxis: [
      // 價格縱軸：可見範圍最高 +10%、最低 −10%，縮放時重算；上下緣不標數字，避免出現零碎刻度。
      { type: 'value', gridIndex: 0, name: MARKETS[key].index, ...name, scale: true, splitNumber: 4,
        min: x => Math.floor(x.min * 0.9), max: x => Math.ceil(x.max * 1.1),
        axisLabel: { color: PALETTE.muted, fontSize: 11, showMinLabel: false, showMaxLabel: false }, splitLine: { lineStyle: { color: PALETTE.grid } } },
      { type: 'value', gridIndex: 1, name: `Zweig 線（虛線＝低檔 ${p.lo}%、高檔 ${p.hi}%）`, ...name, splitNumber: 4,
        min: x => Math.floor((Math.min(x.min, p.lo) - 3) / 10) * 10, max: x => Math.ceil((Math.max(x.max, p.hi) + 3) / 10) * 10,
        axisLabel: { color: PALETTE.muted, fontSize: 11, formatter: '{value}%' }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    ],
    dataZoom: [{ type: 'inside', xAxisIndex: [0, 1], filterMode: 'filter' },
      { type: 'slider', xAxisIndex: [0, 1], height: 18, bottom: 8, filterMode: 'filter' }],
    series: [
      { id: 'px', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: m.close, showSymbol: false,
        lineStyle: { width: 1.5, color: PALETTE.text }, itemStyle: { color: PALETTE.text }, markLine: { silent: true, symbol: 'none', data: lines } },
      { id: 'z', type: 'line', xAxisIndex: 1, yAxisIndex: 1, data: r.z.map((x, i) => (i < r.first ? null : +x.toFixed(2))), showSymbol: false,
        lineStyle: { width: 1.8, color: BLUE }, itemStyle: { color: BLUE },
        markArea: { silent: true, data: areas }, markLine: { silent: true, symbol: 'none', data: [...lines, level(p.hi), level(p.lo)] } },
    ],
  }), { notMerge: true });
}
// 改參數重畫時保留使用者拉過的時間範圍；第一次畫看最近兩年。
function redraw(key) {
  const keep = charts[key] ? captureChartState(charts[key]) : null;
  drawMarket(key);
  if (keep) restoreChartState(charts[key], keep);
  else {
    const dates = data[key].dates, from = new Date(dates.at(-1));
    from.setFullYear(from.getFullYear() - 2);
    const cut = from.toISOString().slice(0, 10);
    charts[key].dispatchAction({ type: 'dataZoom', startValue: dates.find(d => d >= cut), endValue: dates.at(-1) });
  }
}

// ── 表 ──────────────────────────────────────────────────────────────────
function statsTable(id, key) {
  const s = C.HORIZONS.map(h => C.eventStats(data[key], study[key], h));
  table(id, [`${MARKETS[key].index}`, ...C.HORIZONS.map(h => `${h} 日後`)], [
    ['成立後中位數', ...s.map(x => signed(x.median))], ['平常中位數', ...s.map(x => signed(x.base.median))],
    ['成立後上漲', ...s.map(wins)], ['平常上漲', ...s.map(x => pct0(x.base.up / x.base.n))],
    ['成立後最差', ...s.map(x => signed(x.min))]]);
}
function eventsTable(id, key) {
  const m = data[key], evs = [...study[key].events].reverse();
  if (!evs.length) { byId(id).replaceChildren(node('p', '目前參數下沒有成立過。', { class: 'zweig-note' })); return; }
  table(id, ['成立日', '天數', '最低', ...C.HORIZONS.map(h => `${h} 日`)],
    evs.map(e => [e.date, `${e.days}`, val(e.low), ...C.HORIZONS.map(h => { const x = C.forwardReturn(m, e.i, h); return x == null ? '未滿' : signed(x); })]));
}
function renderVerdict(id, key) {
  const r = study[key], m = data[key], o = C.occupancy(r), s = C.eventStats(m, r, 60), n = r.events.length;
  const gap = s.n ? s.median - s.base.median : null;
  const head = `${m.dates[0].slice(0, 7)} 起進入倒數 ${o.rounds} 輪，成立 ${n} 次；Zweig 線到 ${r.params.hi}% 以上的日子占 ${(o.above * 100).toFixed(1)}%。`;
  const cmp = gap == null ? '' : `60 日後中位數 ${pct(s.median)}，平常 ${pct(s.base.median)}${Math.abs(gap) < 0.01 ? '，差不多' : ''}。`;
  const tail = !s.n ? '沒有滿 60 日的紀錄可以比較。' : s.n < 10 ? `但只有 ${s.n} 筆，都是個案，不能當規律。` : s.n < 30 ? `${s.n} 筆仍不算多。` : '';
  byId(id).replaceChildren(node('b', head + cmp + tail));
}
function renderScan() {
  const rows = C.scanHigh(data.tw, params, 60);
  table('scan', ['高檔線', '成立', '中位數', '上漲比例', '最差'],
    rows.map(x => [`${x.hi}%`, `${x.events}`, signed(x.median), wins(x), signed(x.min)]), rows.findIndex(x => x.hi === params.hi));
  const b = rows[0]?.base;
  if (b) byId('scan').append(node('p', `平常任一天：60 日後中位數 ${pct(b.median)}，上漲比例 ${pct0(b.up / b.n)}。上漲比例只算已滿 60 日的紀錄。`, { class: 'zweig-note' }));
}

// ── 控制項 ──────────────────────────────────────────────────────────────
function syncControls() {
  for (const k of Object.keys(OPTIONS)) byId(k).value = `${params[k]}`;
  for (const c of byId('preset').querySelectorAll('.chip')) {
    const q = PRESETS[c.dataset.zweigPreset];
    c.classList.toggle('active', Object.keys(q).every(k => q[k] === params[k]));
  }
}
function renderTw() {
  study.tw = C.runZweig(data.tw, params);
  syncControls(); renderVerdict('verdict', 'tw'); renderScan(); statsTable('stats', 'tw'); eventsTable('events', 'tw');
  byId('now').replaceChildren(statusCard('tw'), statusCard('us'));
  redraw('tw');
}
function renderAll() {
  study.us = C.runZweig(data.us);
  byId('asof').textContent = `台股到 ${data.tw.dates.at(-1)}、美股到 ${data.us.dates.at(-1)}`;
  renderTw(); redraw('us'); renderVerdict('us-verdict', 'us'); statsTable('us-stats', 'us'); eventsTable('us-events', 'us');
}
function wire() {
  if (!bindOnce(byId('preset'))) return;
  const suffix = { lo: '%', hi: '%', win: ' 天', len: ' 日' };
  for (const [k, xs] of Object.entries(OPTIONS)) {
    byId(k).replaceChildren(...xs.map(x => new Option(`${x}${suffix[k]}`, `${x}`)));
    byId(k).addEventListener('change', () => { params = { ...params, [k]: Number(byId(k).value) }; renderTw(); });
  }
  chipPicker(byId('preset'), 'zweig-preset', v => { params = { ...PRESETS[v] }; renderTw(); });
}

// ── lifecycle ────────────────────────────────────────────────────────────
export async function activate(context = {}) {
  if (data && Date.now() - loadedAt < 300_000) { resize(); return; }
  try {
    if ((await load(context)) === false) return;
  } catch (e) {
    if (!context.signal?.aborted) byId('status').textContent = '載入失敗：' + (e.message || e);
    throw e;
  }
  loadedAt = Date.now();
  byId('status').textContent = '';
  wire(); renderAll();
}
export function getCharts() { return Object.values(charts); }
export function resize() { for (const c of Object.values(charts)) c.resize(); }
export function onThemeChange() {
  if (!study.tw) return;
  return preserveChartState(getCharts, () => {
    for (const c of Object.values(charts)) c.dispose();
    charts = {};
    drawMarket('tw'); drawMarket('us');
  });
}

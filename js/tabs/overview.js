// 每日總覽（首頁）：四套警報的今日燈號，加上六個主題的關鍵數字（美股／台股切換）。
// 每個數字都由 overview_calc.mjs 呼叫明細頁同一支純計算函式（或讀同一欄位），
// 所以不會和明細頁對不上；某個來源載入失敗只讓那張卡顯示「暫無資料」，不擋整頁。
import { bindOnce, chipPicker } from '../utils/dom.js';
import { ALERT_CARDS, THEME_CARDS } from './overview_calc.mjs';
import { requestJSON } from '../utils/data.js';

const TAB_ID = 'overview';
const LEVEL_CLASS = { ok: 'ov-lv-ok', watch: 'ov-lv-watch', alert: 'ov-lv-alert' };
let market = 'us';
let alertResults = null;
let themeResults = null;

const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 首頁底部「最近新增」：手動維護的捷徑，指向新加的視圖或區塊
const NEW_LINKS = [
  { tab: 'twlevetf', title: '槓桿／反向 ETF 熱力圖', detail: '00631L、00632R 等 41 檔：方塊大小＝成交值、顏色＝漲跌，加上正向÷反向成交值' },
  { tab: 'nonnormal', focus: 'longwater', title: '長線水溫', detail: '六個指數在 1／2／5／10 年線的位階（冰水～滾水），和日線水溫並列；含三角型點位距離' },
  { tab: 'twforeignshort', title: '外資賣超與空單', detail: '加權指數、外資每日賣出金額、外資台指期淨空單，三格同步對照' },
  { tab: 'nonnormal', title: '融資餘額急減', detail: '極端狀態儀表板「壓力」格：融資 10 日減幅 ≥ 15% 亮燈' },
  { tab: 'nonnormal', title: '現金流三檔位', detail: '極端狀態儀表板：加權相對年線、兩年線判斷目前第幾檔' },
  { tab: 'nonnormal', title: '極端情境三批配置', detail: '極端狀態儀表板：20%／30%／50% 與「下一批要更極端」' },
  { tab: 'nonnormal', title: 'VIX 共振燈與緩跌提示', detail: '共振燈改為收盤 ≥ 30；灰犀牛型且 VIX 未破 40 時以長均為主' },
];

function buildShell(section) {
  section.innerHTML = `
    <div class="ov-head">
      <h2>每日總覽</h2>
      <span class="ov-asof" id="overview-asof"></span>
      <div class="ov-market" id="overview-market" role="group" aria-label="主題卡市場">
        <button type="button" class="chip active" data-ov-market="us" aria-pressed="true">美股</button>
        <button type="button" class="chip" data-ov-market="tw" aria-pressed="false">台股</button>
      </div>
    </div>
    <a class="ov-quick" id="overview-quick" href="#tab=nonnormal"><b>極端狀態儀表板</b><span id="overview-quick-info">載入中…</span><span class="ov-card-go">前往 →</span></a>
    <p class="ov-lead">最上面一排是每天要看的五個數字；接著看警報有沒有亮，再看六個主題各自的位置；每張卡點下去就是那一頁的明細。數字由各明細頁自己的程式算出，不會和明細頁對不上。美股的「風險觀察」與「恐慌拋售」兩頁已併成「美股警報」；「台股底部區域」看的是相反方向（跌深、市場冷到底），亮代表可能接近底部，不是危險。</p>
    <div class="ov-news" id="overview-news" aria-label="新聞"></div>
    <div class="ov-kpis" id="overview-kpis" aria-label="今日關鍵數字"></div>
    <h3>警報燈號</h3>
    <div class="ov-grid" id="overview-alerts"></div>
    <h3 id="overview-themes-title">六個主題（美股）</h3>
    <div class="ov-grid" id="overview-themes"></div>
    <p class="ov-foot">燈號顏色：綠＝正常、黃＝留意、紅＝警戒，門檻沿用各明細頁。日期是該數字的資料日期，週末與假日不更新；警報卡超過 5 天沒更新會標「資料過舊」。</p>
    <h3>最近新增</h3>
    <div class="ov-grid">${NEW_LINKS.map(link => `<a class="ov-card" href="#tab=${esc(link.tab)}${link.focus ? '&amp;focus=' + esc(link.focus) : ''}">
      <span class="ov-card-top"><span class="ov-card-title">${esc(link.title)}</span><span class="ov-card-go">前往 →</span></span>
      <span class="ov-detail">${esc(link.detail)}</span>
    </a>`).join('')}</div>`;
  chipPicker(section.querySelector('#overview-market'), 'ov-market', value => {
    market = value === 'tw' ? 'tw' : 'us';
    for (const chip of section.querySelectorAll('#overview-market .chip')) {
      chip.setAttribute('aria-pressed', String(chip.dataset.ovMarket === market));
    }
    renderThemes();
  });
}

// 日資料超過 STALE_DAYS 個日曆天沒更新就標「資料過舊」（涵蓋週末＋一天假日）。
const STALE_DAYS = 5;
function staleNote(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return '';
  const days = Math.floor((Date.now() - new Date(date + 'T00:00:00').getTime()) / 864e5);
  return days > STALE_DAYS ? `<span class="ov-stale">資料過舊（${days} 天前）</span>` : '';
}

// result: { level: ok|watch|alert|null, state, detail, date } or { error }
function alertCard(card, result) {
  const level = result?.error ? null : result?.level;
  const cls = ['ov-card', LEVEL_CLASS[level] || '', result?.error ? 'ov-na' : ''].filter(Boolean).join(' ');
  return `<a class="${cls}" href="#tab=${esc(card.tab)}">
    <span class="ov-card-top"><span class="ov-card-title">${esc(card.title)}</span><span class="ov-card-go">看明細 →</span></span>
    <span class="ov-state">${esc(result?.error ? '暫無資料' : result?.state)}</span>
    ${result?.detail ? `<span class="ov-detail">${esc(result.detail)}</span>` : ''}
    <span class="ov-date">${esc(result?.error ? String(result.error.message || result.error) : result?.date ? '資料日 ' + result.date : '')}</span>
    ${result?.error ? '' : staleNote(result?.date)}
  </a>`;
}

// rows: [{ label, value, state, color, date } | { label, error }]；color 是明細頁自己的分區色。
const HEX = /^#[0-9a-f]{3,8}$/i;
function themeCard(card, rows) {
  const body = rows.map(row => {
    const cls = ['ov-row', row.error ? 'ov-na' : ''].filter(Boolean).join(' ');
    const note = row.error ? '暫無資料' : [row.state, row.date ? '資料日 ' + row.date : ''].filter(Boolean).join(' · ');
    const tint = !row.error && HEX.test(row.color || '') ? ` style="color:${row.color}"` : '';
    return `<span class="${cls}"><span class="ov-row-label">${esc(row.label)}</span>` +
      `<span class="ov-row-value"${tint}>${esc(row.error ? '—' : row.value)}</span>` +
      `<span class="ov-row-state">${esc(note)}</span></span>`;
  }).join('');
  return `<a class="ov-card" href="#tab=${esc(card.tab[market])}">
    <span class="ov-card-top"><span class="ov-card-title">${esc(card.title)}</span><span class="ov-card-go">${esc(card.go[market])} →</span></span>
    <span class="ov-rows">${body}</span>
  </a>`;
}

function renderAlerts() {
  const host = document.getElementById('overview-alerts');
  host.innerHTML = ALERT_CARDS.map((card, i) => alertCard(card, alertResults?.[i])).join('');
}

function renderThemes() {
  const host = document.getElementById('overview-themes');
  document.getElementById('overview-themes-title').textContent = `六個主題（${market === 'tw' ? '台股' : '美股'}）`;
  host.innerHTML = THEME_CARDS.map((card, i) => themeCard(card, themeResults?.[i]?.[market] || [])).join('');
}

function renderAsOf(failed = 0) {
  const dates = [
    ...(alertResults || []).map(r => r?.date),
    ...(themeResults || []).flatMap(t => [...(t?.us || []), ...(t?.tw || [])].map(r => r?.date)),
  ].filter(Boolean).sort();
  document.getElementById('overview-asof').textContent = (dates.length ? '最新資料 ' + dates.at(-1) : '') +
    `・檢查 ${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}・載入錯誤 ${failed}`;
}

// 頂部 KPI 列：五個每天看的數字，直接讀資料檔；點下去到明細頁。每張卡標資料日、抓取日、來源。
// 美股風險分數＝OFR 金融壓力指數 FSI 在近 2 年（504 個交易日）的百分位 ×100，
// 和「台股壓力」同一套做法（各子項 2 年滾動百分位），越高＝壓力越大。
const lastRow = (rows, field) => [...(rows || [])].reverse().find(r => typeof r?.[field] === 'number');
const pick = field => rows => { const r = lastRow(rows, field); return r && { value: r[field], date: r.date }; };
const KPI_CARDS = [
  { title: '台股風險分數', tab: 'twstress', file: 'taiwan_stress', src: '自建台股壓力（4 維 2 年百分位）', get: pick('composite'),
    fmt: v => v.toFixed(1), unit: '/100', tone: v => (v >= 75 ? 'alert' : v >= 50 ? 'watch' : 'ok') },
  { title: '美股風險分數', tab: 'fsi', file: 'fsi', src: 'OFR FSI 近 2 年百分位', get: rows => {
      const vals = (rows || []).filter(r => typeof r?.fsi === 'number').slice(-504);
      const last = vals.at(-1);
      if (!last || vals.length < 250) return null;
      const below = vals.filter(r => r.fsi <= last.fsi).length;
      return { value: below / vals.length * 100, date: last.date, extra: `FSI ${last.fsi >= 0 ? '+' : ''}${last.fsi.toFixed(2)}` };
    },
    fmt: v => v.toFixed(1), unit: '/100', tone: v => (v >= 75 ? 'alert' : v >= 50 ? 'watch' : 'ok') },
  { title: '外資現貨買賣超', tab: 'twforeignshort', file: 'tw_foreign_net', src: '證交所三大法人', get: pick('foreign_net_yi'),
    fmt: v => (v > 0 ? '+' : '') + v.toFixed(1), unit: '億', tone: v => (v > 0 ? 'up' : 'down') },
  { title: '美股暗池 DIX', tab: null, file: 'dix', src: 'SqueezeMetrics', get: pick('dix'),
    fmt: v => (v * 100).toFixed(1) + '%', unit: '', tone: v => (v >= 0.45 ? 'up' : null) },
  { title: '外資台指期淨未平倉', tab: 'taifex_foreign_oi', file: 'taifex_foreign_oi', src: '期交所三大法人', get: pick('tx_foreign_net_oi'),
    fmt: v => (v > 0 ? '+' : '') + Math.round(v).toLocaleString('en-US'), unit: '口（負＝淨空單）', tone: v => (v < 0 ? 'down' : 'up') },
];

async function loadKpis(context) {
  return Promise.all(KPI_CARDS.map(card => requestJSON(`data/${card.file}.json`, { signal: context.signal }).then(d => {
    const got = card.get(Array.isArray(d) ? d : d?.data);
    if (!got) throw new Error('暫無資料');
    return { ...got, updated: d?.updated };
  }).catch(error => ({ error }))));
}

function renderKpis(results) {
  document.getElementById('overview-kpis').innerHTML = KPI_CARDS.map((card, i) => {
    const r = results[i];
    const tone = r.error ? '' : card.tone(r.value);
    const tag = card.tab ? 'a' : 'div';
    const href = card.tab ? ` href="#tab=${esc(card.tab)}"` : '';
    return `<${tag} class="ov-kpi${tone ? ' ov-kpi-' + tone : ''}"${href}>
      <span class="ov-kpi-title">${esc(card.title)}</span>
      <span class="ov-kpi-value">${r.error ? '—' : esc(card.fmt(r.value))}<small>${esc(card.unit)}</small></span>
      ${r.extra ? `<span class="ov-kpi-date">${esc(r.extra)}</span>` : ''}
      <span class="ov-kpi-date">${r.error ? '載入失敗' : '資料日 ' + esc(r.date) + (r.updated ? '・抓取 ' + esc(String(r.updated).slice(0, 10)) : '')}</span>
      <span class="ov-kpi-date">來源：${esc(card.src)}</span>
      ${r.error ? '' : staleNote(r.date)}
    </${tag}>`;
  }).join('');
}

// 新聞跑馬燈：Yahoo股市 RSS 標題原樣顯示＋連回原文（Yahoo RSS 條款要求），兩行（台股／國際）。
async function loadNews(context) {
  try { return await requestJSON('data/news.json', { signal: context.signal }); } catch (error) { return { error }; }
}
const hhmm = t => { const d = new Date(t); return Number.isFinite(d.getTime()) ? `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : ''; };
function renderNews(news) {
  const host = document.getElementById('overview-news');
  if (news?.error || !news?.feeds) { host.innerHTML = '<span class="ov-news-err">新聞載入失敗</span>'; return 1; }
  const line = (label, items) => {
    const links = (items || []).map(n => `<a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">${n.time ? `<b>${esc(hhmm(n.time))}</b> ` : ''}${esc(n.title)}</a>`).join('');
    return `<div class="ov-news-row"><span class="ov-news-label">${esc(label)}</span><div class="ov-news-track"><div class="ov-news-move">${links}${links}</div></div></div>`;
  };
  host.innerHTML = line('台股新聞', news.feeds.tw) + line('國際新聞', news.feeds.intl) +
    `<span class="ov-news-src">來源：<a href="${esc(news.source_url)}" target="_blank" rel="noopener noreferrer">Yahoo股市</a>・更新 ${esc(hhmm(news.updated))}${news.errors?.length ? `・${news.errors.length} 個來源失敗` : ''}</span>`;
  return news.errors?.length || 0;
}

// 頂部入口：連結立即可點，燈號等 nonnormal 摘要載入後補上（失敗只顯示「點此查看」）
const VT_TXT = { inv: 'VIX 期限結構倒掛', inv1: 'VIX 期限結構倒掛第 1 天', cleared: 'VIX 倒掛剛解除 ▲', flat: 'VIX 期限結構趨平', normal: '' };
async function fillQuick(context, live) {
  const info = document.getElementById('overview-quick-info'), link = document.getElementById('overview-quick');
  try {
    const s = await (await import('./nonnormal.js')).overviewSummary(context);
    if (!live() || !s) { if (live()) info.textContent = '點此查看'; return; }
    const on = s.now.signals.filter(x => x.state === 'on').length, total = s.now.signals.length;
    const lv = s.now.level, vt = s.vixTerm ? VT_TXT[s.vixTerm.key] : '';
    link.classList.remove('ov-lv-ok', 'ov-lv-watch', 'ov-lv-alert');
    link.classList.add(['ov-lv-ok', 'ov-lv-watch', 'ov-lv-alert'][lv] || 'ov-lv-ok');
    info.textContent = [`${s.level.label}・${on}/${total} 訊號亮`, s.vixTerm && `VIX/VIX3M ${s.vixTerm.value.toFixed(4)}${vt ? '（' + vt + '）' : ''}`].filter(Boolean).join('　');
  } catch { if (live()) info.textContent = '點此查看'; }
}

const settle = load => Promise.resolve().then(load).then(value => value, error => ({ error }));

export async function activate(context = {}) {
  const section = document.getElementById('tab-' + TAB_ID);
  if (bindOnce(section)) buildShell(section);
  const live = () => !context.signal?.aborted && context.isCurrent?.() !== false;
  const kpiPromise = loadKpis(context);
  fillQuick(context, live);
  const newsPromise = loadNews(context);
  const [alerts, themes] = await Promise.all([
    Promise.all(ALERT_CARDS.map(card => settle(() => card.load(context)))),
    Promise.all(THEME_CARDS.map(async card => {
      const [us, tw] = await Promise.all(['us', 'tw'].map(m => Promise.all(card.rows[m].map(row =>
        settle(() => row.load(context)).then(result => ({ label: row.label, ...result }))))));
      return { us, tw };
    })),
  ]);
  if (!live()) return;
  // 每張卡各自失敗；全部都失敗才算整頁載入失敗，交給 switcher 的重試。
  const all = [...alerts, ...themes.flatMap(t => [...t.us, ...t.tw])];
  if (all.length && all.every(r => r?.error)) throw all[0].error;
  alertResults = alerts;
  themeResults = themes;
  const kpis = await kpiPromise;
  renderKpis(kpis);
  const newsErrors = renderNews(await newsPromise);
  renderAlerts();
  renderThemes();
  const failed = kpis.filter(r => r.error).length + all.filter(r => r?.error).length + newsErrors;
  renderAsOf(failed);
}

export function getCharts() { return []; }

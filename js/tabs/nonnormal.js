// 極端狀態儀表板 — 每週一次的多重確認儀表板（描述性，不是買賣訊號）。
// 引擎：js/tabs/nonnormal_calc.mjs（與 scripts/research/backtest_nonnormal.mjs 共用）。
// 版面：等級橫幅 → 報價卡（最新值、日漲跌、近 9 個月走勢＋50／100 日均線，亮燈卡加紅框；點卡片開大圖；六個股市卡另列 50／100 日線下彎，不計分）→ 資金流向（現金為王，
// 與 cashking 頁共用 cashking_calc.mjs）→ 時間差 → 位階與極端情境（五格、水溫表＋加權現況、極端情境 1～3，不計分）→ 轉機；
// 共振歷史與水溫走勢兩張歷史圖在子頁「過往觀察」（nonnormal_history.js）。
// 案例回測與閾值來源收在頁尾 <details>，打開才算。
import { isLight, echartsBase, PALETTE, mob } from '../utils/theme.js';
import { requestJSON } from '../utils/data.js';
import { bindOnce, chipPicker } from '../utils/dom.js';
import { preserveChartState } from '../utils/chartLifecycle.js';
import { infoButton, initInfoPopovers } from '../utils/info_popover.js';
import { CK_ASSETS } from '../state.js';
import * as N from './nonnormal_calc.mjs';
import * as BO from './breakout_calc.mjs';
import { computeCKWeekly, ckWeeklyCloses, ckWeekStart } from './cashking_calc.mjs';
import { LEVEL_COLORS, ARROW, pctTxt, tempNowNodes } from './nonnormal_history.js';
import { currentState, nsfStatus, LV0, LV1, LV2 } from './marginliq_calc.mjs';

const byId = id => document.getElementById('nonnormal-' + id);
const finite = v => typeof v === 'number' && Number.isFinite(v);
const REQUIRED = ['TWII', 'SPX', 'VIX'];
const SVG = 'http://www.w3.org/2000/svg';
const MAS = [50, 100];
const DOUBLE_TAP_MS = 500;

const HELP = {
  breakout: '右側（上漲突破）訊號，只是描述，不計入上方亮燈數。突破＝收盤創 N 個交易日新高（3 個月、半年、1 年、2 年、5 年、10 年，取最長的那個）。量能＝當天成交量 ÷ 前 63 個交易日（約 3 個月）均量：≥ 2 倍關注，≥ 3／5／10 倍密切關注。費半價格用 ^SOX、成交量借用 SOXX。指數層級的 2 倍量很少見（2007 起加權只有 3 次）；ETF 在季底、指數調整日量會暴增，倍數可能被灌大。',
  level: '0–1 個亮：常態（單一訊號視為雜訊）｜2–3：留意｜≥4 且橫跨 ≥2 組：警戒｜≥6 且三組都亮：高度警戒。每週五評估，本週未結束時用最新資料日。',
  downturn: '卡片下方「50MA／100MA」：均線下彎＝今天的均線值低於前一個交易日。日期＝從近 9 個月均線高點開始下彎的那天，「連 N 日」＝目前連續下彎幾個交易日（中間翻上一天就重算）。兩條同時下彎連續 ≥ 5 個交易日標「持續」（5 日門檻取自回測樣本）。只是預警，不計入上方亮燈數與等級。歷史上短暫下彎（5 日內翻回）多半是雜訊，連續較久才常伴隨較深的回落（2010 起 SOXX／QQQ／VOO／道瓊回測，13 個案例，門檻取自同一批樣本）。',
  liq: '從加權指數近 120 個交易日的盤中最高點往下算。-14%～-16%：高點買進的融資開始被追繳（第一波）；-24%：大盤融資維持率貼近 130% 追繳線（第二波），2015 年後每次跌破國安基金都進場。是否跌破看盤中最低價。歷史統計，不是預測；圖與逐波段表在「台股融資警報」頁。',
  leadlag: '櫃買先跌破、加權未破：先提高警覺。加權破、櫃買抗跌：中小型股開始有信心。',
  stance: '大跌時用來判斷「跌多深、到第幾個極端情境」，平常大多是空的。五格＝五種大跌時的訊號，條件成立就亮（●），「亮 N 格」＝其中幾格成立。定位＝加權水溫是不是冰水（含急凍）；位置＝加權離 5 年線 3% 以內或跌破，或權值 100 大有 30% 以上收在 5 年線下；壓力＝融資維持率（上市／上櫃取低者）近 30 日低於 150%；情緒＝VIX 近 30 日盤中最高 ≥ 30、近 22 個交易日無觀察類股 ≥ 3 天、或近 30 日有一天跌停 ≥ 300 家（任一）；外部＝費半／那斯達克／S&P 500／韓股至少 2 個轉弱，或護盤基金進場。亮 1 格提高警覺，3–4 格才算強烈訊號。水溫（日線）：10 日、50 日、200 日三條均線的方向（各和 1、5、21 個交易日前比，變化在 ±0.10%／±0.25%／±0.5% 內算走平 →）＋價格離 200 日線多遠。依序判斷：短、中都下彎且跌破極冷線（當時以前離 200 日線最深的 15%）＝冰水，長線也下彎是灰犀牛型、長線還沒下彎是急凍；三線都上揚且站上過熱線（最遠的 5%）＝滾水；跌破 200 日線 3% 以上＝冷水；±3% 內＝溫水；站上 3% 以上且長線上揚＝熱水，長線還沒翻上＝溫水。2／5／10 年線用月線 24／60／120 個月均線，收盤不高於均線 3% 就算「到」。極端情境 1～3＝指數（大盤 ETF）可以考慮進場的時機，越後面越極端（跌得更深、恐慌更重），通常一個比一個晚出現：每個情境的條件逐項列出，可判斷的條件有 ≥ 75% 成立＝到位、≥ 50%＝接近。歷史上條件很少全部同時成立。',
  longwater: '長線水溫（本專案定義）：年線一律 240 日制，1Y／2Y／3Y／5Y／10Y＝240／480／720／1200／2400 日均線。方向＝均線和 21 個交易日前比，超過 ±0.50%／±0.30%／±0.20%／±0.15%／±0.10%（1Y→10Y）算 ↑／↓，其他 →。依序判斷：收盤 < 5 年線＝冰水（也 < 10 年線＝冰水＋）；< 2 年線＝冷水；< 1 年線，或站上但 1 年線沒有上揚＝溫水；1 年線上揚且離 1 年線達當天以前的 95 分位（至少 750 筆、下限 +15%）＝滾水；其他＝熱水。日線水溫看短中循環的急殺，長線水溫看長循環的位階，兩者常不同。回檔＝收盤 ÷ 近 480 日最高收盤 − 1。',
  cash: '現金為王（izaax，同「現金為王」頁）：4 或 8 週內黃金、比特幣、美債 TLT、QQQ 全部下跌，且恐懼貪婪低點 < 25。逃往黃金：其他都跌、只有黃金漲，且恐懼貪婪 < 25。同一期間誰漲最多＝資金往哪裡去。',
};

// 報價卡：[序列, 名稱, 對應訊號, 格式]。格式 px＝價格、yield＝殖利率（漲跌用 bp）、ratio＝百分比（漲跌用百分點）、score＝0–100 分數（漲跌用點）、
// count＝家數、days＝天數（這兩種不畫均線）。
export const CARD_GROUPS = [
  { group: 'A', title: '國際股市', cards: [['SOX', '費半', 'sox'], ['NDX', '那斯達克', 'ndx'], ['SPX', 'S&P 500', 'spx'], ['US_BREADTH20', 'S&P 500 寬度', null, 'ratio'], ['US_MARGIN', '美股融資餘額', null, 'usmargin'], ['KOSPI', '韓股', 'kospi']] },
  { group: 'B', title: '金融市場', cards: [['US10Y', '美債 10Y', 'us10y', 'yield'], ['DXY', '美元指數', 'dxy'], ['GOLD', '黃金', 'gold'], ['OIL', '布蘭特原油', 'oil'], ['VIX', 'VIX', 'vix'], ['VIX_TERM', 'VIX 期限結構', null, 'term'], ['VXN', 'VXN'], ['FG', '恐懼貪婪', null, 'score'], ['BTC', '比特幣']] },
  { group: 'C', title: '台股內部', cards: [['TWII', '加權'], ['TWOII', '櫃買', 'otc'], ['MARGIN', '上市融資維持率', 'margin', 'ratio'], ['MARGIN_OTC', '上櫃融資維持率', 'margin', 'ratio'], ['BREADTH_PCT', '台股市場廣度', 'breadth', 'ratio'], ['LIMIT_DOWN', '跌停家數', null, 'count'], ['NO_OBS', '無觀察類股', null, 'days']] },
  { group: null, title: '參考（不計分）', cards: [['N225', '日經 225'], ['HSI', '恆生'], ['SSE', '上證'], ['STOXX50E', '歐股 50'], ['US2Y', '美債 2Y', null, 'yield'], ['US_BREADTH', '美股市場廣度', null, 'ratio'], ['MARGIN_DIST', '個股維持率 <150%', null, 'ratio']] },
];
// 卡片上的英文代號（實際用的標的；指標類用通用簡稱）
export const TICKERS = { SOX: '^SOX', NDX: 'QQQ', SPX: 'VOO', US_MARGIN: 'FINRA', KOSPI: 'KOSPI', US10Y: 'US10Y', DXY: 'DXY', GOLD: 'GC=F', OIL: 'BZ=F', VIX: 'VIX', VIX_TERM: 'VIX/VIX3M', VXN: 'VXN',
  FG: 'F&G', BTC: 'BTC', TWII: 'TAIEX', TWOII: 'TPEX', MARGIN: 'TWSE', MARGIN_OTC: 'TPEX', BREADTH_PCT: 'TW Breadth', US_BREADTH: 'SPY', US_BREADTH20: '20MA', LIMIT_DOWN: 'TWSE+TPEx', NO_OBS: 'TWSE+TPEx', MARGIN_DIST: '非ETF',
  N225: 'N225', HSI: 'HSI', SSE: 'SSE', STOXX50E: 'SX5E', US2Y: 'US2Y' };
const CARD_BY_SERIES = new Map(CARD_GROUPS.flatMap(g => g.cards.map(c => [c[0], c])));
// 點卡片的大圖左欄：為什麼把這張圖放進儀表板（本專案整理，用自己的話寫）
export const REASONS = {
  US_MARGIN: '借錢買股的總額（FINRA 月資料）。創新高後回落＝槓桿開始撤退。',
  SOX: '台股權重最大的是半導體。費半是電子股的領先指標，急跌常在隔天反映到台股。',
  NDX: '美國科技股的資金風向。台股電子供應鏈的終端需求和評價跟著它走。',
  SPX: '全球風險偏好的基準。大跌時外資通常同步減碼新興市場，台股也在其中。',
  KOSPI: '韓股和台股一樣是出口、半導體權重高的市場。韓股先轉弱而台股還沒跌，常是提前警訊。',
  US10Y: '全球資產定價的折現率。短時間快速上升會壓縮科技股估值。',
  DXY: '美元走強＝資金回流美國，新興市場的外資賣壓跟著增加。',
  GOLD: '要分兩種：恐慌型急漲（同時 VIX 偏高）是避險需求；通膨型的緩漲不算風險訊號。',
  OIL: '雙面訊號：急漲推升通膨與成本，急跌可能代表需求轉弱。',
  VIX: '美股的恐慌溫度計。20 以上開始不安、30–40 恐慌，也是轉機觀察的工具。',
  VIX_TERM: 'VIX（30 天）除以 VIX3M（3 個月）。平常 < 1（遠月比較貴、市場平靜），0.9–1 是趨平；> 1＝倒掛，代表市場覺得接下來 30 天比之後 3 個月更危險，是短線恐慌。連續 2 個交易日收盤 > 1 才算「真的倒掛」（紅），之後第一天收回 1 以下標綠箭頭＝倒掛解除，常出現在恐慌退潮、反彈初段，但不保證是底部。只顯示，不計分。資料：CBOE 官方收盤。',
  VXN: '那斯達克版的 VIX，看科技股的恐慌程度，比 VIX 更貼近台股電子股。',
  FG: 'CNN 恐懼貪婪指數，0 極度恐懼～100 極度貪婪，用 7 個美股指標合成。低於 25 是「現金為王」判斷用的恐慌門檻。',
  BTC: '投機資金與流動性的溫度計，也是「現金為王」判斷的四檔之一。',
  TWII: '大盤本身，用來對照櫃買和廣度：加權撐住、其他先破，才看得出誰先轉弱。',
  TWOII: '中小型股、散戶與融資比重高，常比加權先轉弱。櫃買先破線、加權還沒破時要提高警覺。',
  MARGIN: '散戶槓桿的壓力表。越低代表越多人接近追繳，跌到斷頭區時反而常是低點附近。',
  MARGIN_OTC: '上櫃散戶融資比重更高、波動更大，常比上市先出事。本站 2026-08-24 起才有資料。',
  BREADTH_PCT: '台股偏多家數占比（偏多／偏多＋偏空）。指數上漲但多數個股不漲＝廣度收窄，上漲只靠少數權值股撐著。',
  LIMIT_DOWN: '上市＋上櫃股票當天收在跌停的家數。平常個位數到幾十家；幾百家以上代表恐慌性賣壓，2025-04-07 有 1,702 家。只顯示，不計分；會用在下方「情緒」那一格。',
  NO_OBS: '近 22 個交易日（約一個月）中，盤面完全沒有「觀察類股」的天數。觀察類股看的是個股的「第一根且帶大量」：當天上漲、收盤創近 20 日新高、成交量 ≥ 2 倍 10 日均量（且達全市場日均量的萬分之 2，約 1,000 張）。全市場（上市＋上櫃）這類股票的比例落在過去一年最低 4%＝無觀察類股日。不看族群、也不是只看 0050。算法與 2013 起的回測見「過往觀察」頁。整天找不到代表市場沒有新的強勢股；1 天提高注意、3 天以上是極端情境 2 的條件之一、5 天以上極度恐慌。另一個看族群的版本在「無主流日」頁（創 60 日新高、量 ≥ 2 倍 20 日均量、漲 ≥ 3%，同產業 ≥ 3 檔才算主流族群，分有／稍微有／完全沒有三級，2022 起），這格的燈號仍用本版。',
  US_BREADTH20: 'S&P 500 成分股收盤站上 20 日線的比例（市場寬度・快），對照 VOO。>85% 狂熱、>75% 貪婪、<25% 恐懼、<15% 投降。歷史上落底前幾乎都會跌到 25% 以下，但跌破 25% 不等於落底，大跌時常再往下到 15% 以下。',
  US_BREADTH: 'S&P 500（SPY）成分股中，股價站上 200 日線的比例。低於 50% 代表多數美股已轉弱，可對照台股廣度看是不是全球一起收窄。',
  MARGIN_DIST: '上市＋上櫃個股（排除 ETF）的融資，依估算維持率分四區，按融資金額加權：低於 130% 已在追繳／斷頭、130–140% 是下一批、140–150% 預備、150% 以上安全。主數字是低於 150% 的合計占比，越高代表越多融資接近追繳。交易所不公布逐檔維持率，這是本站估算：資買以當日收盤當成本，資賣與現償 75% 先出最新、25% 等比例，維持率＝收盤÷(成本×60%)，不含整戶合併與補繳。過去研究顯示維持率只能同步確認、沒有領先效果，所以只顯示不計分，用來看斷頭擴散到多廣。',
  N225: '第三層以後的市場，用來確認是不是全球同步轉弱。',
  HSI: '中港資金與中國景氣的溫度計，用來確認是不是全球同步轉弱。',
  SSE: '中國內需與政策的溫度計，用來確認是不是全球同步轉弱。',
  STOXX50E: '歐洲大型股，用來確認是不是全球同步轉弱。',
  US2Y: '和 10Y 比較看殖利率曲線：2Y 高於 10Y（倒掛）是長循環訊號，只註記不計分。',
};
// 大圖的參考線（訊號門檻）
export const REF_LINES = { vix: [20, 30], margin: [150, 130], breadth: [50], FG: [25, 75], US_BREADTH: [50], US_BREADTH20: [85, 75, 25, 15], MARGIN_DIST: [20, 40], LIMIT_DOWN: [N.NO_OBS.limitDownExtreme], NO_OBS: [N.NO_OBS.start, 5] };   // 訊號 id，或不計分卡片的序列 id
// 資金流向：現金為王的 4 檔（state.js CK_ASSETS）＋ SPY 只顯示
const CASH_LABELS = { GLD: '黃金（GLD）', BTC: '比特幣', TLT: '美債（TLT）', QQQ: 'QQQ', SPY: 'SPY' };
const CASH_ASSETS = [...CK_ASSETS, { key: 'SPY', color: '#a371f7', file: 'data/SPY.json', displayOnly: true }];

let ctx = null, loadedAt = 0, missing = [], weeks = [], charts = [], generation = 0;
let ck = null, cashWin = 4, detail = null;   // ck = { raw, rows }；charts[1] 大圖、[2] 資金流向（[0] 原本是共振歷史，已移到子頁）

function node(tag, text, attrs = {}) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}
function table(id, headers, rows) {
  const t = node('table', null, { class: 'info-table' }), thead = node('thead'), htr = node('tr'), body = node('tbody');
  for (const h of headers) htr.append(node('th', h));
  thead.append(htr);
  for (const row of rows) {
    const tr = node('tr');
    row.forEach((v, i) => { const cell = node(i === 0 ? 'th' : 'td'); if (v instanceof Node) cell.append(v); else cell.textContent = v ?? '—'; tr.append(cell); });
    body.append(tr);
  }
  t.append(thead, body);
  byId(id).replaceChildren(t);
}

// 上市融資維持率口徑（排除 ETF／含 ETF），記在本機，讀寫失敗就用預設
let rawData = null, soxxRows = [], usMargin = null;   // usMargin：{ rows:[{date,debit}], spx:[[date,close]] }   // soxxRows：費半成交量（^SOX 沒有量，借 SOXX）
let marginBasis = (() => { try { return localStorage.getItem('nonnormal-margin-basis') === 'all' ? 'all' : 'ex'; } catch { return 'ex'; } })();

// ── data ────────────────────────────────────────────────────────────────
async function load(context = {}) {
  const files = [...N.SERIES.map(s => [s.id, s.file]), ...Object.entries(N.EXTRA_FILES)];
  const got = await Promise.all(files.map(async ([key, file]) => {
    try { return [key, (await requestJSON('data/' + file, { signal: context.signal }))?.data || []]; } catch (e) {
      if (context.signal?.aborted || REQUIRED.includes(key)) throw e;
      missing.push(file); return [key, []];
    }
  }));
  const ckGot = await loadCash(context);
  const soxx = await requestJSON('data/SOXX.json', { signal: context.signal }).then(j => j?.data || [], () => []);
  const [liq, gspc] = await Promise.all(['liquidity', 'SP500'].map(f => requestJSON(`data/${f}.json`, { signal: context.signal }).catch(() => null)));
  usMargin = liq?.margin && gspc?.data ? { rows: liq.margin.filter(r => finite(r.debit)), spx: gspc.data.filter(r => finite(r.close)).map(r => [r.date, r.close]) } : null;
  if (context.signal?.aborted || context.isCurrent?.() === false) return false;
  rawData = Object.fromEntries(got);
  soxxRows = soxx;
  ctx = N.buildContext(rawData, { marginBasis });
  ck = ckGot;
  if (!ctx.lastDate) throw new Error('沒有可用的加權／S&P 500 資料');
  weeks = N.history(ctx, '2007-08-03');
  return true;
}

/** 現金為王的資料：與 cashking.js 同樣的清理（close > 0、F&G 有數值）。任一缺檔 → null（面板顯示無資料）。 */
async function loadCash(context) {
  try {
    const files = [...CASH_ASSETS.map(a => [a.key, a.file]), ['F&G', 'data/fear_greed.json']];
    const raw = Object.fromEntries(await Promise.all(files.map(async ([key, file]) => {
      const rows = (await requestJSON(file, { signal: context.signal }))?.data || [];
      return [key, key === 'F&G'
        ? rows.filter(r => typeof r?.date === 'string' && Number.isFinite(r.value)).map(r => [r.date, r.value])
        : rows.filter(r => typeof r?.date === 'string' && Number.isFinite(r.close) && r.close > 0).map(r => [r.date, r.close])];
    })));
    return { raw, rows: computeCKWeekly(raw, CK_ASSETS, '2014-10-01') };
  } catch (e) {
    if (context.signal?.aborted) throw e;
    missing.push('現金為王資料');
    return null;
  }
}

// ── banner ──────────────────────────────────────────────────────────────
function renderSummary(now, prev) {
  const name = id => N.SIGNALS.find(s => s.id === id).short;
  const added = prev ? now.lit.filter(id => !prev.lit.includes(id)) : [], removed = prev ? prev.lit.filter(id => !now.lit.includes(id)) : [];
  const parts = [`${now.count}/${now.available} 亮・${now.groups} 組`];
  if (now.available < N.SIGNALS.length / 2) parts.push(`⚠ 只有 ${now.available} 個可評估`);
  if (prev) parts.push(`上週 ${N.LEVELS[prev.level].label}（${prev.count}）${added.length ? ` +${added.map(name).join('、')}` : ''}${removed.length ? ` −${removed.map(name).join('、')}` : ''}`);
  const el = node('div', null, { class: 'nonnormal-banner' });
  el.style.borderColor = LEVEL_COLORS[now.level];
  const lv = node('span', N.LEVELS[now.level].label, { class: 'nonnormal-banner-level' });
  lv.style.color = LEVEL_COLORS[now.level];
  el.append(lv, node('span', parts.join('｜'), { class: 'nonnormal-banner-sub' }), infoButton(HELP.level, '說明：等級'));
  byId('summary').replaceChildren(el);
}

// ── 台股距斷頭線（-14%～-16%／-24%；細節在 marginalert 頁）────────────────
function renderLiq() {
  const host = byId('liq');
  if (!host) return;
  const st = currentState(rawData?.TWII ?? [], { lookback: 120 });
  if (!st) { host.textContent = '加權指數資料無法載入'; return; }
  const n0 = x => Math.round(x).toLocaleString('en-US'), d = s => s.slice(5).replace('-', '/'), p1 = x => `${x > 0 ? '+' : ''}${x.toFixed(1)}%`;
  const pill = (badge, hot, text) => {
    const el = node('div', null, { class: 'nonnormal-cash-pill' });
    if (badge) el.append(node('span', badge, { class: 'nonnormal-cash-badge' + (hot ? ' nonnormal-cash-badge--' + hot : '') }));
    el.append(node('span', text));
    return el;
  };
  const need = lv => `${(-lv.needPct).toFixed(1)}%`;
  const first = st.l1.touched ? ['已跌破', 'king', `-${LV0}% ${d(st.l0.touchDate)}、-${LV1}% ${d(st.l1.touchDate)} 跌破`]
    : st.l0.touched ? ['進入區間', 'king', `-${LV0}% ${d(st.l0.touchDate)} 跌破，距 -${LV1}% 收盤再跌 ${need(st.l1)}`]
      : ['未到', '', `收盤再跌 ${need(st.l0)}～${need(st.l1)}`];
  const second = st.l2.touched ? ['已跌破', 'king', `${d(st.l2.touchDate)} 跌破`] : ['未到', '', `收盤再跌 ${need(st.l2)}`];
  const ns = nsfStatus(st.date), e = ns.event;
  host.replaceChildren(
    pill(null, '', `高點 ${n0(st.hi)}（${d(st.hiDate)} 盤中，近 120 日）｜收盤 ${n0(st.close)}（${p1(st.closePct)}）｜之後盤中最低 ${p1(st.lowPct)}`),
    pill(first[0], first[1], `第一波 -${LV0}%～-${LV1}%：${n0(st.l0.line)}～${n0(st.l1.line)}｜${first[2]}`),
    pill(second[0], second[1], `第二波 -${LV2}%：${n0(st.l2.line)}｜${second[2]}`),
    pill(ns.active ? '護盤中' : '未進場', ns.active ? 'gold' : '', `國安基金：${ns.active ? `第 ${e.n} 次，${d(e.decide)} 決議` : `上一次第 ${e.n} 次（${e.decide.slice(0, 4)}/${d(e.decide)}～${e.end.slice(0, 4)}/${d(e.end)}）`}`),
  );
}

// ── quote cards ─────────────────────────────────────────────────────────
const signed = (x, d) => `${x > 0 ? '+' : ''}${x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const pxDigits = v => (Math.abs(v) >= 10000 ? 0 : 2);
function fmtValue(v, kind) {
  if (kind === 'yield') return v.toFixed(2) + '%';
  if (kind === 'ratio') return v.toFixed(1) + '%';
  if (kind === 'score') return v.toFixed(0);
  if (kind === 'count') return `${v.toLocaleString('en-US')} 家`;
  if (kind === 'days') return `${v} 天`;
  return v.toLocaleString('en-US', { minimumFractionDigits: pxDigits(v), maximumFractionDigits: pxDigits(v) });
}
/** Day/week change text: price → "+12.3 +0.45%"; yield → "+3bp"; ratio → "+1.2"（百分點）; score → "-7.4"（點）. pctOnly drops the absolute part. */
function fmtChange(abs, rel, kind, ref, pctOnly = false) {
  if (!finite(abs)) return '—';
  if (kind === 'yield') return `${signed(Math.round(abs * 100), 0)}bp`;
  if (kind === 'ratio' || kind === 'score') return signed(abs, 1);
  if (kind === 'count' || kind === 'days') return signed(abs, 0);
  const p = finite(rel) ? signed(rel * 100, 2) + '%' : '';
  return pctOnly ? p || '—' : `${signed(abs, pxDigits(ref))} ${p}`.trim();
}
const NO_MA = new Set(['count', 'days']);
const dirClass = x => (!finite(x) || x === 0 ? 'nonnormal-flat' : x > 0 ? 'nonnormal-up' : 'nonnormal-down');

function sparkline(q, noMa = false) {
  const W = 120, H = 40, n = q.close.length;
  const vals = [...q.close, ...(noMa ? [] : MAS.flatMap(k => q.ma[k]))].filter(finite);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  // x 依日期：資料比 9 個月短（例如上櫃維持率 2026-08-24 起）時只畫在右側，不拉滿整個寬度
  const t0 = Date.parse(q.from), t1 = Date.parse(q.dates.at(-1)), span = t1 - t0 || 1;
  const x = i => ((Date.parse(q.dates[i]) - t0) / span) * W, y = v => H - 2 - ((v - lo) / (hi - lo || 1)) * (H - 4);
  const path = arr => {
    let d = '', pen = false;
    arr.forEach((v, i) => { if (!finite(v)) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
    return d;
  };
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'nonnormal-spark');
  svg.setAttribute('aria-hidden', 'true');
  const line = path(q.close);
  const add = (cls, d) => { if (!d) return; const p = document.createElementNS(SVG, 'path'); p.setAttribute('class', cls); p.setAttribute('d', d); svg.append(p); };
  add('area', line && `${line}L${x(n - 1).toFixed(1)},${H}L${x(0).toFixed(1)},${H}Z`);
  if (!noMa) { add('ma100', path(q.ma[100])); add('ma50', path(q.ma[50])); }
  add('px', line);
  return svg;
}

function quoteCard([id, name, sigId, kind = 'px'], now) {
  if (id === 'US_MARGIN') return usMarginCard(name);
  if (id === 'US_BREADTH20') return spxBreadthCard(name, now);
  if (id === 'VIX_TERM') return vixTermCard(name, now);
  const q = N.quote(ctx.s[id], now.date, { mas: MAS });
  const sig = sigId ? now.signals.find(s => s.id === sigId) : null;
  let state = sig?.state || null;
  if (sigId === 'margin' && state === 'on' && !(q && !q.stale && q.last < N.P.margin[1])) state = 'off';   // 只把低於 150% 的那個市場標亮
  const usable = q && !q.stale;
  const el = node('article', null, { class: `nonnormal-q${state === 'on' ? ' nonnormal-q--on' : ''}${!usable ? ' nonnormal-q--na' : ''}`, 'data-series': id, tabindex: '0', role: 'button', 'aria-haspopup': 'dialog', 'aria-label': `${name}：開啟大圖與說明` });
  if (sigId) el.dataset.signal = sigId;
  el.title = '點兩下：大圖與說明';
  const head = node('div', null, { class: 'nonnormal-q-head' });
  const title = node('span', null, { class: 'nonnormal-q-title' });
  title.append(node('span', name, { class: 'nonnormal-q-name' }), node('span', TICKERS[id] || '', { class: 'nonnormal-q-tk' }));
  head.append(title, node('span', 'ⓘ', { class: 'nonnormal-q-hint', 'aria-hidden': 'true' }));
  if (state === 'on') head.append(node('span', '亮', { class: 'nonnormal-q-flag' }));
  else if (sig && state === 'na') head.append(node('span', '無資料', { class: 'nonnormal-q-flag nonnormal-q-flag--na' }));
  el.append(head);
  if (!q) { el.append(node('div', '—', { class: 'nonnormal-q-val' }), node('p', sig?.reason || '尚無資料', { class: 'nonnormal-q-foot' })); return el; }
  el.append(node('div', fmtValue(q.last, kind), { class: 'nonnormal-q-val ' + dirClass(q.chg) }),
    node('div', fmtChange(q.chg, q.chgPct, kind, q.last), { class: 'nonnormal-q-chg ' + dirClass(q.chg) }),
    sparkline(q, NO_MA.has(kind)));
  const foot = node('p', null, { class: 'nonnormal-q-foot' });
  foot.append(q.stale ? `資料停在 ${q.date}` : `週 ${fmtChange(q.w1, q.w1Pct, kind, q.last, true)}`);
  if (state === 'on' && sig.tags.length) foot.append('・', node('b', sig.tags.join('・')));
  el.append(foot);
  if (id === 'MARGIN_DIST' && !q.stale) { const bar = marginDistBar(rawData?.MARGIN_DIST?.at(-1)); if (bar) el.append(bar); }
  if (DOWNTURN_IDS.has(id) && !q.stale) { const dt = downturnLine(N.maDownturn(ctx.s[id], now.date)); if (dt) el.append(dt); }
  return el;
}

// ── S&P 500 寬度（20MA，不計分）：近 9 個月 VOO＋寬度，85／75／25／15 區間 ─────────
const BW_ZONES = [[85, '狂熱', 'nonnormal-up'], [75, '貪婪', 'nonnormal-up'], [25, '中性', ''], [15, '恐懼', 'nonnormal-down'], [-1, '投降', 'nonnormal-down']];
const BW_LINES = [[85, '#a371f7'], [75, '#3fb950'], [25, '#f0883e'], [15, '#f85149']];
const bwZone = v => BW_ZONES.find(([t]) => v > t) || BW_ZONES.at(-1);
function spxBreadthCard(name, now) {
  const q = N.quote(ctx.s.US_BREADTH20, now.date, { mas: [] });
  const el = node('article', null, { class: `nonnormal-q${q && !q.stale ? '' : ' nonnormal-q--na'}`, 'data-series': 'US_BREADTH20', tabindex: '0', role: 'button', 'aria-haspopup': 'dialog', 'aria-label': `${name}：開啟大圖與說明` });
  el.title = '點兩下：大圖與說明';
  const head = node('div', null, { class: 'nonnormal-q-head' }), title = node('span', null, { class: 'nonnormal-q-title' });
  title.append(node('span', name, { class: 'nonnormal-q-name' }), node('span', '20MA', { class: 'nonnormal-q-tk' }));
  head.append(title, node('span', 'ⓘ', { class: 'nonnormal-q-hint', 'aria-hidden': 'true' }));
  el.append(head);
  if (!q) { el.append(node('div', '—', { class: 'nonnormal-q-val' }), node('p', '尚無資料', { class: 'nonnormal-q-foot' })); return el; }
  const [, zone, zcls] = bwZone(q.last);
  if (q.last < 25) { el.classList.add('nonnormal-q--on'); head.append(node('span', zone, { class: 'nonnormal-q-flag' })); }
  el.append(node('div', fmtValue(q.last, 'ratio'), { class: 'nonnormal-q-val ' + dirClass(q.chg) }),
    node('div', fmtChange(q.chg, q.chgPct, 'ratio', q.last), { class: 'nonnormal-q-chg ' + dirClass(q.chg) }));
  // 迷你圖：寬度固定 0–100（藍）＋ VOO 自己正規化（灰）；虛線 85／75／25／15
  const W = 120, H = 40, t0 = Date.parse(q.from), t1 = Date.parse(q.dates.at(-1)), span = t1 - t0 || 1;
  const x = d => (Date.parse(d) - t0) / span * W, yb = v => H - 1 - v / 100 * (H - 2);
  const spx = ctx.s.SPX, voo = spx ? spx.dates.map((d, i) => [d, spx.close[i]]).filter(([d, c]) => d >= q.from && d <= q.dates.at(-1) && finite(c)) : [];
  const lo = Math.min(...voo.map(r => r[1])), hi = Math.max(...voo.map(r => r[1]));
  const yv = v => H - 2 - (v - lo) / (hi - lo || 1) * (H - 4);
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, val] of [['viewBox', `0 0 ${W} ${H}`], ['preserveAspectRatio', 'none'], ['class', 'nonnormal-spark'], ['aria-hidden', 'true']]) svg.setAttribute(k, val);
  const add = (cls, d, style) => { const p = document.createElementNS(SVG, 'path'); p.setAttribute('class', cls); p.setAttribute('d', d); if (style) p.setAttribute('style', style); svg.append(p); };
  for (const [t, c] of BW_LINES) add('', `M0,${yb(t).toFixed(1)}L${W},${yb(t).toFixed(1)}`, `stroke:${c};stroke-width:1.2;stroke-dasharray:3 2;fill:none`);
  if (voo.length) add('ma100', voo.map(([d, c], i) => `${i ? 'L' : 'M'}${x(d).toFixed(1)},${yv(c).toFixed(1)}`).join(''));
  add('px', q.close.map((v, i) => finite(v) ? `${i && finite(q.close[i - 1]) ? 'L' : 'M'}${x(q.dates[i]).toFixed(1)},${yb(v).toFixed(1)}` : '').join(''));
  el.append(svg);
  const foot = node('p', null, { class: 'nonnormal-q-foot' });
  foot.append(q.stale ? `資料停在 ${q.date}・` : '', node('b', `${zone}區`, { class: zcls }), '・');
  BW_LINES.forEach(([t, c], i) => foot.append(node('span', `${t}`, { style: `color:${c};font-weight:600` }), i < 3 ? '/' : '%'));
  el.append(foot);
  return el;
}

// ── VIX／VIX3M 期限結構（不計分）：近 9 個月比值＋VOO；連續 2 日 > 1 塗紅、解除標綠箭頭 ─────
const VT_STATE = { inv: ['倒掛', 'nonnormal-down'], inv1: ['倒掛第 1 天', 'nonnormal-down'], cleared: ['剛解除倒掛', 'nonnormal-vt-ok'], flat: ['趨平', ''], normal: ['正常', ''] };
const VT_RED = '#f85149', VT_GREEN = '#3fb950';
function vooRows(from, to) {
  const spx = ctx.s.SPX;
  return spx ? spx.dates.map((d, i) => [d, spx.close[i]]).filter(([d, c]) => d >= from && d <= to && finite(c)) : [];
}
function vixTermCard(name, now) {
  const q = N.quote(ctx.s.VIX_TERM, now.date, { mas: [] }), st = N.vixTermState(ctx.s.VIX_TERM, now.date);
  const el = node('article', null, { class: `nonnormal-q${q && !q.stale ? '' : ' nonnormal-q--na'}`, 'data-series': 'VIX_TERM', tabindex: '0', role: 'button', 'aria-haspopup': 'dialog', 'aria-label': `${name}：開啟大圖與說明` });
  el.title = '點兩下：大圖與說明';
  const head = node('div', null, { class: 'nonnormal-q-head' }), title = node('span', null, { class: 'nonnormal-q-title' });
  title.append(node('span', name, { class: 'nonnormal-q-name' }), node('span', TICKERS.VIX_TERM, { class: 'nonnormal-q-tk' }));
  head.append(title, node('span', 'ⓘ', { class: 'nonnormal-q-hint', 'aria-hidden': 'true' }));
  el.append(head);
  if (!q || !st) { el.append(node('div', '—', { class: 'nonnormal-q-val' }), node('p', '尚無資料', { class: 'nonnormal-q-foot' })); return el; }
  const [label, cls] = VT_STATE[st.key];
  if (st.key === 'inv' || st.key === 'inv1') { el.classList.add('nonnormal-q--on'); head.append(node('span', label, { class: 'nonnormal-q-flag' })); }
  else if (st.key === 'cleared') head.append(node('span', '▲ 解除', { class: 'nonnormal-q-flag', style: `background:${VT_GREEN}` }));
  el.append(node('div', q.last.toFixed(4), { class: 'nonnormal-q-val ' + (q.last > 1 ? 'nonnormal-down' : '') }),
    node('div', `${q.chg >= 0 ? '+' : ''}${q.chg.toFixed(4)}`, { class: 'nonnormal-q-chg ' + dirClass(q.chg) }));
  // 迷你圖：比值（自己縮放，倒掛段紅）＋ VOO 正規化（灰）；虛線 1.0
  const W = 120, H = 40, t0 = Date.parse(q.from), t1 = Date.parse(q.dates.at(-1)), span = t1 - t0 || 1;
  const x = d => (Date.parse(d) - t0) / span * W;
  const vals = q.close.filter(finite), lo = Math.min(...vals, 0.85), hi = Math.max(...vals, 1.02);
  const yr = v => H - 2 - (v - lo) / (hi - lo || 1) * (H - 4);
  const voo = vooRows(q.from, q.dates.at(-1)), vlo = Math.min(...voo.map(r => r[1])), vhi = Math.max(...voo.map(r => r[1]));
  const yv = v => H - 2 - (v - vlo) / (vhi - vlo || 1) * (H - 4);
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, val] of [['viewBox', `0 0 ${W} ${H}`], ['preserveAspectRatio', 'none'], ['class', 'nonnormal-spark'], ['aria-hidden', 'true']]) svg.setAttribute(k, val);
  const add = (cls, d, style) => { const p = document.createElementNS(SVG, 'path'); p.setAttribute('class', cls); p.setAttribute('d', d); if (style) p.setAttribute('style', style); svg.append(p); };
  for (const sp of st.spans.filter(sp => (sp.to || '9999') >= q.from)) {
    const a = x(sp.from < q.from ? q.from : sp.from), b = x(sp.to || q.dates.at(-1));
    add('', `M${a.toFixed(1)},0L${Math.max(b, a + 1).toFixed(1)},0L${Math.max(b, a + 1).toFixed(1)},${H}L${a.toFixed(1)},${H}Z`, `fill:${VT_RED};opacity:.15;stroke:none`);
  }
  add('', `M0,${yr(1).toFixed(1)}L${W},${yr(1).toFixed(1)}`, `stroke:${VT_RED};stroke-width:1.2;stroke-dasharray:3 2;fill:none`);
  if (voo.length) add('ma100', voo.map(([d, c], i) => `${i ? 'L' : 'M'}${x(d).toFixed(1)},${yv(c).toFixed(1)}`).join(''));
  add('px', q.close.map((v, i) => finite(v) ? `${i && finite(q.close[i - 1]) ? 'L' : 'M'}${x(q.dates[i]).toFixed(1)},${yr(v).toFixed(1)}` : '').join(''));
  for (const a of st.arrows.filter(a => a >= q.from)) { const ax = x(a); add('', `M${ax.toFixed(1)},${H - 7}L${(ax - 3).toFixed(1)},${H}L${(ax + 3).toFixed(1)},${H}Z`, `fill:${VT_GREEN};stroke:none`); }
  el.append(svg);
  const foot = node('p', null, { class: 'nonnormal-q-foot' });
  foot.append(q.stale ? `資料停在 ${q.date}・` : '', node('b', label, { class: cls }));
  if (st.key === 'inv' && st.last) foot.append(`・${md(st.last.from)} 起 ${st.last.days} 日`);
  else if (st.arrow) foot.append(`・上次解除 ${st.arrow}`);
  el.append(foot);
  return el;
}
function drawVixTerm() {
  const now = weeks.at(-1), s = ctx.s.VIX_TERM, q = N.quote(s, now.date, { mas: [] }), st = N.vixTermState(s, now.date);
  byId('dialog-title').replaceChildren('VIX 期限結構', node('small', ' VIX/VIX3M', { class: 'nonnormal-dialog-tk' }));
  const sub = byId('dialog-sub');
  sub.replaceChildren();
  const why = byId('dialog-why'), sec = (t, ...k) => { const e = node('section'); e.append(node('h4', t), ...k); return e; };
  if (!q || !st) { sub.textContent = '尚無資料'; why.replaceChildren(sec('為什麼看這個', node('p', REASONS.VIX_TERM))); charts[1]?.clear(); return; }
  const [label, cls] = VT_STATE[st.key];
  sub.append(node('b', q.last.toFixed(4), { class: q.last > 1 ? 'nonnormal-down' : '' }), node('span', `　${q.date}　`, { class: 'nonnormal-flat' }), node('span', label, { class: 'nonnormal-why-state nonnormal-why-state--' + (cls === 'nonnormal-down' ? 'on' : 'ref') }));
  const recent = st.spans.slice(-5).reverse().map(sp => node('li', `${sp.from} ～ ${sp.to || '進行中'}：${sp.days} 日，最高 ${sp.peak.toFixed(3)}`));
  const ul = node('ul', null, { class: 'nonnormal-why-list' }); ul.append(...recent);
  why.replaceChildren(sec('為什麼看這個', node('p', REASONS.VIX_TERM)),
    sec('怎麼看', node('p', '紅底＝真的倒掛（連續 2 個交易日收盤 > 1）；綠箭頭＝倒掛後第一天收回 1 以下。灰線是 VOO（右軸）。只碰一天 > 1 不塗紅、不標箭頭。')),
    sec('近 5 次倒掛', ul));
  if (!charts[1]) charts[1] = echarts.init(byId('dialog-chart'), isLight() ? null : 'dark');
  const dates = q.dates, from = q.from, end = dates.at(-1);
  const vooMap = new Map(vooRows(from, end));
  const voo = dates.map(d => vooMap.get(d) ?? null);
  const areas = st.spans.filter(sp => (sp.to || '9999') >= from).map(sp => [{ xAxis: sp.from < from ? dates[0] : sp.from }, { xAxis: sp.to || end }]);
  const arrows = st.arrows.filter(a => a >= from && dates.includes(a)).map(a => ({ coord: [a, s.close[s.dates.indexOf(a)]], value: md(a) }));
  const pad = (v, k) => +(k > 0 ? v.max + (v.max - v.min) * 0.1 : v.min - (v.max - v.min) * 0.1).toFixed(3);
  chartOption(1, {
    animation: false,
    legend: { top: 0, right: 0, textStyle: { color: PALETTE.muted, fontSize: 12 }, data: ['VIX/VIX3M', 'VOO'] },
    grid: { left: 8, right: 8, top: 30, bottom: 4, containLabel: true },
    tooltip: { trigger: 'axis', formatter: ps => [ps[0].axisValue, ...ps.map(p => `${p.marker}${p.seriesName} ${finite(p.value) ? (p.seriesIndex ? p.value.toFixed(2) : p.value.toFixed(3)) : '—'}`)].join('<br>') },
    xAxis: { type: 'category', data: dates, boundaryGap: false, axisLabel: { color: PALETTE.muted, fontSize: 12, formatter: v => v.slice(5) } },
    yAxis: [
      { type: 'value', min: v => Math.min(pad(v, -1), 0.95), max: v => Math.max(pad(v, 1), 1.02), axisLabel: { color: PALETTE.muted, fontSize: 12, formatter: v => v.toFixed(2) }, splitLine: { lineStyle: { color: PALETTE.grid } } },
      { type: 'value', min: v => +(v.min - (v.max - v.min) * 0.1).toFixed(0), max: v => +(v.max + (v.max - v.min) * 0.1).toFixed(0), axisLabel: { color: PALETTE.muted, fontSize: 12 }, splitLine: { show: false } },
    ],
    dataZoom: [],
    series: [
      { name: 'VIX/VIX3M', type: 'line', data: q.close, showSymbol: false, lineStyle: { width: 1.6, color: '#58a6ff' }, itemStyle: { color: '#58a6ff' }, z: 3,
        markLine: { silent: true, symbol: 'none', data: [{ yAxis: 1, lineStyle: { type: 'dashed', color: VT_RED }, label: { formatter: '1.00 倒掛', position: 'insideStartTop', color: VT_RED, fontSize: 11 } }, { yAxis: 0.9, lineStyle: { type: 'dotted', color: PALETTE.muted }, label: { formatter: '0.90', position: 'insideStartTop', color: PALETTE.muted, fontSize: 11 } }] },
        markArea: { silent: true, itemStyle: { color: 'rgba(248,81,73,0.15)' }, data: areas },
        markPoint: { symbol: 'triangle', symbolSize: 12, symbolOffset: [0, 14], itemStyle: { color: VT_GREEN }, label: { show: true, position: 'bottom', color: VT_GREEN, fontSize: 11, formatter: p => p.value }, data: arrows } },
      { name: 'VOO', type: 'line', yAxisIndex: 1, data: voo, showSymbol: false, connectNulls: true, lineStyle: { width: 1.2, color: PALETTE.muted, opacity: 0.8 }, itemStyle: { color: PALETTE.muted } },
    ],
  });
}

// ── 美股融資餘額（FINRA，月資料，不計分）：近 18 個月，對照 S&P 500 ─────────────
const UM_MONTHS = 18;
const monthEndOf = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
/** 近 18 個月的融資餘額、近 12 個月高點與 S&P 500 日線（從第一個月月初起）。 */
function usMarginView() {
  if (!usMargin?.rows.length || !usMargin.spx.length) return null;
  const rows = usMargin.rows.slice(-UM_MONTHS).map(r => ({ ym: r.date.slice(0, 7), end: monthEndOf(r.date.slice(0, 7)), v: r.debit / 1e6 }));   // 百萬 → 兆美元
  const last = rows.at(-1), prev = rows.at(-2);
  const all = usMargin.rows, ath = all.reduce((a, r) => (r.debit > a.debit ? r : a), all[0]);
  const win = rows.slice(-12), hi = win.reduce((a, r) => (r.v > a.v ? r : a), win[0]);
  const from = rows[0].ym + '-01', spx = usMargin.spx.filter(([d]) => d >= from);
  const mAfter = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
  const k = spx.findIndex(([d]) => d > hi.end), base = k > 0 ? spx[k - 1][1] : null;
  return { rows, last, prev, hi, ath: { ym: ath.date.slice(0, 7), v: ath.debit / 1e6 }, spx, offHi: last.v / hi.v - 1, monthsSinceHi: mAfter(hi.ym, last.ym),
    spxSinceHi: base ? spx.at(-1)[1] / base - 1 : null };
}
const tn = v => `$${v.toFixed(2)}T`;
/** FINRA 每月約第三週（約 20 日前後）公布上個月數據：最新是 YYYY-MM → 下一筆（下個月的數據）約在再下個月 20 日。 */
function umNextUpdate(lastYm) {
  const [y, m] = lastYm.split('-').map(Number), d = new Date(Date.UTC(y, m + 1, 20));
  const iso = d.toISOString().slice(0, 10), late = Date.now() > d.getTime() + 7 * 864e5;
  return { iso, md: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`, late };
}
const UM_WARN_MONTHS = 3, UM_MAS = [100, 125, 150];
const MM_URL = 'https://www.macromicro.me/charts/415/us-margin-debt';
/** VOO 收盤對 100／125／150 日線的距離（儀表板的 S&P 500 卡也是 VOO）。 */
function vooMaGap() {
  const s = ctx?.s?.SPX, n = s?.close?.length || 0;
  if (!n) return null;
  return { date: s.dates[n - 1], gaps: UM_MAS.map(k => {
    if (n < k) return [k, null];
    const ma = s.close.slice(n - k).reduce((a, b) => a + b, 0) / k;
    return [k, s.close[n - 1] / ma - 1];
  }) };
}
/** 指定日期序列上的 N 日均線（S&P 500 指數，大圖用）。 */
function spxMa(k, from) {
  const all = usMargin.spx, out = [];
  let sum = 0;
  for (let i = 0; i < all.length; i++) {
    sum += all[i][1]; if (i >= k) sum -= all[i - k][1];
    if (i >= k - 1 && all[i][0] >= from) out.push([all[i][0], +(sum / k).toFixed(2)]);
  }
  return out;
}
function usMarginCard(name) {
  const v = usMarginView();
  const el = node('article', null, { class: `nonnormal-q${v ? '' : ' nonnormal-q--na'}`, 'data-series': 'US_MARGIN', tabindex: '0', role: 'button', 'aria-haspopup': 'dialog', 'aria-label': `${name}：開啟大圖與說明` });
  el.title = '點兩下：大圖與說明';
  const head = node('div', null, { class: 'nonnormal-q-head' }), title = node('span', null, { class: 'nonnormal-q-title' });
  title.append(node('span', name, { class: 'nonnormal-q-name' }), node('span', 'FINRA', { class: 'nonnormal-q-tk' }));
  head.append(title, node('span', 'ⓘ', { class: 'nonnormal-q-hint', 'aria-hidden': 'true' }));
  el.append(head);
  if (!v) { el.append(node('div', '—', { class: 'nonnormal-q-val' }), node('p', '尚無資料', { class: 'nonnormal-q-foot' })); return el; }
  const chg = v.prev ? v.last.v / v.prev.v - 1 : null;
  el.append(node('div', tn(v.last.v), { class: 'nonnormal-q-val ' + dirClass(chg) }),
    node('div', `${v.last.ym} 月 ${finite(chg) ? signed(chg * 100, 1) + '%' : '—'}`, { class: 'nonnormal-q-chg ' + dirClass(chg) }));
  // 迷你圖：融資餘額（月點連線）＋ S&P 500（日線，藍），各自正規化；x 依日期
  const W = 120, H = 40, t0 = Date.parse(v.rows[0].ym + '-01'), t1 = Date.parse(v.spx.at(-1)[0]), span = t1 - t0 || 1;
  const x = d => (Math.min(Date.parse(d), t1) - t0) / span * W;
  const scale = vals => { const lo = Math.min(...vals), hi = Math.max(...vals); return val => H - 2 - ((val - lo) / (hi - lo || 1)) * (H - 4); };
  const ym = scale(v.rows.map(r => r.v)), ys = scale(v.spx.map(r => r[1]));
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, val] of [['viewBox', `0 0 ${W} ${H}`], ['preserveAspectRatio', 'none'], ['class', 'nonnormal-spark'], ['aria-hidden', 'true']]) svg.setAttribute(k, val);
  const add = (cls, d) => { const p = document.createElementNS(SVG, 'path'); p.setAttribute('class', cls); p.setAttribute('d', d); svg.append(p); };
  add('ma100', v.spx.map(([d, c], i) => `${i ? 'L' : 'M'}${x(d).toFixed(1)},${ys(c).toFixed(1)}`).join(''));
  add('px', v.rows.map((r, i) => `${i ? 'L' : 'M'}${x(r.end).toFixed(1)},${ym(r.v).toFixed(1)}`).join(''));
  el.append(svg);
  const warn = v.monthsSinceHi >= UM_WARN_MONTHS;
  if (warn) { el.classList.add('nonnormal-q--on'); head.append(node('span', '警訊', { class: 'nonnormal-q-flag' })); }
  const foot = node('p', null, { class: 'nonnormal-q-foot' });
  if (v.monthsSinceHi > 0) foot.append(`高點 ${signed(v.offHi * 100, 1)}%・`, warn ? node('b', `${v.monthsSinceHi} 月未創高`) : `${v.monthsSinceHi} 月未創高`);
  else foot.append('創近 12 月新高');
  el.append(foot);
  const dt = node('div', null, { class: 'nonnormal-q-dt', title: '黑＝融資（月）、藍＝S&P 500，近 18 個月' });
  const nu = umNextUpdate(v.last.ym), nr = node('span', null, { class: 'nonnormal-q-dt-row' });
  nr.append(node('span', '下次更新', { class: 'nonnormal-q-dt-k' }), ' ', node('span', nu.late ? `${nu.md} 逾期` : `約 ${nu.md}`, nu.late ? { class: 'nonnormal-dt-on' } : {}));
  dt.append(nr);
  const g = vooMaGap();
  if (g) {
    const r = node('span', null, { class: 'nonnormal-q-dt-row' });
    r.append(node('span', 'VOO 破', { class: 'nonnormal-q-dt-k' }), ' ', node('span', g.gaps.filter(([, x]) => finite(x) && x <= 0).map(([k]) => k).join('/') || '無', { class: g.gaps.some(([, x]) => x <= 0) ? 'nonnormal-dt-on' : '' }), 'MA');
    dt.append(r);
  }
  el.append(dt);
  return el;
}
const UM_BACKTEST = [
  '見頂後 12 個月內 S&P 500 回撤 ≥ 10%：7/8 次（平常 63%）。',
  '到跌 10% 的時間：中位數約 4 個月，但快的兩週、慢的一年半，不能抓時間。',
  '連 3 個月未創高後 3 個月內碰到 150MA：6/9（平常 52%）；100／125MA 沒比平常多。',
];
function drawUsMargin() {
  const v = usMarginView(), [, name] = detail;
  byId('dialog-title').replaceChildren(name, node('small', ' FINRA Margin Debt', { class: 'nonnormal-dialog-tk' }));
  const sub = byId('dialog-sub');
  sub.replaceChildren();
  if (!v) { sub.textContent = '尚無資料'; charts[1]?.clear(); return; }
  const chg = v.prev ? v.last.v / v.prev.v - 1 : null;
  sub.append(node('b', tn(v.last.v), { class: dirClass(chg) }), ' ', node('span', finite(chg) ? signed(chg * 100, 1) + '%' : '', { class: dirClass(chg) }), node('span', `　${v.last.ym}（月資料）`, { class: 'nonnormal-flat' }),
    ' ', node('span', '只顯示，不計分', { class: 'nonnormal-why-state nonnormal-why-state--ref' }));
  const sec = (title, ...kids) => { const el = node('section'); el.append(node('h4', title), ...kids); return el; };
  const ul = node('ul', null, { class: 'nonnormal-why-list' });
  for (const t of UM_BACKTEST) ul.append(node('li', t));
  const g = vooMaGap();
  const now = v.monthsSinceHi > 0 ? `距 ${v.hi.ym} 高點 ${signed(v.offHi * 100, 1)}%，${v.monthsSinceHi} 個月未創高${v.monthsSinceHi >= UM_WARN_MONTHS ? '（警訊）' : ''}。` : '創近 12 個月新高。';
  const gapTxt = g ? `VOO 對 ${g.gaps.map(([k, x]) => `${k}MA ${finite(x) ? signed(x * 100, 1) + '%' : '—'}`).join('、')}。` : '';
  const link = node('p'); link.append(node('a', '財經 M 平方對照圖 ↗', { href: MM_URL, target: '_blank', rel: 'noopener' }));
  const nu = umNextUpdate(v.last.ym);
  const upd = `更新：每月約第三週（約 20 日前後）公布上個月數據。下次約 ${nu.iso}（${+v.last.ym.slice(5) % 12 + 1} 月數據）${nu.late ? '，已逾期仍未更新' : ''}。`;
  byId('dialog-why').replaceChildren(sec('為什麼看這個', node('p', REASONS.US_MARGIN)), sec('現在', node('p', now), node('p', gapTxt), node('p', upd)), sec('回測（1997 起）', ul), link);
  if (!charts[1]) charts[1] = echarts.init(byId('dialog-chart'), isLight() ? null : 'dark');
  const sv = [...v.spx.map(r => r[1]), ...UM_MAS.flatMap(k => spxMa(k, v.spx[0][0]).map(r => r[1]))], mv = v.rows.map(r => r.v);
  // 縱軸跟可見資料：最低 -10%、最高 +10%
  chartOption(1, {
    animation: false,
    legend: { top: 0, right: 0, textStyle: { color: PALETTE.muted, fontSize: 12 }, data: ['融資（左,$T）', 'S&P 500', ...UM_MAS.map(k => `${k}MA`)] },
    grid: { left: 8, right: 8, top: mob() ? 52 : 40, bottom: 4, containLabel: true },
    tooltip: { trigger: 'axis' },
    xAxis: { type: 'time', axisLabel: { color: PALETTE.muted, fontSize: 12, formatter: '{yy}/{MM}', hideOverlap: true }, splitNumber: mob() ? 4 : 8 },
    yAxis: [
      { type: 'value', min: +(Math.min(...mv) * 0.9).toFixed(2), max: +(Math.max(...mv) * 1.1).toFixed(2), axisLabel: { color: PALETTE.muted, fontSize: 12, formatter: x => x.toFixed(2) }, splitLine: { lineStyle: { color: PALETTE.grid } } },
      { type: 'value', min: Math.floor(Math.min(...sv) * 0.9), max: Math.ceil(Math.max(...sv) * 1.1), axisLabel: { color: '#58a6ff', fontSize: 12, formatter: x => Math.round(x).toLocaleString('en-US') }, splitLine: { show: false } },
    ],
    dataZoom: [],
    series: [
      { name: '融資（左,$T）', type: 'line', data: v.rows.map(r => [r.end, +r.v.toFixed(3)]), symbolSize: 5, lineStyle: { width: 2, color: PALETTE.text }, itemStyle: { color: PALETTE.text },
        tooltip: { valueFormatter: x => tn(x) },
        markLine: { silent: true, symbol: 'none', lineStyle: { type: 'dashed', color: '#ef4444' }, label: { formatter: `高點 ${v.hi.ym}`, color: '#ef4444', fontSize: 11 }, data: [{ xAxis: v.hi.end }] } },
      { name: 'S&P 500', type: 'line', yAxisIndex: 1, data: v.spx, showSymbol: false, lineStyle: { width: 1.4, color: '#58a6ff' }, itemStyle: { color: '#58a6ff' },
        tooltip: { valueFormatter: x => x.toLocaleString('en-US', { maximumFractionDigits: 2 }) } },
      ...UM_MAS.map((k, i) => ({ name: `${k}MA`, type: 'line', yAxisIndex: 1, data: spxMa(k, v.spx[0][0]), showSymbol: false,
        lineStyle: { width: 1, type: 'dashed', color: ['#e3b341', '#a371f7', '#ef6c00'][i] }, itemStyle: { color: ['#e3b341', '#a371f7', '#ef6c00'][i] },
        tooltip: { valueFormatter: x => x.toLocaleString('en-US', { maximumFractionDigits: 0 }) } })),
    ],
  });
}

// ── 個股融資維持率四區（不計分）───────────────────────────────────────────
const MD_ZONES = [['lt130', '<130', '#c62828'], ['b130', '130–140', '#ef6c00'], ['b140', '140–150', '#f9a825'], ['ge150', '≥150', '#9e9e9e']];
function marginDistBar(r) {
  if (!r) return null;
  const el = node('div', null, { class: 'nonnormal-q-dt', title: '融資金額加權占比（估算）' });
  const bar = node('div', null, { 'aria-hidden': 'true', style: 'display:flex;width:100%;height:8px;border-radius:4px;overflow:hidden;margin:2px 0 3px' });
  for (const [k, , c] of MD_ZONES) bar.append(node('span', null, { style: `width:${Math.max(0, r[k] || 0)}%;background:${c}` }));
  el.append(bar);
  for (const [k, label, c] of MD_ZONES) {
    const row = node('span', null, { class: 'nonnormal-q-dt-row' });
    row.append(node('span', '■', { style: `color:${c};margin-right:4px`, 'aria-hidden': 'true' }), node('span', label, { class: 'nonnormal-q-dt-k' }), ` ${(r[k] ?? 0).toFixed(1)}%`);
    el.append(row);
  }
  return el;
}

// ── 均線下彎（六個股市卡，不計分）────────────────────────────────────────
const DOWNTURN_IDS = new Set(N.DOWNTURN.markets.map(m => m[0]));
const md = date => { const [, mo, da] = date.split('-'); return `${+mo}/${+da}`; };
function downturnLine(r) {
  if (!r || r.stale) return null;
  const el = node('div', null, { class: 'nonnormal-q-dt' });
  for (const k of N.DOWNTURN.mas) {
    const m = r.ma[k], row = node('span', null, { class: 'nonnormal-q-dt-row' });
    row.append(node('span', `${k}MA`, { class: 'nonnormal-q-dt-k' }), ' ');
    if (m.run > 0) {
      const v = node('span', null, { class: 'nonnormal-dt-on' });   // 兩段各自不斷行，窄卡只在中間換行
      v.append(node('span', `↓${md(m.fromHigh?.date || m.since)}起`), ' ', node('span', `連${m.run}日`));
      row.append(v);
    } else row.append('未下彎');
    el.append(row);
  }
  if (r.sustained) el.append(node('span', `兩線同彎 ${r.bothRun} 日・持續`, { class: 'nonnormal-dt-sus' }));
  return el;
}
/** 大圖左欄的下彎說明：起跌日（近 9 個月均線高點後一天）與目前連續天數分開寫。 */
function downturnText(r) {
  if (!r || r.stale) return null;
  const lines = N.DOWNTURN.mas.map(k => {
    const m = r.ma[k];
    if (m.run === 0) return `${k}MA 未下彎`;
    const from = m.fromHigh?.date || m.since;
    return `${k}MA ${md(from)} 起跌・連 ${m.run} 日${from === m.since ? '' : `（${md(m.since)} 起；中間曾翻上）`}`;
  });
  if (r.bothRun > 0) lines.push(`兩線同彎 ${r.bothRun} 日${r.sustained ? '・持續' : ''}`);
  return lines;
}

// ── 週線九轉（TD Setup，近 2 年，不計分）：VOO／QQQ／SOXX ─────────────────────
// 規則：本週收盤 < 4 週前收盤＝買進計數 +1（> 為賣出計數），中斷就歸零；數到 9 標記一次後重新起算。
const TD_MARKETS = [['VOO', () => ctx.s.SPX], ['QQQ', () => ctx.s.NDX], ['SOXX', () => ({ dates: soxxRows.map(r => r.date), close: soxxRows.map(r => r.close) })]];
const TD_WEEKS = 104;
function weeklyCloses(s) {
  const out = [];
  s?.dates?.forEach((d, i) => {
    const c = s.close[i]; if (!finite(c)) return;
    const t = new Date(d + 'T00:00:00Z'), day = t.getUTCDay();
    t.setUTCDate(t.getUTCDate() - (day === 0 ? 6 : day - 1));
    const wk = t.toISOString().slice(0, 10);
    if (out.at(-1)?.wk === wk) { out.at(-1).close = c; out.at(-1).date = d; } else out.push({ wk, date: d, close: c });
  });
  return out;
}
function tdSetup(w) {
  let buy = 0, sell = 0;
  return w.map((x, i) => {
    if (i < 4) return { buy: 0, sell: 0, nine: null };
    const ref = w[i - 4].close;
    buy = x.close < ref ? (buy >= 9 ? 1 : buy + 1) : 0;
    sell = x.close > ref ? (sell >= 9 ? 1 : sell + 1) : 0;
    return { buy, sell, nine: buy === 9 ? 'buy' : sell === 9 ? 'sell' : null };
  });
}
function tdCard(name, s) {
  const el = node('article', null, { class: 'nonnormal-q' });
  const head = node('div', null, { class: 'nonnormal-q-head' }), title = node('span', null, { class: 'nonnormal-q-title' });
  title.append(node('span', name, { class: 'nonnormal-q-name' }), node('span', '週線', { class: 'nonnormal-q-tk' }));
  head.append(title);
  el.append(head);
  const all = weeklyCloses(s);
  if (all.length < 10) { el.append(node('p', '尚無資料', { class: 'nonnormal-q-foot' })); return el; }
  const td = tdSetup(all), k0 = Math.max(0, all.length - TD_WEEKS), w = all.slice(k0), t = td.slice(k0), cur = td.at(-1);
  const dir = cur.buy > 0 ? 'buy' : cur.sell > 0 ? 'sell' : null, n = dir === 'buy' ? cur.buy : cur.sell;
  if (dir && n >= 7) { head.append(node('span', dir === 'buy' ? `買${n}` : `賣${n}`, { class: 'nonnormal-q-flag' })); if (dir === 'buy') el.classList.add('nonnormal-q--on'); }
  el.append(node('div', dir ? `${dir === 'buy' ? '買進' : '賣出'} ${n}/9` : '無計數', { class: 'nonnormal-q-val ' + (dir === 'buy' ? 'nonnormal-down' : dir === 'sell' ? 'nonnormal-up' : 'nonnormal-flat') }));
  const W = 120, H = 40, vals = w.map(x => x.close), lo = Math.min(...vals), hi = Math.max(...vals);
  const x = i => (i / (w.length - 1 || 1)) * W, y = v => H - 3 - ((v - lo) / (hi - lo || 1)) * (H - 6);
  const svg = document.createElementNS(SVG, 'svg');
  for (const [a, b] of [['viewBox', `0 0 ${W} ${H}`], ['preserveAspectRatio', 'none'], ['class', 'nonnormal-spark'], ['aria-hidden', 'true']]) svg.setAttribute(a, b);
  const p = document.createElementNS(SVG, 'path'); p.setAttribute('class', 'px'); p.setAttribute('d', w.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r.close).toFixed(1)}`).join('')); svg.append(p);
  const nines = [];
  t.forEach((r, i) => { if (!r.nine) return; nines.push([w[i].date, r.nine]);
    const c = document.createElementNS(SVG, 'circle'); c.setAttribute('cx', x(i).toFixed(1)); c.setAttribute('cy', y(w[i].close).toFixed(1)); c.setAttribute('r', '2.6');
    c.setAttribute('style', `fill:${r.nine === 'buy' ? '#16a34a' : '#ef4444'};stroke:none`); svg.append(c); });
  el.append(svg);
  const last = nines.at(-1);
  el.append(node('p', last ? `上次 9：${last[0]} ${last[1] === 'buy' ? '買' : '賣'}・近 2 年 ${nines.filter(r => r[1] === 'buy').length} 買 ${nines.filter(r => r[1] === 'sell').length} 賣` : '近 2 年沒有 9', { class: 'nonnormal-q-foot' }));
  return el;
}
function tdGroup() {
  const head = node('div', null, { class: 'nonnormal-group-head' }), h = node('h3', '週線九轉（近 2 年，不計分）');
  h.append(' ', infoButton('神奇九轉（TD Setup）週線：本週收盤低於 4 週前收盤＝買進計數加 1，高於＝賣出計數加 1，中斷歸零；連 9 週＝一次 9。綠點＝買進 9（跌勢可能力竭）、紅點＝賣出 9（漲勢可能力竭）。只是提示，不計入亮燈。卡片 7 以上標示。', '說明：週線九轉'));
  head.append(h);
  const grid = node('div', null, { class: 'nonnormal-cards' });
  grid.append(...TD_MARKETS.map(([name, get]) => tdCard(name, get())));
  return [head, grid];
}

function renderCards(now) {
  const legend = node('span', null, { class: 'nonnormal-legend' });
  legend.append(node('span', '點兩下卡片：大圖與說明', { class: 'nonnormal-legend-hint' }), node('span', '近 9 個月'));
  for (const [cls, text] of [['px', '收盤'], ['ma50', '50MA'], ['ma100', '100MA']]) { const s = node('span'); s.append(node('i', null, { class: 'nonnormal-key--' + cls }), text); legend.append(s); }
  byId('cards').replaceChildren(...CARD_GROUPS.flatMap(({ group, title, cards }, gi) => {
    const head = node('div', null, { class: 'nonnormal-group-head' });
    const h = node('h3', title);
    if (group) {
      const sig = now.signals.filter(s => s.group === group);
      h.append(node('span', `${sig.filter(s => s.state === 'on').length}/${sig.length} 亮`, { class: 'nonnormal-group-count' }));
    }
    if (cards.some(c => DOWNTURN_IDS.has(c[0]))) h.append(' ', infoButton(HELP.downturn, '說明：均線下彎'));
    head.append(h);
    if (gi === 0) head.append(legend);
    const grid = node('div', null, { class: 'nonnormal-cards' });
    grid.append(...cards.map(c => quoteCard(c, now)));
    return gi === 0 ? [head, grid, ...tdGroup()] : [head, grid];
  }));
}

// ── detail dialog（點卡片：同樣 9 個月，但用完整座標與 tooltip 看精確值）────────
export const valueFmt = (kind, ref) => v => (!finite(v) ? '—' : kind === 'yield' ? v.toFixed(2) + '%' : kind === 'ratio' ? v.toFixed(1) + '%' : kind === 'score' ? v.toFixed(1)
  : NO_MA.has(kind) ? Math.round(v).toLocaleString('en-US')
  : v.toLocaleString('en-US', { minimumFractionDigits: pxDigits(ref), maximumFractionDigits: pxDigits(ref) }));
// 大圖的跳轉按鈕：15 年歷史（同一條序列）＋站上更詳細的頁面
const DETAIL_LINKS = {
  SOX: [['madev', '乖離率']], NDX: [['relstrength', 'NDX 相對強度'], ['qqqpanic', 'QQQ 恐慌背離回測']], SPX: [['madev', '乖離率'], ['uspeakrisk', '美股高檔風險研究']],
  US_BREADTH20: [['breadth', '市場廣度']], US_BREADTH: [['breadth', '市場廣度']], US_MARGIN: [['marginglobal', '全球融資餘額'], ['liquidity', '流動性×槓桿']],
  US10Y: [['usmacro', '美國總經']], US2Y: [['usmacro', '美國總經']], DXY: [['usdliq', '美元流動性']], GOLD: [['cashking', '現金為王']], BTC: [['cashking', '現金為王']],
  VIX_TERM: [['vixspike', 'VIX 急升回測'], ['vixskew', 'VIX-SKEW']],
  VIX: [['vixspike', 'VIX 急升回測'], ['vixskew', 'VIX-SKEW']], VXN: [['vxnvix', 'VXN-VIX 價差']], FG: [['fgparts', '恐懼貪婪七分項']],
  TWII: [['twcrash', '台股歷史股災'], ['twzone', '台股底部區域']], MARGIN: [['marginalert', '台股融資去槓桿警報']], MARGIN_OTC: [['marginalert', '台股融資去槓桿警報']],
  BREADTH_PCT: [['breadthwarn', '市場廣度與流動性預警'], ['twbreadthls', '台股多空家數']], MARGIN_DIST: [['marginmap', '融資斷頭地圖']],
  LIMIT_DOWN: [['nonnormalhist', '過往觀察（跌停回測）']], NO_OBS: [['nonnormalhist', '過往觀察'], ['noobs', '無觀察類股回測'], ['mainstream', '無主流日']],
};
function renderDetailLinks(id) {
  const host = byId('dialog-links');
  if (!host) return;
  const links = [[`nonnormallong&focus=${id.toLowerCase().replace(/_/g, '-')}`, '看 15 年歷史'], ...(DETAIL_LINKS[id] || [])];
  host.replaceChildren(...links.map(([tab, label]) => node('a', label + ' →', { href: '#tab=' + tab })));
}
function openDetail(def) {
  detail = def;
  renderDetailLinks(def[0]);
  const dlg = byId('dialog');
  if (!dlg.open) dlg.showModal();
  drawDetail();
}
function drawDetail() {
  const dlg = byId('dialog');
  if (!detail || !dlg.open || !ctx) return;
  if (detail[0] === 'US_MARGIN') return drawUsMargin();
  if (detail[0] === 'VIX_TERM') return drawVixTerm();
  const [id, name, sigId, kind = 'px'] = detail, now = weeks.at(-1);
  const q = N.quote(ctx.s[id], now.date, { mas: MAS }), sig = sigId ? now.signals.find(x => x.id === sigId) : null;
  byId('dialog-title').replaceChildren(name, TICKERS[id] ? node('small', ` ${TICKERS[id]}`, { class: 'nonnormal-dialog-tk' }) : '');
  const sub = byId('dialog-sub');
  sub.replaceChildren();
  if (q) {
    sub.append(node('b', fmtValue(q.last, kind), { class: dirClass(q.chg) }), ' ', node('span', fmtChange(q.chg, q.chgPct, kind, q.last), { class: dirClass(q.chg) }), node('span', `　${q.date}`, { class: 'nonnormal-flat' }));
  } else sub.textContent = '尚無資料';
  const state = renderWhy(id, sigId, sig);
  sub.append(' ', node('span', state[0], { class: 'nonnormal-why-state nonnormal-why-state--' + state[1] }));
  if (!q) { charts[1]?.clear(); return; }
  if (!charts[1]) charts[1] = echarts.init(byId('dialog-chart'), isLight() ? null : 'dark');
  const fmt = valueFmt(kind, q.last);
  const lines = (REF_LINES[sigId] || REF_LINES[id] || []).map(v => ({ yAxis: v, label: { formatter: fmt(v), color: PALETTE.muted, fontSize: 11 } }));
  // 六個股市：在對應均線上標起跌日（近 9 個月高點後一天）
  const dt = DOWNTURN_IDS.has(id) ? N.maDownturn(ctx.s[id], now.date) : null;
  const turn = (k, color) => {
    const date = dt && !dt.stale && dt.ma[k].run > 0 ? (dt.ma[k].fromHigh?.date || dt.ma[k].since) : null;
    return date && q.dates.includes(date) ? { silent: true, symbol: 'none', lineStyle: { type: 'dotted', color, width: 1.2 },
      label: { formatter: `${k}MA 起跌 ${md(date)}`, color, fontSize: 11, position: k === 50 ? 'insideEndTop' : 'insideStartTop' }, data: [{ xAxis: date }] } : undefined;
  };
  const line = (name, data, color, width, extra = {}) => ({ name, type: 'line', data, showSymbol: false, connectNulls: false, lineStyle: { width, color }, itemStyle: { color }, ...extra });
  chartOption(1, {
    animation: false,
    legend: { top: 0, right: 0, textStyle: { color: PALETTE.muted, fontSize: 12 }, data: NO_MA.has(kind) ? [] : ['收盤', '50MA', '100MA'] },
    grid: { left: 8, right: 16, top: 30, bottom: 4, containLabel: true },
    tooltip: { trigger: 'axis', valueFormatter: fmt },
    xAxis: { type: 'category', data: q.dates, boundaryGap: false, axisLabel: { color: PALETTE.muted, fontSize: 12, formatter: v => v.slice(5) } },
    yAxis: { type: 'value', scale: true, axisLabel: { color: PALETTE.muted, fontSize: 12, formatter: fmt }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    dataZoom: [],
    series: [
      line('收盤', q.close, PALETTE.text, 1.6, { areaStyle: { opacity: 0.06 }, markLine: lines.length ? { silent: true, symbol: 'none', lineStyle: { type: 'dashed', color: '#ef4444' }, data: lines } : undefined }),
      ...(NO_MA.has(kind) ? [] : [line('50MA', q.ma[50], '#e3b341', 1.2, { markLine: turn(50, '#e3b341') }), line('100MA', q.ma[100], '#58a6ff', 1.2, { markLine: turn(100, '#58a6ff') })]),
    ],
  });
}
/** 大圖左欄：為什麼看這個、怎麼算亮燈、現在的數值。回傳狀態 [文字, class] 給標題列顯示。 */
function renderWhy(id, sigId, sig) {
  const def = sigId ? N.SIGNALS.find(x => x.id === sigId) : null, why = byId('dialog-why');
  const state = !def ? ['只顯示，不計分', 'ref'] : sig?.state === 'on' ? ['亮燈', 'on'] : sig?.state === 'na' ? ['無資料', 'na'] : ['未亮', 'off'];
  const sec = (title, ...kids) => { const el = node('section'); el.append(node('h4', title), ...kids); return el; };
  const parts = [sec('為什麼看這個', node('p', REASONS[id] || '—'))];
  if (sig?.text || sig?.reason) parts.push(sec('現在', node('p', sig.text || sig.reason)));
  const dt = DOWNTURN_IDS.has(id) && downturnText(N.maDownturn(ctx.s[id], weeks.at(-1).date));
  if (dt) { const el = sec('均線下彎（不計分）', node('p', dt.join('｜'))); el.className = 'nonnormal-why-dt'; parts.push(el); }
  if (def) {
    const ul = node('ul', null, { class: 'nonnormal-why-list' });
    for (const [text] of def.thresholds) ul.append(node('li', text));
    parts.splice(1, 0, sec('怎麼算亮燈', node('p', def.rule), ul));
  }
  why.replaceChildren(...parts);
  return state;
}
function chartOption(i, option) {
  charts[i].setOption(echartsBase(option), { notMerge: true });
  charts[i].resize();
}

// ── 資金流向（現金為王）──────────────────────────────────────────────────
const CASH_WINDOWS = { 1: 'weekRets', 4: 'cum4Rets', 8: 'cum8Rets' };
/** Returns of each cash asset over the last k weeks, on the same Monday-keyed weekly closes as the cashking page. */
/** 期間內（基準週最後交易日起）收盤最高點 → 最新收盤的跌幅。回傳 { dd, date }；資料不足回 null。 */
function cashHighDrop(key, base) {
  const data = ck.raw[key] || [];
  let from = null;
  for (const [d] of data) if (base && ckWeekStart(d) === base.w) from = d;
  if (!from) return null;
  let hi = -Infinity, date = null, lastC = null, lo = Infinity, loDate = null;
  for (const [d, c] of data) if (d >= from) { if (c > hi) { hi = c; date = d; lo = c; loDate = d; } if (c < lo) { lo = c; loDate = d; } lastC = c; }
  // 低點＝期間高點之後的最低收盤；hl＝高點→低點，lr＝低點→現在
  return lastC && hi > 0 ? { dd: lastC / hi - 1, date, hl: lo / hi - 1, loDate, lr: lastC / lo - 1 } : null;
}
function cashReturns(k) {
  const rows = ck.rows, last = rows.at(-1), base = rows.at(-1 - k);
  const out = CK_ASSETS.map(a => ({ key: a.key, color: a.color, ret: last[CASH_WINDOWS[k]][a.key], hi: cashHighDrop(a.key, base) }));
  const spy = ckWeeklyCloses(ck.raw.SPY), a = spy[last.w], b = base ? spy[base.w] : null;
  out.push({ key: 'SPY', color: CASH_ASSETS.at(-1).color, ret: a && b ? a / b - 1 : null, hi: cashHighDrop('SPY', base) });
  return out.sort((x, y) => (y.ret ?? -Infinity) - (x.ret ?? -Infinity));
}
/** 10Y 殖利率在 TLT 同一段期間（基準週最後交易日 → 最新週最後交易日）的變化（bp）。10Y 比 TLT 晚一天公布時，到 10Y 最新一天為止。 */
function tenYearBp(k) {
  const rows = ck.rows, y10 = ctx.s.US10Y, base = rows.at(-1 - k);
  if (!base || !y10?.dates?.length) return null;
  const dayOf = {};
  for (const [d] of ck.raw.TLT || []) dayOf[ckWeekStart(d)] = d;
  const from = dayOf[base.w], to = dayOf[rows.at(-1).w];
  if (!from || !to) return null;
  const i = N.indexLE(y10, to), j = N.indexLE(y10, from);
  if (i < 0 || j < 0 || i <= j) return null;
  return { bp: Math.round((y10.close[i] - y10.close[j]) * 100), asOf: y10.dates[i], lag: y10.dates[i] < to };
}
function cashState(win) {
  const last = ck.rows.at(-1), n = CK_ASSETS.length, rets = last[win === 8 ? 'cum8Rets' : 'cum4Rets'];
  const down = last[win === 8 ? 'cum8Down' : 'cum4Down'], fg = last[win === 8 ? 'fgMin8w' : 'fgMin4w'], fear = fg != null && fg < 25;
  const ups = CK_ASSETS.filter(a => rets[a.key] > 0).map(a => CASH_LABELS[a.key]);
  const badge = down === n && fear ? ['現金為王', 'king'] : last[win === 8 ? 'ftg8w' : 'ftg4w'] && fear ? ['逃往黃金', 'gold'] : null;
  return { text: `${win} 週：${down}/${n} 跌${ups.length && ups.length < n ? `，只有${ups.join('、')}漲` : ''}｜恐懼貪婪低點 ${fg != null ? fg.toFixed(0) : '—'}`, badge };
}
function renderCash() {
  const host = byId('cash-state');
  if (!ck?.rows?.length) { host.textContent = '現金為王資料無法載入'; byId('cash-rank').replaceChildren(); return; }
  host.replaceChildren(...[4, 8].map(win => {
    const st = cashState(win), el = node('div', null, { class: 'nonnormal-cash-pill' });
    el.append(node('span', st.badge ? st.badge[0] : '未觸發', { class: 'nonnormal-cash-badge' + (st.badge ? ' nonnormal-cash-badge--' + st.badge[1] : '') }), node('span', st.text));
    return el;
  }));
  const rets = cashReturns(cashWin), max = Math.max(...rets.map(r => Math.abs(r.ret ?? 0)), 1e-9);
  const y10 = tenYearBp(cashWin);
  const head = node('div', null, { class: 'nonnormal-rank-row nonnormal-rank-head' });
  head.append(node('span', ''), node('span', ''), node('span', `${cashWin} 週漲跌`, { class: 'nonnormal-rank-val' }), node('span', '高點→低點', { class: 'nonnormal-rank-val', style: 'grid-column:span 2;text-align:center;white-space:nowrap', title: '期間收盤最高點，到高點之後最低收盤的跌幅' }), node('span', '低點→現在', { class: 'nonnormal-rank-val', title: '高點之後的最低收盤到最新收盤的漲跌（0% 表示現在就是低點）' }));
  byId('cash-rank').replaceChildren(head, ...rets.map(r => {
    const row = node('div', null, { class: 'nonnormal-rank-row' }), bar = node('span', null, { class: 'nonnormal-rank-bar' });
    bar.style.width = `${(Math.abs(r.ret ?? 0) / max) * 50}%`;   // 中線＝0：漲往右、跌往左
    bar.style[r.ret < 0 ? 'right' : 'left'] = '50%';
    bar.style.background = r.color;
    const label = node('span', CASH_LABELS[r.key], { class: 'nonnormal-rank-label' });
    const track = node('span', null, { class: 'nonnormal-rank-track' });
    track.append(bar);
    row.append(label, track, node('span', finite(r.ret) ? signed(r.ret * 100, 1) + '%' : '—', { class: 'nonnormal-rank-val ' + dirClass(r.ret) }),
      node('span', r.hi ? `${(r.hi.hl * 100).toFixed(1)}%` : '—', { class: 'nonnormal-rank-val ' + (r.hi && r.hi.hl < -0.0005 ? dirClass(-1) : ''), title: r.hi ? `期間收盤高點 ${r.hi.date} → 低點 ${r.hi.loDate}` : '' }),
      node('small', r.hi ? `${r.hi.date.slice(5).replace('-', '/')}→${r.hi.loDate.slice(5).replace('-', '/')}` : '', { class: 'nonnormal-rank-hd' }),
      node('span', r.hi ? signed(r.hi.lr * 100, 1) + '%' : '—', { class: 'nonnormal-rank-val ' + (r.hi && Math.abs(r.hi.lr) > 0.0005 ? dirClass(r.hi.lr) : ''), title: r.hi ? `低點 ${r.hi.loDate} → 最新收盤（現在高點→現在 ${(r.hi.dd * 100).toFixed(1)}%）` : '' }));
    if (r.key === 'TLT' && y10) row.append(node('small', `同期 10Y 殖利率 ${signed(y10.bp, 0)}bp${y10.lag ? `（10Y 資料到 ${y10.asOf.slice(5).replace('-', '/')}）` : ''}`, {
      class: 'nonnormal-rank-note', title: '1bp＝0.01 個百分點；殖利率跌＝債券漲。TLT 是 20 年以上長債，和 10Y 不會完全同步。' }));
    return row;
  }));
  drawCash();
}
function drawCash() {
  if (!ck?.raw) return;
  if (!charts[2]) charts[2] = echarts.init(byId('cash-chart'), isLight() ? null : 'dark');
  const end = weeks.at(-1).date, from = new Date(Date.parse(end) - 274 * 86400000).toISOString().slice(0, 10);
  const series = CASH_ASSETS.map(a => {
    const rows = (ck.raw[a.key] || []).filter(([d]) => d >= from && d <= end);
    const base = rows[0]?.[1];
    return { name: CASH_LABELS[a.key], type: 'line', showSymbol: false, data: base ? rows.map(([d, c]) => [d, +((c / base - 1) * 100).toFixed(2)]) : [],
      lineStyle: { width: a.displayOnly ? 1.2 : 1.6, color: a.color, type: a.displayOnly ? 'dashed' : 'solid' }, itemStyle: { color: a.color } };
  });
  series[0].markLine = { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: PALETTE.muted, type: 'dotted' }, data: [{ yAxis: 0 }] };
  chartOption(2, {
    animation: false,
    legend: { type: mob() ? 'scroll' : 'plain', top: 0, textStyle: { color: PALETTE.muted, fontSize: 12 } },
    grid: { left: mob() ? 44 : 52, right: 12, top: 32, bottom: 28 },
    tooltip: { trigger: 'axis', valueFormatter: v => (finite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(1)}%` : '—') },
    xAxis: { type: 'time', axisLabel: { color: PALETTE.muted, fontSize: 12, formatter: '{MM}-{dd}' }, splitLine: { show: false } },
    yAxis: { type: 'value', axisLabel: { color: PALETTE.muted, fontSize: 12, formatter: v => `${v}%` }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    dataZoom: [],
    series,
  });
}

// ── lead-lag ────────────────────────────────────────────────────────────
function renderLeadLag(d) {
  const st = since => (since ? `破（${since.slice(5)}）` : '線上');
  table('leadlag', ['均線', '櫃買', '加權', ''], N.leadLag(ctx, d).map(r => [r.label, st(r.otcBelowSince), st(r.twiiBelowSince), r.note]));
}

// ── stance: five boxes, water temperature, batches ───────────────────────
const arrows = dir => { const el = node('span', null, { class: 'nonnormal-dirs' }); for (const [k, v] of [['短', dir.s], ['中', dir.m], ['長', dir.l]]) el.append(node('span', k + ARROW(v), { class: dirClass(v) })); return el; };
const BOX_HINT = { pos: '加權的水溫是不是「冰水」（含急凍）', depth: `任一成立：加權離 5 年線（月線 60 個月均線）3% 以內或已跌破；權值 100 大（現在的市值前 100 檔）收盤低於 5 年線的比例 ≥ ${N.STANCE.top100.th * 100}%`, press: '任一成立：上市、上櫃融資維持率取較低者，近 30 日最低低於 150%；或融資餘額 10 個交易日減幅 ≥ 15%（本專案定義）',
  mood: `任一成立：VIX 近 30 日盤中最高 ≥ 30；近 22 個交易日無觀察類股 ≥ ${N.NO_OBS.start} 天；近 30 日有一天跌停 ≥ ${N.NO_OBS.limitDownExtreme} 家`, ext: '費半、那斯達克、S&P 500、韓股至少 2 個轉弱，或護盤基金進場' };
const BOXES_NOTE = '「五格總覽」＝本區最上面那一排五個格子：定位（加權水溫是否冰水）、位置（加權到 5 年線，或權值 100 大 ≥ 30% 在 5 年線下）、壓力（融資維持率 < 150%，或融資餘額 10 日減幅 ≥ 15%，任一）、情緒（VIX ≥ 30、無觀察類股或跌停家數）、外部（國際股市轉弱或護盤基金）。每格條件成立就亮 ●，「亮 N 格」＝五格中有幾格成立。只有「定位」這一格看水溫，其他四格看別的訊號，所以亮 1 格不等於水溫已經極冷。';
const SCENARIO_HELP = [
  `極端情境 1：大跌的第一個極端，指數（大盤 ETF）可以開始考慮的位置。條件逐項列出，可判斷的條件有 ≥ 75% 成立＝到位、≥ 50%＝接近。${BOXES_NOTE}`,
  `極端情境 2：比情境 1 跌得更深、恐慌更重（VIX 45、融資 140%、跌 40%、到 5 年線、連續多日沒有強勢股）。${BOXES_NOTE}`,
  `極端情境 3：最極端的恐慌，歷史上只有 2008、2020/3、2025/4 這類全面崩跌才到（VIX 50、融資 135%、護盤基金、到 10 年線、五格亮 4 格）。${BOXES_NOTE}`,
];
const BATCHES_PREV = ['', '極端情境 1', '極端情境 2'];
const money = n => n.toLocaleString('en-US');
/** 現金流三檔位、比重與「下一批要更極端」規則、緩跌提示（動態建立，放在極端情境說明下方）。 */
function renderExtra(st, d) {
  let host = byId('extra');
  if (!host) { host = node('div', null, { id: 'nonnormal-extra' }); byId('batch-note').after(host); }
  const t = N.cashTier(ctx, d), kids = [];
  const card = node('article', null, { class: 'ui-card nonnormal-card' });
  if (t && !t.stale) {
    const ul = node('ul', null, { class: 'nonnormal-batch-list' });
    ul.append(node('li', `加權 ${t.close.toFixed(0)}｜年線（200 日）${t.ma200.toFixed(0)}，距離 ${pctTxt(t.gap200, 1)}｜兩年線（月 24MA）${t.ma2y.toFixed(0)}，距離 ${pctTxt(t.gap2y, 1)}`));
    ul.append(node('li', `目前第 ${t.tier} 檔（自 ${t.since} 起）：定期定額 ${money(t.amounts[0])}／儲備 ${money(t.amounts[1])}（規則原文舉例）`, { class: t.tier > 1 ? 'nonnormal-ok' : '' }));
    if (t.raw !== t.tier) ul.append(node('li', `今天收盤在第 ${t.raw} 檔的位置，尚未連續 ${N.STANCE.cash.confirm} 個交易日，維持第 ${t.tier} 檔`, { class: 'nonnormal-na' }));
    ul.append(node('li', `檔位：在線上＝第 1 檔（5,000／10,000）；跌破年線＝第 2 檔（7,500／7,500）；跌破兩年線＝第 3 檔（10,000／5,000）。換檔需連續 ${N.STANCE.cash.confirm} 個交易日（本專案定義）。`, { class: 'nonnormal-na' }));
    card.append(node('h4', `現金流三檔位：目前第 ${t.tier} 檔`), ul);
  } else card.append(node('h4', '現金流三檔位'), node('p', '加權資料不足', { class: 'nonnormal-na' }));
  kids.push(card);
  kids.push(node('p', `三角型配置比重 20%／30%／50%（規則原文配置）。下一批要更極端：前一批到位後，下一批的條件以更極端為準，不因時間經過而亮；極端情境 2 只在情境 1 曾到位（近 ${N.STANCE.chainDays} 天內，本專案定義）後才判「到位」，情境 3 同理，否則最多顯示「接近」。`, { class: 'note-muted' }));
  if (st.slowFall) kids.push(node('p', 'VIX 未破 40，以長均位置為主（加權為冰水灰犀牛型，近 30 日 VIX 盤中最高 < 40）', { class: 'nonnormal-ok' }));
  host.replaceChildren(...kids);
}
const BATCH_STATE = { on: ['到位', 'nonnormal-why-state--on'], near: ['接近', 'nonnormal-why-state--near'], off: ['未到', ''] };
const zoneBadge = t => { const z = N.ZONES[t.zone]; return node('span', N.zoneLabel(t), { class: `nonnormal-zone nonnormal-zone--${t.iceKind === 'flash' ? 'flash' : z.id}`, title: z.desc }); };
// ── 水溫標籤與水溫圖（每日；底色＝當天所在區，冰水急凍用較淺的藍）────────────
const WATER_GROUPS = [['台股', ['TWII', 'TWOII']], ['美股', ['SPX', 'NDX', 'SOX']], ['韓股', ['KOSPI']]];
const WATER_COLORS = ['#ef4444', '#f0883e', '#8b949e', '#58a6ff', '#1f6feb'], FLASH_COLOR = '#6ea8fe';
const KS11_NOTE = '2026-07-31 單日 +17.9% 已用第二個來源核對，是真實行情';
let waterRange = '5y';
const waterLabel = id => N.STANCE.markets.find(([x]) => x === id)[1];
function renderWaterTags(temps) {
  byId('water-tags').replaceChildren(...temps.map(t => {
    const el = node('div', null, { class: 'nonnormal-water-tag' });
    el.append(node('b', t.label));
    if (t.missing || t.stale) { el.append(node('small', t.stale ? `資料停在 ${t.date}` : '資料不足')); return el; }
    el.append(zoneBadge(t), node('span', `${pctTxt(t.gap, 1)}　${N.dirText(t.dir)}`), node('br'), node('small', `離 200 日線・短中長（${t.date.slice(5)}）`));
    return el;
  }));
}
function drawWater() {
  const host = byId('water-groups');
  if (!host.childElementCount) {
    for (const [g, ids] of WATER_GROUPS) {
      const sec = node('section', null, { class: 'nonnormal-water-group' }), grid = node('div', null, { class: 'nonnormal-water-grid' });
      sec.append(node('h4', g), grid);
      for (const id of ids) grid.append(node('div', null, { class: 'nonnormal-water-chart', id: `nonnormal-water-${id}`, role: 'img', 'aria-label': `${waterLabel(id)}水溫圖` }));
      host.append(sec);
    }
    byId('water-legend').replaceChildren(...N.ZONES.map(z => node('span', z.label, { class: `nonnormal-zone nonnormal-zone--${z.id}`, title: z.desc })),
      node('span', '冰水（急凍）', { class: 'nonnormal-zone nonnormal-zone--flash', title: '短、中均線下彎，長線還沒下彎' }));
  }
  WATER_GROUPS.flatMap(([, ids]) => ids).forEach((id, k) => {
    const s = ctx.s[id], el = byId(`water-${id}`), slot = 3 + k;
    if (!s?.dates.length) { el.textContent = '無資料'; return; }
    const w = N.waterDaily(s), first = w.zone.findIndex(z => z !== null);
    const from = waterRange === 'all' ? Math.max(0, first) : Math.max(0, w.dates.findIndex(d => d >= `${+w.dates.at(-1).slice(0, 4) - 5}${w.dates.at(-1).slice(4)}`));
    const dates = w.dates.slice(from), zone = w.zone.slice(from), ice = w.iceKind.slice(from);
    const color = i => (zone[i] === 4 && ice[i] === 'flash' ? FLASH_COLOR : WATER_COLORS[zone[i]]);
    const areas = [];   // 連續同色的日子併成一段底色
    for (let i = 0; i < dates.length; i++) {
      if (zone[i] === null) continue;
      const c = color(i), a = areas.at(-1);
      if (a && a.c === c && a.end === i - 1) a.end = i; else areas.push({ c, start: i, end: i });
    }
    if (!charts[slot]) charts[slot] = echarts.init(el, isLight() ? null : 'dark');
    const r = v => (Number.isFinite(v) ? +v.toFixed(2) : null);
    chartOption(slot, {
      animation: false,
      title: { text: waterLabel(id) + (id === 'KOSPI' ? '　*' : ''), left: 0, top: 0, textStyle: { fontSize: 13, color: PALETTE.text } },
      legend: { top: 0, right: 0, itemWidth: 16, textStyle: { color: PALETTE.muted, fontSize: 11 }, data: ['收盤', '200 日線'] },
      tooltip: { trigger: 'axis', backgroundColor: PALETTE.bg, borderColor: PALETTE.border, textStyle: { color: PALETTE.text, fontSize: 12 },
        formatter: p => { const i = p?.[0]?.dataIndex; if (i == null) return ''; const t = zone[i] === null ? '資料不足' : N.zoneLabel({ zone: zone[i], iceKind: ice[i] });
          return `<b>${dates[i]}</b>｜${t}<br>收盤 ${w.close[from + i].toLocaleString('en-US', { maximumFractionDigits: 2 })}` + (Number.isFinite(w.ma200[from + i]) ? `・200 日線 ${w.ma200[from + i].toLocaleString('en-US', { maximumFractionDigits: 0 })}` : '') + (id === 'KOSPI' ? `<br><small>* ${KS11_NOTE}</small>` : ''); } },
      grid: { left: mob() ? 44 : 54, right: 8, top: 26, bottom: 24 },
      xAxis: { type: 'category', data: dates, boundaryGap: false, axisLabel: { color: PALETTE.muted, fontSize: 11, formatter: d => d.slice(0, 4) }, axisTick: { show: false } },
      yAxis: { type: 'value', scale: true, axisLabel: { color: PALETTE.muted, fontSize: 11 }, splitLine: { lineStyle: { color: PALETTE.grid } } },
      series: [
        { name: '收盤', type: 'line', data: w.close.slice(from).map(r), showSymbol: false, lineStyle: { width: 1.2, color: PALETTE.text }, itemStyle: { color: PALETTE.text },
          markArea: { silent: true, data: areas.map(a => [{ xAxis: dates[a.start], itemStyle: { color: a.c, opacity: 0.25 } }, { xAxis: dates[a.end] }]) } },
        { name: '200 日線', type: 'line', data: w.ma200.slice(from).map(r), showSymbol: false, lineStyle: { width: 1.1, type: 'dashed', color: '#d29922' }, itemStyle: { color: '#d29922' } },
      ],
    });
  });
}

// ── 長線水溫（1–10 年線位階、三角型距離）──────────────────────────────
const longBadge = t => { const z = N.LONG_ZONES[t.zone]; return node('span', N.longZoneLabel(t), { class: `nonnormal-zone nonnormal-zone--${z.id}`, title: z.desc }); };
const lwLabel = t => t.label + (t.id === 'KOSPI' ? ' *' : '');
function renderLongWater(d) {
  const all = N.longWaterAll(ctx, d), ok = t => !t.missing && !t.stale && t.zone !== null;
  byId('longwater-tags').replaceChildren(...all.map(t => {
    const el = node('div', null, { class: 'nonnormal-water-tag nonnormal-longwater-tag' });
    el.append(node('b', lwLabel(t)));
    if (!ok(t)) { el.append(node('small', t.stale ? `資料停在 ${t.date}` : '資料不足')); return el; }
    const g1 = t.lines[0];
    el.append(longBadge(t), node('span', pctTxt(g1.gap, 1)), node('br'), node('small', `離 1 年線・回檔 ${pctTxt(t.dd, 0)}・${t.layer.replace(/，守 .*$/, '').replace('站上全部年線', '全站上')}`));
    return el;
  }));
  const gapCell = l => { if (!finite(l.ma)) return '—'; const el = node('span', pctTxt(l.gap, 1)); el.append(node('small', ` 線${ARROW(l.dir)}`, { class: 'nonnormal-lw-dir' })); if (l.gap < 0) el.className = 'nonnormal-touch'; return el; };
  table('longwater-table', ['指數', '長線水溫', '收盤', '離 1Y', '離 2Y', '離 3Y', '離 5Y', '離 10Y', '回檔（480 日高點）', '分層'], all.map(t => {
    if (t.missing || t.stale) return [lwLabel(t), t.stale ? `資料停在 ${t.date}` : '資料不足', '', '', '', '', '', '', '', ''];
    return [lwLabel(t), ok(t) ? longBadge(t) : '資料不足', t.close.toLocaleString('en-US', { maximumFractionDigits: 2 }), ...t.lines.map(gapCell), pctTxt(t.dd, 1), t.layer];
  }));
  const fmtPx = v => v.toLocaleString('en-US', { maximumFractionDigits: v >= 1000 ? 0 : 1 });
  const triCell = x => { if (x.px === null) return '資料不足'; if (x.dist >= 0) { const el = node('span', x.kind === 'drop' ? '已達' : `${fmtPx(x.px)}（已破）`); el.className = 'nonnormal-touch'; return el; } return `${fmtPx(x.px)}（${pctTxt(x.dist, 1)}）`; };
  table('longwater-tri', ['指數（點位・還要跌）', '破 2 年線', '跌 30%', '破 5 年線', '跌 40%', '破 10 年線'], all.filter(t => !t.missing && !t.stale).map(t => [lwLabel(t), ...t.triangle.map(triCell)]));
  const date = all.find(ok)?.date || d;
  byId('longwater-note').textContent = `資料日 ${date}。上表：百分比＝收盤離該年線多少（紅字＝已跌破），「線↑」＝那條年線本身的方向，不是價格方向。下表：括號＝從現價還要跌多少才到；「跌 30%／40%」以近 480 日最高收盤起算，「已達」＝回檔已超過。點位用今天的均線值，均線之後還會移動。規則原文的條件是「跌幅＋破均線」同時成立。手機可左右滑動表格。* 韓股 ${KS11_NOTE}（已核實）。費半用 ^SOX 指數。`;
}

function renderStance(d) {
  const st = N.stance(ctx, d);
  const head = node('div', null, { class: 'nonnormal-boxes-head' });
  head.append(node('b', `五格總覽：亮 ${st.lit}/5 格`), node('span', st.verdict, { class: 'nonnormal-why-state' + (st.lit >= 3 ? ' nonnormal-why-state--on' : st.lit ? ' nonnormal-why-state--near' : '') }),
    node('span', '五格＝五種大跌訊號，條件成立就亮 ●；亮 1 格提高警覺，亮 3–4 格才算強烈訊號', { class: 'nonnormal-boxes-note' }));
  const grid = node('div', null, { class: 'nonnormal-boxes' });
  for (const b of st.boxes) {
    const el = node('div', null, { class: 'nonnormal-box' + (b.lit ? ' nonnormal-box--on' : b.lit === null ? ' nonnormal-box--na' : ''), title: BOX_HINT[b.key] });
    const k = node('div', null, { class: 'nonnormal-box-k' });
    k.append(node('span', b.lit ? '●' : '○', { class: 'nonnormal-box-dot', 'aria-hidden': 'true' }), node('span', b.label, { class: 'nonnormal-box-name' }), node('small', b.what));
    el.append(k, node('div', b.text, { class: 'nonnormal-box-v' }));
    for (const it of b.items || []) el.append(node('div', `${it.ok === null ? '－' : it.ok ? '✓' : '✗'} ${it.text}`, { class: 'nonnormal-box-v ' + (it.ok ? 'nonnormal-ok' : it.ok === null ? 'nonnormal-na' : '') }));
    grid.append(el);
  }
  byId('boxes').replaceChildren(head, grid, node('p', '水溫由熱到冷：滾水 → 熱水 → 溫水 → 冷水 → 冰水。冰水＝大跌後進入極端情境的起點，分兩型：長線也下彎＝灰犀牛型，長線還沒下彎＝急凍；滾水＝漲過頭。均線方向：短／中／長＝10 日、50 日、200 日線，各和 1、5、21 個交易日前比，↑ 上揚、→ 走平、↓ 下彎。「離…線」＝現在價格比那條線高（+）或低（−）多少，紅字＝已到或跌破。「過熱／極冷線」＝這個市場自己的歷史上離 200 日線最遠的 5%／最深的 15%：短中長都上揚且站上過熱線＝滾水；短、中下彎且跌破極冷線＝冰水。手機可左右滑動表格。', { class: 'nonnormal-temp-note' }));

  const zone = zoneBadge;
  const dist = l => { const el = node('span', pctTxt(l.gap)); if (l.touch) el.className = 'nonnormal-touch'; return el; };
  renderWaterTags(st.temps);
  renderLongWater(d);
  if (byId('water-details').open) drawWater();
  table('temp', ['市場', '水溫', '均線方向', '離 200 日線', '過熱／極冷線', '離 2 年線', '離 5 年線', '離 10 年線', '離一年高點'], st.temps.map(t => {
    if (t.missing || t.stale) return [t.label, t.stale ? `資料停在 ${t.date}` : '資料不足', '', '', '', '', '', '', ''];
    return [t.label, zone(t), arrows(t.dir), pctTxt(t.gap, 1), `${pctTxt(t.hot, 0)}／${pctTxt(t.cold, 0)}`, ...t.long.map(dist), pctTxt(t.dd1y, 1)];
  }));

  byId('batches').replaceChildren(...st.batches.map((b, i) => {
    const card = node('article', null, { class: 'ui-card nonnormal-card nonnormal-batch' + (b.state === 'on' ? ' nonnormal-batch--on' : '') });
    const h = node('h4', b.label), [txt, cls] = BATCH_STATE[b.state];
    h.append(' ', node('span', `配置 ${Math.round(b.share * 100)}%`, { class: 'nonnormal-why-state', title: '規則原文配置：三角型 20%／30%／50%' }), ' ', node('span', `${txt} ${b.met}/${b.available}`, { class: 'nonnormal-why-state ' + cls }), ' ', infoButton(SCENARIO_HELP[i], `說明：${b.label}`));
    const ul = node('ul', null, { class: 'nonnormal-batch-list' });
    for (const c of b.conds) {
      // 「五格總覽」那條附上目前亮的是哪幾格，才知道指的是本區最上面那一排
      const tail = c.boxes ? `（目前亮 ${c.boxes.length} 格${c.boxes.length ? `：${c.boxes.join('、')}` : ''}）` : '';
      ul.append(node('li', `${c.ok === null ? '－' : c.ok ? '✓' : '✗'} ${c.text}${tail}`, { class: c.ok ? 'nonnormal-ok' : c.ok === null ? 'nonnormal-na' : '' }));
    }
    card.append(h, ul);
    if (b.gated) card.append(node('p', `條件已達，但${BATCHES_PREV[i]}尚未到位過，先只算「接近」`, { class: 'nonnormal-na' }));
    return card;
  }));
  renderExtra(st, d);
  const parts = [st.vix && `VIX 近 30 日盤中最高 ${st.vix.value.toFixed(1)}（${st.vix.date}）`, st.margin && `融資維持率近 30 日最低 ${st.margin.market} ${st.margin.value.toFixed(1)}%（${st.margin.date}）`];
  byId('batch-note').textContent = `極端情境＝指數（大盤 ETF）可以考慮進場的時機，1 → 3 越來越極端，每一個都要比前一個跌得更深、恐慌更重。「五格總覽至少亮 N 格」＝本區最上面那排五格（定位／位置／壓力／情緒／外部）中至少有 N 格亮 ●；只有「定位」看水溫，亮 1 格不等於已經極冷。${parts.filter(Boolean).join('；')}。`;
}

// ── turnaround ──────────────────────────────────────────────────────────
function ladder(title, items, current, peak = -1) {
  const el = node('article', null, { class: 'ui-card nonnormal-card' });
  const ol = node('ol', null, { class: 'nonnormal-ladder' });
  items.forEach((t, i) => ol.append(node('li', t, { class: [i === current && 'nonnormal-current', i === peak && i !== current && 'nonnormal-peak'].filter(Boolean).join(' ') })));
  el.append(node('h4', title), ol);
  return el;
}
function renderTurn(d) {
  const t = N.turnaround(ctx, d), m = t.margin, v = t.vix;
  const times = i => (i > 0 && N.VIX_ZONES[i - 1].max >= 40 ? `（2000 起盤中 ${N.vixEpisodes(ctx, N.VIX_ZONES[i - 1].max)} 次）` : '');
  const peakZone = v?.peak && v.peak.zone > v.zone ? v.peak.zone : -1;
  const vix = ladder(v ? `VIX ${v.value.toFixed(1)}（${md(v.asOf)} 收盤${finite(v.high) ? `，盤中高 ${v.high.toFixed(1)}` : ''}）` : 'VIX 無資料',
    N.VIX_ZONES.map((z, i) => `${z.label}・${z.action}${times(i)}${i === peakZone ? '　← 近 30 日盤中最高' : ''}`), v?.zone ?? -1, peakZone);
  if (v?.peak) vix.append(node('p', `近 30 日盤中最高 ${v.peak.value.toFixed(1)}（${v.peak.date}）。區間以收盤標示；極端情境的 VIX 條件看盤中最高。資料到前一個美股收盤，盤中即時高點看不到。`, { class: 'nonnormal-turn-note' }));
  const mTitle = m ? ['融資維持率', finite(m.listed) && `上市 ${m.listed.toFixed(1)}%`, finite(m.otc) && `上櫃 ${m.otc.toFixed(1)}%`].filter(Boolean).join(' ') : '融資維持率 無資料';
  const mg = ladder(mTitle, N.MARGIN_TIERS.map(x => x.label), m?.tier ?? -1);
  const no = t.noObs, ldNow = N.at(ctx.s.LIMIT_DOWN, d);
  const obs = ladder(no ? `無觀察類股 近 22 個交易日 ${no.count} 天${no.streak ? `（連續 ${no.streak} 天）` : ''}` : '無觀察類股 無資料', N.NO_OBS_TIERS.map(x => x.label), no?.tier ?? -1);
  if (ldNow && !ldNow.stale) obs.append(node('p', `${ldNow.date} 跌停 ${ldNow.close.toLocaleString('en-US')} 家（上市＋上櫃）`, { class: 'nonnormal-turn-note' }));
  const box = node('article', null, { class: 'ui-card nonnormal-card' });
  const ul = node('ul', null, { class: 'nonnormal-batch-list' });
  const item = (ok, text, tail = '') => ul.append(node('li', `${ok == null ? '－' : ok ? '✓' : '✗'} ${text}${tail}`, { class: ok ? 'nonnormal-ok' : ok == null ? 'nonnormal-na' : '' }));
  const ex = t.exhaustion, X = N.EXHAUST;
  item(ex?.ok ?? null, `賣壓衰竭：跌停 ≥ ${X.peak} 家後 ${X.within} 個交易日內降到 1/${Math.round(1 / X.ratio)} 以下`,
    ex?.ok ? `（${md(ex.peakDate)} ${ex.peak.toLocaleString('en-US')} 家 → ${md(ex.date)} ${ex.value} 家）` : `（近 ${X.keep} 個交易日）`);
  item(t.marginBelow140, '融資維持率 < 140%（上市、上櫃取低者）');
  item(no ? no.count >= N.NO_OBS.start : null, `連續多日無觀察類股（近 22 日 ≥ ${N.NO_OBS.start} 天）`);
  box.append(node('h4', '轉機訊號（自動判斷）'), ul,
    node('p', '只列資料能自動判斷的項目。不對稱機會、政策止血、族群被錯殺、公司派低點買回要看新聞、財報或公告，不列入。', { class: 'nonnormal-turn-note' }));
  byId('turn').replaceChildren(vix, mg, obs, box);
}

// ── 右側：帶量突破（breakout_calc.mjs）──────────────────────────────────
const BO_MARKETS = [['TWII', '加權'], ['TWOII', '櫃買'], ['SPX', 'S&P 500'], ['NDX', '那斯達克'], ['SOX', '費半'], ['KOSPI', '韓股']];
let boBars = null;
function renderBreakout(d) {
  if (boBars?.raw !== rawData) boBars = { raw: rawData, by: Object.fromEntries(BO_MARKETS.map(([id]) => [id, BO.buildBars(id === 'SOX' ? BO.withVolumeFrom(rawData[id] || [], soxxRows) : rawData[id] || [])])) };
  const cell = (txt, cls) => { const el = node('span', txt); if (cls) el.className = cls; return el; };
  table('breakout', ['指數', `近 ${BO.BREAKOUT.recentDays} 日突破`, '箱子', '量能（÷ 前 3 個月均量）', '距 3 個月高點'], BO_MARKETS.map(([id, label]) => {
    const n = BO.breakoutNow(boBars.by[id], d);
    if (!n) return [label, '無資料', '', '', ''];
    const r = n.recent, tier = BO.tierLabel(r?.ratio), close = r?.ratio >= BO.BREAKOUT.close;
    return [label, r ? md(r.date) : '無', r ? r.boxLabel + '新高' : '—',
      r ? cell(r.ratio == null ? '量無資料' : `${r.ratio.toFixed(1)} 倍${tier ? `（${close ? '密切關注' : '關注'}）` : ''}`, tier ? 'nonnormal-touch' : '') : '—',
      pctTxt(n.toHigh3m, 1)];
  }));
}

// ── collapsed: cases + sources ──────────────────────────────────────────
function dots(c) {
  const wrap = node('span', null, { class: 'nonnormal-dots' });
  for (const w of c.weeks) {
    const s = node('span', null, { class: 'nonnormal-dot' + (w.date >= c.event ? ' nonnormal-dot--after' : ''), title: `${w.date} ${N.LEVELS[w.level].label} ${w.count}/${w.available}` });
    s.style.background = LEVEL_COLORS[w.level];
    wrap.append(s);
  }
  return wrap;
}
function renderCases() {
  table('cases', ['案例', '事件', '事件前一週', '結果', '每週等級（淡＝事件後）'], N.CASES.map(c => {
    const r = N.caseResult(ctx, c), lb = r.lastBefore, ew = r.weeks.find(w => w.date >= c.event);
    const verdict = r.runStart ? `提前 ${r.leadWeeks} 週` : ew && ew.level >= 2 ? '當週才亮，沒有提前' : '沒有達到警戒';
    return [c.label, `${c.event} ${c.eventText}`, lb ? `${N.LEVELS[lb.level].label} ${lb.count}/${lb.available}` : '—', verdict, dots(r)];
  }));
  const b = N.baseRates(ctx, '2013-06-07'), rate = x => (finite(x) ? `${(x * 100).toFixed(0)}%` : '—');
  byId('base').textContent = `2013 起：警戒以上占 ${rate((b.share[2] + b.share[3]) / b.weeks)} 的週；之後 13 週跌 ≥ 10% 的比例 ${rate(b.hitAlert)}（所有週 ${rate(b.hitAll)}）。`;
}
function renderSources() {
  table('sources', ['訊號', '亮燈條件', '細節'], N.SIGNALS.map(def => {
    const ul = node('span', null, { class: 'nonnormal-src' });
    for (const [text] of def.thresholds) ul.append(node('span', text, { class: 'nonnormal-src-item' }));
    return [def.label, def.rule, ul];
  }));
  const items = [
    '均線 100／200／400 日；急跌／急漲＝20 個交易日內的高低點。費半用 ^SOX，原油用布蘭特。',
    '融資維持率為本站計算（含 ETF）：上市 2004 起；上櫃 2026-08-24 起（TPEx 融資餘額）。廣度為多空家數近似，2024-04 起。',
    '卡片：近 9 個月收盤與 50／100 日均線，紅漲綠跌；亮燈的卡片加紅框。',
  ];
  if (missing.length) items.unshift(`載入失敗：${missing.join('、')}`);
  byId('notes').replaceChildren(...items.map(t => node('li', t)));
}

function renderAll() {
  const ticket = ++generation;
  setTimeout(() => {
    if (ticket !== generation) return;
    try {
      const now = weeks.at(-1), prev = weeks.at(-2) || null;
      const running = new Date(Date.parse(now.date)).getUTCDay() !== 5;
      const last = id => ctx.s[id]?.dates?.at(-1);
      byId('asof').textContent = `${now.date}${running ? '（本週至今）' : ''}・美股收盤 ${last('SPX')}、台股收盤 ${last('TWII')}・每日 06:00（美股收盤後）、18:00（台股收盤後）自動更新`;
      renderSummary(now, prev); renderLiq(); renderCards(now); renderCash(); renderLeadLag(now.date); renderStance(now.date); byId('temp-now').replaceChildren(...tempNowNodes(ctx, now.date, 'TWII')); renderTurn(now.date); renderBreakout(now.date);
      drawDetail();
      if (byId('cases-details').open) renderCases();
      if (byId('sources-details').open) renderSources();
      byId('status').textContent = missing.length ? `部分資料載入失敗：${missing.join('、')}` : '';
    } catch (e) { byId('status').textContent = '計算失敗：' + e.message; }
  }, 0);
}
function wire() {
  if (!bindOnce(byId('cash-range'))) return;
  chipPicker(byId('cash-range'), 'nonnormal-cash', key => { cashWin = Number(key); if (ck) renderCash(); });
  // 開大圖：0.5 秒內在同一張卡上點兩下（滑鼠、觸控相同）。捲動頁面時瀏覽器會送 pointercancel、或手指移動超過門檻，都不算點擊。
  // 鍵盤 Enter／Space 與輔助技術的點擊（click.detail === 0）直接開。
  const cards = byId('cards'), cardOf = e => e.target.closest?.('.nonnormal-q');
  const open = el => { const def = el && CARD_BY_SERIES.get(el.dataset.series); if (def && ctx) openDetail(def); };
  let down = null, lastTap = null;
  cards.addEventListener('pointerdown', e => { if (e.button === 0) down = { x: e.clientX, y: e.clientY, t: e.timeStamp, el: cardOf(e) }; });
  cards.addEventListener('pointercancel', () => { down = null; lastTap = null; });
  cards.addEventListener('pointerup', e => {
    const d = down; down = null;
    if (!d?.el || cardOf(e) !== d.el || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10 || e.timeStamp - d.t > DOUBLE_TAP_MS) { lastTap = null; return; }
    if (lastTap && lastTap.el === d.el && e.timeStamp - lastTap.t <= DOUBLE_TAP_MS && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      lastTap = null; e.preventDefault(); open(d.el);
    } else lastTap = { el: d.el, t: e.timeStamp, x: e.clientX, y: e.clientY };
  });
  cards.addEventListener('click', e => { if (e.detail === 0) open(cardOf(e)); });
  cards.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(cardOf(e)); } });
  const dlg = byId('dialog');
  dlg.querySelector('.nonnormal-dialog-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });   // 點背景關閉
  byId('dialog-links')?.addEventListener('click', e => { if (e.target.closest('a')) dlg.close(); });   // 跳到其他頁前先關大圖
  dlg.addEventListener('close', () => { detail = null; });
  const lazy = (id, fn) => byId(id).addEventListener('toggle', e => { if (e.target.open && ctx) { try { fn(); } catch (err) { byId('status').textContent = '計算失敗：' + err.message; } } });
  lazy('water-details', drawWater);
  chipPicker(byId('water-range'), 'nonnormal-water', key => { waterRange = key; if (ctx && byId('water-details').open) drawWater(); });
  const basis = byId('margin-basis');
  for (const chip of basis.querySelectorAll('.chip')) chip.classList.toggle('active', chip.dataset.nonnormalBasis === marginBasis);
  chipPicker(basis, 'nonnormal-basis', key => {
    marginBasis = key === 'all' ? 'all' : 'ex';
    try { localStorage.setItem('nonnormal-margin-basis', marginBasis); } catch { /* 本機儲存不可用就只套用本次 */ }
    if (!rawData) return;
    ctx = N.buildContext(rawData, { marginBasis });
    weeks = N.history(ctx, '2007-08-03');
    renderAll();
  });
  lazy('cases-details', renderCases);
  lazy('sources-details', renderSources);
  for (const h of document.querySelectorAll('#tab-nonnormal [data-help]')) h.append(' ', infoButton(HELP[h.dataset.help], '說明：' + h.dataset.help));
}

// 每日總覽用：同 renderAll() 的本週／上週燈號，加上轉機觀察的 VIX 區間。load() 不設 loadedAt，之後打開本頁仍會正常繪製。
export async function overviewSummary(context = {}) {
  if (!ctx && (await load(context)) === false) return null;
  const now = weeks.at(-1), prev = weeks.at(-2) || null;
  return { now, prev, level: N.LEVELS[now.level], vix: N.turnaround(ctx, now.date).vix, vixTerm: N.vixTermState(ctx.s.VIX_TERM, now.date), long: N.longWaterAll(ctx, now.date) };
}

export async function activate(context = {}) {
  initInfoPopovers();
  if (ctx && Date.now() - loadedAt < 300_000) { resize(); return; }
  missing = [];
  const fresh = await load(context);
  if (fresh === false) return;
  loadedAt = Date.now();
  wire(); renderAll();
}
export function getCharts() { return charts.filter(Boolean); }
export function resize() { getCharts().forEach(c => c.resize()); }
export function onThemeChange() {
  if (!ctx) return;
  return preserveChartState(getCharts, () => { charts.forEach(c => c?.dispose()); charts = []; drawCash(); drawDetail(); if (ctx && byId('water-details').open) drawWater(); });
}

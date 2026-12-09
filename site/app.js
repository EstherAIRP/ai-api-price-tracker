'use strict';

const state = {
  quotes: [], history: [], family: 'all', search: '', provider: 'all',
  sort: 'model', sortDir: 'asc', mobileShown: 24, selectedQuoteId: null, feePolicies: null, plan: 'standard',
  heroQuotes: [],
};
const $ = id => document.getElementById(id);
// Display only: the underlying numbers used for comparison remain unrounded.
const dollars = value => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  if (value > 0 && value < 0.001) return '<$0.001';
  return '$' + value.toLocaleString('en-US', {minimumFractionDigits:3, maximumFractionDigits:3});
};
const exactDollars = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
  ? '未四捨五入：USD $' + Number(value.toPrecision(12)).toString() : '金額資料無效';
const contextTokens = q => Number.isSafeInteger(q?.context_window_tokens) && q.context_window_tokens > 0
  ? q.context_window_tokens : null;
const contextText = n => {
  if (!Number.isSafeInteger(n) || n <= 0) return '—';
  if (n % 1_000_000 === 0) return (n / 1_000_000) + 'M';
  if (n % 1_048_576 === 0) return (n / 1_048_576) + 'M';
  if (n % 1000 === 0) return (n / 1000).toLocaleString('en-US') + 'K';
  if (n % 1024 === 0) return (n / 1024).toLocaleString('en-US') + 'K';
  return n.toLocaleString('en-US');
};
const formatStamp = value => value ? new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(value)) : '未發布';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}
function safeLink(url) {
  try {
    const checked = new URL(url);
    return checked.protocol === 'https:' ? checked.href : '#';
  } catch { return '#'; }
}

function currentFeeRate() {
  const rate = state.feePolicies?.providers?.OpenRouter?.[state.plan]?.credit_purchase_rate;
  return typeof rate === 'number' && Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : null;
}
function quoteWithFees(q) {
  return window.ApiFees.adjustedQuote(q, state.plan, state.feePolicies);
}
function priceValue(q, key) {
  const shown = quoteWithFees(q);
  return shown ? (key === 'total' ? shown.input_usd_m + shown.output_usd_m : shown[key]) : null;
}
let activeFeeButton = null;
let feePopoverPinned = false;
function hideFeePopover() {
  const popover = $('feePopover');
  if (popover) popover.hidden = true;
  if (activeFeeButton) activeFeeButton.setAttribute('aria-expanded', 'false');
  activeFeeButton = null;
  feePopoverPinned = false;
}
function showFeePopover(button, pinned = false) {
  const tooltip = $('feePopover');
  if (!tooltip) return;
  if (activeFeeButton && activeFeeButton !== button) activeFeeButton.setAttribute('aria-expanded', 'false');
  const rate = currentFeeRate();
  const pct = rate === null ? null : (rate * 100).toFixed(1).replace(/\.0$/, '');
  tooltip.replaceChildren();
  tooltip.append(el('strong', '', pct === null ? '平台費率資料未載入' : '已含平台費用（' + pct + '%）'));
  tooltip.append(el('span', '', pct === null ? '目前無法計算 OpenRouter 的含費參考價。' :
    '依 ' + (state.plan === 'standard' ? 'Standard' : 'Business') + ' 儲值手續費等比例換算，非逐筆推論加收。' +
    (state.plan === 'standard' ? '小額儲值另有最低 $0.80 手續費。' : '')));
  tooltip.hidden = false;
  const rect = button.getBoundingClientRect();
  const width = tooltip.offsetWidth;
  const left = Math.max(10, Math.min(window.innerWidth - width - 10, rect.left + rect.width / 2 - width / 2));
  const top = rect.bottom + tooltip.offsetHeight + 10 > window.innerHeight && rect.top > tooltip.offsetHeight + 12
    ? rect.top - tooltip.offsetHeight - 8 : rect.bottom + 8;
  tooltip.style.left = left + 'px';
  tooltip.style.top = top + 'px';
  activeFeeButton = button;
  feePopoverPinned = pinned;
  button.setAttribute('aria-expanded', String(pinned));
}
function feeButton() {
  const button = el('button', 'fee-info-button', '!');
  const rate = currentFeeRate();
  button.type = 'button';
  button.setAttribute('aria-label', rate === null ? 'OpenRouter 費率無法載入，查看說明' : '查看 OpenRouter 已含平台費用（' + (rate * 100).toFixed(1) + '%）的說明');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', 'feePopover');
  button.addEventListener('mouseenter', () => { if (!feePopoverPinned) showFeePopover(button); });
  button.addEventListener('mouseleave', () => { if (!feePopoverPinned) hideFeePopover(); });
  button.addEventListener('focus', () => { if (!feePopoverPinned) showFeePopover(button); });
  button.addEventListener('blur', () => { if (!feePopoverPinned) hideFeePopover(); });
  button.addEventListener('click', event => {
    event.stopPropagation();
    if (feePopoverPinned && activeFeeButton === button) hideFeePopover();
    else showFeePopover(button, true);
  });
  button.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });
  return button;
}
function appendPrice(node, quote, value) {
  const wrap = el('span', 'price-with-info');
  if (quote.provider === 'OpenRouter') {
    wrap.append(feeButton());
  } else {
    const slot = el('span', 'fee-info-placeholder');
    slot.setAttribute('aria-hidden', 'true');
    wrap.append(slot);
  }
  const amount = el('span', 'money-number', dollars(value));
  amount.title = exactDollars(value);
  wrap.append(amount);
  node.append(wrap);
}

function setupListeners() {
  $('families').addEventListener('click', event => {
    const button = event.target.closest('[data-family]');
    if (!button) return;
    state.family = button.dataset.family;
    state.mobileShown = 24;
    for (const chip of document.querySelectorAll('.chip')) {
      const active = chip === button;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', String(active));
    }
    renderTable();
  });
  $('search').addEventListener('input', event => { state.search = event.target.value.trim().toLowerCase(); state.mobileShown = 24; renderTable(); });
  $('provider').addEventListener('change', event => { state.provider = event.target.value; state.mobileShown = 24; renderTable(); });
  $('prices').addEventListener('click', event => {
    const button = event.target.closest('button[data-sort]');
    if (button && toggleSort(button.dataset.sort)) renderTable();
  });
  window.addEventListener('storage', event => {
    if (event.key === window.ApiFavorites?.KEY) {
      window.ApiFavorites.refreshCount();
      renderTable();
    }
  });
  window.addEventListener('pageshow', () => {
    window.ApiFavorites?.refreshCount();
    if (state.quotes.length) renderTable();
  });
  $('priceMore').addEventListener('click', () => {
    state.mobileShown += 24;
    renderTable();
  });
  window.matchMedia('(max-width:750px)').addEventListener('change', renderTable);
  $('inputTokens').addEventListener('input', renderCalculator);
  $('outputTokens').addEventListener('input', renderCalculator);
  $('billingPlans').addEventListener('click', event => {
    const button = event.target.closest('[data-plan]');
    if (!button || state.plan === button.dataset.plan) return;
    state.plan = button.dataset.plan;
    state.mobileShown = 24;
    hideFeePopover();
    for (const option of document.querySelectorAll('[data-plan]')) {
      const active = option === button;
      option.classList.toggle('active', active);
      option.setAttribute('aria-pressed', String(active));
    }
    renderTable();
    renderDetail();
    renderHeroShowcase();
  });
  document.addEventListener('click', event => {
    if (feePopoverPinned && !event.target.closest('.fee-info-button')) hideFeePopover();
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hideFeePopover(); });
  window.addEventListener('resize', hideFeePopover);
}

const PRICE_SORT_KEYS = ['model','provider','context','input','output','source'];
function toggleSort(key) {
  if (!PRICE_SORT_KEYS.includes(key)) return false;
  state.mobileShown = 24;
  if (state.sort === key) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
  else { state.sort = key; state.sortDir = 'asc'; }
  return true;
}
function updateSortHeaders() {
  for (const header of document.querySelectorAll('#priceTable th[data-sort-header], #prices .mobile-sort-item[data-sort-header]')) {
    const active = header.dataset.sortHeader === state.sort;
    const mobile = header.tagName === 'BUTTON';
    if (mobile) header.setAttribute('aria-pressed',String(active));
    else header.setAttribute('aria-sort',active ? (state.sortDir === 'asc' ? 'ascending':'descending') : 'none');
    const indicator=header.querySelector('.sort-indicator');
    if(indicator) indicator.textContent=active ? (state.sortDir === 'asc' ? '↑':'↓'):'↕';
    const button=mobile ? header : header.querySelector('button[data-sort]');
    if(button) button.title=active
      ? '目前'+(state.sortDir==='asc'?'升序':'降序')+'，點擊改為'+(state.sortDir==='asc'?'降序':'升序')
      : '點擊依此欄升序排列';
  }
}
function sourceName(q) {
  return q.status === 'anomaly_hold' ? '異常暫緩'
    : q.status === 'stale' ? '前次有效值'
    : q.verification === 'provider_api' ? '平台 API' : '社群彙整';
}
function filteredQuotes() {
  const items = state.quotes.filter(q => {
    if (state.family !== 'all' && q.family !== state.family) return false;
    if (state.provider !== 'all' && q.provider !== state.provider) return false;
    const haystack = `${q.model_id} ${q.model_name} ${q.provider}`.toLowerCase();
    return haystack.includes(state.search);
  });
  const direction=state.sortDir==='desc'?-1:1;
  const tie=(a,b)=>a.model_id.localeCompare(b.model_id)||a.provider.localeCompare(b.provider);
  const priceKey={input:'input_usd_m',output:'output_usd_m'}[state.sort];
  items.sort((a,b)=>{
    if(priceKey){
      const av=priceValue(a,priceKey),bv=priceValue(b,priceKey);
      if(av===null&&bv!==null)return 1;
      if(bv===null&&av!==null)return -1;
      if(av!==null&&bv!==null&&av!==bv)return (av-bv)*direction;
    }else if(state.sort==='context'){
      const av=contextTokens(a),bv=contextTokens(b);
      if(av===null&&bv!==null)return 1;
      if(bv===null&&av!==null)return -1;
      if(av!==null&&bv!==null&&av!==bv)return (av-bv)*direction;
    }else if(state.sort==='provider'){
      const c=a.provider.localeCompare(b.provider);
      if(c)return c*direction;
    }else if(state.sort==='source'){
      const c=sourceName(a).localeCompare(sourceName(b));
      if(c)return c*direction;
    }else if(state.sort==='model'){
      const c=a.model_id.localeCompare(b.model_id);
      if(c)return c*direction;
    }
    return tie(a,b);
  });
  return items;
}

function renderTable() {
  updateSortHeaders();
  const quotes = filteredQuotes();
  const tbody = $('priceRows');
  hideFeePopover();
  tbody.replaceChildren();
  const mobile = window.matchMedia('(max-width:750px)').matches;
  const shownQuotes = mobile ? quotes.slice(0,state.mobileShown) : quotes.slice(0,2000);
  $('priceMore').hidden = !mobile || shownQuotes.length >= quotes.length;
  $('shownCount').textContent = `${quotes.length.toLocaleString('zh-TW')} 筆報價` + (mobile && quotes.length ? ` · 已顯示 ${shownQuotes.length.toLocaleString('zh-TW')} 筆` : '');
  $('emptyState').hidden = quotes.length > 0;
  if (!state.quotes.length) {
    $('emptyTitle').textContent = '尚無價格資料';
    $('emptyText').textContent = '請在 GitHub Actions 執行首次 full 更新；若來源暫時無法讀取，網站不會顯示未驗證的價格。';
  } else if (!quotes.length) {
    $('emptyTitle').textContent = '找不到符合條件的模型';
    $('emptyText').textContent = '請調整搜尋文字、模型系列或供應平台篩選。';
  }
  // No external data is ever interpolated into HTML markup.
  const fragment = document.createDocumentFragment();
  for (const q of shownQuotes) {
    const tr = el('tr', 'quote-row' + (state.selectedQuoteId === q.id ? ' selected' : ''));
    tr.tabIndex = 0;
    tr.setAttribute('aria-label', `查看 ${q.model_id} 在 ${q.provider} 的比較`);
    const modelCell = el('td', 'model-cell');
    modelCell.append(el('strong', '', q.model_id), el('small', '', q.family));
    const providerCell = el('td', 'provider-cell', q.provider);
    providerCell.append(el('span', 'type-tag', q.provider_type === 'official_channel' ? '官方通路＊' : '第三方'));
    const contextCell = el('td', 'num context-limit');
    const context = contextTokens(q);
    contextCell.setAttribute('data-label','上下文限制');
    const contextValue = el('span',context === null ? 'context-value unknown' : 'context-value',contextText(context));
    contextValue.title = context === null ? '平台未提供上下文長度' : context.toLocaleString('en-US')+' Token';
    contextCell.append(contextValue);
    const inputCell = el('td', 'num dollar');
    const outputCell = el('td', 'num dollar');
    inputCell.setAttribute('data-label','輸入 / 百萬');
    outputCell.setAttribute('data-label','輸出 / 百萬');
    appendPrice(inputCell, q, priceValue(q, 'input_usd_m'));
    appendPrice(outputCell, q, priceValue(q, 'output_usd_m'));
    const sourceCell = el('td', 'source-cell');
    sourceCell.setAttribute('data-label','資料來源');
    const src = el('span', 'source-tag' + (q.verification === 'provider_api' ? ' direct' : '') + (q.status !== 'current' ? ' stale' : ''),
      q.status === 'anomaly_hold' ? '異常暫緩' : q.status === 'stale' ? '前次有效值' : q.verification === 'provider_api' ? '平台 API' : '社群彙整');
    sourceCell.append(src);
    const arrow = el('td', 'open-arrow', '↗');
    const favoriteCell = el('td', 'favorite-cell');
    favoriteCell.setAttribute('data-label', '收藏標記');
    if (window.ApiFavorites?.createControls)
      favoriteCell.append(window.ApiFavorites.createControls(q.id));
    tr.append(modelCell, providerCell, contextCell, inputCell, outputCell, sourceCell, favoriteCell, arrow);
    const choose = () => { state.selectedQuoteId = q.id; renderTable(); renderDetail();
      if (window.matchMedia('(max-width: 750px)').matches) $('comparison').scrollIntoView({behavior:'smooth'});
    };
    tr.addEventListener('click', event => {
      if (!event.target.closest('.fee-info-button, .favorite-actions')) choose();
    });
    tr.addEventListener('keydown', event => {
      if (event.target === tr && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault(); choose();
      }
    });
    fragment.appendChild(tr);
  }
  tbody.appendChild(fragment);
}
function renderDetail() {
  const chosen = state.quotes.find(q => q.id === state.selectedQuoteId);
  if (!chosen) return;
  const peers = state.quotes.filter(q => q.model_id === chosen.model_id)
    .sort((a,b) => (priceValue(a,'input_usd_m') ?? Infinity) - (priceValue(b,'input_usd_m') ?? Infinity));
  const detail = $('modelDetail');
  detail.className = '';
  detail.replaceChildren();
  const heading = el('div', 'details-header');
  const caption = el('div');
  caption.append(el('strong', '', chosen.model_id), el('span','', `${peers.length} 家平台報價 · 標準文字 Token`));
  const link = el('a', 'official-link', '核對官方價格 ↗');
  link.href = safeLink(chosen.official_reference); link.rel = 'noopener noreferrer'; link.target = '_blank';
  heading.append(caption, link);
  detail.append(heading);
  const table = el('table', 'mini-table');
  const thead = el('thead');
  const headerRow = el('tr');
  for (const name of ['平台', '上下文', '輸入', '輸出', '來源']) headerRow.append(el('th', '', name));
  thead.append(headerRow);
  const tbody = el('tbody');
  for (const q of peers) {
    const row = el('tr');
    if (q.id === chosen.id) row.className = 'selected';
    const limit = contextTokens(q);
    const limitCell = el('td', 'context-limit');
    limitCell.setAttribute('data-label','上下文');
    const limitText = el('span','context-value',contextText(limit));
    limitText.title = limit === null ? '平台未提供上下文長度' : limit.toLocaleString('en-US')+' Token';
    limitCell.append(limitText);
    const inputCell = el('td');
    const outputCell = el('td');
    inputCell.setAttribute('data-label','輸入 / 百萬');
    outputCell.setAttribute('data-label','輸出 / 百萬');
    appendPrice(inputCell, q, priceValue(q, 'input_usd_m'));
    appendPrice(outputCell, q, priceValue(q, 'output_usd_m'));
    const peerProvider = el('td', '', q.provider);
    peerProvider.setAttribute('data-label','平台');
    row.append(peerProvider, limitCell, inputCell, outputCell);
    const anchorCell = el('td');
    anchorCell.setAttribute('data-label','來源');
    const a = el('a', '', '報價 ↗');
    a.href = safeLink(q.source_url); a.target = '_blank'; a.rel = 'noopener noreferrer';
    anchorCell.append(a); row.append(anchorCell);
    tbody.append(row);
  }
  table.append(thead, tbody);
  detail.append(table);
  detail.append(el('p','source-note','＊「官方通路」價格由第三方資料庫彙整，並非直接擷取官方網頁。'));
  $('calcModel').textContent = chosen.provider + (chosen.provider === 'OpenRouter' ? ' (' + (state.plan === 'standard' ? 'Standard' : 'Business') + ')' : '') + ' · ' + chosen.model_id;
  renderCalculator();
  renderChart(chosen);
}
function positiveNumberInput(id, allowZero = true) {
  const raw = $(id).value.trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && (allowZero ? value >= 0 : value > 0) ? value : null;
}
function renderCalculator() {
  const chosen = state.quotes.find(q => q.id === state.selectedQuoteId);
  const output = $('calcPrice');
  output.replaceChildren();
  if (!chosen) { output.textContent = '—'; return; }
  const inp = positiveNumberInput('inputTokens');
  const out = positiveNumberInput('outputTokens');
  const displayed = quoteWithFees(chosen);
  const total = inp === null || out === null || inp > 1e10 || out > 1e10 ? null
    : window.ApiFees.inferenceCost(displayed, inp, out);
  if (!displayed) output.textContent = '平台費率資料無法載入';
  else if (total === null) output.textContent = '輸入數量無效';
  else appendPrice(output, chosen, total);
  $('calcNote').textContent = chosen.provider === 'OpenRouter'
    ? '已按儲值手續費換算為含費參考價；非逐筆推論加收。Standard 小額儲值最低 $0.80，稅、快取與特殊級距另計。'
    : '依模型牌價估算；未建檔的平台費、稅、快取與特殊級距另計。';
}

function renderChart(chosen) {
  const svg = $('trendChart'); svg.replaceChildren();
  const events = state.history.filter(e => e.id === chosen.id && typeof e.input_usd_m === 'number' && e.at)
    .sort((a, b) => new Date(a.at) - new Date(b.at)).slice(-90);
  $('chartPlaceholder').hidden = events.length > 0;
  if (!events.length) return;
  const points = events.map(e => chosen.provider === 'OpenRouter' && currentFeeRate() !== null ? e.input_usd_m * (1 + currentFeeRate()) : e.input_usd_m);
  const yMin = Math.min(...points), yMax = Math.max(...points), spread = Math.max(yMax - yMin, 0.001);
  const xy = points.map((v,i) => [17 + (events.length === 1 ? 0 : i * 446 / (events.length-1)), 100 - (v-yMin)/spread * 75]);
  const svgNS='http://www.w3.org/2000/svg';
  for (const y of [25,50,75,100]) {
    const line = document.createElementNS(svgNS,'line');
    line.setAttribute('x1','0');line.setAttribute('x2','480');line.setAttribute('y1',String(y));line.setAttribute('y2',String(y));
    line.setAttribute('stroke','#e7eef2');line.setAttribute('stroke-width','1');svg.appendChild(line);
  }
  const path = document.createElementNS(svgNS,'path');
  path.setAttribute('d', xy.map((p,i)=>(i?'L':'M')+p[0].toFixed(2)+','+p[1].toFixed(2)).join(' '));
  path.setAttribute('fill','none');path.setAttribute('stroke','#168a96');path.setAttribute('stroke-width','2.5');
  path.setAttribute('stroke-linejoin','round');svg.appendChild(path);
  const last = xy[xy.length - 1];
  const dot = document.createElementNS(svgNS,'circle');
  dot.setAttribute('cx',String(last[0]));dot.setAttribute('cy',String(last[1]));dot.setAttribute('r','4');dot.setAttribute('fill','#168a96');svg.append(dot);
}
function cleanShowcaseName(q) {
  return String(q.model_name || q.model_id || '')
    .replace(/^[^:/]+:\s*/, '')
    .replace(/^[^/]+\//, '')
    .trim() || q.model_id;
}
function showcaseMoney(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  if (value > 0 && value < 0.01) return '$' + value.toFixed(3);
  if (value < 10) return '$' + value.toFixed(2);
  return '$' + (Number.isInteger(value) ? value.toFixed(1) : value.toFixed(2));
}
function pickRandomHeroQuotes(quotes, count = 3) {
  const clean = quotes.filter(q => q.status === 'current'
    && typeof q.input_usd_m === 'number' && q.input_usd_m > 0
    && typeof q.output_usd_m === 'number' && q.output_usd_m > 0
    && !String(q.model_id).includes(':'));
  const pool = clean.length >= count ? clean : quotes.filter(q =>
    typeof q.input_usd_m === 'number' && q.input_usd_m >= 0 && typeof q.output_usd_m === 'number' && q.output_usd_m >= 0);
  const byFamily = new Map();
  for (const q of pool) {
    const key = q.family || 'Other';
    if (!byFamily.has(key)) byFamily.set(key, []);
    byFamily.get(key).push(q);
  }
  const families = [...byFamily.keys()];
  for (let i = families.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [families[i], families[j]] = [families[j], families[i]];
  }
  const picked = [];
  const usedModels = new Set();
  for (const fam of families) {
    if (picked.length >= count) break;
    const list = byFamily.get(fam);
    const choice = list[Math.floor(Math.random() * list.length)];
    picked.push(choice);
    usedModels.add(choice.model_id);
  }
  if (picked.length < count) {
    const rest = pool.filter(q => !usedModels.has(q.model_id));
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    for (const q of rest) {
      if (picked.length >= count) break;
      if (!usedModels.has(q.model_id)) {
        picked.push(q);
        usedModels.add(q.model_id);
      }
    }
  }
  return picked;
}
function renderHeroShowcase() {
  const container = $('heroShowcaseRows');
  if (!container || !state.heroQuotes.length) return;
  const pips = ['pip-teal', 'pip-cyan', 'pip-indigo'];
  const totals = state.heroQuotes.map(q => {
    const inp = priceValue(q, 'input_usd_m') ?? q.input_usd_m ?? 0;
    const out = priceValue(q, 'output_usd_m') ?? q.output_usd_m ?? 0;
    return Math.log1p(Math.max(0, inp + out));
  });
  const maxScore = Math.max(...totals, 0.1);
  container.replaceChildren();
  state.heroQuotes.forEach((q, idx) => {
    const row = el('div', 'showcase-row' + (idx === 1 ? ' is-featured' : ''));
    const modelWrap = el('div', 'showcase-model');
    modelWrap.append(el('span', 'model-pip ' + pips[idx % pips.length]));
    const textWrap = el('div');
    const ctx = contextTokens(q);
    const metaParts = [q.provider];
    if (ctx) metaParts.push(contextText(ctx) + ' Context');
    else if (q.family) metaParts.push(q.family);
    textWrap.append(el('strong', '', cleanShowcaseName(q)), el('small', '', metaParts.join(' · ')));
    modelWrap.append(textWrap);

    const barWrap = el('div', 'showcase-bar-wrap');
    const bar = el('span', 'showcase-bar');
    const pct = Math.min(88, Math.max(22, Math.round(20 + (totals[idx] / maxScore) * 68)));
    bar.setAttribute('style', '--bar-w:' + pct + '%');
    barWrap.append(bar);

    const inpVal = priceValue(q, 'input_usd_m');
    const outVal = priceValue(q, 'output_usd_m');
    const rate = el('div', 'showcase-rate', showcaseMoney(inpVal));
    rate.append(el('span', '', '/ ' + showcaseMoney(outVal)));

    row.append(modelWrap, barWrap, rate);
    container.append(row);
  });
}

async function init() {
  setupListeners();
  window.ApiFavorites?.refreshCount();
  try {
    const [pricesResponse, historyResponse, feeResponse] = await Promise.all([
      fetch('./data/prices.json', {cache:'no-store'}),
      fetch('./data/history.json', {cache:'no-store'}),
      fetch('./data/provider-fees.json', {cache:'no-store'}),
    ]);
    if (!pricesResponse.ok || !historyResponse.ok) throw new Error(`資料請求失敗（價格 HTTP ${pricesResponse.status}、歷史 HTTP ${historyResponse.status}）`);
    const prices = await pricesResponse.json();
    const history = await historyResponse.json();
    if (feeResponse.ok) {
      try {
        const policies = await feeResponse.json();
        if (policies?.schema_version === 1 && policies.providers?.OpenRouter) {
          state.feePolicies = policies;

        }
      } catch (e) { console.warn('Fee policy unavailable:', e); }
    }
    if (!Array.isArray(prices.quotes) || !Array.isArray(history.events)) throw new Error('資料格式不符合網站需求');
    if (typeof window.ApiFees?.adjustedQuote !== 'function') throw new Error('費率計算程式未載入，請重新整理網站');
    state.quotes = prices.quotes;
    state.history = history.events;
    $('statModels').textContent = new Set(prices.quotes.map(q => q.model_id)).size.toLocaleString('zh-TW');
    $('statQuotes').textContent = prices.quotes.length.toLocaleString('zh-TW');
    $('statProviders').textContent = new Set(prices.quotes.map(q => q.provider)).size.toLocaleString('zh-TW');
    $('statWarnings').textContent = (prices.anomalies || []).length.toLocaleString('zh-TW');
    if (prices.published_at) {
      $('freshness').replaceChildren(el('span', 'meta-dot'), document.createTextNode(` 最後發布：${formatStamp(prices.published_at)}`));
    }
    const providerSelect = $('provider');
    for (const provider of [...new Set(prices.quotes.map(q => q.provider))].sort()) {
      const option = el('option', '', provider); option.value = provider; providerSelect.appendChild(option);
    }
    $('loadNotice').hidden = true;
    if (prices.quotes.length) {
      state.heroQuotes = pickRandomHeroQuotes(prices.quotes, 3);
      renderHeroShowcase();
      state.selectedQuoteId = prices.quotes.find(q => q.family === 'GPT')?.id || prices.quotes[0].id;
      renderDetail();
    }
  } catch (error) {
    console.warn('Unable to read price snapshot:', error);
    $('loadNotice').textContent = `資料載入失敗：${error.message}。請重新整理；若持續失敗，請檢查 GitHub Actions。`;
    $('loadNotice').hidden = false;
    $('shownCount').textContent = '價格資料未載入';
    $('emptyTitle').textContent = '價格資料讀取失敗';
    $('emptyText').textContent = '網站沒有取得有效資料，並非目前有 0 筆報價。';
  }
  renderTable();
}
init();

'use strict';

const $ = id => document.getElementById(id);
const favorites = window.ApiFavorites;
const state = {
  quotes:new Map(), policies:null, filter:'all', plan:'standard',
  selected:new Set(), published:null, error:null, randomSample:[]
};

function el(tag, className='', value) {
  const node=document.createElement(tag);
  if (className) node.className=className;
  if (value !== undefined) node.textContent=String(value);
  return node;
}
function contextTokens(q, field='context_window_tokens') {
  const n=q?.[field];
  return Number.isSafeInteger(n) && n>0 ? n : null;
}
function contextLabel(n) {
  if (!Number.isSafeInteger(n) || n<=0) return '—';
  if (n%1000000===0) return n/1000000+'M';
  if (n%1048576===0) return n/1048576+'M';
  if (n%1000===0) return (n/1000).toLocaleString('en-US')+'K';
  if (n%1024===0) return (n/1024).toLocaleString('en-US')+'K';
  return n.toLocaleString('en-US');
}
function moneyLabel(value) {
  if (typeof value!=='number'||!Number.isFinite(value)||value<0) return '—';
  if (value>0&&value<0.001) return '<$0.001';
  return '$'+value.toLocaleString('en-US',{minimumFractionDigits:3,maximumFractionDigits:3});
}
function exactPrice(value) {
  return typeof value==='number'&&Number.isFinite(value)&&value>=0
    ? '未四捨五入：USD $'+Number(value.toPrecision(12)).toString() : '報價資料無效';
}
function adjusted(q) {
  return window.ApiFees?.adjustedQuote(q,state.plan,state.policies)||null;
}
function sourceLabel(q) {
  if (q.status==='anomaly_hold') return '異常暫緩';
  if (q.status==='stale') return '前次有效值';
  return q.verification==='provider_api'?'平台 API':'社群彙整';
}
function textMoney(q, side) {
  const shown=adjusted(q);
  return shown?.[side] ?? null;
}
function moneyElement(q, side) {
  const value=textMoney(q,side);
  const wrap=el('span','favorite-money');
  if(q.provider==='OpenRouter'){
    const symbol=el('span','favorite-fee-mark','!');
    symbol.setAttribute('aria-label','已含 OpenRouter 平台費');
    const rule=state.policies?.providers?.OpenRouter?.[state.plan];
    symbol.title=rule&&Number.isFinite(rule.credit_purchase_rate)
      ? '已含 OpenRouter '+(rule.credit_purchase_rate*100).toFixed(1).replace(/\.0$/,'')+'% 儲值手續費換算（非逐筆加收）'
      : 'OpenRouter 平台費率未取得，無法顯示含費價格';
    wrap.append(symbol);
  }
  const number=el('span','money-number',moneyLabel(value));
  number.title=exactPrice(value);
  wrap.append(number);
  return wrap;
}
function renderStats(saved) {
  const stats=favorites.count();
  $('savedTotal').textContent=stats.all.toLocaleString('zh-TW');
  $('savedUsing').textContent=stats.using.toLocaleString('zh-TW');
  $('savedConsidering').textContent=stats.considering.toLocaleString('zh-TW');
  $('savedSelected').textContent=state.selected.size.toLocaleString('zh-TW')+' 筆';
  favorites.refreshCount();
  for(const button of document.querySelectorAll('[data-favorite-filter]')){
    const active=button.dataset.favoriteFilter===state.filter;
    button.classList.toggle('active',active);
    button.setAttribute('aria-pressed',String(active));
  }
}
function renderSaved(saved) {
  const list=$('savedItems');
  list.replaceChildren();
  const entries=Object.entries(saved)
    .filter(([,status])=>state.filter==='all'||status===state.filter)
    .sort((a,b)=>{
      const rank=s=>s==='using'?0:1;
      return rank(a[1])-rank(b[1]);
    });
  if(!entries.length){
    const empty=el('div','favorites-empty');
    empty.append(el('span','empty-icon','☆'));
    empty.append(el('h3','',state.filter==='all'?'尚未收藏任何模型':'這個分類目前沒有收藏'));
    empty.append(el('p','','回到價格總覽，在報價旁選擇「使用中」或「考慮中」，就可以放進這份清單。'));
    const link=el('a','favorites-add-link','前往價格總覽 ↗');
    link.href='./index.html#prices';
    empty.append(link);
    list.append(empty);
    return;
  }
  const fragment=document.createDocumentFragment();
  for(const [id,status] of entries){
    const q=state.quotes.get(id);
    const item=el('article','saved-model-card');
    const info=el('div','saved-model-main');
    const title=el('strong','saved-model-name',q?.model_id||id.split('::').slice(1).join('::')||id);
    const subtitle=el('div','saved-model-meta');
    subtitle.append(el('span','',q?.provider||id.split('::')[0]));
    if(q) {
      subtitle.append(el('span','saved-model-context', '上下文 '+contextLabel(contextTokens(q))));
      if(q.status==='stale'||q.status==='anomaly_hold')
        subtitle.append(el('span','source-tag stale',sourceLabel(q)));
    } else {
      subtitle.append(el('span','source-tag stale','目前已無報價'));
    }
    info.append(title,subtitle);
    const controls=el('div','saved-model-controls');
    controls.append(favorites.createControls(id,(_id,next)=>{
      if(next===null) state.selected.delete(id);
      render();
    }));
    const label=el('label','saved-compare-choice');
    const checkbox=el('input');
    checkbox.type='checkbox';
    checkbox.checked=state.selected.has(id);
    checkbox.disabled=!q;
    checkbox.setAttribute('aria-label','將 '+(q?.model_id||id)+' 加入並排比較');
    checkbox.addEventListener('change',()=>{
      if(checkbox.checked) state.selected.add(id);
      else state.selected.delete(id);
      renderStats(saved);
      renderMatrix(saved);
    });
    label.append(checkbox,el('span','','加入比較'));
    controls.append(label);
    item.append(info,controls);
    fragment.append(item);
  }
  list.append(fragment);
}
function makeDataCell(content) {
  const td=el('td');
  if(typeof content==='string')td.textContent=content;
  else if(content)td.append(content);
  return td;
}
function renderMatrix(saved) {
  const root=$('compareScroll');
  root.replaceChildren();
  const selection=[...state.selected].filter(id=>saved[id]&&state.quotes.has(id));
  $('savedSelected').textContent=selection.length.toLocaleString('zh-TW')+' 筆';
  $('compareSelectedText').textContent=selection.length+' 筆已勾選';
  if(selection.length===0){
    $('compareHint').textContent='請從上方清單勾選要比較的模型，開始並排比較。';
    $('compareHint').hidden=false;
    return;
  }
  $('compareHint').textContent=selection.length===1
    ? '已選 1 筆；再勾選其他模型，就能直接比較。'
    : '正在比較 '+selection.length+' 筆收藏；手機可左右滑動表格。';
  $('compareHint').hidden=false;
  const quotes=selection.map(id=>state.quotes.get(id));
  const table=el('table','favorites-matrix favorites-matrix-transposed');
  const thead=el('thead'), header=el('tr');
  for(const label of [
    '模型 / API 供應平台','收藏狀態','上下文限制','最大輸出 Token',
    '輸入 / 百萬 Token','輸出 / 百萬 Token','資料來源'
  ]){
    const th=el('th',label==='模型 / API 供應平台'?'favorite-model-head':'favorite-metric-head',label);
    th.scope='col';
    header.append(th);
  }
  thead.append(header);
  const tbody=el('tbody');
  for(const q of quotes){
    const row=el('tr','favorite-model-row');
    const name=el('th','favorite-model-name-cell');
    name.scope='row';
    name.append(el('strong','',q.model_id),el('small','',q.provider));
    row.append(name);
    row.append(makeDataCell(el('span',
      saved[q.id]==='using'?'favorite-status using':'favorite-status considering',
      saved[q.id]==='using'?'★ 使用中':'☆ 考慮中')));
    const context=contextTokens(q);
    const contextTag=el('span','context-value',contextLabel(context));
    contextTag.title=context===null?'來源未提供上下文限制':context.toLocaleString('en-US')+' Token';
    row.append(makeDataCell(contextTag));
    const outputLimit=contextTokens(q,'max_output_tokens');
    const outputTag=el('span','',contextLabel(outputLimit));
    outputTag.title=outputLimit===null?'來源未提供最大輸出限制':outputLimit.toLocaleString('en-US')+' Token';
    row.append(makeDataCell(outputTag));
    const inputCell=makeDataCell(moneyElement(q,'input_usd_m'));
    inputCell.className='favorite-price-cell';
    const outputCell=makeDataCell(moneyElement(q,'output_usd_m'));
    outputCell.className='favorite-price-cell';
    row.append(inputCell,outputCell);
    const uri=q.source_url;
    if(typeof uri==='string'&&/^https:\/\//i.test(uri)){
      const a=el('a','favorite-source-link',sourceLabel(q)+' ↗');
      a.href=uri;a.target='_blank';a.rel='noopener noreferrer';
      row.append(makeDataCell(a));
    }else{
      row.append(makeDataCell(el('span','',sourceLabel(q))));
    }
    tbody.append(row);
  }
  table.append(thead,tbody);
  root.append(table);
}
function cleanShowcaseName(q) {
  return String(q.model_name || q.model_id || '')
    .replace(/^[^:/]+:\s*/, '')
    .replace(/^[^/]+\//, '')
    .trim() || q.model_id;
}
function showcaseMoney(value) {
  if (typeof value!=='number'||!Number.isFinite(value)||value<0) return '—';
  if (value>0&&value<0.01) return '$'+value.toFixed(3);
  if (value<10) return '$'+value.toFixed(2);
  return '$'+(Number.isInteger(value)?value.toFixed(1):value.toFixed(2));
}
function pickRandomSample(quotes, count=3) {
  const clean=quotes.filter(q=>q.status==='current'
    &&typeof q.input_usd_m==='number'&&q.input_usd_m>0
    &&typeof q.output_usd_m==='number'&&q.output_usd_m>0
    &&!String(q.model_id).includes(':'));
  const pool=clean.length>=count?clean:quotes;
  const copy=[...pool];
  for(let i=copy.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [copy[i],copy[j]]=[copy[j],copy[i]];
  }
  const picked=[],seenFam=new Set(),seenId=new Set();
  for(const q of copy){
    if(picked.length>=count)break;
    if(!seenFam.has(q.family)){picked.push(q);seenFam.add(q.family);seenId.add(q.id);}
  }
  for(const q of copy){
    if(picked.length>=count)break;
    if(!seenId.has(q.id)){picked.push(q);seenId.add(q.id);}
  }
  return picked;
}
function renderFavoriteShowcase(saved) {
  const container=$('favoriteShowcaseRows');
  if(!container||!state.quotes.size)return;
  const entries=[];
  for(const [id,tag] of Object.entries(saved||{})){
    if(entries.length>=3)break;
    const q=state.quotes.get(id);
    if(q)entries.push({q,tag});
  }
  for(const q of state.randomSample){
    if(entries.length>=3)break;
    if(!entries.some(e=>e.q.id===q.id))entries.push({q,tag:null});
  }
  if(!entries.length)return;
  const totals=entries.map(({q})=>{
    const inp=textMoney(q,'input_usd_m')??q.input_usd_m??0;
    const out=textMoney(q,'output_usd_m')??q.output_usd_m??0;
    return Math.log1p(Math.max(0,inp+out));
  });
  const maxScore=Math.max(...totals,0.1);
  const pips=['pip-emerald','pip-teal','pip-cyan'];
  container.replaceChildren();
  entries.forEach(({q,tag},idx)=>{
    const row=el('div','showcase-row'+(idx===0?' is-featured':''));
    const modelWrap=el('div','showcase-model');
    const pipClass=tag==='using'?'pip-emerald':pips[idx%pips.length];
    modelWrap.append(el('span','model-pip '+pipClass));
    const textWrap=el('div');
    const statusText=tag==='using'?'使用中':tag==='considering'?'考慮中':q.provider;
    const ctx=contextTokens(q);
    const meta=ctx?statusText+' · '+contextLabel(ctx)+' Context':statusText;
    textWrap.append(el('strong','',cleanShowcaseName(q)),el('small','',meta));
    modelWrap.append(textWrap);
    const barWrap=el('div','showcase-bar-wrap');
    const bar=el('span','showcase-bar');
    const pct=Math.min(88,Math.max(22,Math.round(20+(totals[idx]/maxScore)*68)));
    bar.setAttribute('style','--bar-w:'+pct+'%');
    barWrap.append(bar);
    const inp=textMoney(q,'input_usd_m')??q.input_usd_m;
    const out=textMoney(q,'output_usd_m')??q.output_usd_m;
    const rate=el('div','showcase-rate',showcaseMoney(inp));
    rate.append(el('span','','/ '+showcaseMoney(out)));
    row.append(modelWrap,barWrap,rate);
    container.append(row);
  });
}
function render() {
  const saved=favorites.read();
  for(const id of [...state.selected])
    if(!saved[id]||!state.quotes.has(id))state.selected.delete(id);
  renderStats(saved);
  renderSaved(saved);
  renderMatrix(saved);
  renderFavoriteShowcase(saved);
}
async function init() {
  if(!favorites){
    $('favoriteNotice').hidden=false;
    $('favoriteNotice').textContent='收藏元件無法載入，請重新整理頁面。';
    return;
  }
  document.querySelector('.favorites-toolbar').addEventListener('click',event=>{
    const button=event.target.closest('[data-favorite-filter]');
    if(!button)return;
    state.filter=button.dataset.favoriteFilter;
    render();
  });
  $('favoritePlans').addEventListener('click',event=>{
    const button=event.target.closest('[data-plan]');
    if(!button||state.plan===button.dataset.plan)return;
    state.plan=button.dataset.plan;
    for(const child of $('favoritePlans').querySelectorAll('[data-plan]')){
      const active=child.dataset.plan===state.plan;
      child.classList.toggle('active',active);
      child.setAttribute('aria-pressed',String(active));
    }
    renderMatrix(favorites.read());
    renderFavoriteShowcase(favorites.read());
  });
  window.addEventListener('storage',event=>{
    if(event.key===favorites.KEY)render();
  });
  window.addEventListener('pageshow',render);
  favorites.refreshCount();
  render();
  try {
    const pricesResponse=await fetch('./data/prices.json',{cache:'no-store'});
    if(!pricesResponse.ok)throw new Error('模型價目表 HTTP '+pricesResponse.status);
    const catalog=await pricesResponse.json();
    if(!Array.isArray(catalog.quotes)||catalog.quotes.length===0)
      throw new Error('模型價目表缺失或內容為空');
    state.quotes=new Map(catalog.quotes.map(q=>[q.id,q]));
    state.randomSample=pickRandomSample(catalog.quotes,3);
    state.published=catalog.published_at||null;
    $('favoriteFreshness').textContent=catalog.published_at
      ? '價格最後發布：'+new Intl.DateTimeFormat('zh-TW',{
        timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',
        hour:'2-digit',minute:'2-digit',hour12:false
      }).format(new Date(catalog.published_at))
      : '價格發布時間未知';
    try{
      const policyResponse=await fetch('./data/provider-fees.json',{cache:'no-store'});
      if(policyResponse.ok){
        const p=await policyResponse.json();
        if(p?.providers?.OpenRouter)state.policies=p;
      }
    }catch(error){console.warn('Fee policy unavailable',error);}
    state.selected=new Set(Object.keys(favorites.read())
      .filter(id=>state.quotes.has(id)));
    $('favoriteNotice').hidden=true;
  }catch(error){
    console.warn('Unable to load current quote catalog',error);
    $('favoriteFreshness').textContent='價格資料目前無法載入';
    $('favoriteNotice').hidden=false;
    $('favoriteNotice').textContent='最新價格資料載入失敗；收藏標記仍保留，但暫時無法進行價格比較。';
  }
  render();
}
init();

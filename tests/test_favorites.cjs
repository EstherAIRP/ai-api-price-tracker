'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const store=require('../site/favorites-store.js');
function memoryStorage(){
  const data=new Map();
  return {
    data,
    getItem(k){return data.has(k)?data.get(k):null},
    setItem(k,v){data.set(k,String(v))},
    removeItem(k){data.delete(k)}
  };
}
test('Favorites are saved by unique quote ID and categories are exclusive',()=>{
  const mem=memoryStorage();
  const official='openai::openai/gpt-test',router='openrouter::openai/gpt-test';
  assert.equal(store.setStatus(official,'using',mem),true);
  assert.equal(store.setStatus(router,'considering',mem),true);
  assert.equal(store.statusOf(official,mem),'using');
  assert.equal(store.statusOf(router,mem),'considering');
  assert.equal(store.count(mem).all,2);
  assert.equal(store.count(mem).using,1);
  assert.equal(store.count(mem).considering,1);
  assert.equal(store.setStatus(router,'using',mem),true);
  assert.equal(store.statusOf(official,mem),'using');
  assert.equal(store.statusOf(router,mem),'using');
  assert.equal(store.count(mem).all,2);
  assert.equal(store.toggle(router,'using',mem),true);
  assert.equal(store.statusOf(router,mem),null);
  assert.equal(store.count(mem).all,1);
  assert.equal(JSON.parse(mem.getItem(store.KEY))[official],'using');
});
test('Storage failures or corrupted data are safe and do not report success',()=>{
  const mem=memoryStorage();
  assert.equal(store.setStatus('', 'using',mem),false);
  assert.equal(store.setStatus('test','unsure',mem),false);
  assert.equal(store.setStatus('test','using',{getItem(){throw Error('blocked')},setItem(){throw Error('blocked')}}),false);
  mem.setItem(store.KEY,'broken json');
  assert.equal(store.count(mem).all,0);
  assert.equal(store.setStatus('id','considering',mem),true);
  assert.equal(store.statusOf('id',mem),'considering');
  mem.setItem(store.KEY,JSON.stringify({valid:'using',invalid:'wrong',broken:null}));
  assert.deepEqual(Object.entries(store.read(mem)),[['valid','using']]);
});
test('Local storage reopens with saved favorites and contains no price snapshots',()=>{
  const mem=memoryStorage();
  store.setStatus('openrouter::anthropic/claude-test','considering',mem);
  const reopened=store.read(mem);
  assert.equal(reopened['openrouter::anthropic/claude-test'],'considering');
  assert.deepEqual(Object.values(reopened),['considering']);
  assert.doesNotMatch(mem.getItem(store.KEY),/input_usd_m|output_usd_m|context_window_tokens/);
});
function node(tag='div'){
  return {tagName:tag.toUpperCase(),className:'',children:[],attributes:{},dataset:{},
    textContent:'',value:'',title:'',type:'',hidden:false,checked:false,disabled:false,
    classList:{toggle(){}},
    append(...a){this.children.push(...a)},
    replaceChildren(...a){this.children=[...a]},
    setAttribute(k,v){this.attributes[k]=String(v)},
    addEventListener(k,cb){(this.handlers||(this.handlers={}))[k]=cb},
    querySelectorAll(){return []}
  };
}
function pageHarness(){
  const elements=new Map();
  const doc={
    createElement:node,createDocumentFragment(){return node('fragment')},
    querySelectorAll(){return []},
    getElementById(k){if(!elements.has(k))elements.set(k,node());return elements.get(k)}
  };
  const localStorage=memoryStorage();
  const win={ApiFees:require('../site/fees.js')};
  const ctx=vm.createContext({window:win,document:doc,localStorage,console});
  const scripts=['favorites-store.js','favorites-page.js'];
  for(const file of scripts){
    const source=fs.readFileSync(path.join(root,'site',file),'utf8');
    vm.runInContext(file==='favorites-page.js'?source.replace(/\ninit\(\);\s*$/,'\n'):source,ctx);
  }
  return {ctx,doc,localStorage,win};
}
test('Saved shortlist comparison keeps source identity, limits, prices and fee adjustment',()=>{
  const h=pageHarness(), a='openai::openai/gpt-test', b='openrouter::openai/gpt-test';
  h.win.ApiFavorites.setStatus(a,'using');
  h.win.ApiFavorites.setStatus(b,'considering');
  const quotes=[
    {id:a,model_id:'openai/gpt-test',provider:'OpenAI',family:'GPT',input_usd_m:1,
      output_usd_m:4,context_window_tokens:128000,max_output_tokens:16384,source_url:'https://example.com/a'},
    {id:b,model_id:'openai/gpt-test',provider:'OpenRouter',family:'GPT',input_usd_m:2,
      output_usd_m:8,context_window_tokens:200000,max_output_tokens:32768,source_url:'https://example.com/b'}
  ];
  h.ctx.quotes=quotes;
  vm.runInContext("state.quotes=new Map(quotes.map(q=>[q.id,q]));state.selected=new Set(quotes.map(q=>q.id));state.policies={providers:{OpenRouter:{standard:{credit_purchase_rate:0.055},business:{credit_purchase_rate:0.08}}}};render()",h.ctx);
  const matrix=h.doc.getElementById('compareScroll').children[0];
  assert.equal(matrix.tagName,'TABLE');
  const [thead,tbody]=matrix.children;
  assert.equal(thead.children[0].children.length,7);
  assert.deepEqual(thead.children[0].children.map(c=>c.textContent),[
    '模型 / API 供應平台','收藏狀態','上下文限制','最大輸出 Token',
    '輸入 / 百萬 Token','輸出 / 百萬 Token','資料來源'
  ]);
  assert.equal(tbody.children.length,2);
  assert.equal(tbody.children[0].children.length,7);
  assert.equal(tbody.children[1].children.length,7);
  assert.equal(tbody.children[0].children[0].tagName,'TH');
  assert.equal(tbody.children[0].children[0].scope,'row');
  assert.equal(tbody.children[0].children[0].children[0].textContent,'openai/gpt-test');
  assert.equal(tbody.children[0].children[0].children[1].textContent,'OpenAI');
  assert.equal(tbody.children[0].children[2].children[0].textContent,'128K');
  assert.equal(tbody.children[1].children[2].children[0].textContent,'200K');
  assert.equal(tbody.children[0].children[3].children[0].textContent,'16K');
  assert.equal(tbody.children[0].children[4].children[0].children[0].textContent,'$1.000');
  const router=tbody.children[1].children[4].children[0];
  assert.equal(router.children[0].textContent,'!');
  assert.equal(router.children[1].textContent,'$2.110');
  assert.equal(tbody.children[1].children[5].children[0].children[1].textContent,'$8.440');
  assert.equal(tbody.children[1].children[6].children[0].href,'https://example.com/b');
  assert.equal(h.doc.getElementById('savedSelected').textContent,'2 筆');
  assert.equal(h.doc.getElementById('savedTotal').textContent,'2');
});
test('Missing catalog quotes remain saved but cannot be selected for comparison',()=>{
  const h=pageHarness();
  h.win.ApiFavorites.setStatus('openai::missing/model','using');
  vm.runInContext('render()',h.ctx);
  const list=h.doc.getElementById('savedItems').children[0];
  const card=list.children[0];
  assert.ok(card.children[0].children[1].children.some(c=>c.textContent==='目前已無報價'));
  assert.equal(card.children[1].children[1].children[0].disabled,true);
  assert.equal(h.doc.getElementById('compareScroll').children.length,0);
});
test('Both browse pages have direct mark buttons and a dedicated saved page',()=>{
  for(const [page,script,rows] of [
    ['index.html','app.js','priceRows'],['estimate.html','estimate.js','estimateRows']
  ]){
    const html=fs.readFileSync(path.join(root,'site',page),'utf8');
    const js=fs.readFileSync(path.join(root,'site',script),'utf8');
    assert.match(html,/href="\.\/favorites\.html"/);
    assert.match(html,/src="\.\/favorites-store\.js" defer/);
    assert.match(html,/收藏標記/);
    assert.match(js,/createControls\(q\.id\)/);
    assert.match(js,/\.favorite-actions/);
    assert.match(html,new RegExp('id="'+rows+'"'));
  }
  const html=fs.readFileSync(path.join(root,'site/favorites.html'),'utf8');
  for(const k of ['savedItems','compareScroll','favoritePlans','savedTotal'])
    assert.ok(html.includes('id="'+k+'"'),k);
});

test('Comparison layout is transposed on desktop and stays a horizontal-scroll table on mobile',()=>{
  const css=fs.readFileSync(path.join(root,'site/style.css'),'utf8');
  assert.match(css,/\.favorites-matrix-transposed/);
  assert.match(css,/\.favorites-matrix-transposed tbody \.favorite-model-name-cell\{/);
  assert.match(css,/position:sticky;left:0;z-index:2/);
  assert.match(css,/@media\(max-width:750px\)/);
  assert.match(css,/min-width:940px/);
  const js=fs.readFileSync(path.join(root,'site/favorites-page.js'),'utf8');
  assert.match(js,/const row=el\('tr','favorite-model-row'\)/);
  assert.match(js,/name\.scope='row'/);
});

test('More than four saved models can be selected and compared without a cap',()=>{
  const h=pageHarness();
  const quotes=Array.from({length:7},(_,i)=>({
    id:'provider-'+i+'::test/model-'+i,
    model_id:'test/model-'+i,
    provider:'Provider '+i, family:'GPT',
    input_usd_m:i+0.1, output_usd_m:i+0.2,
    context_window_tokens:128000,max_output_tokens:16000
  }));
  for(const q of quotes) h.win.ApiFavorites.setStatus(q.id,'considering');
  h.ctx.quotes=quotes;
  vm.runInContext('state.quotes=new Map(quotes.map(q=>[q.id,q]));state.selected=new Set(quotes.map(q=>q.id));render()',h.ctx);
  const matrix=h.doc.getElementById('compareScroll').children[0];
  assert.equal(matrix.children[0].children[0].children.length,7,'fixed number of metric columns');
  assert.equal(matrix.children[1].children.length,7,'seven model rows');
  assert.equal(h.doc.getElementById('savedSelected').textContent,'7 筆');
  assert.equal(h.doc.getElementById('compareSelectedText').textContent,'7 筆已勾選');
  const card=h.doc.getElementById('savedItems').children[0].children[6];
  assert.equal(card.children[1].children[1].children[0].disabled,false);
  assert.doesNotMatch(
    fs.readFileSync(path.join(root,'site/favorites-page.js'),'utf8'),
    /MAX_COMPARE|最多只能同時比較|slice\(0,MAX_COMPARE\)/
  );
});

test('Using status is displayed as 使用中 while stored value stays using',()=>{
  assert.equal(store.labels.using,'使用中');
  assert.equal(store.labels.considering,'考慮中');
  const mem=memoryStorage();
  assert.equal(store.setStatus('provider::model','using',mem),true);
  assert.equal(store.statusOf('provider::model',mem),'using');
  const html=fs.readFileSync(path.join(root,'site/favorites.html'),'utf8');
  const js=fs.readFileSync(path.join(root,'site/favorites-page.js'),'utf8');
  const index=fs.readFileSync(path.join(root,'site/index.html'),'utf8');
  assert.ok(html.includes('data-favorite-filter="using" aria-pressed="false">使用中</button>'));
  assert.ok(html.includes('標記「使用中」'));
  assert.ok(js.includes('★ 使用中'));
  assert.ok(index.includes('標記「使用中」'));
  assert.ok(!html.includes('「在用」'));
  assert.ok(!js.includes('「在用」'));
});

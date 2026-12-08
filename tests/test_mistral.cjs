'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const core = require('../site/estimate-core.js');
const fees = require('../site/fees.js');
const favorites = require('../site/favorites-store.js');

// Build consumer fixtures through the actual collector rather than inventing quote fields.
const upstream = {
  mistral: {models: {
    'codestral-2508': {cost: {input: 1, output: 3}},
    'codestral-latest': {cost: {input: 2, output: 4}}
  }},
  openrouter: {models: {
    'mistralai/codestral-2508': {cost: {input: 2, output: 4}}
  }},
  openai: {models: {'gpt-test': {cost: {input: 3, output: 5}}}}
};
const python = process.platform === 'win32' ? 'py' : 'python';
const args = process.platform === 'win32' ? ['-3'] : [];
args.push('-c',
  'import json,sys; from scripts import prices; print(json.dumps(prices.parse_catalog(json.load(sys.stdin), prices.iso_time())))');
const quotes = JSON.parse(execFileSync(python, args, {
  cwd: root, input: JSON.stringify(upstream), encoding: 'utf8'
}));
const inputs = {prompt: 1000, user: 1000, rag: 0, historyPer: 0, historyCount: 0, output: 1000};
const policies = {providers: {OpenRouter: {
  standard: {credit_purchase_rate: 0.055}, business: {credit_purchase_rate: 0.08}
}}};

function context(file) {
  const source = fs.readFileSync(path.join(root, 'site', file), 'utf8');
  const document = {querySelectorAll() {return []}, getElementById() {return null}};
  const box = vm.createContext({window: {CostCore: core, ApiFees: fees}, document, console});
  vm.runInContext(source.replace(/\ninit\(\);\s*$/, '\n'), box);
  box.quotes = quotes;
  box.policies = policies;
  box.inputs = inputs;
  vm.runInContext('state.quotes=quotes;state.policies=policies;state.feePolicies=policies', box);
  return box;
}

test('Both catalogs expose an accessible Mistral series filter', () => {
  for (const page of ['index.html', 'estimate.html']) {
    const html = fs.readFileSync(path.join(root, 'site', page), 'utf8');
    assert.match(html, /<button\b[^>]*data-family="Mistral"[^>]*aria-pressed="false"[^>]*>Mistral<\/button>/);
    for (const family of ['GPT', 'Gemini', 'Claude', 'DeepSeek', 'Grok'])
      assert.match(html, new RegExp('data-family="' + family + '"'));
  }
});

for (const [file, filtered] of [['app.js', 'filteredQuotes()'], ['estimate.js', 'visibleQuotes(inputs)']]) {
  test(file + ' filters Mistral independently by series, provider and exact model', () => {
    assert.equal(quotes.length, 4);
    const box = context(file);
    vm.runInContext("state.family='GPT'", box);
    assert.equal(vm.runInContext(filtered + '.length', box), 1);
    vm.runInContext("state.family='Mistral'", box);
    assert.equal(vm.runInContext(filtered + '.length', box), 3);
    vm.runInContext("state.provider='Mistral'", box);
    assert.equal(vm.runInContext(filtered + '.length', box), 2);
    vm.runInContext("state.provider='OpenRouter'", box);
    assert.equal(vm.runInContext(filtered + '[0].id', box), 'openrouter::mistral/codestral-2508');
    vm.runInContext("state.provider='all';state.search='codestral-2508'", box);
    assert.equal(vm.runInContext(filtered + '.length', box), 2);
    vm.runInContext("state.family='all';state.search=''", box);
    assert.equal(vm.runInContext(filtered + '.length', box), 4);
    const peers = quotes.filter(q => q.model_id === 'mistral/codestral-2508');
    assert.equal(peers.length, 2);
    assert.deepEqual(peers.map(q => q.provider).sort(), ['Mistral', 'OpenRouter']);
  });
}

test('Mistral estimates 1/10/50 calls and keeps platform fees and cache behavior', () => {
  const official = quotes.find(q => q.id === 'mistral::mistral/codestral-2508');
  const router = quotes.find(q => q.id === 'openrouter::mistral/codestral-2508');
  assert.ok(official);
  assert.ok(router);
  for (const plan of ['standard', 'business']) {
    for (const n of [1, 10, 50]) {
      const cost = core.estimateMany(official, inputs, {plan, cache: 'miss', policies}, n);
      assert.equal(cost.ok, true);
      assert.equal(cost.total, 0.005 * n);
      assert.equal(cost.platformFee, 0);
    }
    assert.equal(core.estimateOnce(router, inputs, {plan, cache: 'miss', policies}).rate,
      plan === 'standard' ? 0.055 : 0.08);
  }
  assert.equal(core.estimateOnce(official, inputs, {plan: 'standard', cache: 'hit', policies}).reason,
    'cache_unavailable');
});

test('Mistral and OpenRouter favorites remain separate after storage is reopened', () => {
  const data = new Map();
  const storage = {getItem: k => data.get(k) || null, setItem: (k, value) => data.set(k, value)};
  const official = quotes.find(q => q.id === 'mistral::mistral/codestral-2508');
  const router = quotes.find(q => q.id === 'openrouter::mistral/codestral-2508');
  assert.ok(official);
  assert.ok(router);
  assert.equal(favorites.setStatus(official.id, 'using', storage), true);
  assert.equal(favorites.setStatus(router.id, 'considering', storage), true);
  const reopened = favorites.read(storage);
  assert.equal(reopened[official.id], 'using');
  assert.equal(reopened[router.id], 'considering');
  assert.equal(favorites.toggle(official.id, 'using', storage), true);
  assert.equal(favorites.statusOf(official.id, storage), null);
  assert.equal(favorites.statusOf(router.id, storage), 'considering');
});

/* Browser-only bookmark storage, keyed by platform-specific quote ID. */
(function (root) {
  'use strict';
  const KEY = 'api-atlas-favorites-v1';
  const MAX_ITEMS = 500;
  const LABELS = Object.freeze({using:'使用中', considering:'考慮中'});
  const VALID = Object.keys(LABELS);

  function storageOrNull(explicit) {
    try {
      return explicit === undefined ? (root.localStorage || null) : explicit;
    } catch (_) { return null; }
  }
  function validId(id) {
    return typeof id === 'string' && id.length > 0 && id.length <= 500;
  }
  function sanitize(value) {
    const result = Object.create(null);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
    let count = 0;
    for (const [id, status] of Object.entries(value)) {
      if (!validId(id) || !VALID.includes(status)) continue;
      result[id] = status;
      if (++count >= MAX_ITEMS) break;
    }
    return result;
  }
  function read(explicit) {
    const storage = storageOrNull(explicit);
    if (!storage) return sanitize(null);
    try {
      return sanitize(JSON.parse(storage.getItem(KEY) || '{}'));
    } catch (_) { return sanitize(null); }
  }
  function statusOf(id, explicit) {
    return validId(id) ? (read(explicit)[id] || null) : null;
  }
  function setStatus(id, status, explicit) {
    if (!validId(id) || (status !== null && !VALID.includes(status))) return false;
    const storage = storageOrNull(explicit);
    if (!storage) return false;
    const entries = read(storage);
    if (status === null) delete entries[id];
    else {
      if (!entries[id] && Object.keys(entries).length >= MAX_ITEMS) return false;
      entries[id] = status;
    }
    try { storage.setItem(KEY, JSON.stringify(entries)); return true; }
    catch (_) { return false; }
  }
  function toggle(id, status, explicit) {
    if (!VALID.includes(status)) return false;
    const old = statusOf(id, explicit);
    return setStatus(id, old === status ? null : status, explicit);
  }
  function count(explicit) {
    const all = Object.values(read(explicit));
    return {all:all.length,using:all.filter(s=>s==='using').length,
      considering:all.filter(s=>s==='considering').length};
  }
  function refreshCount(doc) {
    doc = doc || root.document;
    if (!doc || !doc.querySelectorAll) return;
    const total = count().all;
    for (const node of doc.querySelectorAll('[data-favorites-count]')) {
      node.textContent = total.toLocaleString('zh-TW');
      node.setAttribute('aria-label',total+' 筆收藏');
    }
  }
  function createControls(id, onChange, doc) {
    doc = doc || root.document;
    const group = doc.createElement('div');
    group.className = 'favorite-actions';
    group.setAttribute('role','group');
    group.setAttribute('aria-label','收藏狀態');
    const buttons = [];
    for (const status of VALID) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'favorite-button';
      button.dataset.favorite = status;
      button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        if (!toggle(id,status)) {
          if (typeof root.alert === 'function')
            root.alert('無法儲存收藏。請確認瀏覽器允許此網站使用本機儲存空間。');
          return;
        }
        renderButtons();
        refreshCount(doc);
        if (typeof onChange === 'function') onChange(id,statusOf(id));
      });
      buttons.push(button);
      group.append(button);
    }
    function renderButtons() {
      const current = statusOf(id);
      for (const button of buttons) {
        const active = current === button.dataset.favorite;
        const label = LABELS[button.dataset.favorite];
        button.textContent = (active ? '★ ' : '☆ ') + label;
        button.classList.toggle('active',active);
        button.setAttribute('aria-pressed',String(active));
        button.setAttribute('aria-label',(active ? '取消' : '標記')+label);
        button.title = active ? '再次點擊可取消'+label+'收藏' : '加入'+label+'收藏';
      }
    }
    renderButtons();
    return group;
  }
  const api = Object.freeze({KEY,read,statusOf,setStatus,toggle,count,
    refreshCount,createControls,labels:LABELS});
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ApiFavorites = api;
})(typeof globalThis === 'object' ? globalThis : this);

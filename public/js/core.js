/* 共享状态、工具函数、弹窗与接口请求 */
import { isTree, materializeTree } from './tree.js';

export const state = {
  db: null,
  meta: null,
  pin: sessionStorage.getItem('fcm_pin') || '',
  actor: localStorage.getItem('fcm_actor') || '',
  route: { name: 'dashboard', params: {} },
  form: null,
  ui: {
    featureSearch: '',
    featureCategory: 'all',
    featureStatus: 'all',
    productTab: 'all',
    productSearch: '',
    featureCollapsed: null,
  },
};

const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
  layers: '<path d="M12 3 3 8l9 5 9-5-9-5Z"/><path d="m3 13 9 5 9-5"/><path d="m3 18 9 5 9-5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
  tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0l-7.2-7.2A2 2 0 0 1 3 12V4a1 1 0 0 1 1-1h8a2 2 0 0 1 1.4.6l7.2 7.2a2 2 0 0 1 0 2.6Z"/><circle cx="7.5" cy="7.5" r="1.4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M10 11v6M14 11v6"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  alert: '<path d="M10.3 3.6 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.6a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.5-2"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  arrowLeft: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  arrowRight: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M9 13h6M9 17h6"/>',
  fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9"/><path d="M16 3.1a4 4 0 0 1 0 7.8"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
  compare: '<path d="M12 3v18"/><path d="M5 8H3l4-5 4 5H9v8H5Z"/><path d="M19 16h2l-4 5-4-5h2V8h4Z"/>',
  printer: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  box: '<path d="M21 8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  tree: '<rect x="9" y="2.5" width="6" height="5" rx="1.2"/><rect x="3" y="17" width="6" height="5" rx="1.2"/><rect x="15" y="17" width="6" height="5" rx="1.2"/><path d="M12 7.5V11"/><path d="M6 17v-2.5A2.5 2.5 0 0 1 8.5 12h7a2.5 2.5 0 0 1 2.5 2.5V17"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4"/>',
};

const SVG_ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

export function icon(name, className = '') {
  return `<svg class="${className}" ${SVG_ATTRS}>${ICONS[name] || ''}</svg>`;
}

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

const pad = (n) => String(n).padStart(2, '0');

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function relTime(iso) {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return '—';
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return fmtDate(iso);
}

export const STATUS_LABEL = { draft: '草稿', submitted: '已提交', confirmed: '已确认', archived: '已归档' };
export const FEATURE_STATUS_LABEL = { active: '启用', planned: '规划中', deprecated: '已废弃' };
export const TYPE_LABEL = { bool: '布尔', int: '整数', string: '文本' };

export function statusBadge(status) {
  return `<span class="badge ${status}"><span class="b-dot"></span>${STATUS_LABEL[status] || status}</span>`;
}

export function featureStatusBadge(status) {
  return `<span class="badge ${status}">${FEATURE_STATUS_LABEL[status] || status}</span>`;
}

export function priBadge(priority) {
  const key = String(priority || 'P2').toLowerCase();
  return `<span class="pri pri-${key}">${esc(priority || 'P2')}</span>`;
}

export function typeBadge(feature) {
  if (isChannelCount(feature)) return '<span class="type-badge count">数量组</span>';
  const type = featureType(feature);
  return `<span class="type-badge ${type}">${TYPE_LABEL[type]}</span>`;
}

export function productCounts() {
  const products = state.db?.products || [];
  return {
    total: products.length,
    draft: products.filter((p) => p.status === 'draft').length,
    submitted: products.filter((p) => p.status === 'submitted').length,
    confirmed: products.filter((p) => p.status === 'confirmed').length,
  };
}

export async function copyText(text, label = '已复制到剪贴板') {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    toast(label);
  } catch {
    toast('复制失败，请手动复制', 'warn');
  }
}

/* ---------------- API ---------------- */
export async function api(path, { method = 'GET', body, raw } = {}) {
  const headers = {};
  if (state.pin) headers['x-admin-pin'] = state.pin;
  if (state.actor && method !== 'GET') headers['x-audit-actor'] = encodeURIComponent(state.actor);
  let payload;
  if (raw) {
    payload = raw;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(path, { method, headers, body: payload });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) {
    const error = new Error((data && data.error) || `请求失败（HTTP ${res.status}）`);
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

export async function loadState() {
  const data = await api('/api/state');
  state.db = data.db;
  state.meta = data.meta;
  const org = state.db.settings.orgName || '产品';
  document.title = `${org} · FeatTree`;
  return data;
}

/* ---------------- 刷新 ---------------- */
let refreshHandler = null;
export function setRefreshHandler(fn) {
  refreshHandler = fn;
}
export function requestRefresh() {
  refreshHandler?.();
}

/* ---------------- Toast ---------------- */
export function toast(message, type = 'ok') {
  const root = document.getElementById('toasts');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const iconName = type === 'error' ? 'alert' : type === 'warn' ? 'alert' : 'check';
  el.innerHTML = `<span class="ic">${icon(iconName)}</span><span class="msg"></span>`;
  el.querySelector('.msg').textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .2s, transform .2s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    setTimeout(() => el.remove(), 220);
  }, type === 'error' ? 5200 : 3400);
}

/* ---------------- 弹窗 ---------------- */
const modalRoot = () => document.getElementById('modal-root');

export function openModal({ title, sub = '', body = '', footer = '', width = '', onMount, onClose, closeOnBackdrop = true }) {
  const root = modalRoot();
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <div class="modal ${width}" role="dialog" aria-modal="true">
      <div class="modal-head">
        <div>
          <h3>${title}</h3>
          ${sub ? `<div class="sub">${sub}</div>` : ''}
        </div>
        <button class="icon-btn close" data-close type="button" aria-label="关闭">${icon('x')}</button>
      </div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>`;
  root.appendChild(wrap);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    wrap.remove();
    onClose?.();
  };
  const onKey = (event) => {
    if (event.key === 'Escape' && root.lastElementChild === wrap) close();
  };
  document.addEventListener('keydown', onKey, true);
  wrap.querySelector('[data-close]').addEventListener('click', close);
  if (closeOnBackdrop) {
    wrap.addEventListener('mousedown', (event) => {
      if (event.target === wrap) close();
    });
  }
  onMount?.(wrap.querySelector('.modal'), close);
  return { el: wrap.querySelector('.modal'), backdrop: wrap, close };
}

export function confirmDialog({ title = '确认操作', message = '', confirmText = '确定', danger = false, signal }) {
  return new Promise((resolve) => {
    let done = false;
    let dismiss;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    openModal({
      title: esc(title),
      width: 'narrow',
      body: `<div class="confirm-body">${message}</div>`,
      footer: `
        <div class="spacer"></div>
        <button class="btn" data-cancel type="button">取消</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-ok type="button">${esc(confirmText)}</button>`,
      onMount(el, close) {
        dismiss = close;
        signal?.addEventListener('abort', dismiss, { once: true });
        el.querySelector('[data-cancel]').onclick = () => {
          finish(false);
          close();
        };
        el.querySelector('[data-ok]').onclick = () => {
          finish(true);
          close();
        };
        setTimeout(() => el.querySelector('[data-ok]')?.focus(), 30);
      },
      onClose() {
        signal?.removeEventListener('abort', dismiss);
        finish(false);
      },
    });
  });
}

export function promptDialog({ title = '请输入', label = '', description = '', type = 'text', value = '', placeholder = '', confirmText = '确定' }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      resolve(result);
    };
    openModal({
      title: esc(title),
      width: 'narrow',
      body: `
        ${description ? `<p class="muted small" style="margin-bottom:12px">${description}</p>` : ''}
        <div class="field">
          ${label ? `<label>${esc(label)}</label>` : ''}
          <input class="input" data-input type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" />
        </div>`,
      footer: `
        <div class="spacer"></div>
        <button class="btn" data-cancel type="button">取消</button>
        <button class="btn primary" data-ok type="button">${esc(confirmText)}</button>`,
      onMount(el, close) {
        const input = el.querySelector('[data-input]');
        el.querySelector('[data-cancel]').onclick = () => {
          finish(null);
          close();
        };
        el.querySelector('[data-ok]').onclick = () => {
          finish(input.value.trim() || null);
          close();
        };
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            finish(input.value.trim() || null);
            close();
          }
        });
        setTimeout(() => input.focus(), 30);
      },
      onClose: () => finish(null),
    });
  });
}

/* ---------------- 工程师模式 ---------------- */
export async function ensureAdmin() {
  if (!state.meta?.pinRequired) return true;
  if (state.pin) return true;
  const pin = await promptDialog({
    title: '进入工程师模式',
    label: '工程师口令',
    description: '功能库维护、版本发布、导入等操作需要工程师口令。产品经理填写配置单不需要口令。',
    type: 'password',
    confirmText: '解锁',
  });
  if (!pin) return false;
  try {
    await api('/api/admin/verify', { method: 'POST', body: { pin } });
    state.pin = pin;
    sessionStorage.setItem('fcm_pin', pin);
    toast('已进入工程师模式');
    requestRefresh();
    return true;
  } catch {
    toast('口令错误', 'error');
    return false;
  }
}

export function lockAdmin() {
  state.pin = '';
  sessionStorage.removeItem('fcm_pin');
  toast('已退出工程师模式');
  requestRefresh();
}

/* ---------------- 下载 ---------------- */
export function download(url) {
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function downloadWithAuth(url, filename) {
  const headers = {};
  if (state.pin) headers['x-admin-pin'] = state.pin;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `下载失败（HTTP ${res.status}）`);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function resolveLibraryFor(product) {
  if (!state.db) return null;
  const version = state.db.libraryVersions.find((item) => item.id === product.baseVersionId);
  if (version) {
    return {
      version: { id: version.id, version: version.version, note: version.note, createdAt: version.createdAt },
      categories: sortCats(version.snapshot.categories || []),
      features: sortFeats(version.snapshot.features || [], version.snapshot.categories || []),
    };
  }
  return {
    version: { id: null, version: '工作副本', note: '尚未发布的功能库', createdAt: null },
    categories: sortCats(state.db.categories),
    features: sortFeats(state.db.features, state.db.categories),
  };
}

export function resolveVersion(versionId) {
  const version = state.db.libraryVersions.find((item) => item.id === versionId);
  if (!version) return null;
  return {
    version: { id: version.id, version: version.version, note: version.note, createdAt: version.createdAt },
    categories: sortCats(version.snapshot.categories || []),
    features: sortFeats(version.snapshot.features || [], version.snapshot.categories || []),
  };
}

export function sortCats(categories) {
  return [...categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name), 'zh-CN'));
}

const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };
export function sortFeats(features, categories) {
  const order = new Map(sortCats(categories).map((c, i) => [c.id, i]));
  return [...features].sort((a, b) => {
    const ca = order.get(a.categoryId) ?? 999;
    const cb = order.get(b.categoryId) ?? 999;
    if (ca !== cb) return ca - cb;
    if (featureType(a) !== 'bool' && featureType(b) !== 'bool') {
      return String(a.id).localeCompare(String(b.id), 'en', { numeric: true });
    }
    const pa = PRIORITY_RANK[a.priority] ?? 9;
    const pb = PRIORITY_RANK[b.priority] ?? 9;
    if (pa !== pb) return pa - pb;
    return String(a.id).localeCompare(String(b.id), 'en', { numeric: true });
  });
}

export function featureType(feature) {
  return ['int', 'string'].includes(feature?.type) ? feature.type : 'bool';
}

export function isParam(feature) {
  return featureType(feature) !== 'bool';
}

export function defaultValueOf(feature) {
  if (featureType(feature) === 'bool') return Boolean(feature.defaultIncluded);
  if (featureType(feature) === 'int') {
    const value = Number(feature.defaultValue);
    return Number.isFinite(value) ? value : 0;
  }
  return feature.defaultValue == null ? '' : String(feature.defaultValue);
}

export function paramValue(feature, selections) {
  const entry = selections?.[feature.id];
  if (entry && entry.value !== undefined && entry.value !== null) return entry.value;
  return defaultValueOf(feature);
}

export function requiresSatisfied(feature, boolIdSet) {
  return (feature.requires || []).every((id) => boolIdSet.has(id));
}

export function isChannelCount(feature) {
  return featureType(feature) === 'int' && feature.channelCount === true;
}

export function isChannelField(feature) {
  return Boolean(feature?.repeatOf);
}

export function channelCountOf(feature, selections) {
  if (!isChannelCount(feature)) return 0;
  const raw = selections?.[feature.id]?.value;
  const value = raw === undefined || raw === null || raw === '' ? Number(feature.defaultValue) : Number(raw);
  const max = Number(feature.channelMax) || 8;
  if (!Number.isFinite(value)) return Math.min(1, max);
  return Math.max(0, Math.min(Math.floor(value), max));
}

export function missingRequires(feature, boolIdSet) {
  return (feature.requires || []).filter((id) => !boolIdSet.has(id));
}

/** 配置单的布尔功能数、生效参数数与实例总数。 */
export function productSelectionStats(product) {
  const library = resolveLibraryFor(product);
  if (!library) return { bool: 0, boolTotal: 0, paramsActive: 0, paramTotal: 0, paramsInactive: 0, totalInstances: 0 };
  const byId = new Map(library.features.map((feature) => [feature.id, feature]));
  if (isTree(library.features)) {
    let materialized;
    try {
      materialized = materializeTree(library.features, product.selections || {});
    } catch {
      materialized = product.selections || {};
    }
    let bool = 0;
    let boolTotal = 0;
    let paramsActive = 0;
    let paramTotal = 0;
    const entries = Object.entries(materialized);
    for (const [key, entry] of entries) {
      const feature = byId.get(key.split('@')[0]);
      if (!feature) continue;
      if (featureType(feature) === 'bool') {
        boolTotal += 1;
        if (entry?.enabled === true) bool += 1;
      } else {
        paramTotal += 1;
        if (!isChannelCount(feature) || Number(entry?.value) > 0) paramsActive += 1;
      }
    }
    return {
      bool,
      boolTotal,
      paramsActive,
      paramTotal,
      paramsInactive: Math.max(0, paramTotal - paramsActive),
      totalInstances: entries.length,
    };
  }
  const boolSet = new Set();
  for (const [id, entry] of Object.entries(product.selections || {})) {
    const feature = byId.get(id);
    if (feature && featureType(feature) === 'bool' && entry?.enabled === true) boolSet.add(id);
  }
  let paramsActive = 0;
  let paramTotal = 0;
  for (const feature of library.features) {
    if (!isParam(feature)) continue;
    paramTotal += 1;
    let active = requiresSatisfied(feature, boolSet);
    if (active && isChannelField(feature)) {
      const countFeature = byId.get(feature.repeatOf);
      active = countFeature ? channelCountOf(countFeature, product.selections) > 0 : false;
    }
    if (active) paramsActive += 1;
  }
  return {
    bool: boolSet.size,
    boolTotal: library.features.filter((feature) => featureType(feature) === 'bool').length,
    paramsActive,
    paramTotal,
    paramsInactive: paramTotal - paramsActive,
    totalInstances: boolSet.size + paramsActive,
  };
}

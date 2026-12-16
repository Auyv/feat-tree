import { state, loadState, icon, esc, setRefreshHandler, ensureAdmin, lockAdmin, toast, copyText, productCounts, openModal } from './js/core.js';
import { renderDashboard } from './js/views-dashboard.js';
import { renderFeatures } from './js/views-features.js';
import { renderProducts } from './js/views-products.js';
import { renderProduct } from './js/views-product.js';
import { renderVersions } from './js/views-versions.js';
import { renderVersionDiff } from './js/views-version-diff.js';
import { renderProductDiff } from './js/views-product-diff.js';
import { renderSettings } from './js/views-settings.js';
import { renderAudit } from './js/views-audit.js';

const PAGE_TITLES = {
  dashboard: '概览',
  features: '功能库',
  products: '配置单',
  product: '配置单详情',
  versions: '版本管理',
  audit: '操作审计',
  settings: '设置',
  'product-diff': '功能差异报告',
  'version-diff': '功能库版本对比',
};

const NAV = [
  { key: 'dashboard', label: '概览', icon: 'dashboard', href: '#/' },
  { key: 'features', label: '功能库', icon: 'layers', href: '#/features', count: () => state.db?.features.length },
  { key: 'products', label: '配置单', icon: 'sliders', href: '#/products', count: () => productCounts().total },
  { key: 'versions', label: '版本管理', icon: 'tag', href: '#/versions', count: () => state.db?.libraryVersions.length },
  { key: 'audit', label: '操作审计', icon: 'clock', href: '#/audit' },
  { key: 'settings', label: '系统设置', icon: 'settings', href: '#/settings' },
];

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart, queryString = ''] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  const query = Object.fromEntries(new URLSearchParams(queryString));
  if (!segments.length) return { name: 'dashboard', query };
  if (segments[0] === 'features') return { name: 'features', query };
  if (segments[0] === 'products') return { name: 'products', query };
  if (segments[0] === 'versions') return { name: 'versions', query };
  if (segments[0] === 'audit') return { name: 'audit', query };
  if (segments[0] === 'settings') return { name: 'settings', query };
  if (segments[0] === 'product' && segments[1]) {
    if (segments[2] === 'diff') return { name: 'product-diff', id: segments[1], query };
    return { name: 'product', id: segments[1], query };
  }
  if (segments[0] === 'version-diff') return { name: 'version-diff', query };
  return { name: 'dashboard', query, unknown: true };
}

function navKey(routeName) {
  if (routeName === 'product' || routeName === 'product-diff') return 'products';
  if (routeName === 'version-diff') return 'versions';
  return routeName;
}

function sidebar(route) {
  const active = navKey(route.name);
  const items = NAV.map((item) => {
    const count = item.count ? item.count() : null;
    const badge = count == null ? '' : `<span class="count">${count}</span>`;
    return `<a href="${item.href}" class="${item.key === active ? 'active' : ''}">
      ${icon(item.icon)}<span>${item.label}</span>${badge}
    </a>`;
  }).join('');
  const lan = state.meta?.lanUrls?.[0] || '';
  return `
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-logo">${icon('tree')}</div>
        <div class="brand-text">
          <div class="brand-title">FeatTree</div>
          <div class="brand-sub">${esc(state.db.settings.orgName || '嵌入式配置中心')}</div>
        </div>
      </div>
      <nav class="nav">
        <div class="nav-label">配置中心</div>
        ${items}
      </nav>
      <div class="sidebar-foot">
        ${
          lan
            ? `<button type="button" class="lan-card" data-act="copy-lan" data-url="${esc(lan)}" title="点击复制局域网协同地址">
                <div class="lan-head"><span>局域网共享地址</span>${icon('copy')}</div>
                <div class="lan">${esc(lan.replace(/^http:\/\//, ''))}</div>
              </button>`
            : '<div class="lan">仅本机监听</div>'
        }
        <div class="ver-meta">v${esc(state.meta?.appVersion || '1.0.0')} · Schema v${esc(state.db?.schemaVersion || 1)}</div>
      </div>
    </aside>`;
}

function topbar(route) {
  const title = PAGE_TITLES[route.name] || '概览';
  const locked = state.meta?.pinRequired && !state.pin;
  const adminPill = state.meta?.pinRequired
    ? `<button class="pill ${locked ? 'pill-locked' : 'pill-unlocked'}" data-act="${locked ? 'unlock-admin' : 'lock-admin'}" title="${locked ? '点击输入工程师口令' : '点击退出工程师模式'}">
        ${icon(locked ? 'lock' : 'unlock')} ${locked ? '只读模式' : '工程师模式'}
      </button>`
    : `<span class="pill" title="未启用口令保护，可在系统设置中开启"><span class="dot"></span>开发模式</span>`;
  return `
    <header class="topbar">
      <div class="crumb">
        <span>${esc(state.db.settings.orgName || '配置中心')}</span>
        <span class="crumb-sep">/</span>
        <strong>${title}</strong>
      </div>
      <div class="topbar-right">
        <button class="pill actor-pill" data-act="edit-actor" title="设置操作署名" aria-label="设置操作署名">
          ${icon('edit')}<span>${esc(state.actor || '操作署名')}</span>
        </button>
        ${adminPill}
      </div>
    </header>`;
}

function editActor() {
  openModal({
    title: '操作署名',
    width: 'narrow',
    body: `<form id="actor-form"><div class="field"><label>姓名或昵称（可选）</label>
      <input class="input" name="actor" value="${esc(state.actor)}" maxlength="40" placeholder="例如：张工 / 产品李敏" />
      <span class="hint">署名保存在当前浏览器中，供审计记录追溯使用。</span>
    </div></form>`,
    footer: '<div class="spacer"></div><button class="btn" data-cancel type="button">取消</button><button class="btn primary" form="actor-form">保存</button>',
    onMount(el, close) {
      el.querySelector('[data-cancel]').onclick = close;
      const form = el.querySelector('form');
      form.elements.actor.focus();
      form.onsubmit = (event) => {
        event.preventDefault();
        state.actor = form.elements.actor.value.trim();
        localStorage.setItem('fcm_actor', state.actor);
        const pill = document.querySelector('.actor-pill span');
        if (pill) pill.textContent = state.actor || '操作署名';
        close();
        toast(state.actor ? '已保存操作署名' : '已清空操作署名');
      };
    },
  });
}

window.addEventListener('storage', (event) => {
  if (event.key !== 'fcm_actor' && event.key !== null) return;
  state.actor = event.newValue || '';
  const label = document.querySelector('.actor-pill span');
  if (label) label.textContent = state.actor || '操作署名';
});

function shell(view, route) {
  return `<div class="app">
    ${sidebar(route)}
    <div class="main">
      ${topbar(route)}
      <main class="content" id="view">${view.html}</main>
    </div>
  </div>`;
}

function errorView(error) {
  return {
    html: `<div class="card lock-card">
      <div class="ic">${icon('alert')}</div>
      <h2>页面加载失败</h2>
      <p>${esc(error.message || '未知错误')}</p>
      <button class="btn primary" onclick="location.reload()">重新加载</button>
    </div>`,
  };
}

async function render() {
  state.route = parseRoute();
  const route = state.route;
  if (!state.db) {
    try {
      await loadState();
    } catch (error) {
      document.getElementById('app').innerHTML = errorView(error).html;
      return;
    }
  }
  let view;
  try {
    switch (route.name) {
      case 'features':
        view = renderFeatures();
        break;
      case 'products':
        view = renderProducts(route);
        break;
      case 'product':
        view = renderProduct(route);
        break;
      case 'versions':
        view = renderVersions();
        break;
      case 'audit':
        view = renderAudit();
        break;
      case 'version-diff':
        view = renderVersionDiff(route);
        break;
      case 'product-diff':
        view = renderProductDiff(route);
        break;
      case 'settings':
        view = renderSettings();
        break;
      default:
        view = renderDashboard();
    }
  } catch (error) {
    console.error(error);
    view = errorView(error);
  }
  document.getElementById('app').innerHTML = shell(view, route);
  try {
    view.mount?.(document.getElementById('view'));
  } catch (error) {
    console.error(error);
    toast(error.message || '页面初始化失败', 'error');
  }
}

async function refresh() {
  try {
    await loadState();
  } catch (error) {
    toast(`刷新数据失败：${error.message}`, 'error');
  }
  await render();
}

setRefreshHandler(refresh);

document.addEventListener('click', async (event) => {
  for (const menu of document.querySelectorAll('details.menu[open]')) {
    if (!menu.contains(event.target)) menu.removeAttribute('open');
  }
  const target = event.target.closest('[data-act]');
  if (!target) return;
  const act = target.dataset.act;
  if (act === 'edit-actor') {
    editActor();
  } else if (act === 'copy-lan') {
    copyText(target.dataset.url, '已复制局域网访问地址');
  } else if (act === 'unlock-admin') {
    event.preventDefault();
    ensureAdmin();
  } else if (act === 'lock-admin') {
    event.preventDefault();
    lockAdmin();
  } else if (act === 'refresh') {
    event.preventDefault();
    refresh();
  }
});

window.addEventListener('hashchange', () => {
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
});

(async () => {
  try {
    await loadState();
  } catch (error) {
    document.getElementById('app').innerHTML = errorView(error).html;
    return;
  }
  if (!location.hash) history.replaceState(null, '', '#/');
  render();
})();

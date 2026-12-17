import { analyzeTreeSelection, treeRuntime } from '../public/js/tree.js';

// These functions are also embedded in the standalone HTML. Keep their dependencies explicit.
function escapeText(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function renderTree(pack, values, runtime, esc) {
  const { instanceKey, resolveTreeMacros } = runtime;
  const macros = resolveTreeMacros(pack.features);
  const children = new Map();
  for (const f of pack.features) {
    const parent = f.parentId || '';
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(f);
  }
  const attr = (name, value) => value == null ? '' : ` ${name}="${esc(value)}"`;
  const toggle = label => `<button type="button" class="toggle" data-role="toggle" aria-expanded="true">${esc(label)}</button>`;
  function node(f, path, isGroup = false) {
    const key = instanceKey(f.id, path);
    const entry = values[key];
    if (!entry) return '';
    const count = f.channelCount === true;
    const label = f.name || f.id;
    const numeric = f.type === 'int';
    const boolean = f.type === 'bool';
    const items = children.get(f.id) || [];
    const boolBranch = boolean && items.length > 0;
    const branch = count || boolBranch;
    const branchSize = count ? entry.value : boolBranch && entry.enabled ? 1 : 0;
    const input = boolean ? `type="checkbox"${entry.enabled ? ' checked' : ''}` : numeric
      ? `type="number" step="1"${attr('min', count ? 0 : f.min)}${attr('max', count ? f.channelMax || 32 : f.max)} required value="${esc(entry.value)}"`
      : `type="text" value="${esc(entry.value)}"${attr('maxlength', f.maxLength)}${attr('placeholder', f.placeholder)}`;
    const unit = boolean ? '0/1' : f.unit || (count ? `0–${f.channelMax || 32}` : '');
    const row = `<div class="row">
      <div class="title">${branch ? toggle(label) : `<label for="v-${esc(key)}">${esc(label)}</label>`}
        <small>${esc(key)}${f.summary ? ` · ${esc(f.summary)}` : ''}</small></div>
      <div class="value"><input id="v-${esc(key)}" data-value-id="${esc(key)}"${count ? ' data-count' : ''}${boolBranch ? ' data-bool-branch' : ''} aria-label="${esc(label)} ${esc(key)}" ${input}><span>${esc(unit)}</span></div>
      <input data-note-id="${esc(key)}" aria-label="${esc(label)} ${esc(key)} 备注" placeholder="备注（可选）" maxlength="500" value="${esc(entry.note)}">
    </div>`;
    const search = [key, f.name, f.code, macros.get(f.id), f.summary, f.description, f.channelLabel].join(' ');
    let body = '';
    if (branch) {
      if (branchSize === 0) body = `<p class="empty">${boolean ? '功能已关闭' : '数量为 0'}，子项已停用</p>`;
      else if (!items.length) body = '<p class="empty">暂无子项</p>';
      else for (let i = 1; i <= branchSize; i++) {
        const childPath = [...path, i];
        const content = items.map(child => node(child, childPath)).join('');
        const instance = boolean ? '启用配置' : f.channelLabel && f.channelLabel !== '项' ? `${f.channelLabel}${i}` : `第 ${i} 项`;
        body += `<section class="instance" data-branch="${esc(key)}:${i}" data-search="${esc(instance)}">
          <div class="instance-title">${toggle(instance)}</div><div class="body">${content}</div></section>`;
      }
    }
    return `<section class="node${isGroup ? ' feature-group' : ''}${branch ? ' counter' : ''}" data-key="${esc(key)}" data-search="${esc(search)}"${branch ? attr('data-branch', key) : ''}>${row}${branch ? `<div class="body">${body}</div>` : ''}</section>`;
  }
  const roots = children.get('') || [];
  const known = new Set(pack.categories.map(c => c.id));
  return [...pack.categories, { id: null, name: '未分类' }].map(c => {
    const items = roots.filter(f => c.id === null ? !known.has(f.categoryId) : f.categoryId === c.id);
    if (!items.length) return '';
    if (items.length === 1 && items[0].channelCount && (items[0].name === c.name || c.id === null)) return node(items[0], [], true);
    return `<section class="feature-group" data-branch="cat:${esc(c.id)}" data-search="${esc(c.name)}">
      <div class="instance-title">${toggle(c.name)}</div><div class="body">${items.map(f => node(f, [])).join('')}</div></section>`;
  }).join('');
}

function offlineEditor(pack, runtime, render, esc) {
  const { instanceKey, materializeTree } = runtime;
  const get = id => document.getElementById(id);
  const root = get('groups');
  const search = get('search');
  const fields = new Map(pack.features.map(f => [f.id, f]));
  const macros = runtime.resolveTreeMacros(pack.features);
  const macroForInstance = (key) => {
    const [id, suffix] = key.split('@');
    const path = suffix ? suffix.split('.').map(Number) : [];
    return runtime.macroWithInstancePath(pack.features, macros, id, path);
  };
  // Retain temporarily hidden input only in memory. The export is always materialized afresh.
  const draft = { ...pack.selections };
  const folded = new Set(Array.from(root.querySelectorAll('.feature-group')).slice(1).map(g => g.dataset.branch));
  const filteredFolds = new Set();
  const compact = s => String(s).toLowerCase().replace(/[\s_\-/]+/g, '');
  const folds = () => compact(search.value) ? filteredFolds : folded;
  const status = (message, error = false) => {
    get('status').textContent = message;
    get('status').classList.toggle('error', error);
  };
  function fold(section, closed) {
    section.classList.toggle('collapsed', closed);
    section.querySelector('button[data-role="toggle"]').setAttribute('aria-expanded', String(!closed));
  }
  function filter() {
    const query = compact(search.value);
    const closed = folds();
    function visit(section, showAll) {
      const hit = showAll || compact(section.dataset.search).includes(query);
      let visible = hit;
      if (section.hasAttribute('data-branch')) {
        fold(section, closed.has(section.dataset.branch));
        for (const child of section.lastElementChild.children) {
          if (child.hasAttribute('data-search') && visit(child, hit)) visible = true;
        }
      }
      section.hidden = !visible;
      return visible;
    }
    let any = false;
    for (const group of root.children) if (visit(group, !query)) any = true;
    get('no-results').hidden = any;
  }
  function redraw(values) {
    root.innerHTML = render(pack, values, runtime, esc);
    get('total').textContent = `${Object.keys(values).length} 个配置项`;
    filter();
  }
  search.addEventListener('input', () => { filteredFolds.clear(); filter(); });
  root.addEventListener('click', event => {
    const toggle = event.target.closest('[data-role="toggle"]');
    if (!toggle) return;
    const section = toggle.closest('[data-branch]');
    const key = section.dataset.branch;
    if (!folds().delete(key)) folds().add(key);
    fold(section, folds().has(key));
  });
  for (const id of ['expand-all', 'collapse-all']) get(id).addEventListener('click', () => {
    const closed = folds();
    closed.clear();
    if (id === 'collapse-all') for (const group of root.querySelectorAll('.feature-group')) closed.add(group.dataset.branch);
    filter();
  });
  let dirty = false;
  function update(event) {
    const input = event.target;
    const key = input.dataset.valueId || input.dataset.noteId;
    if (!key) return;
    const counter = input.hasAttribute('data-count');
    const structural = counter || input.hasAttribute('data-bool-branch');
    if (structural && event.type !== 'change') return;
    const old = draft[key];
    const next = { ...old };
    if (input.dataset.noteId) next.note = input.value;
    else if (input.type === 'checkbox') next.enabled = input.checked;
    else if (input.type === 'number') next.value = input.valueAsNumber;
    else next.value = input.value;
    if (structural) {
      try {
        if (counter && !input.validity.valid) throw new Error(`数量必须是 0 到 ${input.max} 之间的整数`);
        const values = materializeTree(pack.features, { ...draft, [key]: next });
        Object.assign(draft, values);
        redraw(values);
      } catch (error) {
        if (input.type === 'checkbox') input.checked = old.enabled === true;
        else input.value = old.value;
        status(error.message, true);
        return;
      }
    } else draft[key] = next;
    dirty = true;
    status('有未导出的修改');
  }
  root.addEventListener('input', update);
  root.addEventListener('change', update);
  window.addEventListener('beforeunload', event => {
    if (dirty) { event.preventDefault(); event.returnValue = ''; }
  });
  get('btn-export').addEventListener('click', () => {
    let content;
    try {
      const invalid = root.querySelector('input:invalid');
      if (invalid) {
        search.value = '';
        folded.clear();
        filter();
        invalid.reportValidity();
        throw new Error('请先修正标记的输入值');
      }
      const values = materializeTree(pack.features, draft);
      const selected = Object.entries(values).map(([id, entry]) => {
        const field = fields.get(id.split('@')[0]);
        const value = field.type === 'bool' ? { enabled: entry.enabled, value: entry.enabled ? 1 : 0 } : { value: entry.value };
        return { id, code: macroForInstance(id), ...value, note: entry.note || '' };
      });
      content = JSON.stringify({ format: 'feature-config-answer/v1', productId: pack.product.id || '', productName: pack.product.name,
        baseVersionId: pack.version.id || '', filledAt: new Date().toISOString(), selected }, null, 2);
    } catch (error) { status(error.message, true); return; }
    try {
      const link = document.createElement('a');
      const url = URL.createObjectURL(new Blob([content], { type: 'application/json;charset=utf-8' }));
      link.href = url;
      link.download = `配置单_${pack.product.name.replace(/[\\/:*?"<>|]/g, '_')}_${Date.now()}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      dirty = false;
      status('已生成 JSON，请将文件回传研发');
    } catch {
      get('fallback').hidden = false;
      get('fallback').value = content;
      get('fallback').select();
      status('请复制所选内容并保存为 JSON 文件', true);
    }
  });
  get('btn-print').addEventListener('click', () => window.print());
  window.addEventListener('beforeprint', () => {
    for (const input of root.querySelectorAll('input')) {
      const value = document.createElement('span');
      value.className = 'printed';
      value.textContent = input.type === 'checkbox' ? (input.checked ? '1（启用）' : '0（关闭）') : input.value || '—';
      input.after(value);
    }
  });
  window.addEventListener('afterprint', () => root.querySelectorAll('.printed').forEach(el => el.remove()));
  filter();
}


const TREE_PAGE_CSS = `
*{box-sizing:border-box}body{margin:0;background:#f5f6fa;color:#111827;font:13px/1.55 "Microsoft YaHei","PingFang SC",system-ui,sans-serif}button,input{font:inherit}.wrap{max-width:1080px;margin:auto;padding:20px 14px 110px}.hero,.node,.feature-group{background:#fff;border:1px solid #e5e7eb;border-radius:10px;box-shadow:0 1px 2px rgba(16,24,40,.06)}.hero{padding:18px 20px}.hero h1{margin:4px 0 8px;font-size:24px}.muted{color:#6b7280}.hero .meta{display:flex;flex-wrap:wrap;gap:8px 22px;color:#4b5563}.notice{margin-top:12px;padding:9px 12px;border:1px dashed #cbd5e1;border-radius:8px;background:#f8fafc}.toolbar{position:sticky;top:8px;z-index:5;display:flex;gap:8px;align-items:center;margin:14px 0;padding:9px;border:1px solid #e5e7eb;border-radius:10px;background:rgba(255,255,255,.96)}.toolbar input{flex:1;min-width:180px;padding:8px 10px;border:1px solid #d1d5db;border-radius:7px}.btn,button{border:1px solid #d1d5db;border-radius:7px;background:#fff;padding:7px 12px;cursor:pointer}.btn.primary{background:#2563eb;border-color:#2563eb;color:#fff;font-weight:600}.feature-group{margin-top:14px;overflow:hidden}.node{margin:10px;border-color:#e8edf4}.node>.body,.instance>.body,.feature-group>.body{padding:0 8px 8px}.instance{margin:8px 0 8px 18px;border-left:3px solid #bfdbfe}.instance .instance-title,.feature-group>.instance-title{border-bottom:1px solid #eef2f7;background:#f8fafc}.toggle{width:100%;padding:9px 10px;border:0;background:transparent;text-align:left;font-weight:700}.toggle:before{content:"▾";display:inline-block;margin-right:6px;color:#6b7280}.collapsed>.instance-title .toggle:before,.collapsed>.toggle:before{transform:rotate(-90deg)}.collapsed>.body{display:none}.row{display:grid;grid-template-columns:minmax(180px,1.2fr) minmax(150px,220px) minmax(160px,1fr);gap:10px;align-items:start;padding:10px}.title label,.title .toggle{font-weight:650}.title small{display:block;margin-top:2px;color:#6b7280;font-family:Consolas,monospace;font-size:11px}.value{display:flex;gap:6px;align-items:center}.value input{width:100%;padding:6px 8px;border:1px solid #d1d5db;border-radius:6px}.value input:invalid{border-color:#dc2626;box-shadow:0 0 0 2px rgba(220,38,38,.1)}.row>input{padding:6px 8px;border:1px solid #e5e7eb;border-radius:6px;color:#4b5563}.empty{margin:8px;color:#6b7280}.actionbar{position:fixed;right:0;bottom:0;left:0;padding:10px 16px;border-top:1px solid #e5e7eb;background:rgba(255,255,255,.97);box-shadow:0 -2px 8px rgba(16,24,40,.08)}.bar-inner{max-width:1080px;margin:auto;display:flex;align-items:center;gap:14px}.bar-inner .grow{flex:1}.error{color:#b91c1c!important}#fallback{position:fixed;inset:0;z-index:30;padding:8vh 10vw;border:0;background:rgba(17,24,39,.72);color:#fff;font-family:Consolas,monospace}#fallback[hidden],#no-results[hidden],[hidden]{display:none!important}#no-results{padding:24px;text-align:center;color:#6b7280}.printed{display:none}@media(max-width:720px){.row{grid-template-columns:1fr}.toolbar{flex-wrap:wrap}}@media print{body{background:#fff}.toolbar,.actionbar{display:none!important}.wrap{padding:0}.node,.feature-group{box-shadow:none;break-inside:avoid}input{border:0}.printed{display:inline}}
`;

function serializePack(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** Build a standalone offline editor for recursive feature trees. */
export function buildTreeOfflinePack(ctx) {
  const runtime = treeRuntime();
  const features = Array.isArray(ctx?.features) ? ctx.features : [];
  const selections = analyzeTreeSelection(features, ctx?.selections || {}).selections;
  const pack = {
    product: ctx?.product || {},
    version: ctx?.version || {},
    categories: Array.isArray(ctx?.categories) ? ctx.categories : [],
    features,
    selections,
  };
  const groups = renderTree(pack, selections, runtime, escapeText);
  const productName = pack.product.name || '未命名产品';
  const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeText(`功能配置填写 · ${productName}`)}</title><style>${TREE_PAGE_CSS}</style></head>
<body><div class="wrap">
<header class="hero"><div class="muted">离线填写包 · 无需联网</div><h1>${escapeText(productName)}</h1>
<div class="meta"><span>客户：${escapeText(pack.product.customer || '—')}</span><span>产品编号：${escapeText(pack.product.code || '—')}</span><span>功能库版本：${escapeText(pack.version.version || '工作副本')}</span></div>
<div class="notice">数量项填 0 表示停用该分支，填 N 表示生成 N 组下级配置；布尔开关固定为 0/1，启用后展开 1 组下级配置。修改后请点击底部“导出填写结果”，把 JSON 文件回传研发。</div></header>
<div class="toolbar"><input id="search" type="search" placeholder="搜索名称、编号、说明或备注"><button type="button" id="expand-all">全部展开</button><button type="button" id="collapse-all">全部收起</button><b id="total">${Object.keys(selections).length} 个配置项</b></div>
<main id="groups">${groups}</main><div id="no-results" hidden>没有匹配的配置项</div>
</div><footer class="actionbar"><div class="bar-inner"><span id="status">尚未导出</span><span class="grow"></span><button type="button" class="btn" id="btn-print">打印</button><button type="button" class="btn primary" id="btn-export">导出填写结果</button></div></footer>
<textarea id="fallback" hidden spellcheck="false"></textarea>
<script>window.__PACK__=${serializePack(pack)};
const treeRuntime=${treeRuntime.toString()};
const escapeText=${escapeText.toString()};
const renderTree=${renderTree.toString()};
(${offlineEditor.toString()})(window.__PACK__,treeRuntime(),renderTree,escapeText);
</script></body></html>`;
  return html;
}

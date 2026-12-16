import { api, confirmDialog, esc, fmtDate, icon, openModal, requestRefresh, state, toast } from './core.js';

const KINDS = { features: '功能项', categories: '分类', products: '配置单', libraryVersions: '功能库版本', settings: '设置' };
const FIELDS = {
  id: '编号', name: '名称', code: '编码', type: '类型', categoryId: '所属分类', description: '说明', summary: '摘要',
  priority: '优先级', status: '状态', defaultIncluded: '默认启用', defaultValue: '默认值', min: '最小值', max: '最大值',
  step: '步长', unit: '单位', maxLength: '最大长度', placeholder: '输入提示', channelCount: '通道计数项',
  channelLabel: '通道标识', channelMax: '最大通道数', repeatOf: '所属通道组', requires: '前置条件', dependencies: '依赖',
  conflicts: '互斥', tags: '标签', owner: '负责人', note: '备注', createdAt: '创建时间', updatedAt: '更新时间',
  createdBy: '创建人', updatedBy: '更新人', order: '排序', orgName: '组织名称', customer: '客户', baseVersionId: '基准版本',
  version: '版本号', snapshot: '版本快照', featureCount: '功能项数', history: '历史记录', selections: '配置值',
};
const PAGE_SIZE = 30;

function timestamp(at) {
  return `${fmtDate(at)} ${new Date(at).toLocaleTimeString('zh-CN', { hour12: false })}`;
}

function display(value) {
  if (value == null) return '<span class="muted">—</span>';
  if (value === '') return '<span class="muted">空字符串</span>';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'string' && value.length > 300) return `<details><summary>展开全文（${value.length} 字符）</summary><pre>${esc(value)}</pre></details>`;
  if (typeof value !== 'object') return esc(value);
  const text = JSON.stringify(value, null, 2);
  if (text.length > 300) return `<details><summary>展开内容</summary><pre>${esc(text)}</pre></details>`;
  return `<pre>${esc(text)}</pre>`;
}

function selectionValue(selection) {
  if (!selection) return display(null);
  const value = selection.values ?? selection.value ?? selection.enabled;
  const text = Array.isArray(value) ? value.map((v, i) => `第 ${i + 1} 路　${display(v)}`).join('<br>') || '无通道' : display(value);
  return text + (selection.note ? `<div class="sub">备注　${display(selection.note)}</div>` : '');
}

function changeHtml({ kind, id, name, op, before, after }) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const rows = [];
  for (const key of keys) {
    if (key === 'adminPin') continue;
    const a = before?.[key];
    const b = after?.[key];
    if (key === 'selections') {
      for (const featureId of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
        const feature = state.db.features.find(item => item.id === featureId);
        rows.push(`<tr><td>${esc(feature?.name || '配置值')}<div class="sub">${esc(featureId)}</div></td><td>${selectionValue(a?.[featureId])}</td><td>${selectionValue(b?.[featureId])}</td></tr>`);
      }
    } else {
      rows.push(`<tr><td>${esc(FIELDS[key] || key)}</td><td>${display(a)}</td><td>${display(b)}</td></tr>`);
    }
  }
  return `<section class="audit-change"><h4><span class="badge">${esc(op)}</span> ${esc(KINDS[kind] || kind)} · ${esc(name)} <span class="mono muted">${esc(id)}</span></h4>
    ${rows.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>字段</th><th>操作前</th><th>操作后</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>` : ''}</section>`;
}

function showDetail({ entry, changes, conflicts = [] }, reload) {
  const canRestore = entry.canRestore && !entry.restoredBy && !conflicts.length;
  let notice = '还原后，所列变更将回到操作前的状态。系统会另外记录这次还原。';
  if (entry.restoredBy) notice = `已还原。要重新应用，请搜索还原记录编号 ${esc(entry.restoredBy)}，再还原该记录。`;
  else if (conflicts.length) notice = `当前不能还原。<br>${conflicts.map(esc).join('<br>')}`;
  else if (!canRestore) notice = '此操作只保留审计记录，不支持还原。';
  const path = `/api/audit/${encodeURIComponent(entry.id)}/restore`;
  const dialog = new AbortController();
  openModal({
    title: '操作详情', width: 'wide',
    sub: `${esc(timestamp(entry.at))}　${esc(entry.actor)} · ${esc(entry.ip)}`,
    body: `<div class="audit-meta"><b>${esc(entry.action)}</b> · ${esc(entry.summary)}<br>记录编号　${esc(entry.id)}${entry.undoOf ? `<br>原操作编号　${esc(entry.undoOf)}` : ''}</div>
      <div class="notice ${conflicts.length ? 'warn' : ''}">${icon(conflicts.length ? 'alert' : 'info')}<div>${notice}</div></div>
      ${changes.map(changeHtml).join('')}`,
    footer: `<div class="spacer"></div><button class="btn" data-cancel>关闭</button>${canRestore ? '<button class="btn primary" data-audit-restore>还原此操作</button>' : ''}`,
    onClose: () => dialog.abort(),
    onMount(el, close) {
      window.addEventListener('hashchange', close, { signal: dialog.signal });
      el.querySelector('[data-cancel]').onclick = close;
      if (!canRestore) return;
      const restore = el.querySelector('[data-audit-restore]');
      restore.onclick = async () => {
        const yes = await confirmDialog({
          signal: dialog.signal,
          title: '确认还原此操作？', confirmText: '确认还原', danger: true,
          message: `<b>${esc(entry.action)} · ${esc(entry.summary)}</b><br>${esc(timestamp(entry.at))}　${esc(entry.actor)}<br><br>即将还原此记录涉及的 ${changes.length} 个对象。${changes.some(change => change.op === '新增') ? '其中新增的对象将被删除。' : ''}其他无关操作会保留。`,
        });
        if (!yes || dialog.signal.aborted) return;
        restore.disabled = true;
        try {
          await api(path, { method: 'POST', body: { by: state.actor } });
          close();
          toast('已还原，操作审计中已新增一条还原记录');
          requestRefresh();
        } catch (error) {
          toast(error.message, 'error');
          restore.disabled = false;
          if ([401, 403, 409].includes(error.status)) {
            close();
            reload();
          }
        }
      };
    },
  });
}

function listHtml(entries, total, offset) {
  if (!entries.length) return '<div class="empty">没有符合条件的操作记录</div>';
  const rows = entries.map(entry => `<tr>
    <td class="nowrap">${esc(timestamp(entry.at))}</td>
    <td><div>${esc(entry.actor)}</div><div class="sub mono">${esc(entry.ip)}</div></td>
    <td><span class="badge ${entry.undoOf ? 'confirmed' : 'submitted'}">${esc(entry.action)}</span></td>
    <td class="main-cell">${esc(entry.summary)}<div class="sub">${entry.kinds.map(k => esc(KINDS[k] || k)).join(' · ')}</div></td>
    <td class="nowrap">${entry.restoredBy ? '<span class="badge confirmed">已还原</span>' : entry.canRestore ? '未还原' : '<span class="muted">仅记录</span>'}</td>
    <td class="actions-cell"><button class="btn sm" data-audit-detail="${esc(entry.id)}">${entry.canRestore && !entry.restoredBy ? '详情与还原' : '查看详情'}</button></td>
  </tr>`).join('');
  return `<div class="table-wrap"><table class="tbl"><thead><tr><th>操作时间</th><th>署名 / 来源 IP</th><th>操作</th><th>变更内容</th><th>状态</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="card-foot"><span class="small muted">第 ${offset + 1}–${offset + entries.length} 条，共 ${total} 条</span>
      <button class="btn sm" data-page="-1" ${offset ? '' : 'disabled'}>上一页</button>
      <button class="btn sm" data-page="1" ${offset + entries.length >= total ? 'disabled' : ''}>下一页</button></div>`;
}

export function renderAudit() {
  if (state.meta.pinRequired && !state.pin) return {
    html: `<div class="card lock-card"><div class="ic">${icon('lock')}</div><h2>操作审计</h2><p>查看记录和还原操作需要工程师口令。</p><button class="btn primary" data-act="unlock-admin">输入口令</button></div>`,
  };
  return {
    html: `<div class="page-head"><div><h1>操作审计</h1><p class="sub">查看数据变更，核对操作前后的值后可单独还原。署名由操作人自行填写。</p></div>
      <div class="actions"><button class="btn" data-act="refresh">${icon('refresh')} 刷新</button></div></div>
      <div class="card audit-list">
        <form class="toolbar"><div class="search">${icon('search')}<input class="input" name="q" type="search" aria-label="搜索审计记录" placeholder="搜索记录编号、操作、对象、署名或 IP" /></div>
          <select class="select" name="kind" aria-label="筛选对象类型"><option value="">全部类型</option>${Object.entries(KINDS).map(([k,v]) => `<option value="${k}">${v}</option>`).join('')}</select>
          <button class="btn" type="submit">查询</button><button class="btn ghost" type="reset">重置</button></form>
        <div id="audit-results" aria-live="polite"></div></div>`,
    mount(root) {
      const form = root.querySelector('form');
      const results = root.querySelector('#audit-results');
      let offset = 0;
      let sequence = 0;
      let timer;
      const failure = error => {
        const denied = [401, 403].includes(error.status);
        results.innerHTML = `<div class="empty">${esc(error.message)} <button class="btn sm" data-act="${denied ? 'lock-admin' : 'refresh'}">${denied ? '退出工程师模式' : '重试'}</button></div>`;
      };
      async function load(start = 0) {
        clearTimeout(timer);
        if (!root.isConnected) return;
        const seq = ++sequence;
        const params = new URLSearchParams({ q: form.elements.q.value.trim(), kind: form.elements.kind.value, offset: start, limit: PAGE_SIZE });
        results.innerHTML = '<div class="empty">正在加载记录…</div>';
        try {
          const { entries, total } = await api(`/api/audit?${params}`);
          if (seq !== sequence) return;
          offset = start;
          results.innerHTML = listHtml(entries, total, offset);
        } catch (error) {
          if (seq === sequence) failure(error);
        }
      }
      form.onsubmit = event => { event.preventDefault(); load(); };
      form.onreset = () => queueMicrotask(() => load());
      form.elements.kind.onchange = () => load();
      form.elements.q.oninput = () => { clearTimeout(timer); timer = setTimeout(() => load(), 250); };
      results.onclick = async event => {
        const button = event.target.closest('button');
        if (!button) return;
        if (button.dataset.page) return load(offset + Number(button.dataset.page) * PAGE_SIZE);
        if (!button.dataset.auditDetail) return;
        button.disabled = true;
        try {
          const detail = await api(`/api/audit/${encodeURIComponent(button.dataset.auditDetail)}`);
          if (button.isConnected && state.route.name === 'audit' && (!state.meta.pinRequired || state.pin)) showDetail(detail, () => load(offset));
        } catch (error) {
          if ([401, 403].includes(error.status)) failure(error);
          else toast(error.message, 'error');
        } finally {
          button.disabled = false;
        }
      };
      load();
    },
  };
}

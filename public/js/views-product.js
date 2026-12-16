import {
  state,
  api,
  icon,
  esc,
  fmtDateTime,
  statusBadge,
  toast,
  ensureAdmin,
  requestRefresh,
  loadState,
  download,
  openModal,
  confirmDialog,
  resolveLibraryFor,
  sortCats,
  productSelectionStats,
} from './core.js';
import { isTree } from './tree.js';
import { createTreeProductEditor } from './tree-product-editor.js';
import { createLegacyProductEditor } from './legacy-product-editor.js';

export function renderProduct(route) {
  const product = state.db.products.find((item) => item.id === route.id);
  if (!product) {
    return {
      html: `<div class="card lock-card"><div class="ic">${icon('alert')}</div><h2>配置单不存在</h2><p>它可能已被删除，或链接有误。</p><a class="btn primary" href="#/products">返回配置单列表</a></div>`,
    };
  }

  const library = resolveLibraryFor(product);
  const form = {
    product: structuredClone(product),
    library,
    selections: structuredClone(product.selections || {}),
    search: '',
    onlySelected: false,
    collapsed: new Set(sortCats(library.categories).slice(1).map((c) => c.id)),
    searchCollapsed: new Set(),
    closedChannels: new Set(),
    dirty: false,
    saving: false,
    savedAt: null,
    error: '',
    timer: null,
    pendingSave: false,
  };
  state.form = form;

  const folded = () => (form.search.trim() ? form.searchCollapsed : form.collapsed);
  const byId = new Map(library.features.map((f) => [f.id, f]));
  const treeMode = isTree(library.features);

  function updateSaveState() {
    const el = document.querySelector('#save-state');
    if (!el) return;
    el.className = 'save-pill';
    if (form.saving) {
      el.classList.add('saving');
      el.innerHTML = '<span class="dot"></span> 保存中…';
    } else if (form.error) {
      el.classList.add('dirty');
      el.innerHTML = `<span class="dot"></span> ${esc(form.error)}`;
    } else if (form.dirty) {
      el.classList.add('dirty');
      el.innerHTML = '<span class="dot"></span> 未保存';
    } else if (form.savedAt) {
      el.innerHTML = `<span class="dot"></span> 已保存 ${esc(fmtDateTime(form.savedAt.toISOString()).slice(11))}`;
    } else {
      el.innerHTML = '<span class="dot"></span> 自动保存';
    }
  }

  function rerenderList(root) {
    if (!root.isConnected) return;
    const list = root.querySelector('#feature-list');
    if (list) list.innerHTML = editor.listHtml();
    editor.updateCounts();
    updateSaveState();
  }

  function markDirty(root) {
    if (treeMode) form.editNumber = (form.editNumber || 0) + 1;
    form.dirty = true;
    form.error = '';
    updateSaveState();
    clearTimeout(form.timer);
    form.timer = setTimeout(() => save({ root }), 800);
  }

  const editor = treeMode
    ? createTreeProductEditor(form, byId, folded, markDirty, rerenderList)
    : createLegacyProductEditor(form, byId, folded, markDirty, rerenderList);

  async function save(options = {}) {
    if (!treeMode) return persist(options);
    while (form.saveTask) if (!(await form.saveTask)) return false;
    form.saveTask = persist(options);
    try {
      return await form.saveTask;
    } finally {
      form.saveTask = null;
    }
  }

  async function persist({ root, status, by } = {}) {
    if (form.saving) {
      form.pendingSave = true;
      return;
    }
    clearTimeout(form.timer);
    form.saving = true;
    const editNumber = form.editNumber;
    form.error = '';
    updateSaveState();
    try {
      const result = await api('/api/product', {
        method: 'POST',
        body: {
          id: form.product.id,
          revision: form.product.revision,
          selections: editor.serialize(),
          status: status || form.product.status,
          by: by || state.actor || '未署名',
        },
      });
      form.product = result.product;
      const index = state.db.products.findIndex((item) => item.id === result.product.id);
      if (index >= 0) state.db.products[index] = result.product;
      form.dirty = treeMode && editNumber !== form.editNumber;
      form.savedAt = new Date();
      if (result.warnings?.length) toast(result.warnings.join('；'), 'warn');
    } catch (error) {
      if (error.status === 409) {
        form.error = '保存冲突';
        updateSaveState();
        const reload = await confirmDialog({
          title: '配置单已被修改',
          message: '该配置单在另一窗口或由他人修改过，是否重新加载最新数据？（未保存修改将丢失）',
          confirmText: '重新加载',
        });
        if (reload) {
          await loadState();
          requestRefresh();
        }
        return false;
      }
      form.error = error.message;
      toast(error.message, 'error');
      return false;
    } finally {
      form.saving = false;
      updateSaveState();
      if (form.pendingSave) {
        form.pendingSave = false;
        if (!form.error) save({ root });
      }
    }
    return true;
  }

  function openDiffChooser() {
    const products = state.db.products.filter((item) => item.id !== form.product.id);
    const versions = [...state.db.libraryVersions].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    openModal({
      title: '功能差异报告',
      width: 'narrow',
      body: `
        <div class="field">
          <label>选择对比基线</label>
          <select class="select" id="diff-base">
            ${versions.map((v) => `<option value="version:${esc(v.id)}">功能库 v${esc(v.version)} 默认配置（${v.featureCount} 项）</option>`).join('')}
            ${products
              .map((p) => {
                const stats = productSelectionStats(p);
                return `<option value="product:${esc(p.id)}">配置单：${esc(p.name)}（${stats.totalInstances} 项）</option>`;
              })
              .join('')}
          </select>
        </div>
        <p class="small muted">对比结果支持导出为自包含 HTML 或 Markdown 文档。</p>`,
      footer: `<div class="spacer"></div><button class="btn" data-cancel type="button">取消</button><button class="btn primary" data-ok type="button">查看差异</button>`,
      onMount(el, close) {
        el.querySelector('[data-ok]').addEventListener('click', async () => {
          const base = el.querySelector('#diff-base').value;
          close();
          if (form.dirty && !(await save({ root: document.getElementById('view') }))) return;
          location.hash = `#/product/${form.product.id}/diff?base=${encodeURIComponent(base)}`;
        });
        el.querySelector('[data-cancel]').addEventListener('click', close);
      },
    });
  }

  function openEditInfo() {
    openModal({
      title: '编辑配置单信息',
      width: 'narrow',
      body: `
        <div class="field"><label>产品名称 <span class="req">*</span></label><input class="input" id="ei-name" value="${esc(form.product.name)}" maxlength="80" /></div>
        <div class="field"><label>产品型号</label><input class="input" id="ei-code" value="${esc(form.product.code || '')}" maxlength="40" /></div>
        <div class="field"><label>客户 / 渠道</label><input class="input" id="ei-customer" value="${esc(form.product.customer || '')}" maxlength="60" /></div>
        <div class="field"><label>备注说明</label><textarea class="textarea" id="ei-note">${esc(form.product.note || '')}</textarea></div>`,
      footer: `<div class="spacer"></div><button class="btn" data-cancel type="button">取消</button><button class="btn primary" data-ok type="button">保存</button>`,
      onMount(el, close) {
        el.querySelector('[data-ok]').addEventListener('click', async () => {
          const name = el.querySelector('#ei-name').value.trim();
          if (!name) return toast('产品名称不能为空', 'warn');
          try {
            if (treeMode && form.dirty && !(await save({ root: document.getElementById('view') }))) return;
            const result = await api('/api/product', {
              method: 'POST',
              body: {
                id: form.product.id,
                revision: form.product.revision,
                name,
                code: el.querySelector('#ei-code').value.trim(),
                customer: el.querySelector('#ei-customer').value.trim(),
                note: el.querySelector('#ei-note').value.trim(),
                selections: editor.serialize(),
              },
            });
            form.product = result.product;
            form.dirty = false;
            close();
            toast('配置单信息已更新');
            await loadState();
            requestRefresh();
          } catch (error) {
            toast(error.message, 'error');
          }
        });
        el.querySelector('[data-cancel]').addEventListener('click', close);
      },
    });
  }

  async function changeStatus(status) {
    if (status !== 'submitted' && !(await ensureAdmin())) return;
    if (status === 'submitted') {
      if (!editor.checkBeforeSubmit()) return;
      const ok = await confirmDialog({
        title: '提交配置单',
        message: `将当前的 ${editor.summary()} 提交给研发评审。<br/><br/>提交后仍可微调，研发以最终确认版本为准。`,
        confirmText: '确认提交',
      });
      if (!ok) return;
      if (await save({ root: document.getElementById('view'), status })) {
        toast('已提交，等待研发确认');
        await loadState();
        requestRefresh();
      }
      return;
    }
    const labels = { confirmed: '确认', archived: '归档', draft: '退回草稿' };
    const ok = await confirmDialog({
      title: `${labels[status]}配置单`,
      message:
        status === 'confirmed'
          ? '确认后表示研发已认可该配置，可导出裁剪配置与 C 头文件用于固件构建。'
          : status === 'archived'
            ? '归档后配置单移入历史归档，仍可随时查看与导出。'
            : '退回草稿后可继续编辑调整配置项。',
      confirmText: labels[status],
    });
    if (!ok) return;
    if (await save({ root: document.getElementById('view'), status })) {
      toast(`已${labels[status]}`);
      await loadState();
      requestRefresh();
    }
  }

  async function deleteProduct() {
    if (!(await ensureAdmin())) return;
    const ok = await confirmDialog({
      title: '删除配置单',
      message: `确定删除「<b>${esc(form.product.name)}</b>」吗？可在操作审计中还原。`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await api('/api/product/delete', { method: 'POST', body: { id: form.product.id } });
      toast('配置单已删除');
      await loadState();
      location.hash = '#/products';
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  const initialCount = editor.summary();

  return {
    html: `
      <div class="page-head product-head">
        <div>
          <a class="back-link" href="#/products">${icon('arrowLeft')} 返回配置单列表</a>
          <h1>${esc(form.product.name)} ${statusBadge(form.product.status)}</h1>
          <div class="meta-line">
            <span>客户：<b>${esc(form.product.customer || '未填写')}</b></span>
            <span>型号：<code class="meta-chip">${esc(form.product.code || form.product.id)}</code></span>
            <span>基线：<code class="meta-chip">v${esc(form.product.baseVersion)}</code></span>
            <span id="head-count">${initialCount}</span>
            <span>更新于 ${fmtDateTime(form.product.updatedAt)}</span>
          </div>
        </div>
        <div class="actions">
          <button class="btn" data-act="edit-info">${icon('edit')} 基本信息</button>
          <button class="btn" data-act="diff">${icon('compare')} 差异报告</button>
          <details class="menu">
            <summary>${icon('download')} 导出与分发</summary>
            <div class="menu-panel">
              <a href="/api/product/${esc(form.product.id)}/export?format=c" data-export>${icon('fileText')} C 宏头文件<span class="mono">.h</span></a>
              <a href="/api/product/${esc(form.product.id)}/export?format=json" data-export>${icon('file')} JSON 配置清单<span class="mono">.json</span></a>
              <a href="/api/product/${esc(form.product.id)}/export?format=xlsx" data-export>${icon('download')} Excel 配置表<span class="mono">.xlsx</span></a>
              <a href="/api/product/${esc(form.product.id)}/export?format=html" data-export>${icon('printer')} 可打印配置单<span class="mono">.html</span></a>
              <a href="/api/product/${esc(form.product.id)}/export?format=csv" data-export>${icon('file')} CSV 列表<span class="mono">.csv</span></a>
              <div class="sep"></div>
              <a href="/api/template/html?productId=${esc(form.product.id)}" data-export>${icon('fileText')} 离线网页填写包<span class="mono">.html</span></a>
            </div>
          </details>
          ${
            form.product.status === 'draft'
              ? `<button class="btn primary" data-act="status-submitted">${icon('check')} 提交配置单</button>`
              : form.product.status === 'submitted'
                ? `<button class="btn" data-act="status-draft">退回草稿</button><button class="btn success" data-act="status-confirmed">${icon('shield')} 确认配置</button>`
                : form.product.status === 'confirmed'
                  ? `<button class="btn" data-act="status-draft">退回草稿</button><button class="btn" data-act="status-archived">归档</button>`
                  : `<button class="btn" data-act="status-draft">恢复草稿</button>`
          }
          <button class="icon-btn danger" data-act="delete" title="删除配置单" aria-label="删除配置单">${icon('trash')}</button>
        </div>
      </div>

      <div id="validation-banner">${editor.validationHtml()}</div>

      ${
        form.product.status === 'confirmed'
          ? `<div class="notice" style="margin-bottom:12px">${icon('shield')}<div>该配置单已由研发确认固化，可直接用于固件裁剪构建。如需继续调整，建议先点击右上角「退回草稿」。</div></div>`
          : ''
      }

      <div class="form-layout">
        <aside class="cat-nav">
          <div class="cn-title">${treeMode ? '模块大纲' : '功能分类'}</div>
          ${editor.nav || '<div class="empty small">暂无分组</div>'}
        </aside>
        <div class="form-main">
          <div class="form-card">
            <div class="form-toolbar">
              <div class="search">
                ${icon('search')}
                <input class="input" id="form-search" placeholder="${treeMode ? '搜索名称、编号、宏、配置值或备注…' : '搜索功能名称、说明…'}" />
              </div>
              <label class="checkbox-line small filter-chip"><input type="checkbox" id="only-selected" /> ${treeMode ? '隐藏停用项' : '只看已选'}</label>
              <button class="btn sm ghost" data-act="expand-all">全部展开</button>
              <button class="btn sm ghost" data-act="collapse-all">全部收起</button>
              <div class="count" id="tool-count">${initialCount}</div>
              <button type="button" class="save-pill" id="save-state" data-act="save-now" title="点击立即保存"><span class="dot"></span> 自动保存</button>
            </div>
            ${treeMode ? '<div class="tp-help">数量填 0 停用该项，填 1 或更大数字生成对应组数。各组可独立配置下级数量。</div>' : ''}
            <div id="feature-list">${editor.listHtml()}</div>
          </div>
        </div>
      </div>
    `,
    mount(root) {
      const list = root.querySelector('#feature-list');
      editor.mount(root, list);

      root.querySelector('#form-search').addEventListener('input', (event) => {
        form.search = event.target.value;
        form.searchCollapsed.clear();
        list.innerHTML = editor.listHtml();
      });
      root.querySelector('#only-selected').addEventListener('change', (event) => {
        form.onlySelected = event.target.checked;
        list.innerHTML = editor.listHtml();
      });
      root.querySelector('[data-act="expand-all"]').addEventListener('click', () => {
        folded().clear();
        form.closedChannels.clear();
        list.innerHTML = editor.listHtml();
      });
      root.querySelector('[data-act="collapse-all"]').addEventListener('click', () => {
        if (treeMode) {
          for (const button of list.querySelectorAll('[data-tree-toggle]')) folded().add(button.dataset.treeToggle);
        } else {
          for (const id of editor.visibleCategoryIds()) folded().add(id);
        }
        list.innerHTML = editor.listHtml();
      });

      for (const link of root.querySelectorAll('[data-jump]')) {
        link.addEventListener('click', (event) => {
          event.preventDefault();
          const categoryId = link.dataset.jump;
          if (treeMode) {
            form.search = root.querySelector('#form-search').value = '';
            form.onlySelected = root.querySelector('#only-selected').checked = false;
            form.searchCollapsed.clear();
          }
          folded().delete(categoryId);
          list.innerHTML = editor.listHtml();
          root.querySelector(`#cat-${CSS.escape(categoryId)}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }

      root.querySelector('[data-act="save-now"]').addEventListener('click', async () => {
        if (await save({ root })) toast('已保存');
      });
      root.querySelector('[data-act="edit-info"]').addEventListener('click', openEditInfo);
      root.querySelector('[data-act="diff"]').addEventListener('click', openDiffChooser);
      root.querySelector('[data-act="delete"]').addEventListener('click', deleteProduct);

      root.querySelectorAll('[data-export]').forEach((link) => {
        link.addEventListener('click', async (event) => {
          if (!form.dirty) return;
          event.preventDefault();
          const url = link.getAttribute('href');
          if (await save({ root })) download(url);
          link.closest('details')?.removeAttribute('open');
        });
      });

      for (const status of ['draft', 'submitted', 'confirmed', 'archived']) {
        root.querySelectorAll(`[data-act="status-${status}"]`).forEach((button) => {
          button.addEventListener('click', () => changeStatus(status));
        });
      }
    },
  };
}

window.addEventListener('beforeunload', (event) => {
  if (state.form?.dirty) {
    event.preventDefault();
    event.returnValue = '';
  }
});

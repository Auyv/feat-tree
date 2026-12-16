import {
  state,
  api,
  icon,
  esc,
  fmtDate,
  fmtDateTime,
  statusBadge,
  toast,
  ensureAdmin,
  requestRefresh,
  loadState,
  openModal,
  confirmDialog,
  productSelectionStats,
} from './core.js';

const TABS = [
  { key: 'all', label: '全部' },
  { key: 'draft', label: '草稿' },
  { key: 'submitted', label: '已提交' },
  { key: 'confirmed', label: '已确认' },
  { key: 'archived', label: '已归档' },
];

function productRows(products) {
  if (!products.length) {
    return '';
  }
  return products
    .map((product) => {
      const stats = productSelectionStats(product);
      return `
    <tr>
      <td class="main-cell">
        <div class="name"><a href="#/product/${esc(product.id)}" style="color:inherit">${esc(product.name)}</a></div>
        <div class="sub">${esc(product.customer || '未填写客户')} · ${esc(product.code || product.id)}</div>
      </td>
      <td class="nowrap"><span class="mono" style="color:var(--muted)">v${esc(product.baseVersion || '—')}</span></td>
      <td class="nowrap">
        <b>${stats.bool || stats.paramsActive}</b> <span class="muted small">${stats.bool ? '功能' : '子项'}</span>
        ${stats.bool ? `<div class="sub">${stats.paramsActive} / ${stats.paramTotal} 子项</div>` : ''}
      </td>
      <td>${statusBadge(product.status)}</td>
      <td class="small muted nowrap">${fmtDateTime(product.updatedAt)}</td>
      <td class="actions-cell">
        <a class="btn sm" href="#/product/${esc(product.id)}">${product.status === 'draft' ? '继续填写' : '查看'}</a>
        <a class="icon-btn" href="/api/template/xlsx?productId=${esc(product.id)}" title="下载 Excel 配置表">${icon('download')}</a>
        <button class="icon-btn" data-act="duplicate" data-id="${esc(product.id)}" title="复制为新配置单">${icon('copy')}</button>
        <button class="icon-btn danger" data-act="delete" data-id="${esc(product.id)}" title="删除">${icon('trash')}</button>
      </td>
    </tr>`;
    })
    .join('');
}

export function renderProducts(route) {
  const statusFromQuery = route?.query?.status;
  if (statusFromQuery && TABS.some((tab) => tab.key === statusFromQuery)) {
    state.ui.productTab = statusFromQuery;
  }
  const tab = state.ui.productTab;
  const counts = Object.fromEntries(TABS.map((item) => [item.key, 0]));
  counts.all = state.db.products.length;
  for (const product of state.db.products) counts[product.status] = (counts[product.status] || 0) + 1;

  const query = state.ui.productSearch.trim().toLowerCase();
  const products = state.db.products
    .filter((product) => (tab === 'all' ? true : product.status === tab))
    .filter((product) => {
      if (!query) return true;
      return [product.name, product.code, product.customer, product.id]
        .join(' ')
        .toLowerCase()
        .includes(query);
    })
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

  const tabs = TABS.map(
    (item) => `
    <button class="${tab === item.key ? 'active' : ''}" data-tab="${item.key}">
      ${item.label}<span class="n">${counts[item.key] || 0}</span>
    </button>`,
  ).join('');

  return {
    html: `
      <div class="page-head">
        <div>
          <h1>配置单</h1>
          <p class="sub">每份配置单对应一个产品型号的功能选型。可发给产品经理在局域网填写，或导出 Excel 离线勾选后回导。</p>
        </div>
        <div class="actions">
          <button class="btn" data-act="import">${icon('upload')} 导入 Excel / 离线包</button>
          <button class="btn primary" data-act="new">${icon('plus')} 新建配置单</button>
        </div>
      </div>

      <div class="tabs" id="prod-tabs">${tabs}</div>

      <div class="card">
        <div class="toolbar">
          <div class="search">
            ${icon('search')}
            <input class="input" id="prod-search" placeholder="搜索产品名称、型号、客户…" value="${esc(state.ui.productSearch)}" />
          </div>
          <div class="spacer"></div>
          <span class="small muted">${products.length} 份配置单</span>
        </div>
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr><th>配置单</th><th>基准版本</th><th>已选功能</th><th>状态</th><th>更新时间</th><th style="text-align:right">操作</th></tr>
            </thead>
            <tbody id="prod-tbody">
              ${
                products.length
                  ? productRows(products)
                  : `<tr><td colspan="6"><div class="empty">${tab === 'all' ? '还没有配置单，点击右上角新建。' : '该状态下暂无配置单。'}</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `,
    mount(root) {
      root.querySelector('#prod-tabs').addEventListener('click', (event) => {
        const button = event.target.closest('[data-tab]');
        if (!button) return;
        state.ui.productTab = button.dataset.tab;
        // 切页签时清掉 URL 上的 status 参数，否则每次重渲染都会被它覆盖
        if (location.hash.includes('?')) history.replaceState(null, '', '#/products');
        requestRefresh();
      });
      root.querySelector('#prod-search').addEventListener('input', (event) => {
        state.ui.productSearch = event.target.value;
        // 局部刷新表格，保持输入焦点
        const query = event.target.value.trim().toLowerCase();
        const filtered = state.db.products
          .filter((product) => (state.ui.productTab === 'all' ? true : product.status === state.ui.productTab))
          .filter((product) =>
            !query ? true : [product.name, product.code, product.customer, product.id].join(' ').toLowerCase().includes(query),
          )
          .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
        const tbody = root.querySelector('#prod-tbody');
        tbody.innerHTML = filtered.length
          ? productRows(filtered)
          : `<tr><td colspan="6"><div class="empty">没有匹配的配置单</div></td></tr>`;
      });
      const tbody = root.querySelector('#prod-tbody');
      tbody.addEventListener('click', (event) => {
        const button = event.target.closest('[data-act]');
        if (!button) return;
        if (button.dataset.act === 'delete') deleteProduct(button.dataset.id);
        if (button.dataset.act === 'duplicate') duplicateProduct(button.dataset.id);
      });
      root.querySelector('[data-act="new"]').addEventListener('click', () => openNewProductDialog());
      root.querySelector('[data-act="import"]').addEventListener('click', () => openImportPicker());
    },
  };
}

async function deleteProduct(id) {
  if (!(await ensureAdmin())) return;
  const product = state.db.products.find((item) => item.id === id);
  if (!product) return;
  const ok = await confirmDialog({
    title: '删除配置单',
    message: `确定删除「<b>${esc(product.name)}</b>」吗？该操作不可撤销。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  try {
    await api('/api/product/delete', { method: 'POST', body: { id } });
    toast('配置单已删除');
    requestRefresh();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function duplicateProduct(id) {
  if (!(await ensureAdmin())) return;
  const product = state.db.products.find((item) => item.id === id);
  if (!product) return;
  const name = await promptCopyName(`${product.name} 副本`);
  if (!name) return;
  try {
    const result = await api('/api/product/duplicate', { method: 'POST', body: { id, name } });
    toast('已复制为新配置单');
    await loadState();
    location.hash = `#/product/${result.product.id}`;
  } catch (error) {
    toast(error.message, 'error');
  }
}

function promptCopyName(defaultName) {
  return new Promise((resolve) => {
    let done = false;
    openModal({
      title: '复制配置单',
      width: 'narrow',
      body: `
        <div class="field">
          <label>新配置单名称</label>
          <input class="input" id="copy-name" value="${esc(defaultName)}" maxlength="80" />
        </div>
        <p class="small muted">将复制当前功能选择与备注，状态重置为草稿。</p>`,
      footer: `<div class="spacer"></div><button class="btn" data-cancel>取消</button><button class="btn primary" data-ok>复制</button>`,
      onMount(el, close) {
        const input = el.querySelector('#copy-name');
        const finish = (value) => {
          if (done) return;
          done = true;
          resolve(value);
        };
        el.querySelector('[data-ok]').onclick = () => {
          finish(input.value.trim() || null);
          close();
        };
        el.querySelector('[data-cancel]').onclick = () => {
          finish(null);
          close();
        };
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') el.querySelector('[data-ok]').click();
        });
        setTimeout(() => input.select(), 30);
      },
      onClose: () => {
        if (!done) {
          done = true;
          resolve(null);
        }
      },
    });
  });
}

/* ---------------------------- 新建配置单 ---------------------------- */

export async function openNewProductDialog(preset = {}) {
  const versions = [...state.db.libraryVersions].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const products = [...state.db.products].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const latest = versions[0];
  const body = `
    <div class="form-grid">
      <div class="field span-2">
        <label>产品名称 <span style="color:var(--danger)">*</span></label>
        <input class="input" id="np-name" placeholder="例如：GW-X3 智能网关" maxlength="80" value="${esc(preset.name || '')}" />
      </div>
      <div class="field">
        <label>产品型号</label>
        <input class="input" id="np-code" placeholder="例如：GW-X3" maxlength="40" />
      </div>
      <div class="field">
        <label>客户 / 渠道</label>
        <input class="input" id="np-customer" placeholder="例如：某集成商" maxlength="60" />
      </div>
      <div class="field">
        <label>基准功能库版本</label>
        <select class="select" id="np-version">
          ${versions.length ? '' : `<option value="">工作副本（尚未发布版本）</option>`}
          ${versions
            .map(
              (version) =>
                `<option value="${esc(version.id)}" ${latest?.id === version.id ? 'selected' : ''}>v${esc(version.version)} · ${fmtDate(version.createdAt)} · ${version.featureCount} 项功能</option>`,
            )
            .join('')}
        </select>
      </div>
      <div class="field">
        <label>从已有配置单复制</label>
        <select class="select" id="np-copy">
          <option value="">不复制，按默认勾选创建</option>
          ${products.map((product) => `<option value="${esc(product.id)}">${esc(product.name)}（v${esc(product.baseVersion)}）</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label>填写人</label>
        <input class="input" id="np-author" placeholder="产品经理姓名（可选）" maxlength="40" />
      </div>
      <div class="field span-2">
        <label>备注</label>
        <textarea class="textarea" id="np-note" placeholder="项目背景、交付节点等（可选）"></textarea>
      </div>
    </div>
    <div class="notice">${icon('info')}<div>创建后会进入配置表，可以逐项勾选功能；改动会自动保存为草稿。</div></div>`;

  openModal({
    title: '新建配置单',
    sub: '选择产品经理要填写的全量功能表基准版本。',
    width: 'wide',
    body,
    footer: `
      <div class="spacer"></div>
      <button class="btn" data-cancel>取消</button>
      <button class="btn primary" data-ok>创建并开始填写</button>`,
    onMount(el, close) {
      const button = el.querySelector('[data-ok]');
      button.addEventListener('click', async () => {
        const name = el.querySelector('#np-name').value.trim();
        if (!name) return toast('请填写产品名称', 'warn');
        const copyId = el.querySelector('#np-copy').value;
        const copySource = copyId ? state.db.products.find((product) => product.id === copyId) : null;
        button.disabled = true;
        button.textContent = '创建中…';
        try {
          const payload = {
            name,
            code: el.querySelector('#np-code').value.trim(),
            customer: el.querySelector('#np-customer').value.trim(),
            note: el.querySelector('#np-note').value.trim(),
            baseVersionId: el.querySelector('#np-version').value || null,
            createdBy: el.querySelector('#np-author').value.trim(),
          };
          if (copySource) payload.selections = copySource.selections;
          const result = await api('/api/product', { method: 'POST', body: payload });
          toast('配置单已创建，开始勾选功能');
          close();
          await loadState();
          location.hash = `#/product/${result.product.id}`;
        } catch (error) {
          toast(error.message, 'error');
          button.disabled = false;
          button.textContent = '创建并开始填写';
        }
      });
      el.querySelector('[data-cancel]').addEventListener('click', close);
      setTimeout(() => el.querySelector('#np-name').focus(), 40);
    },
  });
}

/* ---------------------------- 导入 ---------------------------- */

export async function openImportPicker() {
  if (!(await ensureAdmin())) return;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.xlsx,.json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/json';
  input.style.display = 'none';
  document.body.appendChild(input);
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    const isJson = /\.json$/i.test(file.name);
    toast(`正在解析 ${file.name} …`, 'warn');
    try {
      let parse;
      if (isJson) {
        const text = await file.text();
        let data;
        try {
          data = JSON.parse(text);
        } catch {
          throw new Error('JSON 文件格式不正确');
        }
        if (data.schema === 'feature-config/v1') {
          data = {
            productId: data.product?.id || '',
            productName: data.product?.name || '',
            baseVersionId: data.library?.id || '',
            baseVersion: data.library?.version || '',
            customer: data.product?.customer || '',
            productCode: data.product?.code || '',
            selected: (data.features || []).map((feature) => ({
              id: feature.id,
              code: feature.code,
              name: feature.name,
              enabled: feature.enabled === true,
              value: feature.value,
              note: feature.note || '',
            })),
          };
        }
        if (!Array.isArray(data.selected)) throw new Error('无法识别的 JSON：缺少 selected 数组');
        data.fileName = file.name;
        parse = await api('/api/import/json', { method: 'POST', body: { data } });
      } else {
        const buffer = await file.arrayBuffer();
        parse = await api(`/api/import/xlsx?filename=${encodeURIComponent(file.name)}`, {
          method: 'POST',
          raw: buffer,
        });
      }
      openImportPreview(parse);
    } catch (error) {
      if (error.status === 401) toast('需要工程师口令才能导入', 'error');
      else toast(error.message || '导入失败', 'error');
    }
  });
  input.click();
}

function versionNameOf(parse) {
  const version = state.db.libraryVersions.find((item) => item.id === parse.baseVersionId);
  return version ? version.version : parse.baseVersion || '工作副本';
}

function featureNameById(id) {
  return state.db.features.find((feature) => feature.id === id)?.name || id;
}

export function openImportPreview(parse) {
  const existing = parse.productId ? state.db.products.find((product) => product.id === parse.productId) : null;
  const mode = existing ? 'update' : 'new';
  const conflicts = (parse.conflicts || []).map((pair) => `${featureNameById(pair.a)} ↔ ${featureNameById(pair.b)}`);
  const warnings = [...(parse.warnings || [])];
  if (parse.unknownIds?.length) {
    warnings.push(`未识别的功能ID：${parse.unknownIds.slice(0, 8).join('、')}${parse.unknownIds.length > 8 ? ' 等' : ''}`);
  }
  const body = `
    <div class="import-grid">
      <div class="ig"><div class="k">文件</div><div class="v" style="font-size:12.5px;word-break:break-all">${esc(parse.fileName || '—')}</div></div>
      <div class="ig"><div class="k">功能库版本</div><div class="v">v${esc(versionNameOf(parse))}</div></div>
      <div class="ig"><div class="k">启用功能</div><div class="v">${parse.selectedCount} <span class="muted small">项</span></div></div>
      <div class="ig"><div class="k">生效参数</div><div class="v">${parse.paramCount ?? 0} <span class="muted small">项</span></div></div>
      <div class="ig"><div class="k">未生效参数</div><div class="v ${parse.inactiveParamCount ? 'warn' : ''}">${parse.inactiveParamCount ?? 0}</div></div>
      <div class="ig"><div class="k">表格行数</div><div class="v">${parse.totalRows}</div></div>
      <div class="ig"><div class="k">自动补全依赖</div><div class="v ${parse.autoAdded?.length ? 'warn' : ''}">${parse.autoAdded?.length || 0}</div></div>
      <div class="ig"><div class="k">互斥冲突</div><div class="v ${conflicts.length ? 'bad' : ''}">${conflicts.length}</div></div>
      <div class="ig"><div class="k">前置未满足</div><div class="v ${parse.requiresBlocked?.length ? 'bad' : ''}">${parse.requiresBlocked?.length || 0}</div></div>
    </div>
    ${
      warnings.length
        ? `<div class="notice warn" style="margin-bottom:12px">${icon('alert')}<div>${warnings.map((item) => esc(item)).join('<br/>')}</div></div>`
        : ''
    }
    ${
      conflicts.length
        ? `<div class="notice danger" style="margin-bottom:12px">${icon('alert')}<div>以下互斥功能同时被选中：<br/>${conflicts.map((item) => esc(item)).join('<br/>')}<br/>导入后配置单会标记冲突，建议与产品经理确认。</div></div>`
        : ''
    }

    <div class="field-label" style="margin:4px 0 8px">导入方式</div>
    ${
      existing
        ? `<label class="radio-card"><input type="radio" name="imp-mode" value="update" ${mode === 'update' ? 'checked' : ''} />
            <div><div class="rt">更新已有配置单：${esc(existing.name)}</div><div class="rd">覆盖其功能选择，历史记录保留本次导入操作。</div></div></label>`
        : ''
    }
    <label class="radio-card"><input type="radio" name="imp-mode" value="new" ${mode === 'new' ? 'checked' : ''} />
      <div><div class="rt">作为新配置单导入</div><div class="rd">状态为「已提交」，可在配置单中继续调整。</div></div></label>

    <div class="field" style="margin-top:12px">
      <label>新配置单名称</label>
      <input class="input" id="imp-name" value="${esc(parse.productName || existing?.name || '导入的配置单')}" maxlength="80" />
    </div>
    <p class="small muted">导入基于功能库版本 v${esc(versionNameOf(parse))}；表中未出现的功能视为未勾选。</p>`;

  openModal({
    title: '导入配置结果',
    sub: '确认解析结果后写入配置单。',
    width: 'wide',
    body,
    footer: `
      <div class="spacer"></div>
      <button class="btn" data-cancel>取消</button>
      <button class="btn primary" data-ok>确认导入</button>`,
    onMount(el, close) {
      const button = el.querySelector('[data-ok]');
      button.addEventListener('click', async () => {
        const selectedMode = el.querySelector('input[name="imp-mode"]:checked')?.value || 'new';
        button.disabled = true;
        button.textContent = '导入中…';
        try {
          const result = await api('/api/import/apply', {
            method: 'POST',
            body: {
              token: parse.token,
              mode: selectedMode,
              productId: existing?.id,
              name: el.querySelector('#imp-name').value.trim(),
              by: existing ? undefined : '产品经理',
            },
          });
          toast('导入完成');
          close();
          await loadState();
          location.hash = `#/product/${result.product.id}`;
        } catch (error) {
          toast(error.message, 'error');
          button.disabled = false;
          button.textContent = '确认导入';
        }
      });
      el.querySelector('[data-cancel]').addEventListener('click', close);
    },
  });
}

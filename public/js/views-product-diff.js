import { state, api, icon, esc, fmtDate } from './core.js';

function diffValue(value) {
  if (value == null) return '—';
  if (typeof value === 'boolean') return value ? '启用' : '关闭';
  return esc(Array.isArray(value) ? JSON.stringify(value) : value === '' ? '""' : String(value));
}

export function renderProductDiff(route) {
  const product = state.db.products.find((item) => item.id === route.id);
  if (!product) {
    return {
      html: `<div class="card lock-card"><div class="ic">${icon('alert')}</div><h2>配置单不存在</h2><p>它可能已被删除。</p><a class="btn primary" href="#/products">返回配置单列表</a></div>`,
    };
  }
  const base = route.query.base || '';
  return {
    html: `
      <div class="page-head">
        <div>
          <a class="back-link" href="#/product/${esc(product.id)}">${icon('arrowLeft')} 返回配置单</a>
          <h1>功能差异报告</h1>
          <p class="sub" id="pd-sub">正在对比 ${esc(product.name)} 与基线…</p>
        </div>
        <div class="actions" id="pd-actions"></div>
      </div>
      <div id="pd-body"><div class="card"><div class="empty">加载中…</div></div></div>
    `,
    async mount(root) {
      const body = root.querySelector('#pd-body');
      const sub = root.querySelector('#pd-sub');
      const actions = root.querySelector('#pd-actions');
      const query = base ? `?base=${encodeURIComponent(base)}` : '';
      let data;
      try {
        data = await api(`/api/product/${encodeURIComponent(product.id)}/diff${query}`);
      } catch (error) {
        body.innerHTML = `<div class="card"><div class="empty">${esc(error.message)}</div></div>`;
        return;
      }
      sub.textContent = `${data.baseLabel} → ${data.targetLabel} · 生成于 ${fmtDate(data.generatedAt)}`;
      actions.innerHTML = `
        <a class="btn" href="/api/product/${esc(product.id)}/diff${query ? `${query}&` : '?'}format=html">${icon('printer')} 导出 HTML</a>
        <a class="btn" href="/api/product/${esc(product.id)}/diff${query ? `${query}&` : '?'}format=md">${icon('fileText')} 导出 Markdown</a>
        <a class="btn primary" href="#/product/${esc(product.id)}">${icon('edit')} 继续调整</a>`;

      const categoryName = (id) =>
        data.library?.categories?.find((category) => category.id === id)?.name ||
        state.db.categories.find((category) => category.id === id)?.name ||
        '未分类';

      body.innerHTML = `
        <div class="diff-summary">
          <div class="ds added"><div class="k">新增</div><div class="v">${data.counts.added}</div></div>
          <div class="ds removed"><div class="k">移除</div><div class="v">${data.counts.removed}</div></div>
          <div class="ds changed"><div class="k">变更</div><div class="v">${data.counts.changed || 0}</div></div>
          <div class="ds kept"><div class="k">保留</div><div class="v">${data.counts.kept}</div></div>
        </div>
        <div class="card">
          <div class="card-head">
            <h3>功能对比明细</h3>
            <span class="small muted">基线：${esc(data.baseLabel)}</span>
          </div>
          <div class="table-wrap">
            <table class="tbl diff-table">
              <thead><tr><th>状态</th><th>功能项</th><th>分类</th><th>优先级</th><th>基线值 / 备注</th><th>当前值 / 备注</th></tr></thead>
              <tbody>
                ${
                  data.rows.length
                    ? data.rows
                        .map((row) => {
                          const labels = { added: '新增', removed: '移除', changed: '变更', kept: '保留' };
                          return `<tr class="${row.status}">
                            <td><span class="diff-tag ${row.status}">${labels[row.status] || row.status}</span></td>
                            <td>
                              <div class="name">${esc(row.feature.name)}</div>
                              ${row.feature.instanceLabel ? `<div class="sub">${esc(row.feature.instanceLabel)}</div>` : ''}
                              <div class="code mono">${esc(row.feature.code || '—')} · ${esc(row.feature.id)}</div>
                            </td>
                            <td>${esc(categoryName(row.feature.categoryId))}</td>
                            <td>${esc(row.feature.priority || '—')}</td>
                            <td>${diffValue(row.baseValue)}<div class="sub">${esc(row.baseNote || '')}</div></td>
                            <td>${diffValue(row.value)}<div class="sub">${esc(row.note || '')}</div></td>
                          </tr>`;
                        })
                        .join('')
                    : '<tr><td colspan="6"><div class="empty">没有差异</div></td></tr>'
                }
              </tbody>
            </table>
          </div>
        </div>`;
    },
  };
}

import { state, api, icon, esc, fmtDate, resolveVersion } from './core.js';
import { isTree, resolveTreeMacros } from './tree.js';

const FIELD_LABELS = {
  type: '类型',
  name: '功能名称',
  code: '宏前缀/后缀',
  categoryId: '分类',
  priority: '优先级',
  status: '状态',
  defaultIncluded: '默认勾选',
  defaultValue: '默认值',
  min: '最小值',
  max: '最大值',
  step: '步长',
  unit: '单位',
  maxLength: '最大长度',
  placeholder: '输入提示',
  summary: '说明',
  parentId: '父功能',
  channelCount: '按数量生成子项',
  channelLabel: '子项标识',
  channelMax: '子项数量上限',
  dependencies: '依赖',
  conflicts: '互斥',
  requires: '前置条件',
};

export function renderVersionDiff(route) {
  const fromId = route.query.from;
  const toId = route.query.to;
  return {
    html: `
      <div class="page-head">
        <div>
          <a class="back-link" href="#/versions">${icon('arrowLeft')} 返回版本管理</a>
          <h1>功能库版本对比</h1>
          <p class="sub" id="vd-sub">正在加载差异…</p>
        </div>
        <div class="actions">
          <a class="btn" href="#/versions">${icon('tag')} 版本列表</a>
        </div>
      </div>
      <div id="vd-body"><div class="card"><div class="empty">加载中…</div></div></div>
    `,
    async mount(root) {
      const body = root.querySelector('#vd-body');
      const sub = root.querySelector('#vd-sub');
      if (!fromId || !toId) {
        body.innerHTML = `<div class="card"><div class="empty">请选择要对比的两个版本。</div></div>`;
        return;
      }
      let data;
      try {
        data = await api(`/api/library/diff?from=${encodeURIComponent(fromId)}&to=${encodeURIComponent(toId)}`);
      } catch (error) {
        body.innerHTML = `<div class="card"><div class="empty">${esc(error.message)}</div></div>`;
        return;
      }
      sub.textContent = `v${data.from.version}（${fmtDate(data.from.createdAt)}）→ v${data.to.version}（${fmtDate(data.to.createdAt)}）`;
      const targetVersion = resolveVersion(toId);
      const sourceVersion = resolveVersion(fromId);
      const targetMacros = targetVersion && isTree(targetVersion.features) ? resolveTreeMacros(targetVersion.features) : new Map();
      const sourceMacros = sourceVersion && isTree(sourceVersion.features) ? resolveTreeMacros(sourceVersion.features) : new Map();
      const fullMacroOf = (row) => {
        const macros = row.status === 'removed' ? sourceMacros : targetMacros;
        return macros.get(row.feature.id) || row.feature.code || '—';
      };
      const categoryName = (id) => {
        const found =
          targetVersion?.categories.find((category) => category.id === id) ||
          sourceVersion?.categories.find((category) => category.id === id);
        return found?.name || '未分类';
      };
      const featureName = (id) => {
        const found =
          targetVersion?.features.find((feature) => feature.id === id) ||
          sourceVersion?.features.find((feature) => feature.id === id);
        return found?.name || id;
      };
      const formatValue = (field, value) => {
        if (Array.isArray(value)) return value.map((id) => featureName(id)).join('、') || '—';
        if (typeof value === 'boolean') return value ? '是' : '否';
        if (field === 'categoryId') return categoryName(value);
        if (field === 'parentId') return value ? featureName(value) : '—';
        return value == null || value === '' ? '—' : String(value);
      };

      const render = (showSame) => {
        const rows = data.rows.filter((row) => showSame || row.status !== 'same');
        body.innerHTML = `
          <div class="diff-summary">
            <div class="ds added"><div class="k">新增功能</div><div class="v">${data.counts.added}</div></div>
            <div class="ds removed"><div class="k">移除功能</div><div class="v">${data.counts.removed}</div></div>
            <div class="ds changed"><div class="k">修改功能</div><div class="v" style="color:var(--warn)">${data.counts.changed}</div></div>
            <div class="ds kept"><div class="k">未变更</div><div class="v">${data.counts.same}</div></div>
          </div>
          <div class="card">
            <div class="card-head">
              <h3>差异明细</h3>
              <div class="actions">
                <label class="checkbox-line small"><input type="checkbox" id="show-same" ${showSame ? 'checked' : ''} /> 显示未变更项</label>
              </div>
            </div>
            <div class="table-wrap">
              <table class="tbl diff-table">
                <thead><tr><th>状态</th><th>功能项</th><th>分类</th><th>优先级</th><th>变更内容</th></tr></thead>
                <tbody>
                  ${
                    rows.length
                      ? rows
                          .map((row) => {
                            const labels = { added: '新增', removed: '移除', changed: '修改', same: '未变' };
                            return `<tr class="${row.status}">
                              <td><span class="diff-tag ${row.status}">${labels[row.status]}</span></td>
                              <td>
                                <div class="name">${esc(row.feature.name)}</div>
                                <div class="code mono">${esc(fullMacroOf(row))} · ${esc(row.feature.id)}</div>
                              </td>
                              <td>${esc(categoryName(row.feature.categoryId))}</td>
                              <td>${esc(row.feature.priority || '—')}</td>
                              <td>
                                ${
                                  row.status === 'changed'
                                    ? `<ul class="change-list">${row.changes
                                        .map(
                                          (change) =>
                                            `<li>${esc(FIELD_LABELS[change.field] || change.field)}：${esc(formatValue(change.field, change.from))} → ${esc(formatValue(change.field, change.to))}</li>`,
                                        )
                                        .join('')}</ul>`
                                    : row.status === 'added'
                                      ? '<span class="muted small">本版本新增</span>'
                                      : row.status === 'removed'
                                        ? '<span class="muted small">本版本移除</span>'
                                        : '<span class="muted small">—</span>'
                                }
                              </td>
                            </tr>`;
                          })
                          .join('')
                      : '<tr><td colspan="5"><div class="empty">没有可显示的差异</div></td></tr>'
                  }
                </tbody>
              </table>
            </div>
          </div>`;
        body.querySelector('#show-same')?.addEventListener('change', (event) => render(event.target.checked));
      };
      render(false);
    },
  };
}

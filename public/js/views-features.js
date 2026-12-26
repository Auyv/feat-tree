import {
  state,
  api,
  icon,
  esc,
  fmtDate,
  relTime,
  featureStatusBadge,
  priBadge,
  typeBadge,
  toast,
  ensureAdmin,
  requestRefresh,
  sortCats,
  sortFeats,
  featureType,
  TYPE_LABEL,
  openModal,
  confirmDialog,
} from './core.js';
import { isBranchFeature, macroSegmentOf, resolveTreeMacros } from './tree.js';

const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
const STATUSES = [
  { value: 'active', label: '启用' },
  { value: 'planned', label: '规划中' },
  { value: 'deprecated', label: '已废弃' },
];

function categoryName(id) {
  return state.db.categories.find((category) => category.id === id)?.name || '未分类';
}

function featureTree(categories) {
  const byId = new Map(state.db.features.map((f) => [f.id, { feature: f, children: [] }]));
  const roots = [];
  const order = new Map(categories.map((c, i) => [c.id, i]));
  const sorted = [...byId.values()].sort(
    ({ feature: a }, { feature: b }) =>
      (order.get(a.categoryId) ?? Infinity) - (order.get(b.categoryId) ?? Infinity) ||
      a.id.localeCompare(b.id, 'en', { numeric: true }),
  );
  for (const node of sorted) {
    const parent = byId.get(node.feature.parentId);
    (parent ? parent.children : roots).push(node);
  }
  return { roots, byId };
}

function constraintSummary(f) {
  const type = featureType(f);
  if (f.channelCount) {
    const label = f.channelLabel && f.channelLabel !== '项' ? `${f.channelLabel}1..${f.channelMax ?? 32}` : `最多 ${f.channelMax ?? 32} 组`;
    return `0 关闭 · ${label}`;
  }
  if (type === 'int') {
    const parts = [];
    if (f.min != null) parts.push(`≥ ${f.min}`);
    if (f.max != null) parts.push(`≤ ${f.max}`);
    return parts.join(' ');
  }
  if (type === 'string' && f.maxLength != null) return `≤ ${f.maxLength} 字符`;
  if (type === 'bool') return 'false (0) 关闭 · true (1) 启用';
  return '';
}

function treeHtml({ roots, byId }, folded) {
  const query = state.ui.featureSearch.trim().toLowerCase();
  const { featureCategory, featureStatus } = state.ui;
  const macros = resolveTreeMacros(state.db.features);
  let count = 0;

  function renderNode({ feature: f, children }, depth) {
    const descendants = children.map((child) => renderNode(child, depth + 1)).join('');
    const match =
      (featureCategory === 'all' || f.categoryId === featureCategory) &&
      (featureStatus === 'all' || f.status === featureStatus) &&
      (!query || [f.id, f.name, f.code, macros.get(f.id), f.summary, f.description, f.owner, ...(f.tags || [])].join(' ').toLowerCase().includes(query));
    if (!match && !descendants) return '';
    if (match) count += 1;

    const id = esc(f.id);
    const name = esc(f.name);
    const type = featureType(f);
    const collapsed = descendants && folded.has(f.id);
    const value = type === 'bool' ? (f.defaultIncluded ? '默认开启' : '默认关闭') : `默认 ${f.defaultValue === '' ? '空' : f.defaultValue ?? '—'}${f.unit ? ` ${f.unit}` : ''}`;
    const constraint = constraintSummary(f);
    const refs = [
      ['前置', f.requires],
      ['依赖', f.dependencies],
      ['互斥', f.conflicts],
    ]
      .map(([label, ids]) => (ids?.length ? `<span class="ref-pill">${label}：${esc(ids.map((k) => byId.get(k)?.feature.name || k).join('、'))}</span>` : ''))
      .join('');

    const title = `<span class="tree-name">${name}</span><code class="tree-id">${id}</code>${children.length ? `<span class="tree-size">${children.length} 子项</span>` : ''}`;
    return `<li class="tree-node ${depth ? 'is-child' : 'lib-group'} ${collapsed ? 'collapsed' : ''}" data-group="${id}">
      <div class="tree-row ${match ? '' : 'tree-ancestor'}" data-row="${id}" data-depth="${depth}" data-parent-id="${esc(f.parentId || '')}" style="--indent:${16 + depth * 28}px">
        <div class="tree-info">
          ${
            descendants
              ? `<button class="tree-title" data-lib-toggle="${id}" aria-expanded="${!collapsed}" aria-controls="tree-children-${id}">${icon('chevronDown', 'tree-chevron')}${title}</button>`
              : `<div class="tree-title tree-leaf">${title}</div>`
          }
          <div class="tree-meta">
            <code class="macro-chip">${esc(macros.get(f.id) || f.code)}</code>
            ${!depth ? `<span class="cat-chip">${esc(categoryName(f.categoryId))}</span>` : ''}
            ${f.summary ? `<span>${esc(f.summary)}</span>` : ''}
            ${refs}
          </div>
        </div>
        <div class="tree-value">
          <div class="tree-value-top">${typeBadge(f)}<span>${esc(value)}</span></div>
          ${constraint ? `<small>${esc(constraint)}</small>` : ''}
        </div>
        <div class="tree-status">${priBadge(f.priority)}${featureStatusBadge(f.status)}<span class="tree-time">${relTime(f.updatedAt)}</span></div>
        <div class="tree-actions">
          ${isBranchFeature(f) ? `<button class="btn sm" data-act="add-child" data-id="${id}" title="在「${name}」下添加子功能">${icon('plus')}子功能</button>` : ''}
          <button class="icon-btn" data-act="edit-feature" data-id="${id}" aria-label="编辑${name}" title="编辑">${icon('edit')}</button>
          <button class="icon-btn danger" data-act="delete-feature" data-id="${id}" aria-label="删除${name}" title="${children.length ? '递归删除整棵子树' : '删除'}">${icon('trash')}</button>
        </div>
      </div>
      ${descendants ? `<ul class="tree-children" id="tree-children-${id}" ${collapsed ? 'hidden' : ''}>${descendants}</ul>` : ''}
    </li>`;
  }

  const nodes = roots.map((root) => renderNode(root, 0)).join('');
  return {
    html: nodes ? `<ul class="library-tree" aria-label="功能树">${nodes}</ul>` : '<div class="empty">没有符合条件的功能项</div>',
    count,
  };
}

export function renderFeatures() {
  const categories = sortCats(state.db.categories);
  const tree = featureTree(categories);
  const branches = [...tree.byId.values()].filter((node) => node.children.length).map((node) => node.feature.id);
  state.ui.featureCollapsed ??= new Set(branches.filter((id) => id !== tree.roots[0]?.feature.id));
  const filteredCollapsed = new Set();
  const folded = () =>
    state.ui.featureSearch.trim() || state.ui.featureCategory !== 'all' || state.ui.featureStatus !== 'all'
      ? filteredCollapsed
      : state.ui.featureCollapsed;
  const locked = Boolean(state.meta.pinRequired) && !state.pin;
  const filtered = treeHtml(tree, folded());

  const options = [
    '<option value="all">全部分类</option>',
    ...categories.map((c) => `<option value="${esc(c.id)}" ${state.ui.featureCategory === c.id ? 'selected' : ''}>${esc(c.name)}</option>`),
  ].join('');
  const statusOptions = [
    '<option value="all">全部状态</option>',
    ...STATUSES.map((item) => `<option value="${item.value}" ${state.ui.featureStatus === item.value ? 'selected' : ''}>${item.label}</option>`),
  ].join('');

  return {
    html: `
      <div class="page-head">
        <div>
          <h1>功能库</h1>
          <p class="sub">${tree.roots.length} 个根模块 · 共 ${state.db.features.length} 项定义。布尔开关（0/1）与数量型整数项都可递归挂载子功能。</p>
        </div>
        <div class="actions">
          <a class="btn" href="/api/library/export?format=csv">${icon('download')} 导出 CSV</a>
          <button class="btn" data-act="manage-categories">${icon('grid')} 分类管理</button>
          <button class="btn primary" data-act="new-feature">${icon('plus')} 新建根功能</button>
        </div>
      </div>

      ${
        locked
          ? `<div class="notice" style="margin-bottom:14px">${icon('lock')}
              <div style="flex:1">当前为只读模式，维护功能树与分类需验证工程师口令。</div>
              <button class="btn sm" data-act="unlock">输入口令</button>
            </div>`
          : ''
      }

      <div class="card">
        <div class="toolbar">
          <div class="search">
            ${icon('search')}
            <input class="input" type="search" id="lib-search" placeholder="搜索编号（如 F03-01）、名称、C 宏或说明…" value="${esc(state.ui.featureSearch)}" />
          </div>
          <select class="select" id="lib-category" style="width:146px">${options}</select>
          <select class="select" id="lib-status" style="width:120px">${statusOptions}</select>
          <div class="spacer"></div>
          <button class="btn sm ghost" data-act="expand-all">全部展开</button>
          <button class="btn sm ghost" data-act="collapse-all">全部收起</button>
          <span class="small muted" id="lib-count" aria-live="polite">${filtered.count} / ${state.db.features.length} 项</span>
        </div>
        <div id="lib-groups">${filtered.html}</div>
      </div>
    `,
    mount(root) {
      const groups = root.querySelector('#lib-groups');
      const count = root.querySelector('#lib-count');
      const refreshTable = () => {
        const list = treeHtml(tree, folded());
        groups.innerHTML = list.html;
        count.textContent = `${list.count} / ${state.db.features.length} 项`;
      };
      root.querySelector('#lib-search').addEventListener('input', (event) => {
        state.ui.featureSearch = event.target.value;
        filteredCollapsed.clear();
        refreshTable();
      });
      root.querySelector('#lib-category').addEventListener('change', (event) => {
        state.ui.featureCategory = event.target.value;
        filteredCollapsed.clear();
        refreshTable();
      });
      root.querySelector('#lib-status').addEventListener('change', (event) => {
        state.ui.featureStatus = event.target.value;
        filteredCollapsed.clear();
        refreshTable();
      });
      groups.addEventListener('click', (event) => {
        const toggle = event.target.closest('[data-lib-toggle]');
        if (toggle) {
          const id = toggle.dataset.libToggle;
          const isCollapsed = !folded().delete(id);
          if (isCollapsed) folded().add(id);
          const node = toggle.closest('.tree-node');
          node.classList.toggle('collapsed', isCollapsed);
          node.querySelector(':scope > .tree-children').hidden = isCollapsed;
          toggle.setAttribute('aria-expanded', String(!isCollapsed));
          return;
        }
        const button = event.target.closest('[data-act]');
        if (!button) return;
        if (button.dataset.act === 'add-child') openFeatureEditor(null, button.dataset.id);
        if (button.dataset.act === 'edit-feature') openFeatureEditor(button.dataset.id);
        if (button.dataset.act === 'delete-feature') deleteFeature(button.dataset.id);
      });
      root.querySelector('[data-act="expand-all"]').addEventListener('click', () => {
        folded().clear();
        refreshTable();
      });
      root.querySelector('[data-act="collapse-all"]').addEventListener('click', () => {
        for (const id of branches) folded().add(id);
        refreshTable();
      });
      root.querySelector('[data-act="new-feature"]').addEventListener('click', () => openFeatureEditor());
      root.querySelector('[data-act="manage-categories"]').addEventListener('click', () => openCategoryManager());
      root.querySelector('[data-act="unlock"]')?.addEventListener('click', () => ensureAdmin());
    },
  };
}

function refPicker(kind, features, selected, macros = new Map()) {
  const items = features
    .map(
      (feature) => {
        const macro = macros.get(feature.id) || feature.code;
        return `
      <label class="rp-item" data-text="${esc(`${feature.name} ${macro}`.toLowerCase())}">
        <input type="checkbox" value="${esc(feature.id)}" ${selected.has(feature.id) ? 'checked' : ''} />
        <span>${esc(feature.name)}</span>
        <span class="code">${esc(macro)}</span>
      </label>`;
      },
    )
    .join('');
  return `
    <div class="ref-picker" data-ref="${kind}">
      <div class="rp-head">
        <input class="input" placeholder="筛选布尔功能开关…" data-ref-search />
      </div>
      <div class="rp-list">
        ${items || '<div class="rp-empty">没有可选的布尔功能</div>'}
        <div class="rp-empty" data-empty hidden>没有匹配项</div>
      </div>
    </div>`;
}

export async function openFeatureEditor(id, parentId = '') {
  if (!(await ensureAdmin())) return;
  const existing = id ? state.db.features.find((f) => f.id === id) : null;
  const parent = state.db.features.find((f) => f.id === (existing?.parentId || parentId));
  const macros = resolveTreeMacros(state.db.features);
  const parentMacro = parent ? macros.get(parent.id) || parent.code || '' : '';
  const initialCode = parent && existing ? macroSegmentOf(existing, parentMacro) : existing?.code || '';
  const categories = sortCats(state.db.categories);
  if (!categories.length) {
    toast('请先在「分类管理」中创建功能分类', 'warn');
    return;
  }
  const others = sortFeats(state.db.features.filter((f) => f.id !== id), state.db.categories);
  const boolOthers = others.filter((f) => featureType(f) === 'bool');
  const childCount = existing ? state.db.features.filter((f) => f.parentId === existing.id).length : 0;
  const initialType = existing ? featureType(existing) : parent ? 'string' : 'int';
  const initialCountEnabled = existing?.channelCount || childCount > 0 || (!existing && !parent);
  const boolDefault = existing?.channelCount ? existing.defaultValue === 1 : existing?.defaultIncluded === true;
  const intDefault = existing?.type === 'bool' ? Number(boolDefault) : existing?.defaultValue ?? (initialCountEnabled ? 1 : 0);
  const draft = {
    dependencies: new Set(existing?.dependencies || []),
    conflicts: new Set(existing?.conflicts || []),
    requires: new Set(existing?.requires || []),
  };
  const hasAdvanced = Boolean(
    existing &&
      (existing.description ||
        existing.note ||
        existing.owner ||
        existing.tags?.length ||
        draft.requires.size ||
        draft.dependencies.size ||
        draft.conflicts.size),
  );

  const body = `
    <div class="form-grid">
      <div class="field">
        <label>功能名称 <span class="req">*</span></label>
        <input class="input" data-f="name" value="${esc(existing?.name || '')}" placeholder="例如：CAN 通道数 / 波特率" maxlength="80" />
      </div>
      <div class="field">
        <label>${parent ? 'C 宏后缀' : 'C 宏定义（根前缀）'} <span class="req">*</span></label>
        <input class="input mono" data-f="code" value="${esc(initialCode)}" placeholder="${parent ? '例如：CHANNELS' : '例如：CFG_CAN'}" />
        <span class="hint" data-macro-preview></span>
      </div>
      <div class="field">
        <label>配置项类型 <span class="req">*</span></label>
        <select class="select" data-f="type">
          ${(childCount ? ['int', 'bool'] : ['int', 'string', 'bool'])
            .map(
              (type) =>
                `<option value="${type}" ${initialType === type ? 'selected' : ''}>${TYPE_LABEL[type]}${type === 'int' ? '（数字 / 数量组）' : type === 'string' ? '（文本参数）' : '（bool 功能开关）'}</option>`,
            )
            .join('')}
        </select>
      </div>
      <div class="field">
        <label>所属分类 <span class="req">*</span></label>
        <select class="select" data-f="categoryId" ${parent ? 'disabled' : ''}>
          ${categories
            .map(
              (c) =>
                `<option value="${esc(c.id)}" ${(parent?.categoryId || existing?.categoryId) === c.id ? 'selected' : ''}>${esc(c.name)}</option>`,
            )
            .join('')}
        </select>
        ${parent ? '<span class="hint">自动继承父功能所属分类</span>' : ''}
      </div>

      <div class="field span-2" data-type-group="int">
        <label class="checkbox-line highlight-check">
          <input type="checkbox" data-f="channelCount" ${initialCountEnabled ? 'checked' : ''} ${childCount ? 'disabled' : ''} />
          <span><b>按数量生成子项</b>（0 表示停用，≥1 表示使能并生成对应组数的下级子功能）</span>
        </label>
        ${childCount ? `<span class="hint">已有 ${childCount} 个子功能。如只需控制开关，可将配置项类型改为布尔。</span>` : ''}
      </div>
      <div class="field" data-type-group="int" data-channel-config>
        <label>子项实例前缀</label>
        <input class="input mono" data-f="channelLabel" value="${esc(existing?.channelLabel || '项')}" maxlength="8" placeholder="例如：CH / APN / 项" />
      </div>
      <div class="field" data-type-group="int" data-channel-config>
        <label>子项数量上限（1–32）</label>
        <input class="input" type="number" data-f="channelMax" value="${existing?.channelMax ?? 32}" min="1" max="32" />
      </div>

      <div class="field" data-type-group="int">
        <label>默认值 <span class="req">*</span></label>
        <input class="input" type="number" data-f="defaultValue" value="${esc(intDefault)}" />
      </div>
      <div class="field" data-type-group="int">
        <label>单位</label>
        <input class="input" data-f="unit" value="${esc(existing?.unit || '')}" placeholder="例如：bps、ms、组" maxlength="12" />
      </div>
      <div class="field" data-type-group="int" data-plain-int>
        <label>最小值</label>
        <input class="input" type="number" data-f="min" value="${existing?.min ?? ''}" placeholder="不限制" />
      </div>
      <div class="field" data-type-group="int" data-plain-int>
        <label>最大值</label>
        <input class="input" type="number" data-f="max" value="${existing?.max ?? ''}" placeholder="不限制" />
      </div>
      <div class="field" data-type-group="int" data-plain-int>
        <label>步长</label>
        <input class="input" type="number" data-f="step" value="${existing?.step ?? ''}" placeholder="默认 1" min="1" />
      </div>

      <div class="field" data-type-group="string">
        <label>默认文本</label>
        <input class="input" data-f="defaultValue" value="${esc(existing?.defaultValue ?? '')}" maxlength="1000" placeholder="留空表示默认空字符串" />
      </div>
      <div class="field" data-type-group="string">
        <label>最大长度</label>
        <input class="input" type="number" data-f="maxLength" value="${existing?.maxLength ?? ''}" placeholder="不限制" min="1" max="1000" />
      </div>
      <div class="field span-2" data-type-group="string">
        <label>输入占位提示</label>
        <input class="input" data-f="placeholder" value="${esc(existing?.placeholder || '')}" maxlength="200" placeholder="例如：STM32H743VIT6" />
      </div>

      <div class="field span-2" data-type-group="bool">
        <label>默认值 <span class="req">*</span></label>
        <select class="select" data-f="defaultIncluded">
          <option value="0" ${!boolDefault ? 'selected' : ''}>false (0) 关闭</option>
          <option value="1" ${boolDefault ? 'selected' : ''}>true (1) 启用</option>
        </select>
        <span class="hint">启用时展开一组子功能，关闭时不生成子项。</span>
      </div>

      <div class="field span-2">
        <label>简短说明</label>
        <input class="input" data-f="summary" value="${esc(existing?.summary || '')}" placeholder="显示在配置表中的填写提示（可选）" maxlength="200" />
      </div>
      <div class="field">
        <label>优先级</label>
        <select class="select" data-f="priority">
          ${PRIORITIES.map((p) => `<option value="${p}" ${(existing?.priority || 'P2') === p ? 'selected' : ''}>${p}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label>生命周期状态</label>
        <select class="select" data-f="status">
          ${STATUSES.map((item) => `<option value="${item.value}" ${(existing?.status || 'active') === item.value ? 'selected' : ''}>${item.label}</option>`).join('')}
        </select>
      </div>
    </div>

    <details class="form-advanced" ${hasAdvanced ? 'open' : ''}>
      <summary>高级属性与约束（前置/互斥关系、详细说明、标签与内部备注）</summary>
      <div class="form-grid" style="margin-top:12px">
        ${
          boolOthers.length
            ? `
            <div class="field span-2">
              <label>前置条件 <span class="ref-count" data-count="requires">已选 ${draft.requires.size}</span></label>
              ${refPicker('requires', boolOthers, draft.requires, macros)}
            </div>
            <div class="field" data-type-group="bool">
              <label>依赖功能 <span class="ref-count" data-count="dependencies">已选 ${draft.dependencies.size}</span></label>
              ${refPicker('dependencies', boolOthers, draft.dependencies, macros)}
            </div>
            <div class="field" data-type-group="bool">
              <label>互斥功能 <span class="ref-count" data-count="conflicts">已选 ${draft.conflicts.size}</span></label>
              ${refPicker('conflicts', boolOthers, draft.conflicts, macros)}
            </div>`
            : `<div class="field span-2"><span class="hint">当前功能库没有其他布尔开关项，无需设置前置、依赖或互斥约束。</span></div>`
        }
        <div class="field span-2">
          <label>详细技术说明</label>
          <textarea class="textarea" data-f="description" placeholder="功能边界、软硬件前提等（可选）">${esc(existing?.description || '')}</textarea>
        </div>
        <div class="field">
          <label>标签</label>
          <input class="input" data-f="tags" value="${esc((existing?.tags || []).join(', '))}" placeholder="逗号分隔（可选）" />
        </div>
        <div class="field">
          <label>研发负责人</label>
          <input class="input" data-f="owner" value="${esc(existing?.owner || '')}" placeholder="可选" maxlength="40" />
        </div>
        <div class="field span-2" style="margin-bottom:0">
          <label>研发内部备注</label>
          <textarea class="textarea" data-f="note" placeholder="仅在功能库内部可见，不进入外部配置表">${esc(existing?.note || '')}</textarea>
        </div>
      </div>
    </details>`;

  openModal({
    title: existing ? `编辑功能项 · ${esc(existing.name)}` : parent ? `新建子功能 · ${esc(parent.name)}` : '新建根功能',
    sub: existing
      ? `编号 ${esc(existing.id)} · 创建于 ${fmtDate(existing.createdAt)}`
      : parent
        ? `挂载于 ${esc(parent.id)} 下，系统自动分配递增编号（如 ${esc(parent.id)}-01）。`
        : '自动分配根编号（F01、F02…）。布尔开关启用后可挂载 1 组子功能；数量型整数项可挂载 N 组子功能。',
    width: 'wide',
    body,
    footer: `
      <div class="spacer"></div>
      <button class="btn" data-cancel type="button">取消</button>
      <button class="btn primary" data-save type="button">${existing ? '保存修改' : '创建功能项'}</button>`,
    onMount(el, close) {
      el.querySelectorAll('.ref-picker').forEach((picker) => {
        const search = picker.querySelector('[data-ref-search]');
        const items = [...picker.querySelectorAll('.rp-item')];
        const empty = picker.querySelector('[data-empty]');
        search?.addEventListener('input', () => {
          const q = search.value.trim().toLowerCase();
          let visible = 0;
          for (const item of items) {
            const hit = !q || item.dataset.text.includes(q);
            item.hidden = !hit;
            if (hit) visible += 1;
          }
          if (empty) empty.hidden = visible > 0 || !items.length;
        });
        picker.querySelectorAll('.rp-item input').forEach((checkbox) => {
          checkbox.addEventListener('change', () => {
            const kind = picker.dataset.ref;
            if (checkbox.checked) draft[kind].add(checkbox.value);
            else draft[kind].delete(checkbox.value);
            picker.closest('.field').querySelector(`[data-count="${kind}"]`).textContent = `已选 ${draft[kind].size}`;
          });
        });
      });

      const codeInput = el.querySelector('[data-f="code"]');
      const macroPreview = el.querySelector('[data-macro-preview]');
      const normalizedCode = () => codeInput.value.trim().replace(/[\s-]+/g, '_').toUpperCase();
      const updateMacroPreview = () => {
        const value = normalizedCode();
        if (!value) {
          macroPreview.textContent = parent ? `完整宏将自动拼接为 ${parentMacro}_后缀` : '宏需以字母开头，例如 CFG_CAN';
          return;
        }
        let full = value;
        if (parent && !value.startsWith(`${parentMacro}_`) && !/^CFG(?:_|$)/.test(value)) full = `${parentMacro}_${value}`;
        const legacy = parent && /^CFG(?:_|$)/.test(value) && !value.startsWith(`${parentMacro}_`);
        macroPreview.textContent = `完整宏：${full}${legacy ? '（兼容旧版完整宏；改填后缀可启用自动拼接）' : ''}`;
      };
      codeInput.addEventListener('input', updateMacroPreview);
      codeInput.addEventListener('blur', () => {
        codeInput.value = normalizedCode();
        updateMacroPreview();
      });
      updateMacroPreview();

      const typeSelect = el.querySelector('[data-f="type"]');
      const channelCountInput = el.querySelector('[data-f="channelCount"]');
      const syncTypeFields = () => {
        const type = typeSelect.value;
        el.querySelectorAll('[data-type-group]').forEach((node) => {
          const tokens = node.dataset.typeGroup.split(/\s+/);
          node.classList.toggle('hidden', !tokens.includes(type));
        });
        const channelOn = type === 'int' && channelCountInput.checked;
        el.querySelectorAll('[data-channel-config]').forEach((node) => node.classList.toggle('hidden', !channelOn));
        el.querySelectorAll('[data-plain-int]').forEach((node) => node.classList.toggle('hidden', type !== 'int' || channelOn));
      };
      typeSelect.addEventListener('change', () => {
        const summary = el.querySelector('[data-f="summary"]');
        const countHint = '0 关闭，填写正整数生成对应数量的子配置。';
        const boolHint = 'false (0) 关闭，true (1) 启用并展开一组子功能。';
        if (summary.value === countHint && typeSelect.value === 'bool') summary.value = boolHint;
        else if (summary.value === boolHint && typeSelect.value === 'int') summary.value = countHint;
        syncTypeFields();
      });
      channelCountInput.addEventListener('change', syncTypeFields);
      syncTypeFields();

      const saveButton = el.querySelector('[data-save]');
      saveButton.addEventListener('click', async () => {
        const type = typeSelect.value;
        const value = (name) => {
          const scoped = el.querySelector(`[data-type-group~="${type}"] [data-f="${name}"]`);
          const node = scoped || el.querySelector(`[data-f="${name}"]`);
          return node?.value.trim() || '';
        };
        const payload = {
          id: existing?.id,
          type,
          name: value('name'),
          code: value('code').replace(/[\s-]+/g, '_').toUpperCase(),
          categoryId: value('categoryId'),
          priority: value('priority'),
          status: value('status'),
          summary: value('summary'),
          description: value('description'),
          requires: [...draft.requires],
          tags: value('tags').split(/[,，\s]+/).filter(Boolean),
          owner: value('owner'),
          note: value('note'),
          parentId: existing?.parentId || parent?.id || '',
        };
        if (type === 'bool') {
          payload.defaultIncluded = value('defaultIncluded') === '1';
          payload.dependencies = [...draft.dependencies];
          payload.conflicts = [...draft.conflicts];
        } else {
          payload.defaultIncluded = false;
          payload.dependencies = [];
          payload.conflicts = [];
        }
        if (type === 'int') {
          const defaultValue = Number(value('defaultValue'));
          if (!Number.isInteger(defaultValue)) return toast('默认值必须是整数', 'warn');
          payload.defaultValue = defaultValue;
          payload.unit = value('unit');
          payload.channelCount = channelCountInput.checked || childCount > 0;
          if (payload.channelCount) {
            payload.channelLabel = value('channelLabel') || '项';
            payload.channelMax = Number(value('channelMax') || 32);
            if (!(payload.channelMax >= 1)) return toast('子项数量上限必须大于 0', 'warn');
          } else {
            for (const key of ['min', 'max', 'step']) {
              const raw = value(key);
              if (raw !== '') {
                const num = Number(raw);
                if (!Number.isFinite(num)) return toast(`${key === 'min' ? '最小值' : key === 'max' ? '最大值' : '步长'}必须是数字`, 'warn');
                payload[key] = num;
              }
            }
            if (payload.min != null && payload.max != null && payload.min > payload.max) return toast('最小值不能大于最大值', 'warn');
          }
        } else if (type === 'string') {
          payload.defaultValue = value('defaultValue');
          const maxLength = value('maxLength');
          if (maxLength !== '') {
            payload.maxLength = Number(maxLength);
            if (!(payload.maxLength > 0)) return toast('最大长度必须大于 0', 'warn');
          }
          payload.placeholder = value('placeholder');
          payload.channelCount = false;
        } else {
          payload.channelCount = false;
        }

        if (!payload.name) return toast('请填写功能名称', 'warn');
        if (!/^[A-Z][A-Z0-9_]*$/.test(payload.code)) return toast('宏定义格式不正确（需大写字母开头，仅含字母、数字与下划线）', 'warn');
        if (!payload.categoryId) return toast('请选择分类', 'warn');

        saveButton.disabled = true;
        saveButton.textContent = '保存中…';
        try {
          await api('/api/feature', { method: 'POST', body: payload });
          toast(existing ? '功能项已保存' : '功能项已创建');
          close();
          requestRefresh();
        } catch (error) {
          toast(error.message, 'error');
          saveButton.disabled = false;
          saveButton.textContent = existing ? '保存修改' : '创建功能项';
        }
      });
      el.querySelector('[data-cancel]').addEventListener('click', close);
      setTimeout(() => el.querySelector('[data-f="name"]')?.focus(), 30);
    },
  });
}

async function deleteFeature(id) {
  if (!(await ensureAdmin())) return;
  const feature = state.db.features.find((item) => item.id === id);
  if (!feature) return;

  const branch = [];
  const seen = new Set();
  const queue = [id];
  while (queue.length) {
    const current = queue.shift();
    if (seen.has(current)) continue;
    seen.add(current);
    const item = state.db.features.find((entry) => entry.id === current);
    if (item) branch.push(item);
    for (const child of state.db.features.filter((entry) => entry.parentId === current)) queue.push(child.id);
  }
  const removalIds = new Set(branch.map((item) => item.id));
  const externalRefs = [];
  for (const item of state.db.features) {
    if (removalIds.has(item.id)) continue;
    const dependencyHits = (item.dependencies || []).filter((refId) => removalIds.has(refId));
    const requireHits = (item.requires || []).filter((refId) => removalIds.has(refId));
    if (dependencyHits.length) externalRefs.push(`「${item.name}」依赖被删除项`);
    if (requireHits.length) externalRefs.push(`「${item.name}」以被删除项为前置条件`);
  }
  if (externalRefs.length) {
    toast(`无法递归删除：${[...new Set(externalRefs)].slice(0, 3).join('；')}，请先解除引用`, 'error');
    return;
  }

  const preview = branch
    .slice(0, 8)
    .map((item) => `• ${esc(item.name)} <code class="mono">${esc(item.id)}</code>`)
    .join('<br/>');
  const more = branch.length > 8 ? `<br/>… 以及另外 ${branch.length - 8} 项` : '';
  const ok = await confirmDialog({
    title: branch.length > 1 ? '递归删除功能树' : '删除功能项',
    message: `确定删除以下 <b>${branch.length}</b> 项功能吗？<br/><br/>${preview}${more}<br/><br/>已发布的版本快照不受影响；本次操作会作为一条审计记录，可整体还原。`,
    confirmText: branch.length > 1 ? `递归删除 ${branch.length} 项` : '确认删除',
    danger: true,
  });
  if (!ok) return;
  try {
    const result = await api('/api/feature/delete', { method: 'POST', body: { id } });
    toast(result.removedCount > 1 ? `已递归删除 ${result.removedCount} 项功能` : '功能项已删除');
    if (result.affectedProducts?.length) {
      toast(`已同步更新 ${result.affectedProducts.length} 份工作副本配置单`, 'warn');
    }
    requestRefresh();
  } catch (error) {
    toast(error.message, 'error');
  }
}

export async function openCategoryManager() {
  if (!(await ensureAdmin())) return;
  let categories = sortCats(state.db.categories);
  return openModal({
    title: '分类管理',
    sub: '分类决定根模块在配置表中的排列顺序。修改名称或说明在失焦时自动保存。',
    width: 'wide',
    body: `
      <div id="cat-rows"></div>
      <div style="display:flex;gap:8px;margin-top:14px">
        <input class="input" id="new-cat-name" placeholder="新分类名称，例如：显示与交互" maxlength="40" />
        <button class="btn primary" id="add-cat" type="button">添加分类</button>
      </div>`,
    footer: `<div class="spacer"></div><button class="btn primary" data-done type="button">完成</button>`,
    onMount(el, close) {
      const rows = el.querySelector('#cat-rows');
      const renderRows = () => {
        rows.innerHTML =
          categories
            .map(
              (category, index) => `
          <div class="cat-mgr-row" data-cat="${esc(category.id)}">
            <div class="cat-mgr-sort">
              <button class="icon-btn" data-move="up" title="上移" ${index === 0 ? 'disabled' : ''}>↑</button>
              <button class="icon-btn" data-move="down" title="下移" ${index === categories.length - 1 ? 'disabled' : ''}>↓</button>
            </div>
            <input class="input" data-name value="${esc(category.name)}" maxlength="40" />
            <input class="input" data-desc value="${esc(category.description || '')}" placeholder="分类说明（可选）" maxlength="200" />
            <code class="inline-chip">${esc(category.id)}</code>
            <button class="icon-btn danger" data-del title="删除">${icon('trash')}</button>
          </div>`,
            )
            .join('') || '<div class="empty">还没有分类，请先添加。</div>';

        rows.querySelectorAll('[data-cat]').forEach((row) => {
          const catId = row.dataset.cat;
          const saveCat = async (patch, revertEl, oldVal) => {
            const category = categories.find((item) => item.id === catId);
            if (!category) return;
            try {
              await api('/api/category', { method: 'POST', body: { id: catId, name: category.name, description: category.description, order: category.order, ...patch } });
              Object.assign(category, patch);
            } catch (error) {
              toast(error.message, 'error');
              if (revertEl) revertEl.value = oldVal;
            }
          };
          row.querySelector('[data-name]').addEventListener('blur', (event) => {
            const category = categories.find((item) => item.id === catId);
            const name = event.target.value.trim();
            if (category && name && name !== category.name) saveCat({ name }, event.target, category.name);
          });
          row.querySelector('[data-desc]').addEventListener('blur', (event) => {
            const category = categories.find((item) => item.id === catId);
            const description = event.target.value.trim();
            if (category && description !== (category.description || '')) saveCat({ description });
          });
          row.querySelector('[data-del]').addEventListener('click', async () => {
            const category = categories.find((item) => item.id === catId);
            const ok = await confirmDialog({
              title: '删除分类',
              message: `确定删除分类「${esc(category.name)}」吗？分类下需无关联功能项。`,
              confirmText: '删除',
              danger: true,
            });
            if (!ok) return;
            try {
              await api('/api/category/delete', { method: 'POST', body: { id: catId } });
              categories = categories.filter((item) => item.id !== catId);
              renderRows();
              toast('分类已删除');
            } catch (error) {
              toast(error.message, 'error');
            }
          });
          row.querySelectorAll('[data-move]').forEach((button) => {
            button.addEventListener('click', async () => {
              const index = categories.findIndex((item) => item.id === catId);
              const target = button.dataset.move === 'up' ? index - 1 : index + 1;
              if (target < 0 || target >= categories.length) return;
              [categories[index], categories[target]] = [categories[target], categories[index]];
              renderRows();
              try {
                await api('/api/category/reorder', { method: 'POST', body: { order: categories.map((item) => item.id) } });
              } catch (error) {
                toast(error.message, 'error');
              }
            });
          });
        });
      };

      renderRows();
      el.querySelector('#add-cat').addEventListener('click', async () => {
        const input = el.querySelector('#new-cat-name');
        const name = input.value.trim();
        if (!name) return toast('请输入分类名称', 'warn');
        try {
          const result = await api('/api/category', { method: 'POST', body: { name } });
          categories = sortCats(result.categories);
          input.value = '';
          renderRows();
          toast('分类已添加');
        } catch (error) {
          toast(error.message, 'error');
        }
      });
      el.querySelector('#new-cat-name').addEventListener('keydown', (event) => {
        if (event.key === 'Enter') el.querySelector('#add-cat').click();
      });
      el.querySelector('[data-done]').addEventListener('click', () => {
        close();
        requestRefresh();
      });
    },
  });
}

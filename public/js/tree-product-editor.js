import {
  icon,
  esc,
  toast,
  sortCats,
  featureType,
  defaultValueOf,
  isChannelCount,
  typeBadge,
  priBadge,
} from './core.js';
import { analyzeTreeSelection, branchCountOf, instanceKey, isBranchFeature, macroWithInstancePath, materializeTree, resolveTreeMacros } from './tree.js';

export function createTreeProductEditor(form, byId, folded, markDirty, rerenderList) {
  const { features, categories } = form.library;
  const children = new Map();
  for (const f of features) {
    const parent = f.parentId || '';
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(f);
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  }
  const macros = resolveTreeMacros(features);
  const branchValue = (f, entry) => branchCountOf(f, entry);

  const order = new Map(sortCats(categories).map((cat, i) => [cat.id, i]));
  const roots = children.get('') || [];
  roots.sort((a, b) => (order.get(a.categoryId) ?? Infinity) - (order.get(b.categoryId) ?? Infinity));
  form.collapsed = new Set(roots.slice(1).filter(isBranchFeature).map((f) => f.id));

  const normalize = (values) => analyzeTreeSelection(features, values, { expand: true }).selections;
  form.selections = normalize(form.selections);

  const definition = (key) => byId.get(key.split('@')[0]);
  const summary = () => `配置实例 <b>${Object.keys(form.selections).length}</b>`;
  const navCount = (f) => {
    if (featureType(f) === 'bool') return (children.get(f.id) || []).length ? (form.selections[f.id]?.enabled ? '已启用' : '已停用') : '开关';
    if (!isChannelCount(f)) return '1 项';
    const val = Number(form.selections[f.id]?.value || 0);
    return val === 0 ? '已停用' : `${val} 组`;
  };
  const navValue = (f) => (isBranchFeature(f) ? branchValue(f, form.selections[f.id]) : 1);
  const nav = roots
    .map((f) => {
      const val = navValue(f);
      return `<a href="#" data-jump="${esc(f.id)}">
        <span>${esc(f.name)}</span>
        <span class="n ${val > 0 ? 'has' : ''}" data-nav-count="${esc(f.id)}">${navCount(f)}</span>
      </a>`;
    })
    .join('');

  function instanceDisplayName(key) {
    const [id, suffix] = String(key).split('@');
    const name = byId.get(id)?.name || id;
    return suffix ? `${name} (@${suffix})` : name;
  }

  function validationState() {
    return analyzeTreeSelection(features, form.selections, { expand: false });
  }

  function validationHtml() {
    const { conflicts, requiresBlocked } = validationState();
    if (!conflicts.length && !requiresBlocked.length) return '';
    return `
      ${
        conflicts.length
          ? `<div class="notice danger" style="margin-bottom:12px">${icon('alert')}<div><b>存在互斥功能同时启用：</b>${conflicts
              .map(({ a, b }) => `${esc(instanceDisplayName(a))} ↔ ${esc(instanceDisplayName(b))}`)
              .join('；')}</div></div>`
          : ''
      }
      ${
        requiresBlocked.length
          ? `<div class="notice warn" style="margin-bottom:12px">${icon('alert')}<div><b>前置条件未满足：</b>${requiresBlocked
              .map(({ id, missing }) => `${esc(instanceDisplayName(id))}（需先启用 ${missing.map((m) => esc(instanceDisplayName(m))).join('、')}）`)
              .join('；')}</div></div>`
          : ''
      }`;
  }

  function updateCounts() {
    const text = summary();
    for (const el of document.querySelectorAll('#head-count, #tool-count')) el.innerHTML = text;
    for (const el of document.querySelectorAll('[data-nav-count]')) {
      const f = byId.get(el.dataset.navCount);
      if (!f) continue;
      el.textContent = navCount(f);
      const val = navValue(f);
      el.classList.toggle('has', val > 0);
    }
    const banner = document.querySelector('#validation-banner');
    if (banner) banner.innerHTML = validationHtml();
  }

  function rangeHint(f) {
    if (isChannelCount(f)) return '';
    if (featureType(f) === 'int') {
      const parts = [];
      if (f.min != null) parts.push(`≥ ${f.min}`);
      if (f.max != null) parts.push(`≤ ${f.max}`);
      return parts.join(' · ');
    }
    if (featureType(f) === 'string' && f.maxLength != null) return `最长 ${f.maxLength} 字符`;
    return '';
  }

  function field(f, key, entry) {
    const type = featureType(f);
    const attr = `aria-label="${esc(f.name)} ${esc(key)}"`;
    if (type === 'bool') {
      return `<label class="tp-switch">
        <input type="checkbox" data-tree-value="${esc(key)}" ${attr} ${entry.enabled ? 'checked' : ''} />
        <span class="tp-switch-track"></span>
        <span class="tp-switch-text">${entry.enabled ? 'true (1)' : 'false (0)'}</span>
      </label>`;
    }
    if (isChannelCount(f)) {
      const max = Number(f.channelMax) || 32;
      const stopped = entry.value === 0;
      return `<label class="tp-value tp-counter ${stopped ? 'is-zero' : ''}">
        <span class="tp-prefix">数量</span>
        <input class="param-input" type="number" min="0" max="${max}" step="1" required data-tree-count="${esc(key)}" ${attr} value="${entry.value}" />
        <span class="tp-suffix">${stopped ? '已停用' : `/ ${max} 组`}</span>
      </label>`;
    }
    const attributes =
      type === 'int'
        ? `type="number" required step="${esc(f.step || 1)}" ${f.min != null ? `min="${esc(f.min)}"` : ''} ${f.max != null ? `max="${esc(f.max)}"` : ''}`
        : `type="text" ${f.maxLength != null ? `maxlength="${esc(f.maxLength)}"` : ''} placeholder="${esc(f.placeholder || '请输入')}"`;
    return `<div class="tp-value">
      <input class="param-input ${type === 'string' ? 'is-string' : ''}" ${attributes} ${attr} data-tree-value="${esc(key)}" value="${esc(entry.value)}" />
      ${f.unit ? `<span class="tp-unit">${esc(f.unit)}</span>` : ''}
    </div>`;
  }

  function macroWithPath(f, path) {
    return macroWithInstancePath(features, macros, f.id, path);
  }

  function listHtml() {
    const query = form.search.trim().toLowerCase();
    const contains = (...parts) => parts.join(' ').toLowerCase().includes(query);
    const closed = folded();
    const disclosure = (key, text) =>
      `<button type="button" class="tp-toggle" data-tree-toggle="${esc(key)}" aria-expanded="${!closed.has(key)}">${icon('chevronDown', 'chev')}${text}</button>`;
    const body = (key, html) => `<div class="tp-body" ${closed.has(key) ? 'hidden' : ''}>${html}</div>`;

    function renderNode(f, path, matchParent) {
      const key = instanceKey(f.id, path);
      const entry = form.selections[key];
      if (!entry || (form.onlySelected && (entry.enabled === false || (isChannelCount(f) && !entry.value)))) return '';
      const matches = matchParent || contains(f.name, f.code, macros.get(f.id), key, f.summary, f.description, entry.value, entry.note);
      const nodes = children.get(f.id) || [];
      const groups = [];

      if (isBranchFeature(f) && nodes.length) {
        const branchSize = branchValue(f, entry);
        for (let n = 1; n <= branchSize; n += 1) {
          const groupKey = `${key}:${n}`;
          const childPath = [...path, n];
          const label = featureType(f) === 'bool' ? '启用配置' : !f.channelLabel || f.channelLabel === '项' ? `第 ${n} 组` : `${f.channelLabel}${n}`;
          const pathTag = `@${childPath.join('.')}`;
          const matchGroup = matches || contains(label, pathTag);
          const fields = nodes.map((child) => renderNode(child, childPath, matchGroup)).join('');
          if (!fields && !matchGroup) continue;
          groups.push(`<section class="tp-group" data-tree-group="${esc(groupKey)}">
            <div class="tp-group-head">
              ${disclosure(groupKey, `<span class="tp-group-title">${esc(label)}</span><code class="tp-path">${esc(pathTag)}</code><span class="tp-group-meta">${nodes.length} 项子配置</span>`)}
            </div>
            ${body(groupKey, fields || '<div class="tp-empty">没有已启用的子项</div>')}
          </section>`);
        }
      }

      if (!matches && !groups.length) return '';
      const range = rangeHint(f);
      const summaryText = f.summary || f.description || '';
      const metaBits = [
        f.code ? `<code class="tp-macro">${esc(macroWithPath(f, path))}</code>` : '',
        range ? `<span class="tp-range">${esc(range)}</span>` : '',
        summaryText ? `<span>${esc(summaryText)}</span>` : '',
      ]
        .filter(Boolean)
        .join('');
      const caption = `<span class="tp-caption">
        ${path.length ? priBadge(f.priority) : ''}
        <strong>${esc(f.name)}</strong>
        <small class="tp-id">${esc(f.id)}</small>
        ${path.length ? typeBadge(f) : ''}
      </span>`;
      const stoppedHint =
        isBranchFeature(f) && branchValue(f, entry) === 0 && nodes.length
          ? `<div class="tp-stopped-note">当前为 0 / 关闭，已跳过 ${nodes.length} 项下级子配置</div>`
          : '';

      return `<section class="tp-node ${path.length ? 'tp-child' : 'tp-root'} ${isBranchFeature(f) ? 'tp-parent' : ''}" data-tree-key="${esc(key)}" ${path.length ? '' : `id="cat-${esc(f.id)}"`}>
        <div class="tp-row">
          <div class="tp-label">
            ${groups.length ? disclosure(key, caption) : `<div class="tp-static-title">${caption}</div>`}
            ${metaBits ? `<div class="tp-desc">${metaBits}</div>` : ''}
          </div>
          ${field(f, key, entry)}
          <input class="param-input tp-note ${entry.note ? 'has-note' : ''}" type="text" aria-label="${esc(f.name)} ${esc(key)} 备注" placeholder="备注（可选）" maxlength="500" data-tree-note="${esc(key)}" value="${esc(entry.note || '')}" />
        </div>
        ${stoppedHint}
        ${groups.length ? body(key, groups.join('')) : ''}
      </section>`;
    }

    return roots.map((f) => renderNode(f, [], !query)).join('') || '<div class="feat-empty">没有匹配的配置项</div>';
  }

  function mount(root, list) {
    list.addEventListener('click', (event) => {
      const button = event.target.closest('[data-tree-toggle]');
      if (!button) return;
      const key = button.dataset.treeToggle;
      const closed = !folded().delete(key);
      if (closed) folded().add(key);
      button.setAttribute('aria-expanded', String(!closed));
      const bodyEl = button.closest('section')?.querySelector(':scope > .tp-body');
      if (bodyEl) bodyEl.hidden = closed;
    });

    function edit(event) {
      const input = event.target;
      const { treeCount, treeValue, treeNote } = input.dataset;
      const key = treeCount || treeValue || treeNote;
      if (!key || !form.selections[key] || (event.type === 'input' && input.type !== 'text')) return;
      const f = definition(key);
      const entry = form.selections[key];
      const prop = treeNote ? 'note' : input.type === 'checkbox' ? 'enabled' : 'value';
      const value = prop === 'enabled' ? input.checked : input.type === 'number' ? input.valueAsNumber : input.value;
      if (value === entry[prop]) return;

      const invalid = (message) => {
        input.value = entry[prop];
        toast(message, 'error');
      };
      if (input.type === 'number' && (!Number.isInteger(value) || !input.validity.valid)) {
        return invalid(`「${f.name}」${input.validationMessage || '请填写有效整数'}`);
      }
      if (input.type === 'text' && input.maxLength >= 0 && value.length > input.maxLength) {
        return invalid(`最多填写 ${input.maxLength} 个字符`);
      }

      if (treeCount) {
        let next;
        try {
          next = materializeTree(features, { ...form.selections, [key]: { ...entry, value } });
        } catch (error) {
          return invalid(error.message);
        }
        if (value < entry.value) {
          const changed = Object.entries(form.selections).filter(([id, item]) => {
            if (next[id]) return false;
            return item.note || (item.enabled ?? item.value) !== defaultValueOf(definition(id));
          });
          if (
            changed.length &&
            !window.confirm(`「${f.name}」从 ${entry.value} 组减少到 ${value} 组，将移除 ${changed.length} 个已修改的子项或备注。确定继续吗？`)
          ) {
            input.value = entry.value;
            return;
          }
          for (const set of [form.collapsed, form.searchCollapsed]) {
            for (const id of set) {
              const [parent, group] = id.split(':');
              if (!next[parent] || Number(group) > next[parent].value) set.delete(id);
            }
          }
        }
        form.selections = normalize(next);
        folded().delete(key);
      } else if (prop === 'enabled') {
        const analyzed = analyzeTreeSelection(features, { ...form.selections, [key]: { ...entry, enabled: value } }, { expand: value });
        if (!value && (children.get(f.id) || []).length) {
          const changed = Object.entries(form.selections).filter(([id, item]) => {
            if (analyzed.selections[id]) return false;
            return item.note || (item.enabled ?? item.value) !== defaultValueOf(definition(id));
          });
          if (changed.length && !window.confirm(`关闭「${f.name}」将移除 ${changed.length} 个已修改的下级子项或备注。确定继续吗？`)) {
            input.checked = true;
            return;
          }
        }
        form.selections = analyzed.selections;
        if (analyzed.autoAdded.length) {
          toast(`已自动启用依赖项：${analyzed.autoAdded.map(instanceDisplayName).join('、')}`, 'warn');
        }
      } else {
        entry[prop] = value;
        if (treeNote) input.classList.toggle('has-note', Boolean(value));
      }

      markDirty(root);
      if (treeCount || prop === 'enabled') rerenderList(root);
      else updateCounts();
    }

    list.addEventListener('input', edit);
    list.addEventListener('change', edit);
    list.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target.type === 'number') event.target.blur();
    });
  }

  return {
    listHtml,
    summary,
    updateCounts,
    validationHtml,
    checkBeforeSubmit() {
      const { conflicts, requiresBlocked } = validationState();
      if (conflicts.length) {
        toast('存在互斥功能同时启用，请先调整后再提交', 'error');
        return false;
      }
      if (requiresBlocked.length) {
        toast(`以下配置项的前置条件未满足：${requiresBlocked.map((item) => instanceDisplayName(item.id)).join('、')}`, 'error');
        return false;
      }
      return true;
    },
    nav,
    mount,
    serialize: () => materializeTree(features, form.selections),
  };
}

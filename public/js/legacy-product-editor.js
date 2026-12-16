import {
  icon,
  esc,
  priBadge,
  toast,
  sortCats,
  featureType,
  TYPE_LABEL,
  isParam,
  defaultValueOf,
  paramValue,
  requiresSatisfied,
  missingRequires,
  isChannelCount,
  isChannelField,
  channelCountOf,
} from './core.js';

function conflictsOf(features, selections) {
  const byId = new Map(features.map((f) => [f.id, f]));
  const chosen = new Set(
    Object.entries(selections || {})
      .filter(([id, entry]) => byId.get(id) && featureType(byId.get(id)) === 'bool' && entry?.enabled === true)
      .map(([id]) => id),
  );
  const pairs = [];
  const seen = new Set();
  for (const id of chosen) {
    const feature = byId.get(id);
    for (const other of feature.conflicts || []) {
      if (!chosen.has(other)) continue;
      const key = [id, other].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({ a: id, b: other, aName: feature.name, bName: byId.get(other)?.name || other });
    }
  }
  return pairs;
}

export function createLegacyProductEditor(form, byId, folded, markDirty, rerenderList) {
  const { library } = form;
  const boolFeatures = library.features.filter((f) => featureType(f) === 'bool');
  const paramFeatures = library.features.filter((f) => isParam(f));
  const boolTotal = boolFeatures.length;
  const paramTotal = paramFeatures.length;
  const topFeatures = library.features.filter((f) => !isChannelField(f));
  const channelFieldsOf = (countId) => paramFeatures.filter((f) => f.repeatOf === countId);

  for (const feature of paramFeatures) {
    if (!isChannelField(feature) && !form.selections[feature.id]) {
      form.selections[feature.id] = { value: defaultValueOf(feature), note: '' };
    }
  }
  for (const countFeature of paramFeatures.filter((f) => isChannelCount(f))) {
    const count = channelCountOf(countFeature, form.selections);
    form.selections[countFeature.id] = { value: count, note: form.selections[countFeature.id]?.note || '' };
    for (const child of channelFieldsOf(countFeature.id)) {
      const current = Array.isArray(form.selections[child.id]?.values) ? form.selections[child.id].values : [];
      form.selections[child.id] = {
        values: Array.from({ length: count }, (_, idx) => current[idx] ?? defaultValueOf(child)),
        note: form.selections[child.id]?.note || '',
      };
    }
  }

  const currentBoolSet = () =>
    new Set(
      Object.entries(form.selections)
        .filter(([id, entry]) => byId.get(id) && featureType(byId.get(id)) === 'bool' && entry?.enabled === true)
        .map(([id]) => id),
    );
  const selectedCount = () => currentBoolSet().size;
  const paramsActiveCount = () =>
    paramFeatures.filter((f) => {
      if (!requiresSatisfied(f, currentBoolSet())) return false;
      if (isChannelField(f)) {
        const countFeature = byId.get(f.repeatOf);
        return countFeature ? channelCountOf(countFeature, form.selections) > 0 : false;
      }
      return true;
    }).length;
  const catSelected = (categoryId) =>
    library.features.filter((f) => f.categoryId === categoryId && form.selections[f.id]?.enabled === true).length;

  const summary = () => {
    const parts = [];
    if (boolTotal > 0) parts.push(`功能 <b>${selectedCount()}</b> / ${boolTotal}`);
    parts.push(`子项 <b>${paramsActiveCount()}</b> / ${paramTotal}`);
    return parts.join(' · ');
  };

  const nav = sortCats(library.categories)
    .map((category) => {
      const boolCount = boolFeatures.filter((f) => f.categoryId === category.id).length;
      const topCount = library.features.filter((f) => f.categoryId === category.id).length;
      const display = boolTotal > 0 ? `${catSelected(category.id)}/${boolCount}` : `${topCount} 项`;
      return `<a href="#" data-jump="${esc(category.id)}"><span>${esc(category.name)}</span><span class="n" data-nav-count="${esc(category.id)}">${display}</span></a>`;
    })
    .join('');

  function requiresBlockedList() {
    const set = currentBoolSet();
    return boolFeatures
      .filter((f) => set.has(f.id) && missingRequires(f, set).length > 0)
      .map((f) => ({ name: f.name, missing: missingRequires(f, set).map((id) => byId.get(id)?.name || id) }));
  }

  function validationHtml() {
    const conflicts = conflictsOf(library.features, form.selections);
    const blocked = requiresBlockedList();
    if (!conflicts.length && !blocked.length) return '';
    return `
      ${conflicts.length ? `<div class="notice danger" style="margin-bottom:10px">${icon('alert')}<div><b>存在互斥功能同时选中：</b>${conflicts.map((p) => `${esc(p.aName)} ↔ ${esc(p.bName)}`).join('；')}。请取消其中一项后再提交。</div></div>` : ''}
      ${blocked.length ? `<div class="notice danger" style="margin-bottom:10px">${icon('alert')}<div><b>以下功能的前置条件未满足：</b>${blocked.map((i) => `${esc(i.name)}（需先启用 ${esc(i.missing.join('、'))}）`).join('；')}。</div></div>` : ''}`;
  }

  function planSelect(id, base) {
    const set = new Set(base);
    const added = [];
    if (!set.has(id)) {
      const stack = [id];
      while (stack.length) {
        const current = stack.pop();
        if (set.has(current)) continue;
        set.add(current);
        added.push(current);
        for (const dep of byId.get(current)?.dependencies || []) if (!set.has(dep)) stack.push(dep);
      }
    }
    const conflicts = conflictsOf(library.features, Object.fromEntries([...set].map((k) => [k, { enabled: true }])));
    const blocked = [...set].map((cur) => ({ id: cur, missing: missingRequires(byId.get(cur), set) })).filter((i) => i.missing.length);
    return { ok: !conflicts.length && !blocked.length, set, added, conflicts, blocked };
  }

  function planRemove(id, base) {
    const remove = new Set([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of library.features) {
        if (!base.has(f.id) || remove.has(f.id)) continue;
        if ((f.dependencies || []).some((d) => remove.has(d)) || (f.requires || []).some((r) => remove.has(r))) {
          remove.add(f.id);
          changed = true;
        }
      }
    }
    return remove;
  }

  function applySet(root, nextSet, notes) {
    const selections = {};
    for (const id of nextSet) selections[id] = { enabled: true, note: notes[id] ?? form.selections[id]?.note ?? '' };
    for (const f of paramFeatures) {
      if (isChannelField(f)) {
        const countFeature = byId.get(f.repeatOf);
        const count = countFeature ? channelCountOf(countFeature, form.selections) : 0;
        const current = Array.isArray(form.selections[f.id]?.values) ? form.selections[f.id].values : [];
        selections[f.id] = { values: Array.from({ length: count }, (_, idx) => current[idx] ?? defaultValueOf(f)), note: form.selections[f.id]?.note || '' };
      } else {
        selections[f.id] = { value: paramValue(f, form.selections), note: form.selections[f.id]?.note || '' };
      }
    }
    form.selections = selections;
    markDirty(root);
  }

  function channelTableHtml(countFeature) {
    const children = channelFieldsOf(countFeature.id);
    if (!children.length) return '';
    const count = channelCountOf(countFeature, form.selections);
    const label = countFeature.channelLabel || 'CH';
    if (!count) return `<div class="channel-empty">通道数为 0，无 ${esc(label)} 子项</div>`;
    const head = children.map((c) => `<th>${esc(c.name)}${c.unit ? `<span class="muted small">（${esc(c.unit)}）</span>` : ''}</th>`).join('');
    const rows = Array.from({ length: count }, (_, idx) => {
      const name = `${label}${idx + 1}`;
      const key = `${countFeature.id}-${idx}`;
      const cells = children
        .map((c) => {
          const val = (form.selections[c.id]?.values || [])[idx] ?? defaultValueOf(c);
          const disabled = !requiresSatisfied(c, currentBoolSet());
          const input =
            featureType(c) === 'int'
              ? `<input class="param-input sm" type="number" data-channel-field="${esc(c.id)}" data-channel-index="${idx}" value="${esc(val)}" ${c.min != null ? `min="${c.min}"` : ''} ${c.max != null ? `max="${c.max}"` : ''} step="${c.step ?? 1}" ${disabled ? 'disabled' : ''} />`
              : `<input class="param-input sm string" type="text" data-channel-field="${esc(c.id)}" data-channel-index="${idx}" value="${esc(val)}" ${c.maxLength != null ? `maxlength="${c.maxLength}"` : ''} placeholder="${esc(c.placeholder || '')}" ${disabled ? 'disabled' : ''} />`;
          return `<td><label><span class="channel-field-label">${esc(name)} ${esc(c.name)}</span>${input}</label></td>`;
        })
        .join('');
      return `<details class="channel-table-wrap" data-channel-key="${esc(key)}" ${form.closedChannels.has(key) ? '' : 'open'}><summary>${esc(name)}</summary><table class="channel-table" aria-label="${esc(name)}"><thead><tr>${head}</tr></thead><tbody><tr>${cells}</tr></tbody></table></details>`;
    }).join('');
    return `<div data-channel-group="${esc(countFeature.id)}">${rows}</div>`;
  }

  function rowHtml(f) {
    if (!isParam(f)) {
      const selected = form.selections[f.id]?.enabled === true;
      const missing = missingRequires(f, currentBoolSet()).map((id) => byId.get(id)?.name || id);
      const blocked = !selected && missing.length > 0;
      const disabled = (f.status === 'deprecated' && !selected) || blocked;
      return `<div class="feat-row ${selected ? 'on' : ''} ${f.status === 'deprecated' ? 'deprecated' : ''} ${blocked ? 'inactive' : ''}" data-id="${esc(f.id)}">
        <div class="cb"><input type="checkbox" data-check="${esc(f.id)}" ${selected ? 'checked' : ''} ${disabled ? 'disabled' : ''} /></div>
        <div class="feat-main">
          <div class="feat-title">${priBadge(f.priority)}<span class="feat-name">${esc(f.name)}</span></div>
          ${f.summary ? `<div class="feat-desc">${esc(f.summary)}</div>` : ''}
          ${blocked ? `<div class="param-block">需先启用：${esc(missing.join('、'))}</div>` : ''}
          ${selected ? `<div class="feat-note"><input type="text" data-note="${esc(f.id)}" value="${esc(form.selections[f.id]?.note || '')}" placeholder="备注（可选）" maxlength="500" /></div>` : ''}
        </div></div>`;
    }
    const type = featureType(f);
    const missing = missingRequires(f, currentBoolSet()).map((id) => byId.get(id)?.name || id);
    const active = missing.length === 0;
    const value = paramValue(f, form.selections);
    const input =
      type === 'int'
        ? `<input class="param-input" type="number" ${isChannelCount(f) ? `data-channel-count="${esc(f.id)}"` : `data-param="${esc(f.id)}"`} value="${esc(value)}" ${f.min != null ? `min="${f.min}"` : ''} ${f.max != null ? `max="${f.max}"` : ''} step="${f.step ?? 1}" ${active ? '' : 'disabled'} />`
        : `<input class="param-input string" type="text" data-param="${esc(f.id)}" value="${esc(value)}" ${f.maxLength != null ? `maxlength="${f.maxLength}"` : ''} placeholder="${esc(f.placeholder || '请输入')}" ${active ? '' : 'disabled'} />`;
    return `<div class="feat-row param ${active ? '' : 'inactive'}" data-id="${esc(f.id)}">
      <div class="cb"><span class="type-glyph">${type === 'int' ? '#' : 'T'}</span></div>
      <div class="feat-main">
        <div class="feat-title">${priBadge(f.priority)}<span class="type-badge ${type}">${TYPE_LABEL[type]}</span><span class="feat-name">${esc(f.name)}</span></div>
        ${f.summary ? `<div class="feat-desc">${esc(f.summary)}</div>` : ''}
        <div class="param-line"><span class="param-label">值</span>${input}${f.unit ? `<span class="param-unit">${esc(f.unit)}</span>` : ''}${active ? '' : `<span class="param-block">需先启用：${esc(missing.join('、'))}</span>`}</div>
        ${active ? `<div class="feat-note"><input type="text" data-note="${esc(f.id)}" value="${esc(form.selections[f.id]?.note || '')}" placeholder="参数备注（可选）" maxlength="500" /></div>` : ''}
        ${isChannelCount(f) ? channelTableHtml(f) : ''}
      </div></div>`;
  }

  function visibleCategories() {
    const query = form.search.trim().toLowerCase();
    const groups = [];
    for (const category of sortCats(library.categories)) {
      let list = topFeatures.filter((f) => f.categoryId === category.id);
      if (query) {
        const matches = (f) => [category.name, f.name, f.code, f.summary, f.id].join(' ').toLowerCase().includes(query);
        list = list.filter((f) => matches(f) || (isChannelCount(f) && channelFieldsOf(f.id).some(matches)));
      }
      if (form.onlySelected) {
        list = list.filter((f) => (isParam(f) ? requiresSatisfied(f, currentBoolSet()) : form.selections[f.id]?.enabled === true));
      }
      if (list.length) groups.push({ category, features: list });
    }
    return groups;
  }

  function listHtml() {
    const groups = visibleCategories();
    if (!groups.length) return `<div class="feat-empty">${form.search ? '没有匹配的功能项' : '功能库为空'}</div>`;
    return groups
      .map(({ category, features }) => {
        const collapsed = folded().has(category.id);
        const catTotal = boolFeatures.filter((f) => f.categoryId === category.id).length;
        const catOn = catSelected(category.id);
        const allOn = catOn === catTotal && catTotal > 0;
        const topCount = library.features.filter((f) => f.categoryId === category.id).length;
        return `<section class="cat-block ${collapsed ? 'collapsed' : ''}" id="cat-${esc(category.id)}" data-cat-section="${esc(category.id)}">
          <div class="cat-block-head" data-cat-toggle="${esc(category.id)}">
            <button class="cat-title" aria-expanded="${!collapsed}">${icon('chevronDown', 'chev')}${esc(category.name)}</button>
            <span class="desc">${esc(category.description || '')}</span>
            ${catTotal ? `<button class="btn sm ghost" data-cat-all="${esc(category.id)}" data-select="${allOn ? '0' : '1'}" style="margin-left:auto">${allOn ? '取消全选' : '全选本类'}</button>` : '<span style="margin-left:auto"></span>'}
            <span class="stat">${catTotal ? `${catOn} / ${catTotal}` : `${topCount} 项`}</span>
          </div>
          <div class="cat-body">${features.map(rowHtml).join('')}</div>
        </section>`;
      })
      .join('');
  }

  function updateCounts() {
    const text = summary();
    for (const el of document.querySelectorAll('#head-count, #tool-count')) el.innerHTML = text;
    for (const category of library.categories) {
      const node = document.querySelector(`[data-nav-count="${category.id}"]`);
      if (!node) continue;
      if (boolTotal > 0) {
        const val = catSelected(category.id);
        node.textContent = `${val}/${boolFeatures.filter((f) => f.categoryId === category.id).length}`;
        node.classList.toggle('has', val > 0);
      } else {
        node.textContent = `${library.features.filter((f) => f.categoryId === category.id).length} 项`;
      }
    }
    const banner = document.querySelector('#validation-banner');
    if (banner) banner.innerHTML = validationHtml();
  }

  function mount(root, list) {
    list.addEventListener('toggle', ({ target }) => {
      const key = target.dataset.channelKey;
      if (!key || !list.contains(target)) return;
      if (target.open) form.closedChannels.delete(key);
      else form.closedChannels.add(key);
    }, true);

    list.addEventListener('change', (event) => {
      const checkbox = event.target.closest('[data-check]');
      if (checkbox) {
        const id = checkbox.dataset.check;
        const base = currentBoolSet();
        if (checkbox.checked) {
          const plan = planSelect(id, base);
          if (!plan.ok) {
            toast(plan.blocked.length ? '前置条件未满足' : '存在互斥功能，无法同时启用', 'error');
            rerenderList(root);
            return;
          }
          applySet(root, plan.set, { ...(form.selections[id]?.note ? { [id]: form.selections[id].note } : {}) });
        } else {
          const remove = planRemove(id, base);
          const remaining = [...base].filter((k) => !remove.has(k));
          applySet(root, new Set(remaining), Object.fromEntries(remaining.map((k) => [k, form.selections[k]?.note || ''])));
        }
        rerenderList(root);
        return;
      }
      const countInput = event.target.closest('[data-channel-count]');
      if (countInput) {
        const f = byId.get(countInput.dataset.channelCount);
        if (!f) return;
        const oldCount = channelCountOf(f, form.selections);
        const max = Number(f.channelMax) || 8;
        const nextCount = countInput.valueAsNumber;
        if (!Number.isInteger(nextCount) || nextCount < 0 || nextCount > max) {
          countInput.value = oldCount;
          toast(`通道数需填写 0 到 ${max} 的整数`, 'error');
          return;
        }
        form.selections[f.id] = { value: nextCount, note: form.selections[f.id]?.note || '' };
        for (const child of channelFieldsOf(f.id)) {
          const values = form.selections[child.id]?.values || [];
          form.selections[child.id] = {
            values: Array.from({ length: nextCount }, (_, idx) => values[idx] ?? defaultValueOf(child)),
            note: form.selections[child.id]?.note || '',
          };
        }
        markDirty(root);
        rerenderList(root);
        return;
      }
      const channelField = event.target.closest('[data-channel-field]');
      if (channelField) {
        const f = byId.get(channelField.dataset.channelField);
        const idx = Number(channelField.dataset.channelIndex);
        if (!f || !Number.isInteger(idx)) return;
        const values = form.selections[f.id]?.values || [];
        values[idx] = featureType(f) === 'int' ? Number(channelField.value) : channelField.value;
        form.selections[f.id] = { values, note: form.selections[f.id]?.note || '' };
        markDirty(root);
        return;
      }
      const param = event.target.closest('[data-param]');
      if (param) {
        const f = byId.get(param.dataset.param);
        if (!f) return;
        form.selections[f.id] = {
          value: featureType(f) === 'int' ? Number(param.value) : param.value,
          note: form.selections[f.id]?.note || '',
        };
        markDirty(root);
      }
    });

    list.addEventListener('input', (event) => {
      const input = event.target.closest('[data-note]');
      if (!input) return;
      const id = input.dataset.note;
      if (!form.selections[id]) form.selections[id] = { enabled: true, note: '' };
      form.selections[id].note = input.value;
      markDirty(root);
    });

    list.addEventListener('click', (event) => {
      const allBtn = event.target.closest('[data-cat-all]');
      if (allBtn) {
        event.preventDefault();
        event.stopPropagation();
        const catId = allBtn.dataset.catAll;
        const base = currentBoolSet();
        if (allBtn.dataset.select === '1') {
          let set = new Set(base);
          for (const f of boolFeatures.filter((i) => i.categoryId === catId && i.status !== 'deprecated')) {
            const plan = planSelect(f.id, set);
            if (plan.ok) set = plan.set;
          }
          applySet(root, set, {});
        } else {
          const set = new Set(base);
          for (const f of boolFeatures.filter((i) => i.categoryId === catId && base.has(i.id))) {
            for (const r of planRemove(f.id, base)) set.delete(r);
          }
          applySet(root, set, {});
        }
        rerenderList(root);
        return;
      }
      const toggle = event.target.closest('[data-cat-toggle]');
      if (toggle) {
        const catId = toggle.dataset.catToggle;
        const collapsed = !folded().delete(catId);
        if (collapsed) folded().add(catId);
        toggle.closest('.cat-block').classList.toggle('collapsed', collapsed);
        toggle.querySelector('.cat-title').setAttribute('aria-expanded', String(!collapsed));
      }
    });
  }

  return {
    listHtml,
    summary,
    updateCounts,
    validationHtml,
    visibleCategoryIds: () => visibleCategories().map(({ category }) => category.id),
    checkBeforeSubmit() {
      if (conflictsOf(library.features, form.selections).length) {
        toast('存在互斥功能，请先调整后再提交', 'error');
        return false;
      }
      const blocked = requiresBlockedList();
      if (blocked.length) {
        toast(`以下功能的前置条件未满足：${blocked.map((b) => b.name).join('、')}`, 'error');
        return false;
      }
      return true;
    },
    nav,
    mount,
    serialize: () => form.selections,
  };
}

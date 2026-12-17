// Kept self-contained so the offline form, browser and server share one instance model.
export function treeRuntime() {
  const isTree = features => features.some(f => /^F\d{3}(?:-|$)/.test(f.id));
  const instanceKey = (id, path) => path.length ? `${id}@${path.join('.')}` : id;
  const isBranchFeature = feature => feature?.type === 'bool' || (feature?.type === 'int' && feature.channelCount === true);
  const branchCountOf = (feature, entry) => {
    if (feature?.type === 'bool') return entry?.enabled === true ? 1 : 0;
    if (feature?.type === 'int' && feature.channelCount === true) return Math.max(0, Number(entry?.value) || 0);
    return 0;
  };

  function boolValueOf(raw, feature, key) {
    const value = raw ?? feature.defaultIncluded ?? false;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') {
      if (value === 0 || value === 1) return value === 1;
      throw new Error(`「${feature.name}」${key} 布尔值只能是 0 或 1`);
    }
    if (typeof value === 'string') {
      const text = value.trim().toLowerCase();
      if (['1', 'true', 'yes', 'y', 'on', '√'].includes(text)) return true;
      if (['0', 'false', 'no', 'n', 'off', ''].includes(text)) return false;
    }
    throw new Error(`「${feature.name}」${key} 布尔值只能是 0 或 1`);
  }

  function resolveTreeMacros(features) {
    const byId = new Map(features.map(feature => [feature.id, feature]));
    const macros = new Map();
    const visiting = new Set();
    function resolve(feature) {
      if (!feature) return '';
      if (macros.has(feature.id)) return macros.get(feature.id);
      if (visiting.has(feature.id)) return String(feature.code || '').trim().toUpperCase();
      visiting.add(feature.id);
      const own = String(feature.code || '').trim().toUpperCase();
      const parent = byId.get(feature.parentId || '');
      let macro = own;
      if (parent) {
        const parentMacro = resolve(parent);
        if (own && parentMacro && !own.startsWith(`${parentMacro}_`) && !/^CFG(?:_|$)/.test(own)) {
          macro = `${parentMacro}_${own}`;
        }
      }
      visiting.delete(feature.id);
      macros.set(feature.id, macro);
      return macro;
    }
    for (const feature of features) resolve(feature);
    return macros;
  }

  function macroSegmentOf(feature, parentMacro) {
    const own = String(feature?.code || '').trim().toUpperCase();
    const prefix = `${String(parentMacro || '').trim().toUpperCase()}_`;
    return prefix.length > 1 && own.startsWith(prefix) ? own.slice(prefix.length) : own;
  }

  function macroWithInstancePath(features, macros, id, path) {
    const byId = new Map(features.map(feature => [feature.id, feature]));
    const feature = byId.get(id);
    const base = String(macros?.get(id) || feature?.code || '').trim();
    if (!base || !path.length) return base;
    const suffixes = [];
    let parentId = feature?.parentId;
    for (let i = path.length - 1; i >= 0; i -= 1) {
      const parent = byId.get(parentId);
      if (parent?.type !== 'bool') suffixes.unshift(path[i]);
      parentId = parent?.parentId;
    }
    return suffixes.length ? `${base}_${suffixes.join('_')}` : base;
  }

  function materializeTree(features, selections = {}) {
    const children = new Map(), byId = new Map();
    for (const f of features) {
      if (byId.has(f.id)) throw new Error(`功能编号重复 ${f.id}`);
      byId.set(f.id, f);
      const parent = f.parentId || '';
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(f);
    }
    for (const f of features) {
      const parent = f.parentId || '';
      if (!/^F\d{3}(?:-\d{3})*$/.test(f.id) || (f.id.includes('-') ? f.id.slice(0, -4) : '') !== parent) throw new Error(`功能层级与编号不一致 ${f.id}`);
      if (parent && !isBranchFeature(byId.get(parent))) throw new Error(`「${f.name}」需要布尔或数量型整数父功能 ${parent}`);
    }
    for (const list of children.values()) list.sort((a, b) => a.id.localeCompare(b.id));
    const out = {};
    const stack = [];
    let total = 0;
    function push(list, path) {
      total += list.length;
      if (total > 5000) throw new Error('配置项实例总数超过 5000，请减少父功能数量');
      for (let i = list.length - 1; i >= 0; i--) stack.push([list[i], path]);
    }
    push(children.get('') || [], []);
    while (stack.length) {
      const [f, path] = stack.pop();
      const key = instanceKey(f.id, path);
      const source = selections?.[key] || {};
      const note = String(source.note ?? '').slice(0, 500);
      if (f.type === 'bool') {
        const hasEnabled = source.enabled !== undefined && source.enabled !== null;
        const hasValue = source.value !== undefined && source.value !== null;
        const enabled = boolValueOf(hasEnabled ? source.enabled : source.value, f, key);
        if (hasEnabled && hasValue && boolValueOf(source.value, f, key) !== enabled) {
          throw new Error(`「${f.name}」${key} 的 enabled 与 0/1 value 不一致`);
        }
        out[key] = { enabled, note };
        const list = children.get(f.id);
        if (enabled && list) push(list, [...path, 1]);
        continue;
      }
      const raw = source.value ?? f.defaultValue ?? (f.type === 'int' ? 0 : '');
      if (f.type === 'string') {
        const value = String(raw);
        if (value.length > (f.maxLength ?? 1000)) throw new Error(`「${f.name}」${key} 文本过长`);
        out[key] = { value, note };
        continue;
      }
      const value = Number(raw);
      const min = f.channelCount ? 0 : f.min;
      const max = f.channelCount ? (f.channelMax ?? 32) : f.max;
      if (String(raw).trim() === '' || typeof raw === 'boolean' || !Number.isSafeInteger(value) || (min != null && value < min) || (max != null && value > max)) {
        throw new Error(`「${f.name}」${key} 需要整数${min != null ? `，最小 ${min}` : ''}${max != null ? `，最大 ${max}` : ''}`);
      }
      out[key] = { value, note };
      const list = children.get(f.id);
      if (list) for (let i = value; i > 0; i--) push(list, [...path, i]);
    }
    return out;
  }
  return { isTree, instanceKey, isBranchFeature, branchCountOf, materializeTree, resolveTreeMacros, macroSegmentOf, macroWithInstancePath };
}

export const { isTree, instanceKey, isBranchFeature, branchCountOf, materializeTree, resolveTreeMacros, macroSegmentOf, macroWithInstancePath } = treeRuntime();

// Instance references are resolved in the scope of the current instance: a child
// at @2.4 references a same-depth sibling at @2.4, while a root reference has no suffix.
export function definitionDepth(id) {
  return String(id || '').split('-').length - 1;
}

export function referenceInstanceKey(id, path) {
  return instanceKey(id, path.slice(0, definitionDepth(id)));
}

function splitInstanceKey(key) {
  const [id, suffix] = String(key).split('@');
  return [id, suffix ? suffix.split('.').map(Number) : []];
}

/** Validate/materialize a recursive tree selection and evaluate bool relations per instance. */
export function analyzeTreeSelection(features, input = {}, { expand = true } = {}) {
  let selections = materializeTree(features, input);
  const byId = new Map(features.map(feature => [feature.id, feature]));
  const autoAdded = [];
  if (expand) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const [key, entry] of Object.entries(selections)) {
        const [id, path] = splitInstanceKey(key);
        const feature = byId.get(id);
        if (!feature || feature.type !== 'bool' || entry.enabled !== true) continue;
        for (const ref of feature.dependencies || []) {
          const refKey = referenceInstanceKey(ref, path);
          const target = selections[refKey];
          const targetFeature = byId.get(ref);
          if (!target || targetFeature?.type !== 'bool' || target.enabled) continue;
          target.enabled = true;
          autoAdded.push(refKey);
          selections = materializeTree(features, selections);
          changed = true;
          break;
        }
        if (changed) break;
      }
    }
  }
  const conflicts = [];
  const requiresBlocked = [];
  const seen = new Set();
  for (const [key, entry] of Object.entries(selections)) {
    const [id, path] = splitInstanceKey(key);
    const feature = byId.get(id);
    if (!feature) continue;
    if (feature.type === 'bool' && entry.enabled === true) {
      for (const ref of feature.conflicts || []) {
        const refKey = referenceInstanceKey(ref, path);
        if (selections[refKey]?.enabled !== true) continue;
        const pair = [key, refKey].sort().join('|');
        if (seen.has(pair)) continue;
        seen.add(pair);
        conflicts.push({ a: key, b: refKey });
      }
    }
    const missing = (feature.requires || [])
      .map(ref => referenceInstanceKey(ref, path))
      .filter(refKey => selections[refKey]?.enabled !== true);
    if (missing.length && (feature.type !== 'bool' || entry.enabled === true)) requiresBlocked.push({ id: key, missing });
  }
  return { selections, autoAdded, conflicts, requiresBlocked };
}

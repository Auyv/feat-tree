/** 纯函数：功能库解析、依赖闭包、互斥检测、类型与前置条件判定、ID 分配。 */
import { isTree, materializeTree } from '../public/js/tree.js';

const PRIORITY_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3 };
const TYPES = new Set(['bool', 'int', 'string']);

export function featureType(feature) {
  return TYPES.has(feature?.type) ? feature.type : 'bool';
}

export function isParam(feature) {
  return featureType(feature) !== 'bool';
}

export function defaultValueOf(feature) {
  if (featureType(feature) === 'bool') return Boolean(feature.defaultIncluded);
  if (featureType(feature) === 'int') {
    const value = Number(feature.defaultValue);
    return Number.isFinite(value) ? value : 0;
  }
  return feature.defaultValue == null ? '' : String(feature.defaultValue);
}

export function sortCategories(categories) {
  return [...categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, 'zh-CN'));
}

export function sortFeatures(features, categories) {
  const order = new Map(sortCategories(categories).map((category, index) => [category.id, index]));
  return [...features].sort((a, b) => {
    const ca = order.get(a.categoryId) ?? 999;
    const cb = order.get(b.categoryId) ?? 999;
    if (ca !== cb) return ca - cb;
    // 参数项按创建顺序展示（通道字段保持 类型/采样点/波特率 的定义顺序），bool 仍按优先级
    if (featureType(a) !== 'bool' && featureType(b) !== 'bool') return a.id.localeCompare(b.id);
    const pa = PRIORITY_ORDER[a.priority] ?? 9;
    const pb = PRIORITY_ORDER[b.priority] ?? 9;
    if (pa !== pb) return pa - pb;
    return a.id.localeCompare(b.id);
  });
}

/** 取产品所基于的功能库版本；版本不存在时退回当前工作副本。 */
export function resolveLibrary(db, versionId) {
  if (versionId) {
    const found = db.libraryVersions.find((item) => item.id === versionId);
    if (found) {
      return {
        version: { id: found.id, version: found.version, note: found.note, createdAt: found.createdAt },
        categories: sortCategories(found.snapshot.categories || []),
        features: sortFeatures(found.snapshot.features || [], found.snapshot.categories || []),
      };
    }
  }
  return {
    version: { id: null, version: '工作副本', note: '尚未发布的功能库', createdAt: null },
    categories: sortCategories(db.categories),
    features: sortFeatures(db.features, db.categories),
  };
}

/** 产品当前使用的功能库（以其基准版本为准）。 */
export function libraryForProduct(db, product) {
  return resolveLibrary(db, product.baseVersionId);
}

/** 已启用的 bool 项 id 集合。 */
export function enabledBoolIds(features, selections) {
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  const set = new Set();
  for (const [id, entry] of Object.entries(selections || {})) {
    if (entry && entry.enabled === false) continue;
    if (byId.get(id) && featureType(byId.get(id)) === 'bool') set.add(id);
  }
  return set;
}

/**
 * 依赖闭包（仅 bool）：在 features 范围内递归补齐 bool 依赖。
 * 返回 { ids, added }，added 为原本未选、被自动补上的 id。
 */
export function expandDependencies(features, ids) {
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  const result = new Set([...ids].filter((id) => byId.has(id) && featureType(byId.get(id)) === 'bool'));
  const added = new Set();
  const queue = [...result];
  while (queue.length) {
    const feature = byId.get(queue.shift());
    for (const depId of feature?.dependencies || []) {
      const dep = byId.get(depId);
      if (!dep || featureType(dep) !== 'bool' || result.has(depId)) continue;
      result.add(depId);
      added.add(depId);
      queue.push(depId);
    }
  }
  return { ids: result, added: [...added] };
}

/** 同时启用但互相排斥的 bool 功能对。 */
export function findConflicts(features, ids) {
  const enabled = ids instanceof Set ? ids : new Set(ids);
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  const pairs = [];
  const seen = new Set();
  for (const id of enabled) {
    const feature = byId.get(id);
    if (featureType(feature) !== 'bool') continue;
    for (const other of feature?.conflicts || []) {
      if (!enabled.has(other)) continue;
      const key = [id, other].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({ a: id, b: other });
    }
  }
  return pairs;
}

/** 前置条件是否满足：requires 里的每个 bool 功能都必须已启用。 */
export function requiresSatisfied(feature, enabledSet) {
  const requires = feature?.requires || [];
  return requires.every((id) => enabledSet.has(id));
}

export function missingRequires(feature, enabledSet) {
  return (feature?.requires || []).filter((id) => !enabledSet.has(id));
}

export function isChannelCount(feature) {
  return featureType(feature) === 'int' && feature.channelCount === true;
}

export function isChannelField(feature) {
  return Boolean(feature?.repeatOf);
}

/** 通道计数项的当前值（0..channelMax）。 */
export function channelCountOf(feature, selections) {
  if (!isChannelCount(feature)) return 0;
  const entry = selections?.[feature.id];
  const raw = entry && entry.value !== undefined ? Number(entry.value) : Number(feature.defaultValue);
  const max = Number(feature.channelMax) || 8;
  if (!Number.isFinite(raw)) return Math.min(1, max);
  return Math.max(0, Math.min(Math.floor(raw), max));
}

/** 通道字段当前值数组，长度 = 通道数；缺失时用默认值补齐。 */
export function channelValuesOf(feature, selections, count) {
  const entry = selections?.[feature.id];
  const raw = Array.isArray(entry?.values) ? entry.values : [];
  const values = [];
  for (let index = 0; index < count; index += 1) {
    const coerced = coerceValue(feature, raw[index]);
    values.push(coerced.ok ? coerced.value : defaultValueOf(feature));
  }
  return values;
}

/** 校验通道字段数组。返回 { ok, values } 或 { ok:false, error }。 */
export function coerceChannelValues(feature, rawValues, count) {
  const raw = Array.isArray(rawValues) ? rawValues : [];
  const values = [];
  for (let index = 0; index < count; index += 1) {
    const coerced = coerceValue(feature, raw[index]);
    if (!coerced.ok) return { ok: false, error: `${coerced.error}（第 ${index + 1} 通道）` };
    values.push(coerced.value);
  }
  return { ok: true, values };
}

/** 把 selections 里的参数值规范化为 { id: value }，缺失时用默认值。 */
export function paramValuesOf(features, selections) {
  const values = {};
  for (const feature of features) {
    if (!isParam(feature) || isChannelField(feature)) continue;
    const entry = selections?.[feature.id];
    const raw = entry && Object.prototype.hasOwnProperty.call(entry, 'value') ? entry.value : undefined;
    values[feature.id] = coerceValue(feature, raw).value;
  }
  return values;
}

/** 校验并转换 int/string 的值，返回 { ok, value, error }。 */
export function coerceValue(feature, raw) {
  const type = featureType(feature);
  if (type === 'bool') return { ok: true, value: Boolean(raw) };
  if (raw === null || raw === undefined || raw === '') {
    return { ok: true, value: defaultValueOf(feature) };
  }
  if (type === 'int') {
    const value = Number(raw);
    if (!Number.isFinite(value) || !Number.isInteger(value)) return { ok: false, error: `「${feature.name}」需要整数` };
    if (feature.min != null && value < Number(feature.min)) return { ok: false, error: `「${feature.name}」不能小于 ${feature.min}` };
    if (feature.max != null && value > Number(feature.max)) return { ok: false, error: `「${feature.name}」不能大于 ${feature.max}` };
    return { ok: true, value };
  }
  const text = String(raw);
  if (feature.maxLength != null && text.length > Number(feature.maxLength)) {
    return { ok: false, error: `「${feature.name}」不能超过 ${feature.maxLength} 个字符` };
  }
  return { ok: true, value: text };
}

/**
 * 分析一份配置：
 * - enabledIds: 已启用 bool
 * - paramValues: 全部参数值（含默认值）
 * - activeParamIds / inactiveParamIds: 前置是/否满足的参数
 * - requiresBlocked: 前置不满足却启用的 bool
 */
export function analyzeSelection(features, selections) {
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  const invalidIds = Object.keys(selections || {}).filter((id) => !byId.has(id));

  const requested = enabledBoolIds(features, selections);
  const { ids, added } = expandDependencies(features, requested);
  const conflicts = findConflicts(features, ids);

  const requiresBlocked = [];
  for (const id of ids) {
    const missing = missingRequires(byId.get(id), ids);
    if (missing.length) requiresBlocked.push({ id, missing });
  }

  const paramValues = paramValuesOf(features, selections);
  const channelValues = {};
  for (const feature of features) {
    if (!isChannelField(feature)) continue;
    const countFeature = byId.get(feature.repeatOf);
    const count = countFeature ? channelCountOf(countFeature, selections) : 0;
    channelValues[feature.id] = channelValuesOf(feature, selections, count);
  }
  const activeParamIds = [];
  const inactiveParamIds = [];
  for (const feature of features) {
    if (!isParam(feature)) continue;
    let active = requiresSatisfied(feature, ids);
    if (isChannelField(feature)) {
      const countFeature = byId.get(feature.repeatOf);
      active = active && countFeature ? channelCountOf(countFeature, selections) > 0 : false;
    }
    if (active) activeParamIds.push(feature.id);
    else inactiveParamIds.push(feature.id);
  }

  const notes = {};
  for (const [id, entry] of Object.entries(selections || {})) {
    if (entry?.note) notes[id] = entry.note;
  }

  return {
    ids,
    autoAdded: added,
    conflicts,
    invalidIds,
    requiresBlocked,
    paramValues,
    channelValues,
    activeParamIds,
    inactiveParamIds,
    notes,
  };
}

export function nextFeatureId(features) {
  let max = 0;
  for (const feature of features) {
    const match = /^F-(\d+)$/.exec(feature.id || '');
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `F-${String(max + 1).padStart(4, '0')}`;
}

export function nextCategoryId(categories) {
  let max = 0;
  for (const category of categories) {
    const match = /^C-(\d+)$/.exec(category.id || '');
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `C-${String(max + 1).padStart(2, '0')}`;
}

export function nextProductId(products, date = new Date()) {
  const ymd = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
  const prefix = `P-${ymd}-`;
  let max = 0;
  for (const product of products) {
    if (typeof product.id === 'string' && product.id.startsWith(prefix)) {
      max = Math.max(max, Number(product.id.slice(prefix.length)) || 0);
    }
  }
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}

/**
 * 生成配置单初始选择：
 * - bool：默认勾选 + 依赖闭包；
 * - int/string：全部写入默认值（或传入值）。
 */
export function createProductDraft(db, { name, code, customer, note, baseVersionId, selections }) {
  const library = resolveLibrary(db, baseVersionId);
  if (isTree(library.features)) {
    const result = materializeTree(library.features, selections || {});
    const now = new Date().toISOString();
    return {
      id: nextProductId(db.products),
      name: name || '未命名配置单',
      code: code || '',
      customer: customer || '',
      note: note || '',
      baseVersionId: library.version.id,
      baseVersion: library.version.version,
      selections: result,
      status: 'draft',
      revision: 1,
      createdBy: '',
      createdAt: now,
      updatedAt: now,
      submittedAt: null,
      history: [{ at: now, action: 'create', by: '', summary: '创建配置单' }],
    };
  }
  let chosenBools;
  if (selections) {
    chosenBools = new Set(
      Object.entries(selections)
        .filter(([id, entry]) => entry?.enabled !== false && featureType(library.features.find((f) => f.id === id)) === 'bool')
        .map(([id]) => id),
    );
  } else {
    chosenBools = new Set(
      library.features.filter((feature) => featureType(feature) === 'bool' && feature.defaultIncluded).map((feature) => feature.id),
    );
  }
  const expanded = expandDependencies(library.features, chosenBools);

  const result = {};
  for (const id of expanded.ids) result[id] = { enabled: true, note: selections?.[id]?.note || '' };

  // 先落通道计数项
  for (const feature of library.features) {
    if (!isChannelCount(feature)) continue;
    const provided = selections?.[feature.id]?.value;
    const coerced = provided !== undefined ? coerceValue(feature, provided) : { ok: true, value: defaultValueOf(feature) };
    const max = Number(feature.channelMax) || 8;
    const value = coerced.ok ? Math.max(0, Math.min(Math.floor(coerced.value), max)) : Math.min(defaultValueOf(feature), max);
    result[feature.id] = { value, note: selections?.[feature.id]?.note || '' };
  }

  for (const feature of library.features) {
    if (!isParam(feature) || isChannelCount(feature) || isChannelField(feature)) continue;
    const provided = selections?.[feature.id]?.value;
    const coerced = provided !== undefined ? coerceValue(feature, provided) : { ok: true, value: defaultValueOf(feature) };
    result[feature.id] = {
      value: coerced.ok ? coerced.value : defaultValueOf(feature),
      note: selections?.[feature.id]?.note || '',
    };
  }

  for (const feature of library.features) {
    if (!isChannelField(feature)) continue;
    const countFeature = library.features.find((item) => item.id === feature.repeatOf);
    const count = countFeature ? Number(result[countFeature.id]?.value) || 0 : 0;
    const providedValues = selections?.[feature.id]?.values;
    result[feature.id] = {
      values: channelValuesOf(feature, { [feature.id]: { values: providedValues } }, count),
      note: selections?.[feature.id]?.note || '',
    };
  }

  const now = new Date().toISOString();
  return {
    id: nextProductId(db.products),
    name: name || '未命名配置单',
    code: code || '',
    customer: customer || '',
    note: note || '',
    baseVersionId: library.version.id,
    baseVersion: library.version.version,
    selections: result,
    status: 'draft',
    revision: 1,
    createdBy: '',
    createdAt: now,
    updatedAt: now,
    submittedAt: null,
    history: [{ at: now, action: 'create', by: '', summary: '创建配置单' }],
  };
}

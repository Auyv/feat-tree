import { bad, notFound, nowIso } from './http.js';
import {
  analyzeSelection,
  coerceChannelValues,
  coerceValue,
  defaultValueOf,
  expandDependencies,
  featureType,
  findConflicts,
  isChannelCount,
  isChannelField,
  isParam,
  libraryForProduct,
  missingRequires,
  nextFeatureId,
  resolveLibrary,
} from './logic.js';
import { diffSelections } from './exports.js';
import { analyzeTreeSelection, boolValueOf, isBranchFeature, isTree, macroSegmentOf, materializeTree, resolveTreeMacros } from '../public/js/tree.js';
import { nextTreeId } from './tree-model.js';
import { normalizeSelectionKeys, normalizeTreeKey } from './tree-ids.js';
import { parseTreeRows } from './tree-xlsx.js';

export const FEATURE_DIFF_KEYS = [
  'type', 'name', 'code', 'categoryId', 'priority', 'status', 'defaultIncluded',
  'defaultValue', 'min', 'max', 'step', 'unit', 'maxLength', 'placeholder',
  'summary', 'parentId', 'channelCount', 'channelLabel', 'channelMax',
];

export const featureNameMap = (features) => new Map(features.map((feature) => [feature.id, feature.name]));

export function defaultSelections(library) {
  if (isTree(library.features)) return analyzeTreeSelection(library.features, {}).selections;
  const chosen = new Set(
    library.features.filter((feature) => featureType(feature) === 'bool' && feature.defaultIncluded).map((feature) => feature.id),
  );
  const { ids } = expandDependencies(library.features, chosen);
  const selections = {};
  for (const id of ids) selections[id] = { enabled: true, note: '' };
  for (const feature of library.features) {
    if (isChannelCount(feature)) selections[feature.id] = { value: defaultValueOf(feature), note: '' };
  }
  for (const feature of library.features) {
    if (isParam(feature) && !isChannelCount(feature) && !isChannelField(feature)) {
      selections[feature.id] = { value: defaultValueOf(feature), note: '' };
    }
  }
  for (const feature of library.features) {
    if (!isChannelField(feature)) continue;
    const countFeature = library.features.find((item) => item.id === feature.repeatOf);
    const count = countFeature ? Number(selections[countFeature.id]?.value) || 0 : 0;
    selections[feature.id] = { values: Array.from({ length: count }, () => defaultValueOf(feature)), note: '' };
  }
  return selections;
}

export function normalizeFeaturePayload(db, input, existing, idPool = db.features) {
  const treeMode = db.schemaVersion >= 3 || isTree(db.features);
  const requestedType = ['bool', 'int', 'string'].includes(input.type) ? input.type : existing?.type || 'bool';
  const channelCount = requestedType === 'int' && Boolean(input.channelCount ?? existing?.channelCount ?? false);
  const type = channelCount ? 'int' : requestedType;
  const name = String(input.name ?? existing?.name ?? '').trim();
  if (!name) throw bad('功能名称不能为空');
  if (name.length > 80) throw bad('功能名称不能超过 80 个字符');

  let code = String(input.code ?? existing?.code ?? '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*$/.test(code)) throw bad('宏定义需以字母开头，只能包含大写字母、数字和下划线');
  if (!treeMode) {
    const duplicated = db.features.find((feature) => feature.id !== existing?.id && String(feature.code || '').toUpperCase() === code);
    if (duplicated) throw bad(`宏定义 ${code} 已被「${duplicated.name}」占用`);
  }

  let parentId = '';
  let parent = null;
  if (treeMode) {
    parentId = String(existing?.parentId ?? input.parentId ?? '').trim();
    if (existing && input.parentId != null && String(input.parentId || '').trim() !== parentId) {
      throw bad('子功能的父级创建后不可修改');
    }
    if (parentId) {
      parent = db.features.find((feature) => feature.id === parentId);
      if (!parent) throw bad('父功能不存在');
      if (parent.id === existing?.id) throw bad('功能不能作为自己的子功能');
      if (featureType(parent) === 'int' && !parent.channelCount) throw bad('整数父功能需要启用“按数量生成子项”');
      if (!isBranchFeature(parent)) throw bad('只有布尔或数量型整数功能项才能配置子功能');
      const parentMacro = resolveTreeMacros(db.features).get(parent.id) || '';
      code = macroSegmentOf({ code }, parentMacro);
      if (!code) throw bad('子功能宏后缀不能为空');
    }
  }

  const categoryId = parent ? parent.categoryId : String(input.categoryId ?? existing?.categoryId ?? '').trim();
  if (!db.categories.some((category) => category.id === categoryId)) throw bad('请选择有效的功能分类');

  const priority = ['P0', 'P1', 'P2', 'P3'].includes(input.priority) ? input.priority : existing?.priority || 'P2';
  const status = ['active', 'planned', 'deprecated'].includes(input.status) ? input.status : existing?.status || 'active';

  const idSet = new Set(db.features.map((feature) => feature.id));
  const boolIdSet = new Set(db.features.filter((feature) => featureType(feature) === 'bool').map((feature) => feature.id));
  const ownId = existing?.id;
  const normalizeRefs = (value, allowed = idSet) => {
    const list = Array.isArray(value) ? value : [];
    return [...new Set(list.filter((id) => typeof id === 'string' && allowed.has(id) && id !== ownId))];
  };

  let defaultIncluded = false;
  if (type === 'bool') {
    const fallback = existing?.channelCount ? existing.defaultValue : existing?.defaultIncluded ?? false;
    try {
      const raw = input.defaultIncluded !== undefined ? input.defaultIncluded
        : input.defaultValue !== undefined ? input.defaultValue : fallback;
      defaultIncluded = boolValueOf(raw, `「${name}」默认值`);
      if (input.defaultValue !== undefined && boolValueOf(input.defaultValue, '默认值') !== defaultIncluded) {
        throw new Error('默认值 defaultIncluded 与 defaultValue 不一致');
      }
    } catch (error) {
      throw bad(error.message);
    }
  }
  const feature = {
    id: existing?.id || (treeMode ? nextTreeId(idPool, parentId || null) : nextFeatureId(idPool)),
    type,
    name,
    code,
    categoryId,
    summary: String(input.summary ?? existing?.summary ?? '').trim().slice(0, 200),
    description: String(input.description ?? existing?.description ?? '').trim().slice(0, 4000),
    priority,
    status,
    defaultIncluded,
    dependencies: type === 'bool' ? normalizeRefs(input.dependencies ?? existing?.dependencies ?? [], boolIdSet) : [],
    conflicts: type === 'bool' ? normalizeRefs(input.conflicts ?? existing?.conflicts ?? [], boolIdSet) : [],
    requires: normalizeRefs(input.requires ?? existing?.requires ?? [], boolIdSet),
    tags: (Array.isArray(input.tags ?? existing?.tags) ? input.tags ?? existing.tags : [])
      .map((tag) => String(tag).trim())
      .filter(Boolean)
      .slice(0, 10),
    owner: String(input.owner ?? existing?.owner ?? '').trim().slice(0, 40),
    note: String(input.note ?? existing?.note ?? '').trim().slice(0, 2000),
    createdAt: existing?.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
  if (treeMode) {
    if (parentId) feature.parentId = parentId;
    if (existing?.legacyId) feature.legacyId = existing.legacyId;
  }

  if (type === 'int') {
    const raw = input.defaultValue ?? existing?.defaultValue ?? (existing?.defaultIncluded ? 1 : 0);
    const value = Number(raw);
    if (!Number.isFinite(value) || !Number.isInteger(value)) throw bad('整数类型参数的默认值必须是整数');
    const min = input.min ?? existing?.min;
    const max = input.max ?? existing?.max;
    const step = input.step ?? existing?.step;
    if (min != null && min !== '') {
      if (!Number.isFinite(Number(min))) throw bad('最小值必须是数字');
      if (value < Number(min)) throw bad('默认值不能小于最小值');
      feature.min = Number(min);
    }
    if (max != null && max !== '') {
      if (!Number.isFinite(Number(max))) throw bad('最大值必须是数字');
      if (value > Number(max)) throw bad('默认值不能大于最大值');
      feature.max = Number(max);
    }
    if (feature.min != null && feature.max != null && feature.min > feature.max) throw bad('最小值不能大于最大值');
    if (step != null && step !== '') {
      if (!(Number(step) > 0)) throw bad('步长必须大于 0');
      feature.step = Number(step);
    }
    feature.defaultValue = value;
    feature.unit = String(input.unit ?? existing?.unit ?? '').trim().slice(0, 12);
  } else if (type === 'string') {
    feature.defaultValue = String(input.defaultValue ?? existing?.defaultValue ?? '').slice(0, 1000);
    const maxLength = input.maxLength ?? existing?.maxLength;
    if (maxLength != null && maxLength !== '') {
      const length = Number(maxLength);
      if (!(length > 0) || length > 1000) throw bad('最大长度需在 1–1000 之间');
      if (feature.defaultValue.length > length) throw bad('默认值长度超过最大长度');
      feature.maxLength = Math.floor(length);
    }
    feature.placeholder = String(input.placeholder ?? existing?.placeholder ?? '').trim().slice(0, 200);
  }

  if (channelCount) {
    feature.channelCount = true;
    feature.channelLabel = String(input.channelLabel ?? existing?.channelLabel ?? '项').trim().slice(0, 8) || '项';
    const maxValue = Number(input.channelMax ?? existing?.channelMax ?? 32);
    if (!(maxValue >= 1) || maxValue > 32) throw bad('子项数量上限需在 1–32 之间');
    feature.channelMax = Math.floor(maxValue);
    feature.min = 0;
    feature.max = Math.max(Number(feature.max ?? 0), feature.channelMax);
    if (feature.defaultValue < 0 || feature.defaultValue > feature.channelMax) throw bad('默认数量需在 0 到子项数量上限之间');
  }

  if (treeMode) {
    const nextFeatures = existing
      ? db.features.map((item) => (item.id === existing.id ? { ...item, ...feature } : item))
      : [...db.features, feature];
    const macros = resolveTreeMacros(nextFeatures);
    const owners = new Map();
    for (const item of nextFeatures) {
      const macro = macros.get(item.id);
      if (!macro) continue;
      const previous = owners.get(macro);
      if (previous && previous.id !== item.id) {
        throw bad(`完整宏 ${macro} 在「${previous.name}」和「${item.name}」之间重复`);
      }
      owners.set(macro, item);
    }
  }

  if (!treeMode) {
    const repeatOf = String(input.repeatOf ?? existing?.repeatOf ?? '').trim();
    if (repeatOf) {
      if (type === 'bool') throw bad('bool 功能不能作为通道字段');
      const target = db.features.find((item) => item.id === repeatOf);
      if (!target || !target.channelCount) throw bad('通道字段必须挂在一个通道计数项下');
      if (target.id === feature.id) throw bad('通道字段不能以自己为通道计数项');
      feature.repeatOf = target.id;
    }
  }

  return feature;
}

export function syncConflictLinks(features, feature) {
  if (feature.type !== 'bool') return;
  for (const other of features) {
    if (other.id === feature.id) continue;
    const shouldLink = feature.conflicts.includes(other.id);
    const hasLink = other.conflicts.includes(feature.id);
    if (shouldLink && !hasLink) other.conflicts.push(feature.id);
    if (!shouldLink && hasLink) other.conflicts = other.conflicts.filter((id) => id !== feature.id);
  }
}

export function materializeParamSelections(features, source) {
  const result = {};
  const byId = new Map(features.map((feature) => [feature.id, feature]));

  for (const feature of features) {
    if (!isChannelCount(feature)) continue;
    const max = Number(feature.channelMax) || 8;
    const raw = source?.[feature.id]?.value;
    const numeric = raw === undefined || raw === null || raw === '' ? Number.NaN : Number(raw);
    const value = Number.isFinite(numeric)
      ? Math.max(0, Math.min(Math.floor(numeric), max))
      : Math.max(0, Math.min(Math.floor(Number(defaultValueOf(feature))), max));
    result[feature.id] = { value, note: String(source?.[feature.id]?.note || '').slice(0, 500) };
  }

  for (const feature of features) {
    if (featureType(feature) === 'bool' || isChannelCount(feature) || isChannelField(feature)) continue;
    const coerced = coerceValue(feature, source?.[feature.id]?.value);
    if (!coerced.ok) throw bad(coerced.error);
    result[feature.id] = { value: coerced.value, note: String(source?.[feature.id]?.note || '').slice(0, 500) };
  }

  for (const feature of features) {
    if (!isChannelField(feature)) continue;
    const countFeature = byId.get(feature.repeatOf);
    const count = countFeature ? Number(result[countFeature.id]?.value) || 0 : 0;
    const coerced = coerceChannelValues(feature, source?.[feature.id]?.values, count);
    if (!coerced.ok) throw bad(coerced.error);
    result[feature.id] = { values: coerced.values, note: String(source?.[feature.id]?.note || '').slice(0, 500) };
  }
  return result;
}

export function sanitizeSelections(db, product, input, { allowConflicts, library } = {}) {
  const lib = library || libraryForProduct(db, product);
  if (isTree(lib.features)) {
    let analyzed;
    try {
      analyzed = analyzeTreeSelection(lib.features, normalizeSelectionKeys(input || {}));
    } catch (error) {
      throw bad(error.message);
    }
    const names = featureNameMap(lib.features);
    const label = (key) => {
      const [id, suffix] = String(key).split('@');
      return `${names.get(id) || id}${suffix ? `@${suffix}` : ''}`;
    };
    if (analyzed.conflicts.length && !allowConflicts) {
      throw bad(`以下功能互斥，不能同时启用：${analyzed.conflicts.map(({ a, b }) => `${label(a)} ↔ ${label(b)}`).join('；')}`);
    }
    if (analyzed.requiresBlocked.length && !allowConflicts) {
      throw bad(`以下功能的前置条件未满足：${analyzed.requiresBlocked
        .map(({ id, missing }) => `${label(id)}（需先启用 ${missing.map(label).join('、')}）`)
        .join('；')}`);
    }
    return analyzed.selections;
  }

  const byId = new Map(lib.features.map((feature) => [feature.id, feature]));
  const chosen = new Set();
  for (const [id, entry] of Object.entries(input || {})) {
    if (!entry || entry.enabled === false) continue;
    if (byId.get(id) && featureType(byId.get(id)) === 'bool') chosen.add(id);
  }
  const expanded = expandDependencies(lib.features, chosen);
  const conflicts = findConflicts(lib.features, expanded.ids);
  if (conflicts.length && !allowConflicts) {
    const names = featureNameMap(lib.features);
    throw bad(`以下功能互斥，不能同时启用：${conflicts.map(({ a, b }) => `${names.get(a)} ↔ ${names.get(b)}`).join('；')}`);
  }
  if (!allowConflicts) {
    const blocked = [];
    for (const id of expanded.ids) {
      const missing = missingRequires(byId.get(id), expanded.ids);
      if (missing.length) blocked.push({ id, missing });
    }
    if (blocked.length) {
      const names = featureNameMap(lib.features);
      throw bad(`以下功能的前置条件未满足：${blocked
        .map(({ id, missing }) => `${names.get(id)}（需先启用 ${missing.map((other) => names.get(other) || other).join('、')}）`)
        .join('；')}`);
    }
  }

  const result = {};
  for (const id of expanded.ids) result[id] = { enabled: true, note: String(input[id]?.note || '').slice(0, 500) };
  Object.assign(result, materializeParamSelections(lib.features, input || {}));
  return result;
}

export function buildImportParse(db, { source, fileName, meta, entries, rows, fallbackVersionId }) {
  const versionId = meta.baseVersionId || fallbackVersionId || db.libraryVersions.at(-1)?.id || null;
  const library = resolveLibrary(db, versionId);
  if (isTree(library.features)) {
    const warnings = [];
    let supplied = {};
    let unknownIds = [];
    try {
      if (source === 'xlsx' && rows) {
        const parsed = parseTreeRows({ library, rows });
        supplied = parsed.selections;
        warnings.push(...parsed.warnings);
      } else {
        const byDefinition = new Map(library.features.map((feature) => [feature.id, feature]));
        const raw = {};
        const unknown = new Set();
        for (const entry of entries) {
          const [id, suffix] = normalizeTreeKey(String(entry.id || '')).split('@');
          const feature = byDefinition.get(id);
          if (!feature) {
            if (id) unknown.add(id);
            continue;
          }
          const key = suffix ? `${id}@${suffix}` : id;
          if (Object.hasOwn(raw, key)) throw new Error(`配置项编号重复 ${key}`);
          if (featureType(feature) === 'bool') raw[key] = { enabled: entry.enabled, value: entry.value, note: entry.note || '' };
          else raw[key] = { value: entry.value, note: entry.note || '' };
        }
        supplied = materializeTree(library.features, raw);
        unknownIds = [...unknown];
        if (unknownIds.length) warnings.push(`已忽略 ${unknownIds.length} 个未知功能ID（${unknownIds.slice(0, 5).join('、')}）`);
      }
    } catch (error) {
      throw bad(`递归配置导入失败：${error.message}`);
    }
    const analyzed = analyzeTreeSelection(library.features, supplied);
    const byId = new Map(library.features.map((feature) => [feature.id, feature]));
    const boolKeys = Object.keys(analyzed.selections).filter((key) => featureType(byId.get(key.split('@')[0])) === 'bool');
    const enabledCount = boolKeys.filter((key) => analyzed.selections[key]?.enabled === true).length;
    const paramKeys = Object.keys(analyzed.selections).filter((key) => !boolKeys.includes(key));
    if (!library.version.id) warnings.push('当前没有已发布的功能库版本，将基于工作副本导入。');
    return {
      source,
      fileName: fileName || '',
      meta,
      baseVersionId: library.version.id,
      baseVersion: library.version.version,
      hasKnownVersion: Boolean(library.version.id),
      productId: meta.productId || '',
      productName: meta.productName || '',
      productCode: meta.productCode || '',
      customer: meta.customer || '',
      totalRows: entries.length,
      selectedCount: enabledCount,
      paramCount: paramKeys.length - analyzed.requiresBlocked.length,
      inactiveParamCount: analyzed.requiresBlocked.length,
      selections: analyzed.selections,
      autoAdded: analyzed.autoAdded,
      conflicts: analyzed.conflicts,
      requiresBlocked: analyzed.requiresBlocked,
      invalidIds: [],
      unknownIds,
      warnings,
    };
  }

  const byId = new Map(library.features.map((feature) => [feature.id, feature]));
  const byCode = new Map(library.features.map((feature) => [String(feature.code || '').trim().toUpperCase(), feature]));
  const byName = new Map(library.features.map((feature) => [feature.name, feature]));
  const selections = {};
  const channelCollect = new Map();
  const unknownIds = [];
  const warnings = [];

  for (const entry of entries) {
    const feature =
      byId.get(entry.id) ||
      (entry.code && byCode.get(entry.code.toUpperCase())) ||
      (entry.name && byName.get(entry.name));
    if (!feature) {
      unknownIds.push(entry.id);
      continue;
    }
    if (featureType(feature) === 'bool') {
      if (entry.selected) selections[feature.id] = { enabled: true, note: entry.note || '' };
      continue;
    }
    if (isChannelField(feature)) {
      const match = /(\d+)\s*$/.exec(entry.channel || '');
      const index = match ? Number(match[1]) : 1;
      if (!channelCollect.has(feature.id)) channelCollect.set(feature.id, {});
      channelCollect.get(feature.id)[index] = entry.value;
      continue;
    }
    const coerced = coerceValue(feature, entry.value !== '' ? entry.value : undefined);
    if (!coerced.ok) warnings.push(`${coerced.error}，已改用默认值`);
    selections[feature.id] = { value: coerced.ok ? coerced.value : defaultValueOf(feature), note: entry.note || '' };
  }

  for (const feature of library.features) {
    if (!isChannelCount(feature)) continue;
    const coerced = coerceValue(feature, selections[feature.id]?.value);
    const max = Number(feature.channelMax) || 8;
    selections[feature.id] = {
      value: coerced.ok ? Math.max(0, Math.min(Math.floor(coerced.value), max)) : defaultValueOf(feature),
      note: selections[feature.id]?.note || '',
    };
  }
  for (const feature of library.features) {
    if (featureType(feature) === 'bool' || isChannelCount(feature) || isChannelField(feature) || selections[feature.id]) continue;
    selections[feature.id] = { value: defaultValueOf(feature), note: '' };
  }
  for (const feature of library.features) {
    if (!isChannelField(feature)) continue;
    const countFeature = library.features.find((item) => item.id === feature.repeatOf);
    const count = countFeature ? Number(selections[countFeature.id]?.value) || 0 : 0;
    const collected = channelCollect.get(feature.id) || {};
    const values = [];
    for (let index = 1; index <= count; index += 1) {
      const coerced = coerceValue(feature, collected[index]);
      if (!coerced.ok) warnings.push(`${coerced.error}（${feature.name} 通道 ${index}）`);
      values.push(coerced.ok ? coerced.value : defaultValueOf(feature));
    }
    selections[feature.id] = { values, note: '' };
  }

  const analyzed = analyzeSelection(library.features, selections);
  const names = featureNameMap(library.features);
  if (unknownIds.length) {
    warnings.push(`有 ${new Set(unknownIds).size} 个功能ID在当前功能库版本中不存在，已忽略（可能填写了其它版本的模板）。`);
  }
  if (analyzed.autoAdded.length) {
    warnings.push(`自动补全了 ${analyzed.autoAdded.length} 个依赖功能：${analyzed.autoAdded.map((id) => names.get(id) || id).join('、')}`);
  }
  if (analyzed.conflicts.length) {
    warnings.push(`存在 ${analyzed.conflicts.length} 组互斥功能同时被选中：${analyzed.conflicts.map(({ a, b }) => `${names.get(a)} ↔ ${names.get(b)}`).join('；')}`);
  }
  if (analyzed.requiresBlocked.length) {
    warnings.push(`有 ${analyzed.requiresBlocked.length} 个功能的前置条件未满足：${analyzed.requiresBlocked
      .map(({ id, missing }) => `${names.get(id) || id}（缺少 ${missing.map((other) => names.get(other) || other).join('、')}）`)
      .join('；')}`);
  }
  if (!library.version.id) warnings.push('当前没有已发布的功能库版本，将基于工作副本导入。');

  return {
    source,
    fileName: fileName || '',
    meta,
    baseVersionId: library.version.id,
    baseVersion: library.version.version,
    hasKnownVersion: Boolean(library.version.id),
    productId: meta.productId || '',
    productName: meta.productName || '',
    productCode: meta.productCode || '',
    customer: meta.customer || '',
    totalRows: entries.length,
    selectedCount: analyzed.ids.size,
    paramCount: analyzed.activeParamIds.length,
    inactiveParamCount: analyzed.inactiveParamIds.length,
    selections,
    autoAdded: analyzed.autoAdded,
    conflicts: analyzed.conflicts,
    requiresBlocked: analyzed.requiresBlocked,
    invalidIds: analyzed.invalidIds,
    unknownIds: [...new Set(unknownIds)],
    warnings,
  };
}

export function computeProductDiff(db, product, baseParam) {
  const targetLibrary = libraryForProduct(db, product);
  let baseLabel = '上一版本';
  let baseSelections = {};
  let baseFeatures = null;

  if (baseParam?.startsWith('product:')) {
    const baseProduct = db.products.find((item) => item.id === baseParam.slice('product:'.length));
    if (!baseProduct) throw notFound('配置单不存在');
    const baseLibrary = libraryForProduct(db, baseProduct);
    baseSelections = baseProduct.selections || {};
    baseFeatures = baseLibrary.features;
    baseLabel = `配置单「${baseProduct.name}」(${baseProduct.baseVersion})`;
    const diff = diffSelections({
      features: targetLibrary.features,
      baseFeatures: baseLibrary.features,
      baseSelections,
      targetSelections: product.selections || {},
    });
    for (const id of Object.keys(baseSelections)) {
      if (baseSelections[id]?.enabled === false || targetLibrary.features.some((feature) => feature.id === id)) continue;
      if (diff.rows.some((row) => row.feature.id === id)) continue;
      const baseFeature = baseLibrary.features.find((feature) => feature.id === id);
      diff.rows.push({
        feature: baseFeature || { id, name: `已删除功能 ${id}`, code: id, priority: 'P2' },
        status: 'removed',
        note: '',
        baseNote: baseSelections[id]?.note || '',
      });
      diff.counts.removed += 1;
    }
    return { ...diff, baseLabel, targetLabel: `配置单「${product.name}」`, library: targetLibrary };
  }

  if (baseParam?.startsWith('version:')) {
    const version = db.libraryVersions.find((item) => item.id === baseParam.slice('version:'.length));
    if (!version) throw notFound('基准版本不存在');
    const baseLibrary = resolveLibrary(db, version.id);
    baseSelections = defaultSelections(baseLibrary);
    baseFeatures = baseLibrary.features;
    baseLabel = `功能库版本 ${version.version} 的默认配置`;
  } else {
    const last = [...db.libraryVersions].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
    if (last) {
      const baseLibrary = resolveLibrary(db, last.id);
      baseSelections = defaultSelections(baseLibrary);
      baseFeatures = baseLibrary.features;
      baseLabel = `功能库版本 ${last.version} 的默认配置`;
    }
  }

  const diff = diffSelections({
    features: targetLibrary.features,
    baseFeatures,
    baseSelections,
    targetSelections: product.selections || {},
  });
  return { ...diff, baseLabel, targetLabel: `配置单「${product.name}」`, library: targetLibrary };
}

export function computeLibraryDiff(fromVersion, toVersion) {
  const fromFeatures = new Map(fromVersion.snapshot.features.map((feature) => [feature.id, feature]));
  const toFeatures = new Map(toVersion.snapshot.features.map((feature) => [feature.id, feature]));
  const ids = new Set([...fromFeatures.keys(), ...toFeatures.keys()]);
  const rows = [];
  const counts = { added: 0, removed: 0, changed: 0, same: 0 };

  for (const id of ids) {
    const before = fromFeatures.get(id);
    const after = toFeatures.get(id);
    if (!before) {
      counts.added += 1;
      rows.push({ status: 'added', feature: after });
      continue;
    }
    if (!after) {
      counts.removed += 1;
      rows.push({ status: 'removed', feature: before });
      continue;
    }
    const changes = [];
    for (const key of FEATURE_DIFF_KEYS) {
      if (JSON.stringify(before[key] ?? '') !== JSON.stringify(after[key] ?? '')) {
        changes.push({ field: key, from: before[key], to: after[key] });
      }
    }
    for (const rel of ['dependencies', 'conflicts', 'requires']) {
      if ((before[rel] || []).join(',') !== (after[rel] || []).join(',')) {
        changes.push({ field: rel, from: before[rel] || [], to: after[rel] || [] });
      }
    }
    if (changes.length) {
      counts.changed += 1;
      rows.push({ status: 'changed', feature: after, changes });
    } else {
      counts.same += 1;
      rows.push({ status: 'same', feature: after });
    }
  }
  return { counts, rows };
}

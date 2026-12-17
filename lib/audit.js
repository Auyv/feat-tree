import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { isTree, resolveTreeMacros } from '../public/js/tree.js';

const kinds = ['features', 'categories', 'products', 'libraryVersions', 'settings'];
const labels = { features: '功能项', categories: '分类', products: '配置单', libraryVersions: '版本', settings: '系统设置' };
const special = {
  '/api/library/publish': '发布版本', '/api/category/reorder': '调整分类顺序',
  '/api/product/duplicate': '复制配置单', '/api/product/upgrade': '升级配置单',
  '/api/import/apply': '导入配置单',
};
const keys = (a, b) => new Set([...Object.keys(a), ...Object.keys(b)]);
const rows = (db, kind) => kind === 'settings' ? [{ id: 'settings', orgName: db.settings.orgName, note: db.settings.note }] : db[kind];
const indexed = items => new Map(items.map(item => [item.id, item]));

// Store just the affected fields. Each selection is an independent unit, including its note and channel array.
function delta(a, b, kind) {
  const before = {}, after = {};
  for (const key of keys(a, b)) {
    if (kind === 'products' && ['revision', 'history', 'updatedAt'].includes(key)) continue;
    if (kind === 'features' && key === 'updatedAt') continue;
    if (equal(a[key], b[key])) continue;
    if (kind === 'products' && key === 'selections') {
      [before[key], after[key]] = delta(a[key] || {}, b[key] || {}, 'selections');
    } else {
      if (Object.hasOwn(a, key)) before[key] = a[key];
      if (Object.hasOwn(b, key)) after[key] = b[key];
    }
  }
  return [before, after];
}

export function recordChanges(previous, db, { path, actor, ip, undoOf = '', targetId }) {
  const changes = [];
  for (const kind of kinds) {
    const list = rows(previous, kind);
    const old = indexed(list), current = indexed(rows(db, kind));
    for (const id of new Set([...old.keys(), ...current.keys()])) {
      const a = old.get(id), b = current.get(id);
      const [before, after] = a && b ? delta(a, b, kind) : [a || null, b || null];
      if (a && b && !keys(before, after).size) continue;
      const item = b || a;
      const change = { kind, id, name: item.name || item.version || labels[kind], op: !a ? '新增' : !b ? '删除' : '修改', before, after };
      if (!b) {
        change.index = list.indexOf(a);
        change.next = list[change.index + 1]?.id;
        change.prev = list[change.index - 1]?.id;
      }
      if (kind === 'products' && a && b && after.selections) change.version = b.baseVersionId || '';
      changes.push(change);
    }
  }
  const pinChanged = previous.settings.adminPin !== db.settings.adminPin;
  if (!changes.length && !pinChanged) return null;
  const first = changes.find(c => c.id === targetId) || changes[0];
  const action = undoOf ? '还原操作' : special[path] || (first ? first.op + labels[first.kind] : '修改工程师口令');
  const names = changes.map(c => `${c.name} (${c.id})`);
  const summary = [names.slice(0, 3).join('、'), names.length > 3 ? `共 ${names.length} 条` : '', pinChanged ? '口令已变更，口令不参与还原' : ''].filter(Boolean).join(' · ');
  return { id: randomUUID(), at: new Date().toISOString(), actor, ip, action, summary, undoOf, pinChanged,
    kinds: [...new Set([...changes.map(c => c.kind), ...(pinChanged ? ['settings'] : [])])], changes };
}

export function publicEntry(entry, restoredBy = '') {
  const { changes, ...meta } = entry;
  return { ...meta, restoredBy, canRestore: changes.length > 0 && !restoredBy };
}

export function listAudit(log, params) {
  const q = (params.get('q') || '').trim().toLowerCase();
  const kind = params.get('kind');
  const offset = Math.max(0, Math.floor(Number(params.get('offset')) || 0));
  const limit = Math.min(100, Math.max(1, Math.floor(Number(params.get('limit')) || 30)));
  const restored = new Map(log.filter(e => e.undoOf).map(e => [e.undoOf, e.id]));
  const entries = [];
  let total = 0;
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i];
    if (kind && kind !== 'all' && !e.kinds.includes(kind)) continue;
    if (q && ![e.id, e.undoOf, e.action, e.summary, e.actor, e.ip, ...e.changes.flatMap(c => [c.id, c.name, c.before?.name])].join(' ').toLowerCase().includes(q)) continue;
    if (total++ >= offset && entries.length < limit) entries.push(publicEntry(e, restored.get(e.id)));
  }
  return { total, entries };
}

function reverseFields(item, before, after, name, conflicts, isProduct = false) {
  for (const key of keys(before, after)) {
    if (key === 'selections' && isProduct) {
      reverseFields(item.selections, before[key], after[key], name, conflicts);
    } else if (!equal(item[key], after[key])) {
      conflicts.push(`「${name}」的 ${key} 已被后续操作修改`);
    } else if (Object.hasOwn(before, key)) {
      item[key] = structuredClone(before[key]);
    } else delete item[key];
  }
}

function references(db) {
  const errors = new Set();
  const features = indexed(db.features), versions = indexed(db.libraryVersions), cats = indexed(db.categories);
  // Tree children store local macro suffixes, so only the resolved full macro is unique.
  const macros = isTree(db.features) ? resolveTreeMacros(db.features) : null;
  for (const [items, field] of [[db.features, 'code'], [db.categories, 'name'], [db.libraryVersions, 'version']]) {
    const used = new Set();
    for (const item of items) {
      const value = field === 'code' && macros ? macros.get(item.id) : item[field];
      if (used.has(value)) errors.add(`「${value}」已被其他记录占用`);
      used.add(value);
    }
  }
  for (const f of db.features) {
    if (!cats.has(f.categoryId)) errors.add(`「${f.name}」需要分类 ${f.categoryId}`);
    if (f.repeatOf && (!features.get(f.repeatOf)?.channelCount || f.type === 'bool')) errors.add(`「${f.name}」需要通道计数项 ${f.repeatOf}`);
    for (const id of [...f.dependencies, ...f.requires, ...f.conflicts]) {
      if (features.get(id)?.type !== 'bool') errors.add(`「${f.name}」仍引用 ${id}`);
    }
    for (const id of f.conflicts) if (!features.get(id)?.conflicts.includes(f.id)) errors.add(`「${f.name}」的互斥关系已变化`);
    if ((f.channelCount && (f.type !== 'int' || f.defaultValue > f.channelMax)) ||
        (f.type === 'int' && (!Number.isInteger(f.defaultValue) || f.defaultValue < f.min || f.defaultValue > f.max)) ||
        (f.type === 'string' && (typeof f.defaultValue !== 'string' || f.defaultValue.length > f.maxLength))) errors.add(`「${f.name}」的默认值与现有范围不兼容`);
  }
  for (const p of db.products) {
    if (p.baseVersionId && !versions.has(p.baseVersionId)) errors.add(`「${p.name}」仍引用版本 ${p.baseVersionId}`);
    if (!p.baseVersionId) for (const id of Object.keys(p.selections)) if (!features.has(String(id).split('@')[0])) errors.add(`「${p.name}」仍使用 ${id}`);
  }
  return errors;
}

// Preview and commit use the same inverse on a private copy. A conflict discards the entire copy.
export function planRestore(db, log, entry) {
  const restoredBy = log.find(e => e.undoOf === entry.id)?.id;
  const conflicts = [];
  if (restoredBy) conflicts.push('该操作已还原。如需重新应用，请还原对应的还原记录。');
  if (!entry.changes.length) conflicts.push('工程师口令不支持还原');
  const next = structuredClone(db);
  for (const change of entry.changes) {
    const { kind, id, name, before, after } = change;
    const list = next[kind];
    const item = kind === 'settings' ? list : list.find(row => row.id === id);
    if (!after) {
      if (item) { conflicts.push(`编号 ${id} 已被占用`); continue; }
      const right = list.findIndex(row => row.id === change.next);
      const left = list.findIndex(row => row.id === change.prev);
      const index = right >= 0 ? right : left >= 0 ? left + 1 : change.index;
      list.splice(index, 0, structuredClone(before));
    } else if (!item) {
      conflicts.push(`「${name}」已不存在`);
    } else if (!before) {
      if (keys(...delta(item, after, kind)).size) conflicts.push(`「${name}」创建后已被修改`);
      else list.splice(list.indexOf(item), 1);
    } else {
      if (change.version !== undefined && change.version !== (item.baseVersionId || '')) conflicts.push(`「${name}」基准版本已改变`);
      reverseFields(item, before, after, name, conflicts, kind === 'products');
    }
  }
  if (!conflicts.length) {
    const existing = references(db);
    for (const error of references(next)) if (!existing.has(error)) conflicts.push(error);
  }
  return { next, conflicts, entry: publicEntry(entry, restoredBy) };
}

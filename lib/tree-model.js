import { instanceKey, isTree, materializeTree } from '../public/js/tree.js';

const serial = n => {
  if (n > 999) throw new Error('同级编号已用完（001–999）');
  return String(n).padStart(3, '0');
};

export function nextTreeId(items, parentId) {
  const prefix = parentId ? `${parentId}-` : 'F';
  let max = 0;
  for (const { id } of items) {
    if (id.startsWith(prefix) && /^\d{3}$/.test(id.slice(prefix.length))) max = Math.max(max, Number(id.slice(prefix.length)));
  }
  return prefix + serial(max + 1);
}

// Turn each old category into a count of one. Preserve original identities for version upgrades.
export function makeTree(categories, features, at) {
  const mapped = new Map(), tree = [];
  const codes = new Set(features.map(f => f.code));
  function append(oldParent, parent) {
    const list = features.filter(f => oldParent ? f.repeatOf === oldParent : !f.repeatOf && f.categoryId === parent.categoryId);
    list.forEach((old, i) => {
      const id = `${parent.id}-${serial(i + 1)}`;
      const f = { ...old, id, legacyId: old.id, categoryId: parent.categoryId, parentId: parent.id };
      delete f.repeatOf;
      mapped.set(old.id, id);
      tree.push(f);
      if (f.channelCount) append(old.id, f);
    });
  }
  [...categories].sort((a,b) => a.order - b.order).forEach((category, i) => {
    const id = `F${serial(i + 1)}`;
    let code = `CFG_${id}_COUNT`;
    while (codes.has(code)) code += '_';
    const root = {
      id, name: category.name, code, categoryId: category.id, type: 'int', channelCount: true,
      min: 0, max: 32, step: 1, channelMax: 32, channelLabel: '项', unit: '组', defaultValue: 1,
      summary: '0 关闭，填写正整数生成对应数量的子配置。', description: category.description,
      priority: 'P0', status: 'active', dependencies: [], conflicts: [], requires: [], tags: [],
      owner: '', note: '', defaultIncluded: false, createdAt: at, updatedAt: at,
    };
    tree.push(root);
    append('', root);
  });
  if (mapped.size !== features.length) throw new Error('存在无法匹配分类或通道的旧功能，已取消数据升级');
  for (const f of tree) for (const key of ['requires','dependencies','conflicts']) f[key] = (f[key] || []).map(id => mapped.get(id) || id);
  materializeTree(tree);
  return tree;
}

export function carryTree(old, target, selections) {
  if (isTree(old)) return materializeTree(target, selections);
  const source = new Map(old.map(f => [f.id, f]));
  const result = {};
  for (const f of target) {
    const previous = source.get(f.legacyId);
    if (!previous) continue;
    const entry = selections[previous.id];
    if (previous.repeatOf) {
      for (const [i, value] of (entry?.values || []).entries()) {
        result[instanceKey(f.id, [1, i + 1])] = { value, note: entry.note || '' };
      }
    } else if (entry || f.type === 'bool') result[instanceKey(f.id, [1])] = entry || { enabled: false };
  }
  return materializeTree(target, result);
}

export function migrateLibrary(db, at) {
  const prior = db.features;
  db.features = makeTree(db.categories, prior, at);
  for (const product of db.products) {
    if (product.baseVersionId) continue;
    product.selections = carryTree(prior, db.features, product.selections);
    product.revision++;
  }
  // Never publish unpublished work as a side effect of the conversion.
  const last = db.libraryVersions.at(-1);
  if (last && JSON.stringify(last.snapshot.features) === JSON.stringify(prior) && JSON.stringify(last.snapshot.categories) === JSON.stringify(db.categories)) {
    const number = Math.max(...db.libraryVersions.map(v => Number(v.id.slice(3)) || 0)) + 1;
    let version = '2.0';
    while (db.libraryVersions.some(v => v.version === version)) version += '.1';
    db.libraryVersions.push({ id: `LV-${String(number).padStart(3,'0')}`, version, createdAt: at, createdBy: '系统',
      note: '递归子功能与逐项计数', featureCount: db.features.length,
      snapshot: structuredClone({ features: db.features, categories: db.categories }) });
  }
  db.schemaVersion = 2;
}

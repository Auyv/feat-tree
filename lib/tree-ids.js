// Only rewrite complete tree IDs. Flat IDs (F-0001), macros, notes and @paths are independent.
export function normalizeTreeKey(key) {
  const match = /^F(\d{3}(?:-\d{3})*)(@.*)?$/.exec(key);
  if (!match) return key;
  const parts = match[1].split('-');
  if (parts.some(part => Number(part) < 1 || Number(part) > 99)) {
    throw new Error(`功能编号 ${key} 超出两位编号范围（01–99），无法无损转换`);
  }
  return 'F' + parts.map(part => part.slice(1)).join('-') + (match[2] || '');
}

export function normalizeSelectionKeys(selections) {
  const result = Object.create(null);
  for (const [key, value] of Object.entries(selections)) {
    const id = normalizeTreeKey(key);
    if (Object.hasOwn(result, id)) throw new Error(`配置项编号重复 ${id}`);
    result[id] = value;
  }
  return { ...result };
}

function migrateFeature(feature) {
  for (const key of ['id', 'parentId', 'repeatOf']) {
    if (feature[key]) feature[key] = normalizeTreeKey(feature[key]);
  }
  for (const key of ['requires', 'dependencies', 'conflicts']) {
    if (feature[key]) feature[key] = feature[key].map(normalizeTreeKey);
  }
}

function migrateFeatures(features) {
  const ids = new Set();
  for (const feature of features) {
    migrateFeature(feature);
    if (ids.has(feature.id)) throw new Error(`功能编号重复 ${feature.id}，已取消转换`);
    ids.add(feature.id);
  }
}

function migrateProduct(product) {
  if (product.selections) product.selections = normalizeSelectionKeys(product.selections);
}

export function migrateTreeIds(db, audit) {
  migrateFeatures(db.features);
  for (const version of db.libraryVersions) migrateFeatures(version.snapshot.features);
  for (const product of db.products) migrateProduct(product);
  // Undo records can contain complete objects or partial field changes, including deleted IDs.
  for (const entry of audit) {
    for (const change of entry.changes) {
      if (change.kind === 'features') {
        if (entry.summary) {
          const original = `${change.name} (${change.id})`;
          entry.summary = entry.summary.replace(original, () => `${change.name} (${normalizeTreeKey(change.id)})`);
        }
        for (const key of ['id', 'prev', 'next']) {
          if (change[key]) change[key] = normalizeTreeKey(change[key]);
        }
      }
      for (const item of [change.before, change.after]) {
        if (!item) continue;
        if (change.kind === 'features') migrateFeature(item);
        if (change.kind === 'products') migrateProduct(item);
        if (change.kind === 'libraryVersions' && item.snapshot) migrateFeatures(item.snapshot.features);
      }
    }
  }
  db.schemaVersion = 3;
}

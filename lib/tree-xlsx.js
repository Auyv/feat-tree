import { analyzeTreeSelection, instanceKey, materializeTree } from '../public/js/tree.js';

const columns = ['序号', '分类', '功能ID', '功能名称', '通道', '类型', '功能说明', '优先级', '前置条件', '是否选中', '参数值', '备注', '实例路径'];
const cell = (v, s = 'wrap') => ({ v, s });
const widths = (...values) => values.map(width => ({ width }));
const text = value => String(value ?? '').trim();
const typeName = f => f.channelCount ? '数量' : f.type === 'int' ? '整数' : f.type === 'string' ? '文本' : '布尔';
const affirmative = new Set(['√', '✓', '✔', 'Y', 'YES', '是', 'TRUE', '1', 'X', '■', '●']);
const negative = new Set(['', 'N', 'NO', '否', 'FALSE', '0', '×', '—']);

// The numeric path belongs to the ancestors, never to the row's own count.
function treeIndex(features) {
  const byId = new Map(features.map(f => [f.id, f]));
  const lineage = new Map();
  for (const feature of features) {
    const parents = [];
    const seen = new Set([feature.id]);
    let current = feature;
    while (current.parentId) {
      if (seen.has(current.parentId)) throw new Error(`功能 ${feature.id} 的父级关系存在循环`);
      seen.add(current.parentId);
      current = byId.get(current.parentId);
      if (!current) throw new Error(`功能 ${feature.id} 缺少父级`);
      parents.push(current);
    }
    lineage.set(feature.id, parents.reverse());
  }
  return { byId, lineage };
}

function metadata(library, product, settings, generatedAt) {
  const boolCount = library.features.filter(f => typeName(f) === '布尔').length;
  const records = [
    ['format', 'feature-config-xlsx/v1'], ['generator', 'FeatTree'], ['generatedAt', generatedAt.toISOString()],
    ['productId', product?.id], ['productName', product?.name], ['productCode', product?.code], ['customer', product?.customer],
    ['baseVersionId', library.version?.id], ['baseVersion', library.version?.version], ['featureCount', library.features.length],
    ['boolCount', boolCount], ['paramCount', library.features.length - boolCount], ['orgName', settings?.orgName], ['treeFormat', 'instance-path/v1'],
  ];
  return [[cell('字段', 'header'), cell('值', 'header')], ...records.map(row => row.map(value => cell(String(value ?? ''))))];
}

function instructions(library, lineage) {
  const intro = [
    ['树形配置表 · 填写说明', 'title'],
    ['一、填写「配置表」工作表', 'category'],
    ['数量项控制下一级的份数，填 0 表示不生成子项。布尔项固定为 0/1，填 1 会展开 1 组下级子项，填 0 会关闭。整数和文本填在「参数值」，布尔项在「是否选中」填写 1 或 0。'],
    ['「实例路径」从最上级开始，每级序号从 1 起，用点分隔；布尔父项固定占用一级序号 1。保留开头的 @，避免 Excel 把 @1.10 转成 1.1。根项路径留空。'],
    ['二、增加或减少实例', 'category'],
    ['例如第一组 APN 从 2 路增加到 3 路，先把 APN 通道数改为 3，再复制第 2 路的所有子行，在表尾粘贴。'],
    ['把新行的实例路径从 @1.2 改为 @1.3，再逐行填写新值和备注。更深层的路径只改对应序号，例如 @1.2.1 改为 @1.3.1。'],
    ['每行按「功能ID」和「实例路径」匹配，同一组合只能出现一次。「通道」仅供阅读，改路径时可同步改显示文字。'],
    ['原数量为 0 时，可按下表查找子项并手工添加行。只需填功能ID、实例路径、值或勾选、备注。未添加的有效行会使用默认值。'],
    ['减少数量后，导入会忽略超出数量的行。请保留「元数据」和原表头，导入前核对预览中的提示。'],
    ['三、功能定义与第一份实例路径示例', 'category'],
  ];
  const rows = intro.map(([line, style]) => [cell(line, style)]);
  rows.push(['功能ID', '功能名称', '父项ID', '类型', '路径示例', '默认值', '子项数量上限'].map(label => cell(label, 'header')));
  for (const f of library.features) {
    const depth = lineage.get(f.id).length;
    rows.push([cell(f.id, 'mono'), cell(f.name), cell(f.parentId || '', 'mono'), cell(typeName(f)),
      cell(depth ? '@' + Array(depth).fill(1).join('.') : '', 'mono'),
      cell(typeName(f) === '布尔' ? (f.defaultIncluded ? 1 : 0) : f.defaultValue ?? ''), cell(f.channelCount ? f.channelMax ?? 32 : '')]);
  }
  return { name: '填写说明', columns: widths(22, 26, 22, 10, 20, 24, 16), rows, merges: intro.map((_, i) => `A${i + 1}:G${i + 1}`) };
}

export function buildTreeWorkbook({ library, product, settings }) {
  const selections = analyzeTreeSelection(library.features, product?.selections ?? {}).selections;
  const { byId, lineage } = treeIndex(library.features);
  const categories = new Map((library.categories || []).map(c => [c.id, c.name]));
  const now = new Date();
  const rows = [
    [cell(`${product?.name || '全量功能'} · 产品功能配置表`, 'title')],
    [cell(`功能库版本 ${library.version?.version || '工作副本'} · ${Object.keys(selections).length} 行 · ${now.toLocaleString('zh-CN', { hour12: false })} · 增加实例请复制子行并修改末列「实例路径」，详见填写说明`, 'subtitle')],
    columns.map(label => cell(label, 'header')),
  ];
  for (const [key, entry] of Object.entries(selections)) {
    const [id, suffix] = key.split('@');
    const feature = byId.get(id);
    const path = suffix ? suffix.split('.') : [];
    const parents = lineage.get(id);
    const display = parents.map((parent, i) => parent.type === 'bool' ? '启用' : `${parent.channelLabel || '项'}${path[i]}`).join(' / ');
    const category = categories.get(feature.categoryId) || categories.get(parents[0]?.categoryId) || '';
    const type = typeName(feature);
    const priority = feature.priority || '';
    const description = [feature.summary || feature.description, feature.channelCount ? `数量 0–${feature.channelMax ?? 32}` : feature.unit].filter(Boolean).join(' · ');
    const required = (feature.requires || []).map(ref => byId.get(ref)?.name || ref).join('、');
    rows.push([
      cell(rows.length - 2, 'center'), cell(category, 'center'), cell(id, 'mono'),
      cell('　'.repeat(parents.length) + feature.name, feature.channelCount ? 'category' : 'wrap'),
      cell(display, 'center'), cell(type, 'center'), cell(description), cell(priority, /^P[0-3]$/.test(priority) ? priority.toLowerCase() : 'center'),
      cell(required), type === '布尔' ? cell(entry.enabled ? 1 : 0, entry.enabled ? 'selected' : 'note') : cell('—', 'muted'),
      type === '布尔' ? cell('', 'muted') : cell(entry.value, 'note'), cell(entry.note || ''), cell(suffix ? `@${suffix}` : '', 'mono'),
    ]);
  }
  return { sheets: [
    instructions(library, lineage),
    { name: '配置表', columns: widths(7, 15, 22, 30, 22, 9, 38, 9, 20, 12, 24, 28, 18), merges: ['A1:M1', 'A2:M2'],
      freeze: { row: 3, col: 4 }, autoFilter: `A3:M${rows.length}`, rows },
    { name: '元数据', columns: widths(19, 60), rows: metadata(library, product, settings, now) },
  ] };
}

function readPath(raw, depth, rowNumber) {
  const suffix = text(raw).replace(/^@/, '');
  if (!suffix && depth === 0) return [];
  const parts = suffix.split('.');
  if (parts.length !== depth || parts.some(part => !/^[1-9]\d*$/.test(part) || !Number.isSafeInteger(Number(part)))) {
    const hint = depth ? `需填写 ${depth} 级实例路径，例如 @${Array(depth).fill(1).join('.')}` : '根项的实例路径应留空';
    throw new Error(`配置表第 ${rowNumber} 行路径无效，${hint}`);
  }
  return parts.map(Number);
}

export function parseTreeRows({ library, rows }) {
  const headerIndex = rows.findIndex(row => row?.some(v => text(v) === '功能ID'));
  if (headerIndex < 0) throw new Error('配置表中未找到功能ID表头');
  const header = rows[headerIndex].map(text);
  const col = label => header.indexOf(label);
  const idCol = col('功能ID'), pathCol = col('实例路径'), valueCol = col('参数值'), checkCol = col('是否选中'), noteCol = col('备注');
  if (valueCol < 0 || checkCol < 0) throw new Error('配置表应包含「参数值」和「是否选中」列');
  const { byId, lineage } = treeIndex(library.features);
  const supplied = Object.create(null);
  const warnings = [];
  const unknown = new Set();
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    const rawId = text(row?.[idCol]);
    if (!rawId) continue;
    const sep = rawId.indexOf('@');
    const id = sep < 0 ? rawId : rawId.slice(0, sep);
    const feature = byId.get(id);
    if (!feature) { unknown.add(id); continue; }
    const depth = lineage.get(id).length;
    const path = readPath(sep < 0 ? row[pathCol] : rawId.slice(sep), depth, i + 1);
    const key = instanceKey(id, path);
    if (sep >= 0 && text(row[pathCol]) && instanceKey(id, readPath(row[pathCol], depth, i + 1)) !== key) {
      throw new Error(`配置表第 ${i + 1} 行功能ID与实例路径不一致`);
    }
    if (Object.hasOwn(supplied, key)) throw new Error(`配置表第 ${i + 1} 行重复填写了 ${key}，请核对实例路径`);
    const note = String(row[noteCol] ?? '').slice(0, 500);
    if (typeName(feature) === '布尔') {
      const mark = text(row[checkCol]).toUpperCase();
      if (!affirmative.has(mark) && !negative.has(mark)) throw new Error(`配置表第 ${i + 1} 行「是否选中」请填 1/√ 或 0/留空`);
      supplied[key] = { enabled: affirmative.has(mark), note };
    } else {
      const raw = row[valueCol];
      const value = feature.type === 'string' ? String(raw ?? '') : text(raw) ? Number(raw) : feature.defaultValue;
      supplied[key] = { value, note };
    }
  }
  const keys = Object.keys(supplied);
  if (!keys.length) throw new Error('配置表中没有可匹配的功能行，请核对功能库版本');
  if (unknown.size) warnings.push(`已忽略 ${unknown.size} 个未知功能ID（${[...unknown].slice(0, 5).join('、')}）`);
  // Materialize once after collecting all rows so copied/sorted rows can precede their parents.
  const selections = materializeTree(library.features, supplied);
  const ignored = keys.filter(key => !Object.hasOwn(selections, key));
  if (ignored.length) warnings.push(`已忽略 ${ignored.length} 行超出父项数量的配置（${ignored.slice(0, 5).join('、')}）`);
  const missing = Object.keys(selections).filter(key => !Object.hasOwn(supplied, key));
  if (missing.length) warnings.push(`有 ${missing.length} 行未填写，已补默认值（${missing.slice(0, 5).join('、')}）`);
  return { selections, warnings };
}

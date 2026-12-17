import test from 'node:test';
import assert from 'node:assert/strict';

import { instanceKey, materializeTree, analyzeTreeSelection, resolveTreeMacros } from '../public/js/tree.js';
import { carryTree, makeTree, nextTreeId } from '../lib/tree-model.js';
import { buildTreeWorkbook, parseTreeRows } from '../lib/tree-xlsx.js';
import { writeXlsx, readXlsx } from '../lib/xlsx.js';
import { buildCHeader, buildJsonConfig } from '../lib/exports.js';
import { createSeedDb } from '../lib/seed.js';
import { buildImportParse } from '../lib/services.js';

const categories = [
  { id: 'C-01', name: '基本信息', order: 10 },
  { id: 'C-02', name: 'CAN 功能', order: 20 },
];

function recursiveFeatures() {
  return [
    {
      id: 'F001', parentId: '', name: '基本信息', code: 'CFG_BASIC_COUNT', type: 'int',
      categoryId: 'C-01', channelCount: true, channelMax: 2, channelLabel: '项', defaultValue: 1,
    },
    {
      id: 'F001-001', parentId: 'F001', name: '项目名', code: 'CFG_PROJECT_NAME', type: 'string',
      categoryId: 'C-01', defaultValue: '默认项目',
    },
    {
      id: 'F001-002', parentId: 'F001', name: 'CAN 通道数', code: 'CFG_CAN_COUNT', type: 'int',
      categoryId: 'C-01', channelCount: true, channelMax: 2, channelLabel: 'CH', defaultValue: 2,
    },
    {
      id: 'F001-002-001', parentId: 'F001-002', name: '波特率', code: 'CFG_CAN_BAUDRATE', type: 'int',
      categoryId: 'C-01', defaultValue: 500000, min: 1000, max: 1000000,
    },
  ];
}

function boolBranchFeatures() {
  return [
    { id: 'F010', parentId: '', name: '布尔 CAN', code: 'CFG_BOOL_CAN', type: 'bool', categoryId: 'C-02', defaultIncluded: false },
    {
      id: 'F010-001', parentId: 'F010', name: 'CAN 通道数', code: 'CHANNELS', type: 'int', categoryId: 'C-02',
      channelCount: true, channelMax: 2, channelLabel: 'CH', defaultValue: 1,
    },
    {
      id: 'F010-001-001', parentId: 'F010-001', name: '波特率', code: 'BAUDRATE', type: 'int', categoryId: 'C-02',
      defaultValue: 500000, min: 1000, max: 1000000,
    },
  ];
}

test('首次初始化的默认组织名不包含归属指向', () => {
  assert.equal(createSeedDb().settings.orgName, 'azToolXxxx');
});

test('旧分类/通道模型迁移为递归编号，并保留原配置值', () => {
  const oldFeatures = [
    { id: 'F-0001', type: 'string', name: '项目名', code: 'CFG_PROJECT_NAME', categoryId: 'C-01', defaultValue: '' },
    { id: 'F-0002', type: 'int', name: 'CAN 通道数', code: 'CFG_CAN_CHANNELS', categoryId: 'C-02', channelCount: true, channelMax: 2, defaultValue: 1 },
    { id: 'F-0003', type: 'int', name: '波特率', code: 'CFG_CAN_BAUDRATE', categoryId: 'C-02', repeatOf: 'F-0002', defaultValue: 500000 },
  ];
  const tree = makeTree(categories, oldFeatures, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(tree.map((feature) => feature.id), ['F001', 'F001-001', 'F002', 'F002-001', 'F002-001-001']);
  assert.equal(tree[1].legacyId, 'F-0001');
  assert.equal(tree[4].parentId, 'F002-001');
  assert.equal(nextTreeId(tree, 'F002-001'), 'F002-001-002');
  assert.equal(nextTreeId(tree, null), 'F003');

  const carried = carryTree(oldFeatures, tree, {
    'F-0001': { value: '冷藏网关' },
    'F-0002': { value: 2 },
    'F-0003': { values: [250000, 500000] },
  });
  assert.equal(carried['F001-001@1'].value, '冷藏网关');
  assert.equal(carried['F002-001@1'].value, 2);
  assert.equal(carried['F002-001-001@1.1'].value, 250000);
  assert.equal(carried['F002-001-001@1.2'].value, 500000);
});

test('materializeTree 按父项数量递归生成实例，0 会裁掉整棵子树', () => {
  const features = recursiveFeatures();
  const selected = materializeTree(features, {
    F001: { value: 1 },
    'F001-002@1': { value: 2 },
    'F001-002-001@1.2': { value: 250000 },
  });
  assert.ok(selected['F001-001@1']);
  assert.equal(selected['F001-002@1'].value, 2);
  assert.equal(selected['F001-002-001@1.1'].value, 500000);
  assert.equal(selected['F001-002-001@1.2'].value, 250000);

  const disabled = materializeTree(features, { F001: { value: 0 } });
  assert.deepEqual(Object.keys(disabled), ['F001']);
  assert.throws(() => materializeTree(features, { 'F001-002@1': { value: 99 } }), /最大 2/);
});

test('布尔项固定 0/1，启用时展开一组下级子功能', () => {
  const features = boolBranchFeatures();
  assert.deepEqual(Object.keys(materializeTree(features)), ['F010'], '默认关闭时不生成子功能实例');

  const enabled = materializeTree(features, {
    F010: { value: 1 },
    'F010-001@1': { value: 2 },
    'F010-001-001@1.2': { value: 250000 },
  });
  assert.equal(enabled.F010.enabled, true);
  assert.equal(enabled['F010-001@1'].value, 2);
  assert.equal(enabled['F010-001-001@1.1'].value, 500000);
  assert.equal(enabled['F010-001-001@1.2'].value, 250000);
  assert.equal(materializeTree(features, { F010: { enabled: true } })['F010-001@1'].value, 1);

  const disabled = materializeTree(features, { F010: { value: 0 } });
  assert.deepEqual(Object.keys(disabled), ['F010']);
  assert.throws(() => materializeTree(features, { F010: { value: 2 } }), /0 或 1/);
  assert.throws(() => materializeTree(features, { F010: { enabled: false, value: 1 } }), /不一致/);
});

test('离线 JSON 中 bool 可按 0/1 导入并拒绝非法取值', () => {
  const features = boolBranchFeatures();
  const version = { id: 'LV-BOOL', version: '3.0', snapshot: { features, categories } };
  const db = { features, categories, libraryVersions: [version] };
  const parse = buildImportParse(db, {
    source: 'json',
    meta: { baseVersionId: 'LV-BOOL' },
    entries: [
      { id: 'F010', value: 1 },
      { id: 'F010-001@1', value: 2 },
    ],
  });
  assert.equal(parse.selections.F010.enabled, true);
  assert.equal(parse.selections['F010-001@1'].value, 2);
  assert.throws(
    () => buildImportParse(db, { source: 'json', meta: { baseVersionId: 'LV-BOOL' }, entries: [{ id: 'F010', value: 2 }] }),
    /0 或 1/,
  );
  assert.throws(
    () => buildImportParse(db, { source: 'json', meta: { baseVersionId: 'LV-BOOL' }, entries: [{ id: 'F010', enabled: false, value: 1 }] }),
    /不一致/,
  );
});

test('依赖自动启用 bool 父项时会同步展开其子功能组', () => {
  const features = [
    ...boolBranchFeatures(),
    { id: 'F011', parentId: '', name: '依赖蓝牙', code: 'CFG_BT_USER', type: 'bool', categoryId: 'C-02', dependencies: ['F010'] },
  ];
  const analyzed = analyzeTreeSelection(features, { F011: { enabled: true } });
  assert.equal(analyzed.selections.F010.enabled, true);
  assert.equal(analyzed.selections['F010-001@1'].value, 1);
  assert.ok(analyzed.autoAdded.includes('F010'));
});

test('子功能宏按父级自动拼接，bool 父级不增加实例编号后缀', () => {
  const features = boolBranchFeatures();
  const macros = resolveTreeMacros(features);
  assert.equal(macros.get('F010'), 'CFG_BOOL_CAN');
  assert.equal(macros.get('F010-001'), 'CFG_BOOL_CAN_CHANNELS');
  assert.equal(macros.get('F010-001-001'), 'CFG_BOOL_CAN_CHANNELS_BAUDRATE');

  const legacy = resolveTreeMacros([
    { id: 'F020', parentId: '', name: '根', code: 'CFG_ROOT', type: 'bool' },
    { id: 'F020-001', parentId: 'F020', name: '旧宏', code: 'CFG_LEGACY_FULL', type: 'int', defaultValue: 1 },
  ]);
  assert.equal(legacy.get('F020-001'), 'CFG_LEGACY_FULL', '旧版完整 CFG_* 宏保持兼容，不重复拼接');

  const selections = materializeTree(features, {
    F010: { enabled: true },
    'F010-001@1': { value: 2 },
    'F010-001-001@1.2': { value: 250000 },
  });
  const ctx = {
    features,
    selections,
    categories,
    product: { id: 'P-BOOL', name: '布尔分支产品', status: 'submitted' },
    version: { id: 'LV-BOOL', version: '3.0' },
    generatedAt: '2026-01-01T00:00:00.000Z',
  };
  const json = JSON.parse(buildJsonConfig(ctx));
  const root = json.features.find((feature) => feature.id === 'F010');
  assert.equal(root.code, 'CFG_BOOL_CAN');
  assert.equal(root.value, 1);
  const count = json.features.find((feature) => feature.id === 'F010-001@1');
  assert.equal(count.code, 'CFG_BOOL_CAN_CHANNELS');
  assert.equal(count.value, 2);
  const leaf = json.features.find((feature) => feature.id === 'F010-001-001@1.2');
  assert.equal(leaf.code, 'CFG_BOOL_CAN_CHANNELS_BAUDRATE_2');
  assert.deepEqual(leaf.instancePath, [1, 2]);

  const disabledJson = JSON.parse(buildJsonConfig({
    ...ctx,
    selections: materializeTree(features, { F010: { value: 0 } }),
  }));
  const disabledRoot = disabledJson.features.find((feature) => feature.id === 'F010');
  assert.equal(disabledRoot.value, 0, '树形 JSON 明确输出关闭 bool 的 0 值');
  assert.equal(disabledRoot.enabled, false);
  assert.ok(!disabledJson.features.some((feature) => feature.definitionId === 'F010-001'), '关闭 bool 时不输出下级实例');

  const header = buildCHeader(ctx);
  assert.ok(header.includes('#define CFG_BOOL_CAN 1'));
  assert.ok(header.includes('#define CFG_BOOL_CAN_CHANNELS 2'));
  assert.ok(header.includes('#define CFG_BOOL_CAN_CHANNELS_BAUDRATE_2 250000'));
  assert.ok(!header.includes('CFG_BOOL_CAN_CHANNELS_BAUDRATE_1_2'), 'bool 父级的固定实例 1 不进入宏编号');

  const workbook = buildTreeWorkbook({ library: { features, categories, version: { id: 'LV-BOOL', version: '3.0' } }, product: { selections }, settings: {} });
  const sheet = workbook.sheets.find((item) => item.name === '配置表');
  const boolRow = sheet.rows.find((row) => row[2]?.v === 'F010');
  assert.equal(boolRow[9].v, 1, '树形 Excel 中 bool 明确导出 1');
  const disabledWorkbook = buildTreeWorkbook({ library: { features, categories }, product: null, settings: {} });
  const disabledRow = disabledWorkbook.sheets.find((item) => item.name === '配置表').rows.find((row) => row[2]?.v === 'F010');
  assert.equal(disabledRow[9].v, 0, '树形 Excel 中 bool 明确导出 0');
});

test('实例级依赖、互斥按同一实例路径解析', () => {
  const features = [
    ...recursiveFeatures(),
    { id: 'F001-002-002', parentId: 'F001-002', name: 'FD 模式', code: 'CFG_CAN_FD', type: 'bool', categoryId: 'C-01', dependencies: ['F001-002-003'] },
    { id: 'F001-002-003', parentId: 'F001-002', name: 'FD 硬件', code: 'CFG_CAN_FD_HW', type: 'bool', categoryId: 'C-01' },
  ];
  const analyzed = analyzeTreeSelection(features, {
    F001: { value: 1 },
    'F001-002@1': { value: 2 },
    'F001-002-002@1.2': { enabled: true },
  });
  assert.equal(analyzed.selections['F001-002-003@1.2'].enabled, true, '依赖只在 CH2 内自动补齐');
  assert.equal(analyzed.selections['F001-002-003@1.1'].enabled, false, 'CH1 不受影响');
});

const columns = ['序号', '分类', '功能ID', '功能名称', '通道', '类型', '功能说明', '优先级', '前置条件', '是否选中', '参数值', '备注', '实例路径'];
function row(id, value, path) {
  const result = Array(columns.length).fill('');
  result[2] = id;
  result[10] = value;
  result[12] = path;
  return result;
}

test('树形 Excel 行按功能 ID + 实例路径导入，支持增加深层实例', () => {
  const features = recursiveFeatures();
  const library = { features, categories };
  const rows = [
    columns,
    row('F001', 1, ''),
    row('F001-001', '冷藏网关', '@1'),
    row('F001-002', 2, '@1'),
    row('F001-002-001', 250000, '@1.2'),
  ];
  const parsed = parseTreeRows({ library, rows });
  assert.equal(parsed.selections['F001-001@1'].value, '冷藏网关');
  assert.equal(parsed.selections['F001-002-001@1.2'].value, 250000);
  assert.equal(parsed.selections['F001-002-001@1.1'].value, 500000, '未填写的有效实例补默认值');
  assert.ok(parsed.warnings.some((warning) => warning.includes('未填写')));

  const reduced = parseTreeRows({
    library,
    rows: [columns, row('F001', 1, ''), row('F001-002', 1, '@1'), row('F001-002-001', 250000, '@1.2')],
  });
  assert.equal(reduced.selections['F001-002-001@1.2'], undefined, '超出父项数量的行被忽略');
  assert.ok(reduced.warnings.some((warning) => warning.includes('超出父项数量')));

  assert.throws(
    () => parseTreeRows({ library, rows: [columns, row('F001', 1, ''), row('F001', 1, '')] }),
    /重复填写/,
  );
});

test('树形工作簿可以生成并原样回读', () => {
  const features = recursiveFeatures();
  const library = { features, categories, version: { id: 'LV-001', version: '2.0' } };
  const workbook = buildTreeWorkbook({ library, product: null, settings: {} });
  assert.deepEqual(workbook.sheets.map((sheet) => sheet.name), ['填写说明', '配置表', '元数据']);
  const bytes = writeXlsx(workbook);
  const parsed = readXlsx(Buffer.from(bytes));
  const sheet = parsed.sheets.find((item) => item.name === '配置表');
  const result = parseTreeRows({ library, rows: sheet.rows });
  assert.ok(result.selections['F001-002-001@1.2']);
  assert.equal(result.selections['F001-002@1'].value, 2);
});

test('JSON 与 C 头文件导出递归实例路径和编号', () => {
  const features = recursiveFeatures();
  const selections = materializeTree(features, {
    F001: { value: 1 },
    'F001-002@1': { value: 2 },
    'F001-002-001@1.2': { value: 250000 },
  });
  const ctx = {
    features,
    selections,
    categories,
    product: { id: 'P-001', name: '测试产品', status: 'submitted' },
    version: { id: 'LV-001', version: '2.0' },
    generatedAt: '2026-01-01T00:00:00.000Z',
  };
  const json = JSON.parse(buildJsonConfig(ctx));
  const leaf = json.features.find((feature) => feature.id === 'F001-002-001@1.2');
  assert.equal(leaf.definitionId, 'F001-002-001');
  assert.deepEqual(leaf.instancePath, [1, 2]);
  assert.equal(leaf.parentId, 'F001-002@1');
  assert.equal(leaf.code, 'CFG_CAN_BAUDRATE_1_2');
  assert.equal(leaf.value, 250000);

  const header = buildCHeader(ctx);
  assert.ok(header.includes('#define CFG_CAN_COUNT_1 2'));
  assert.ok(header.includes('#define CFG_CAN_BAUDRATE_1_2 250000'));
  assert.equal(instanceKey('F001-002-001', [1, 2]), 'F001-002-001@1.2');
});

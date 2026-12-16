import test from 'node:test';
import assert from 'node:assert/strict';

import { instanceKey, materializeTree, analyzeTreeSelection } from '../public/js/tree.js';
import { carryTree, makeTree, nextTreeId } from '../lib/tree-model.js';
import { buildTreeWorkbook, parseTreeRows } from '../lib/tree-xlsx.js';
import { writeXlsx, readXlsx } from '../lib/xlsx.js';
import { buildCHeader, buildJsonConfig } from '../lib/exports.js';
import { createSeedDb } from '../lib/seed.js';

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

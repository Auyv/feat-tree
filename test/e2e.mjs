/**
 * 端到端测试：递归子功能树
 * 覆盖：自动迁移、递归创建编号、Excel 实例路径导入、导出、版本升级、权限与审计。
 * 运行：node test/e2e.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { writeXlsx, readXlsx } from '../lib/xlsx.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fcm-e2e-'));

const launch = () => spawn(process.execPath, ['server.js', '--host', '127.0.0.1', '--port', String(PORT), '--data', dataDir], {
  cwd: ROOT,
  stdio: 'ignore',
  windowsHide: true,
});

let child = launch();
let pin = '';

async function request(pathname, { method = 'GET', body, raw, headers = {} } = {}) {
  const options = { method, headers: { ...headers } };
  if (pin) options.headers['x-admin-pin'] = pin;
  if (raw) options.body = raw;
  else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${pathname}`, options);
  const type = res.headers.get('content-type') || '';
  let data;
  if (type.includes('json')) data = await res.json();
  else if (type.includes('text') || type.includes('html') || type.includes('csv')) data = await res.text();
  else data = Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, res };
}

function assertStatus(result, status, label) {
  assert.equal(result.status, status, `${label}：期望 ${status}，实际 ${result.status} ${JSON.stringify(result.data).slice(0, 240)}`);
}

async function waitForServer() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      /* 等待服务启动 */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('服务未在 10 秒内启动');
}

const post = async (url, body = {}, status = 200) => {
  const result = await request(`/api/${url}`, { method: 'POST', body });
  assertStatus(result, status, url);
  return result.data;
};
const log = (step) => console.log(`✔ ${step}`);

try {
  await waitForServer();
  log('服务启动');

  const stateRes = await request('/api/state');
  assertStatus(stateRes, 200, '读取状态');
  const db = stateRes.data.db;
  assert.equal(db.schemaVersion, 3, '启动时自动迁移到树形 schema');
  assert.equal(db.features.length, 18, '迁移后的功能定义数');
  assert.equal(db.libraryVersions.length, 2, '保留旧版本并自动发布树形版本');
  assert.equal(db.libraryVersions[0].snapshot.features[0].id, 'F-0001', 'LV-001 保留旧版快照');
  assert.equal(db.libraryVersions[1].snapshot.features[0].id, 'F01', 'LV-002 是树形快照');
  assert.equal(db.features.find(f => f.id === 'F03').type, 'bool');
  assert.equal(db.features.find(f => f.id === 'F03-01').channelCount, true);
  assertStatus(await request('/api/product', {
    method: 'POST', body: { name: '非法布尔值', selections: { F03: { value: 'yes' } } },
  }), 400, '新建配置单不能传入非法布尔值');
  assertStatus(await request('/api/import/json', {
    method: 'POST', body: { baseVersionId: 'LV-002', selected: [{ id: 'F03', enabled: 2 }] },
  }), 400, '离线 JSON 不能忽略非法 enabled');
  assert.ok(db.features.some((feature) => feature.id === 'F03-01-03' && feature.parentId === 'F03-01'));
  assert.equal(db.products.length, 0, '初始无配置单');
  assert.equal(db.settings.adminPin, undefined, '不应返回口令');
  log('旧配置库已迁移为 F01 → F01-01 → F03-01-01 递归结构');

  const nestedCount = await post('feature', {
    name: '诊断帧数',
    code: 'CFG_DIAG_FRAMES',
    type: 'int',
    channelCount: true,
    channelLabel: 'DIAG',
    channelMax: 2,
    defaultValue: 1,
    parentId: 'F03-01',
  });
  assert.equal(nestedCount.feature.id, 'F03-01-04', '子计数项自动追加同级编号');
  const nestedLeaf = await post('feature', {
    name: '诊断帧 ID',
    code: 'CFG_DIAG_FRAME_ID',
    type: 'int',
    min: 0,
    max: 2047,
    defaultValue: 0x700,
    parentId: nestedCount.feature.id,
  });
  assert.equal(nestedLeaf.feature.id, 'F03-01-04-01', '支持递归创建第三层子功能');
  const invalidParent = await request('/api/feature', {
    method: 'POST',
    body: { name: '错误子项', code: 'CFG_BAD_CHILD', type: 'string', parentId: 'F03-01-01' },
  });
  assertStatus(invalidParent, 400, '非数量父项不能创建子功能');
  log('递归创建与父项校验生效');

  const published = await post('library/publish', { version: '2.1', note: '递归诊断配置', by: '测试' });
  assert.equal(published.featureCount, 20);
  const treeVersion = published.version.id;
  assert.equal(treeVersion, 'LV-003');
  log('发布树形功能库 2.1（20 项）');

  const legacyProduct = (await post('product', { name: '旧版本升级', baseVersionId: 'LV-001' })).product;
  assert.ok(legacyProduct.selections['F-0001'], '旧版本配置单仍使用旧键');
  const upgraded = await post('product/upgrade', { id: legacyProduct.id, versionId: 'LV-002', by: '测试' });
  assert.ok(upgraded.product.selections['F01-01@1'], '旧配置值迁移到第一份树形实例');
  assert.equal(upgraded.product.baseVersionId, 'LV-002');
  log('旧版本配置单可升级到树形版本');

  const template = await request(`/api/template/xlsx?versionId=${treeVersion}`);
  assertStatus(template, 200, '下载树形模板');
  const workbook = readXlsx(Buffer.from(template.data));
  assert.deepEqual(workbook.sheets.map((sheet) => sheet.name), ['填写说明', '配置表', '元数据']);
  const sheet = workbook.sheets.find((item) => item.name === '配置表');
  const headerIndex = sheet.rows.findIndex((row) => row.some((cell) => String(cell ?? '').trim() === '功能ID'));
  assert.ok(headerIndex >= 0, '模板包含表头');
  const header = sheet.rows[headerIndex].map((cell) => String(cell ?? '').trim());
  assert.equal(header.length, 13, '树形模板列数');
  assert.ok(header.includes('实例路径'), '模板包含实例路径列');
  const idCol = header.indexOf('功能ID');
  const valueCol = header.indexOf('参数值');
  const pathCol = header.indexOf('实例路径');
  const dataRows = sheet.rows.slice(headerIndex + 1).filter((row) => row && String(row[idCol] ?? '').trim());
  assert.ok(dataRows.some((row) => String(row[idCol]).trim() === 'F03-01-01' && String(row[pathCol]).trim() === '@1.1'));
  assert.ok(dataRows.some((row) => String(row[idCol]).trim() === 'F03-01-04-01' && String(row[pathCol]).trim() === '@1.1.1'));
  log('Excel 模板包含递归实例路径');

  const findRow = (id, instancePath) => {
    const row = dataRows.find((item) => String(item[idCol]).trim() === id && String(item[pathCol]).trim() === instancePath);
    assert.ok(row, `模板中存在 ${id} ${instancePath}`);
    return row;
  };
  const setValue = (id, instancePath, value) => {
    findRow(id, instancePath)[valueCol] = value;
  };
  const copyRow = (id, fromPath, toPath, value) => {
    const source = findRow(id, fromPath);
    const copy = [...source];
    copy[pathCol] = toPath;
    copy[valueCol] = value;
    sheet.rows.push(copy);
    dataRows.push(copy);
    return copy;
  };

  setValue('F01-01', '@1', '树形网关 X3');
  setValue('F03-01', '@1', 2);
  copyRow('F03-01-01', '@1.1', '@1.2', 'CAN FD');
  copyRow('F03-01-02', '@1.1', '@1.2', 75);
  copyRow('F03-01-03', '@1.1', '@1.2', 1000000);
  copyRow('F03-01-04', '@1.1', '@1.2', 1);
  copyRow('F03-01-04-01', '@1.1.1', '@1.2.1', 0x701);

  const filled = writeXlsx({
    sheets: workbook.sheets.map((item) => ({ name: item.name, rows: item.name === '配置表' ? sheet.rows : item.rows })),
  });
  const imported = await request('/api/import/xlsx?filename=tree.xlsx', {
    method: 'POST',
    raw: new Uint8Array(filled),
  });
  assertStatus(imported, 200, '解析树形 Excel');
  assert.equal(imported.data.unknownIds.length, 0);
  assert.equal(imported.data.selections['F01-01@1'].value, '树形网关 X3');
  assert.equal(imported.data.selections['F03-01@1'].value, 2);
  assert.equal(imported.data.selections['F03-01-01@1.2'].value, 'CAN FD');
  assert.equal(imported.data.selections['F03-01-04-01@1.2.1'].value, 0x701);
  log('Excel 回导可新增第二路 CAN 及第三层诊断实例');

  const applied = await post('import/apply', { token: imported.data.token, mode: 'new', name: '递归导入测试', by: '测试' });
  const product = applied.product;
  assert.equal(product.status, 'submitted');
  assert.equal(product.selections['F03-01-02@1.2'].value, 75);
  assert.equal(product.selections['F03-01-04-01@1.2.1'].value, 0x701);
  log(`导入生成配置单 ${product.id}`);

  const invalidSave = await request('/api/product', {
    method: 'POST',
    body: { id: product.id, revision: product.revision, selections: { ...product.selections, 'F03-01@1': { value: 99 } } },
  });
  assertStatus(invalidSave, 400, '超过通道上限应拒绝');
  const stale = await request('/api/product', { method: 'POST', body: { id: product.id, revision: 0, selections: product.selections } });
  assertStatus(stale, 409, '过期版本保存应冲突');
  log('数量上限校验与乐观锁生效');

  const json = await request(`/api/product/${product.id}/export?format=json`);
  assertStatus(json, 200, 'JSON 导出');
  const canType = json.data.features.find((feature) => feature.id === 'F03-01-01@1.2');
  assert.equal(canType.value, 'CAN FD');
  assert.deepEqual(canType.instancePath, [1, 2]);
  assert.equal(canType.code, 'CFG_CAN_CH_TYPE_2');
  const diag = json.data.features.find((feature) => feature.id === 'F03-01-04-01@1.2.1');
  assert.equal(diag.value, 0x701);
  assert.deepEqual(diag.instancePath, [1, 2, 1]);
  log('JSON 导出包含递归实例路径');

  const headerFile = await request(`/api/product/${product.id}/export?format=c`);
  assertStatus(headerFile, 200, 'C 头文件导出');
  assert.ok(headerFile.data.includes('#define CFG_CAN_CHANNELS 2'));
  assert.ok(headerFile.data.includes('#define CFG_CAN_CH_TYPE_2 "CAN FD"'));
  assert.ok(headerFile.data.includes('#define CFG_CAN_BAUDRATE_2 1000000'));
  assert.ok(headerFile.data.includes('#define CFG_DIAG_FRAME_ID_2_1 1793'));
  log('C 头文件按完整实例路径展开宏');

  const html = await request(`/api/product/${product.id}/export?format=html`);
  assertStatus(html, 200, '配置表 HTML');
  assert.ok(html.data.startsWith('<!DOCTYPE html>'));
  assert.ok(html.data.includes('CH2'));
  assert.ok(!/https?:\/\//.test(html.data), 'HTML 无外部资源');
  const csvResponse = await fetch(`${BASE}/api/product/${product.id}/export?format=csv`);
  assert.equal(csvResponse.status, 200, 'CSV 导出');
  const csvBuffer = Buffer.from(await csvResponse.arrayBuffer());
  assert.deepEqual([...csvBuffer.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'CSV 含 BOM');
  const xlsx = await request(`/api/product/${product.id}/export?format=xlsx`);
  assertStatus(xlsx, 200, 'Excel 配置表');
  assert.ok(readXlsx(Buffer.from(xlsx.data)).sheets.some((item) => item.name === '配置表'));
  log('HTML/CSV/Excel 导出可用');

  const offline = await request(`/api/template/html?productId=${product.id}`);
  assertStatus(offline, 200, '离线填写包');
  assert.ok(offline.data.includes('F03-01-04-01@1.2.1'));
  assert.ok(!/https?:\/\//.test(offline.data), '离线包无外部资源');
  log('离线 HTML 包支持递归实例');

  const diff = await request(`/api/product/${product.id}/diff?base=version:LV-002`);
  assertStatus(diff, 200, '差异计算');
  assert.ok(diff.data.rows.length > 0);
  assert.equal(
    diff.data.rows.length,
    diff.data.counts.added + diff.data.counts.removed + diff.data.counts.kept + diff.data.counts.changed,
  );
  log(`差异报告：新增 ${diff.data.counts.added} / 变更 ${diff.data.counts.changed} / 保留 ${diff.data.counts.kept}`);

  const boolRoot = await post('feature', {
    name: '蓝牙功能',
    code: 'CFG_BT',
    categoryId: 'C-02',
    type: 'bool',
    defaultIncluded: true,
  });
  const boolCount = await post('feature', {
    name: '蓝牙通道数',
    code: 'CHANNELS',
    categoryId: 'C-02',
    type: 'int',
    channelCount: true,
    channelLabel: 'BT',
    channelMax: 2,
    defaultValue: 1,
    parentId: boolRoot.feature.id,
  });
  assert.equal(boolCount.feature.code, 'CHANNELS', '数量子功能只保存局部宏后缀');
  const boolLeaf = await post('feature', {
    name: '蓝牙波特率',
    code: 'CFG_BT_CHANNELS_BAUDRATE',
    categoryId: 'C-02',
    type: 'int',
    min: 9600,
    max: 1000000,
    defaultValue: 115200,
    parentId: boolCount.feature.id,
  });
  assert.equal(boolLeaf.feature.code, 'BAUDRATE', '输入完整父级前缀时自动归一化为子级后缀');
  const duplicateMacro = await request('/api/feature', {
    method: 'POST',
    body: { name: '重复拼接宏', code: 'CHANNELS_BAUDRATE', categoryId: 'C-02', type: 'string', parentId: boolRoot.feature.id },
  });
  assertStatus(duplicateMacro, 400, '拼接后的完整宏冲突应拒绝');
  assert.ok(String(duplicateMacro.data?.error || '').includes('CFG_BT_CHANNELS_BAUDRATE'));

  const boolProduct = (await post('product', { name: '布尔分支测试', baseVersionId: '' })).product;
  const boolCountKey = `${boolCount.feature.id}@1`;
  const boolLeafKey = `${boolLeaf.feature.id}@1.1`;
  assert.equal(boolProduct.selections[boolRoot.feature.id]?.enabled, true, 'bool 默认启用时导出值为 1');
  assert.equal(boolProduct.selections[boolCountKey]?.value, 1, '启用的 bool 父项应生成一组子功能');
  assert.equal(boolProduct.selections[boolLeafKey]?.value, 115200);

  const boolSaved = await post('product', {
    id: boolProduct.id,
    revision: boolProduct.revision,
    selections: { ...boolProduct.selections, [boolCountKey]: { ...boolProduct.selections[boolCountKey], value: 2 } },
  });
  assert.equal(boolSaved.product.selections[`${boolLeaf.feature.id}@1.2`]?.value, 115200, 'bool 子树内数量项可递归展开');

  const invalidBoolSave = await request('/api/product', {
    method: 'POST',
    body: {
      id: boolProduct.id,
      revision: boolSaved.product.revision,
      selections: { ...boolSaved.product.selections, [boolRoot.feature.id]: { value: 2, note: '' } },
    },
  });
  assertStatus(invalidBoolSave, 400, 'bool 保存值只能是 0 或 1');
  assert.ok(String(invalidBoolSave.data?.error || '').includes('0 或 1'));

  const boolJson = await request(`/api/product/${boolProduct.id}/export?format=json`);
  assertStatus(boolJson, 200, '布尔分支 JSON 导出');
  const boolRootJson = boolJson.data.features.find((feature) => feature.id === boolRoot.feature.id);
  assert.equal(boolRootJson.value, 1, 'JSON 中 bool 使用数值 1/0');
  const boolCountJson = boolJson.data.features.find((feature) => feature.id === boolCountKey);
  assert.equal(boolCountJson.code, 'CFG_BT_CHANNELS');
  const boolLeafJson = boolJson.data.features.find((feature) => feature.id === `${boolLeaf.feature.id}@1.2`);
  assert.equal(boolLeafJson.code, 'CFG_BT_CHANNELS_BAUDRATE_2', '宏按父级拼接，bool 固定实例不追加编号');
  const boolHeader = await request(`/api/product/${boolProduct.id}/export?format=c`);
  assertStatus(boolHeader, 200, '布尔分支 C 头文件导出');
  assert.ok(boolHeader.data.includes('#define CFG_BT 1'));
  assert.ok(boolHeader.data.includes('#define CFG_BT_CHANNELS 2'));
  assert.ok(boolHeader.data.includes('#define CFG_BT_CHANNELS_BAUDRATE_2 115200'));

  const boolDisabled = await post('product', {
    id: boolProduct.id,
    revision: boolSaved.product.revision,
    selections: { ...boolSaved.product.selections, [boolRoot.feature.id]: { enabled: false, note: '' } },
  });
  assert.equal(boolDisabled.product.selections[boolRoot.feature.id]?.enabled, false);
  assert.equal(boolDisabled.product.selections[boolCountKey], undefined, '关闭 bool 父项后服务端裁掉整棵子树');
  await post('feature/delete', { id: boolRoot.feature.id });
  log('bool 0/1 子树与自动拼接宏的服务端校验、递归展开、导出和裁剪生效');

  for (const patch of [{ type: 'string' }, { type: 'int', channelCount: false }, { defaultIncluded: 'yes' }, { defaultValue: 2 }]) {
    assertStatus(await request('/api/feature', { method: 'POST', body: { id: 'F03', ...patch } }), 400, '拒绝非法父项或默认值');
  }
  const countCan = await post('feature', { id: 'F03', type: 'int', channelCount: true });
  assert.equal(countCan.feature.defaultValue, 1);
  const multi = (await post('product', { name: '多组 CAN', baseVersionId: '', selections: { F03: { value: 2 } } })).product;
  const convert = { id: 'F03', type: 'bool', channelCount: false, defaultIncluded: 'false' };
  assertStatus(await request('/api/feature', { method: 'POST', body: convert }), 400, '不允许转换时丢失第二组');
  const before = (await request('/api/state')).data.db;
  assert.equal(before.features.find(f => f.id === 'F03').type, 'int');
  assert.equal(before.products.find(p => p.id === boolProduct.id).selections.F03.value, 1);
  assert.ok(before.products.find(p => p.id === multi.id).selections['F03-01@2']);
  await post('product', { id: multi.id, revision: multi.revision, selections: { F03: { value: 0, note: '停用' } } });
  const converted = (await post('feature', convert)).feature;
  assert.equal(converted.defaultIncluded, false);
  assert.equal(converted.channelMax, undefined);
  const after = (await request('/api/state')).data.db;
  assert.deepEqual(after.products.find(p => p.id === multi.id).selections.F03, { enabled: false, note: '停用' });
  assert.equal(after.products.find(p => p.id === boolProduct.id).selections.F03.enabled, true);
  assert.deepEqual(after.products.find(p => p.id === product.id), before.products.find(p => p.id === product.id));
  log('带子功能的数量项与 bool 双向转换保留工作副本，保护多组数据和版本配置单');

  const tempRoot = await post('feature', {
    name: '临时递归模块',
    code: 'CFG_TMP_ROOT_COUNT',
    categoryId: 'C-01',
    type: 'int',
    channelCount: true,
    channelLabel: '项',
    channelMax: 1,
    defaultValue: 1,
  });
  const tempCount = await post('feature', {
    name: '临时子组数',
    code: 'CFG_TMP_GROUP_COUNT',
    categoryId: 'C-01',
    type: 'int',
    channelCount: true,
    channelLabel: '组',
    channelMax: 1,
    defaultValue: 1,
    parentId: tempRoot.feature.id,
  });
  await post('feature', {
    name: '临时文本项',
    code: 'CFG_TMP_TEXT',
    categoryId: 'C-01',
    type: 'string',
    maxLength: 20,
    parentId: tempCount.feature.id,
  });
  const tempBool = await post('feature', {
    name: '临时布尔项',
    code: 'CFG_TMP_BOOL',
    categoryId: 'C-01',
    type: 'bool',
    parentId: tempCount.feature.id,
  });
  const externalBool = await post('feature', {
    name: '外部依赖功能',
    code: 'CFG_EXTERNAL_DEP',
    categoryId: 'C-01',
    type: 'bool',
    dependencies: [tempBool.feature.id],
  });
  const workingProduct = (await post('product', { name: '递归删除工作副本', baseVersionId: '' })).product;
  assert.ok(workingProduct.selections[tempRoot.feature.id], '工作副本包含临时根功能');
  assert.ok(workingProduct.selections[`${tempBool.feature.id}@1.1`], '工作副本包含临时递归实例');

  const blockedRecursive = await request('/api/feature/delete', { method: 'POST', body: { id: tempRoot.feature.id } });
  assertStatus(blockedRecursive, 409, '树外依赖引用应阻止递归删除');
  await post('feature/delete', { id: externalBool.feature.id });
  const recursiveDelete = await post('feature/delete', { id: tempRoot.feature.id });
  assert.equal(recursiveDelete.removedCount, 4, '递归删除包含根、子组和两个叶子项');
  assert.ok(recursiveDelete.affectedProducts.includes('递归删除工作副本'), '工作副本配置单应同步清理');
  const afterRecursive = await request('/api/state');
  assertStatus(afterRecursive, 200, '读取递归删除后的状态');
  const afterDb = afterRecursive.data.db;
  assert.ok(!afterDb.features.some((feature) => feature.id === tempRoot.feature.id || feature.parentId === tempRoot.feature.id), '临时子树已删除');
  const cleanedProduct = afterDb.products.find((item) => item.id === workingProduct.id);
  assert.equal(cleanedProduct.selections[tempRoot.feature.id], undefined, '根功能实例已清理');
  assert.equal(cleanedProduct.selections[`${tempBool.feature.id}@1.1`], undefined, '递归实例已清理');

  const auditAfterDelete = await request('/api/audit?limit=1');
  assertStatus(auditAfterDelete, 200, '读取递归删除审计');
  const deleteEntry = auditAfterDelete.data.entries[0];
  assert.equal(deleteEntry.action, '删除功能项');
  await post(`audit/${deleteEntry.id}/restore`, {});
  const afterRestore = await request('/api/state');
  assertStatus(afterRestore, 200, '读取还原后的状态');
  const restoredDb = afterRestore.data.db;
  assert.ok(restoredDb.features.some((feature) => feature.id === tempRoot.feature.id), '审计可还原被删除的根功能');
  assert.ok(restoredDb.features.some((feature) => feature.id === tempBool.feature.id), '审计可还原被删除的递归子项');
  const restoredProduct = restoredDb.products.find((item) => item.id === workingProduct.id);
  assert.ok(restoredProduct.selections[`${tempBool.feature.id}@1.1`], '审计可还原工作副本递归实例');
  const cleanupDelete = await post('feature/delete', { id: tempRoot.feature.id });
  assert.equal(cleanupDelete.removedCount, 4, '还原后可再次递归删除临时子树');
  log('递归删除会移除整棵子树、保留外部引用保护、清理工作副本并可整体还原');

  await post('settings', { adminPin: '1234' });
  pin = '';
  const denied = await request('/api/feature/delete', { method: 'POST', body: { id: nestedLeaf.feature.id } });
  assertStatus(denied, 401, '未带口令删除应拒绝');
  const auditDenied = await request('/api/audit');
  assertStatus(auditDenied, 401, '未带口令查看审计应拒绝');
  pin = '1234';
  const nestedRecursive = await post('feature/delete', { id: nestedCount.feature.id });
  assert.equal(nestedRecursive.removedCount, 2, '递归删除计数项及其子功能');
  assert.deepEqual(
    nestedRecursive.removed.map((item) => item.id).sort(),
    [nestedCount.feature.id, nestedLeaf.feature.id].sort(),
  );
  const audit = await request('/api/audit?limit=5');
  assertStatus(audit, 200, '审计列表');
  assert.ok(audit.data.entries.some((entry) => entry.action === '删除功能项'));
  assert.ok(!JSON.stringify(audit.data).includes('1234'), '审计不应泄露口令');
  log('口令保护、递归删除和审计记录生效');

  const backup = await request('/api/backup/list');
  assertStatus(backup, 200, '备份列表');
  assert.ok(Array.isArray(backup.data.backups));
  log(`自动备份可用（${backup.data.backups.length} 份）`);

  console.log('\n全部端到端检查通过 ✅');
} finally {
  child.kill();
  await new Promise((resolve) => setTimeout(resolve, 300));
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* 忽略临时目录清理失败 */
  }
}

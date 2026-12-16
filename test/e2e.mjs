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
  assert.equal(db.schemaVersion, 2, '启动时自动迁移到树形 schema');
  assert.equal(db.features.length, 18, '迁移后的功能定义数');
  assert.equal(db.libraryVersions.length, 2, '保留旧版本并自动发布树形版本');
  assert.equal(db.libraryVersions[0].snapshot.features[0].id, 'F-0001', 'LV-001 保留旧版快照');
  assert.equal(db.libraryVersions[1].snapshot.features[0].id, 'F001', 'LV-002 是树形快照');
  assert.ok(db.features.some((feature) => feature.id === 'F003-001-003' && feature.parentId === 'F003-001'));
  assert.equal(db.products.length, 0, '初始无配置单');
  assert.equal(db.settings.adminPin, undefined, '不应返回口令');
  log('旧配置库已迁移为 F001 → F001-001 → F003-001-001 递归结构');

  const nestedCount = await post('feature', {
    name: '诊断帧数',
    code: 'CFG_DIAG_FRAMES',
    type: 'int',
    channelCount: true,
    channelLabel: 'DIAG',
    channelMax: 2,
    defaultValue: 1,
    parentId: 'F003-001',
  });
  assert.equal(nestedCount.feature.id, 'F003-001-004', '子计数项自动追加同级编号');
  const nestedLeaf = await post('feature', {
    name: '诊断帧 ID',
    code: 'CFG_DIAG_FRAME_ID',
    type: 'int',
    min: 0,
    max: 2047,
    defaultValue: 0x700,
    parentId: nestedCount.feature.id,
  });
  assert.equal(nestedLeaf.feature.id, 'F003-001-004-001', '支持递归创建第三层子功能');
  const invalidParent = await request('/api/feature', {
    method: 'POST',
    body: { name: '错误子项', code: 'CFG_BAD_CHILD', type: 'string', parentId: 'F003-001-001' },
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
  assert.ok(upgraded.product.selections['F001-001@1'], '旧配置值迁移到第一份树形实例');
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
  assert.ok(dataRows.some((row) => String(row[idCol]).trim() === 'F003-001-001' && String(row[pathCol]).trim() === '@1.1'));
  assert.ok(dataRows.some((row) => String(row[idCol]).trim() === 'F003-001-004-001' && String(row[pathCol]).trim() === '@1.1.1'));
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

  setValue('F001-001', '@1', '树形网关 X3');
  setValue('F003-001', '@1', 2);
  copyRow('F003-001-001', '@1.1', '@1.2', 'CAN FD');
  copyRow('F003-001-002', '@1.1', '@1.2', 75);
  copyRow('F003-001-003', '@1.1', '@1.2', 1000000);
  copyRow('F003-001-004', '@1.1', '@1.2', 1);
  copyRow('F003-001-004-001', '@1.1.1', '@1.2.1', 0x701);

  const filled = writeXlsx({
    sheets: workbook.sheets.map((item) => ({ name: item.name, rows: item.name === '配置表' ? sheet.rows : item.rows })),
  });
  const imported = await request('/api/import/xlsx?filename=tree.xlsx', {
    method: 'POST',
    raw: new Uint8Array(filled),
  });
  assertStatus(imported, 200, '解析树形 Excel');
  assert.equal(imported.data.unknownIds.length, 0);
  assert.equal(imported.data.selections['F001-001@1'].value, '树形网关 X3');
  assert.equal(imported.data.selections['F003-001@1'].value, 2);
  assert.equal(imported.data.selections['F003-001-001@1.2'].value, 'CAN FD');
  assert.equal(imported.data.selections['F003-001-004-001@1.2.1'].value, 0x701);
  log('Excel 回导可新增第二路 CAN 及第三层诊断实例');

  const applied = await post('import/apply', { token: imported.data.token, mode: 'new', name: '递归导入测试', by: '测试' });
  const product = applied.product;
  assert.equal(product.status, 'submitted');
  assert.equal(product.selections['F003-001-002@1.2'].value, 75);
  assert.equal(product.selections['F003-001-004-001@1.2.1'].value, 0x701);
  log(`导入生成配置单 ${product.id}`);

  const invalidSave = await request('/api/product', {
    method: 'POST',
    body: { id: product.id, revision: product.revision, selections: { ...product.selections, 'F003-001@1': { value: 99 } } },
  });
  assertStatus(invalidSave, 400, '超过通道上限应拒绝');
  const stale = await request('/api/product', { method: 'POST', body: { id: product.id, revision: 0, selections: product.selections } });
  assertStatus(stale, 409, '过期版本保存应冲突');
  log('数量上限校验与乐观锁生效');

  const json = await request(`/api/product/${product.id}/export?format=json`);
  assertStatus(json, 200, 'JSON 导出');
  const canType = json.data.features.find((feature) => feature.id === 'F003-001-001@1.2');
  assert.equal(canType.value, 'CAN FD');
  assert.deepEqual(canType.instancePath, [1, 2]);
  assert.equal(canType.code, 'CFG_CAN_CH_TYPE_1_2');
  const diag = json.data.features.find((feature) => feature.id === 'F003-001-004-001@1.2.1');
  assert.equal(diag.value, 0x701);
  assert.deepEqual(diag.instancePath, [1, 2, 1]);
  log('JSON 导出包含递归实例路径');

  const headerFile = await request(`/api/product/${product.id}/export?format=c`);
  assertStatus(headerFile, 200, 'C 头文件导出');
  assert.ok(headerFile.data.includes('#define CFG_CAN_CHANNELS_1 2'));
  assert.ok(headerFile.data.includes('#define CFG_CAN_CH_TYPE_1_2 "CAN FD"'));
  assert.ok(headerFile.data.includes('#define CFG_CAN_BAUDRATE_1_2 1000000'));
  assert.ok(headerFile.data.includes('#define CFG_DIAG_FRAME_ID_1_2_1 1793'));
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
  assert.ok(offline.data.includes('F003-001-004-001@1.2.1'));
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

  await post('settings', { adminPin: '1234' });
  pin = '';
  const denied = await request('/api/feature/delete', { method: 'POST', body: { id: nestedLeaf.feature.id } });
  assertStatus(denied, 401, '未带口令删除应拒绝');
  const auditDenied = await request('/api/audit');
  assertStatus(auditDenied, 401, '未带口令查看审计应拒绝');
  pin = '1234';
  const blocked = await request('/api/feature/delete', { method: 'POST', body: { id: nestedCount.feature.id } });
  assertStatus(blocked, 409, '仍有子项时删除计数项应拒绝');
  await post('feature/delete', { id: nestedLeaf.feature.id });
  await post('feature/delete', { id: nestedCount.feature.id });
  const audit = await request('/api/audit?limit=5');
  assertStatus(audit, 200, '审计列表');
  assert.ok(audit.data.entries.some((entry) => entry.action === '删除功能项'));
  assert.ok(!JSON.stringify(audit.data).includes('1234'), '审计不应泄露口令');
  log('口令保护、递归删除保护和审计记录生效');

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

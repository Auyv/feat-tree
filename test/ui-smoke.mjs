/**
 * 真实浏览器冒烟测试（需要本机 Chrome/Edge）。
 * 覆盖：递归功能树管理、子功能创建、配置单数量展开、自动保存与裁减确认。
 * 运行：node test/ui-smoke.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 18100 + Math.floor(Math.random() * 400);
const CDP_PORT = 19400 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fcm-ui-'));
const chromePath = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((candidate) => fs.existsSync(candidate));

if (!chromePath) {
  console.log('未找到 Chrome/Edge，跳过 UI 冒烟测试');
  process.exit(0);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const server = spawn(process.execPath, ['server.js', '--port', String(PORT), '--data', dataDir], {
  cwd: ROOT,
  stdio: 'ignore',
  windowsHide: true,
});
const chrome = spawn(
  chromePath,
  [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-crash-reporter', '--no-first-run',
    '--hide-scrollbars', '--window-size=1440,1200', `--remote-debugging-port=${CDP_PORT}`,
    '--remote-allow-origins=*', `--user-data-dir=${path.join(dataDir, 'chrome-profile')}`, 'about:blank',
  ],
  { stdio: 'ignore', windowsHide: true },
);

let ws;
let nextId = 1;
const pending = new Map();

function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || '页面脚本错误');
  return result.result?.value;
}

async function waitFor(fn, label, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      if (await fn()) return;
    } catch {
      /* 继续等待 */
    }
    await sleep(120);
  }
  throw new Error(`等待超时：${label}`);
}

async function state() {
  return (await (await fetch(`${BASE}/api/state`)).json()).db;
}

const q = (value) => JSON.stringify(value);

try {
  await waitFor(async () => (await fetch(`${BASE}/api/health`)).ok, '服务启动');
  const initial = await state();
  assert.equal(initial.schemaVersion, 2, '服务启动后应迁移到递归树结构');

  let target;
  await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    target = list.find((item) => item.type === 'page');
    return Boolean(target);
  }, '浏览器 DevTools');

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    }
  });

  await command('Page.enable');
  await command('Runtime.enable');
  await command('Page.navigate', { url: `${BASE}/#/features` });
  await waitFor(async () => (await evaluate(`document.querySelector('.page-head h1')?.textContent`)) === '功能库', '功能库页面');
  assert.equal(await evaluate(`document.querySelectorAll('.library-tree > .lib-group').length`), 4, '应有 4 个根功能');
  assert.ok(await evaluate(`Boolean(document.querySelector('[data-row="F003-001-001"]'))`), '应渲染迁移后的第三级 CAN 子项');
  assert.ok(await evaluate(`Boolean(document.querySelector('[data-act="add-child"][data-id="F003-001"]'))`), '数量项应显示添加子功能按钮');
  await evaluate(`document.querySelector('[data-act="expand-all"]').click()`);
  assert.equal(await evaluate(`document.querySelectorAll('.tree-children[hidden]').length`), 0, '全部展开后不应有隐藏子树');
  console.log('✔ 功能库递归树渲染和展开正常');

  await evaluate(`document.querySelector('[data-act="add-child"][data-id="F003-001"]').click()`);
  await waitFor(async () => Boolean(await evaluate(`document.querySelector('.modal')`)), '新建子功能弹窗');
  assert.ok(await evaluate(`document.querySelector('.modal').textContent.includes('F003-001')`), '弹窗应显示父级编号');
  assert.equal(await evaluate(`document.querySelector('.modal [data-f="categoryId"]').disabled`), true, '子功能分类应继承父项');
  await evaluate(`(() => {
    const modal = document.querySelector('.modal');
    modal.querySelector('[data-f="name"]').value = '诊断帧数';
    modal.querySelector('[data-f="code"]').value = 'CFG_UI_DIAG_FRAMES';
    const type = modal.querySelector('[data-f="type"]');
    type.value = 'int';
    type.dispatchEvent(new Event('change', { bubbles: true }));
    const count = modal.querySelector('[data-f="channelCount"]');
    count.checked = true;
    count.dispatchEvent(new Event('change', { bubbles: true }));
    modal.querySelector('[data-type-group~="int"] [data-f="defaultValue"]').value = '1';
    modal.querySelector('[data-f="channelLabel"]').value = 'DIAG';
    modal.querySelector('[data-f="channelMax"]').value = '2';
    modal.querySelector('[data-save]').click();
  })()`);
  await waitFor(async () => {
    const db = await state();
    const feature = db.features.find((item) => item.code === 'CFG_UI_DIAG_FRAMES');
    return feature?.id === 'F003-001-004' && feature.parentId === 'F003-001' && feature.channelCount === true;
  }, '子计数项保存');
  await waitFor(async () => await evaluate(`Boolean(document.querySelector('[data-row="F003-001-004"]'))`), '子计数项显示');
  console.log('✔ 通过界面创建 F003-001-004 子计数项');

  await evaluate(`document.querySelector('[data-act="add-child"][data-id="F003-001-004"]').click()`);
  await waitFor(async () => Boolean(await evaluate(`document.querySelector('.modal')`)), '新建第三层子功能弹窗');
  await evaluate(`(() => {
    const modal = document.querySelector('.modal');
    modal.querySelector('[data-f="name"]').value = '诊断帧 ID';
    modal.querySelector('[data-f="code"]').value = 'CFG_UI_DIAG_ID';
    const type = modal.querySelector('[data-f="type"]');
    type.value = 'int';
    type.dispatchEvent(new Event('change', { bubbles: true }));
    modal.querySelector('[data-type-group~="int"] [data-f="defaultValue"]').value = '1792';
    modal.querySelector('[data-f="min"]').value = '0';
    modal.querySelector('[data-f="max"]').value = '2047';
    modal.querySelector('[data-save]').click();
  })()`);
  await waitFor(async () => {
    const db = await state();
    const feature = db.features.find((item) => item.code === 'CFG_UI_DIAG_ID');
    return feature?.id === 'F003-001-004-001' && feature.parentId === 'F003-001-004';
  }, '第三层子功能保存');
  console.log('✔ 通过界面创建 F003-001-004-001 第三层子功能');

  const published = await fetch(`${BASE}/api/library/publish`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version: '2.ui', note: 'UI 冒烟测试版本', by: '测试' }),
  });
  assert.equal(published.status, 200, '发布测试版本');
  const versionId = (await published.json()).version.id;
  const created = await fetch(`${BASE}/api/product`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'UI 递归冒烟产品', baseVersionId: versionId }),
  });
  assert.equal(created.status, 200, '创建测试配置单');
  const product = (await created.json()).product;

  await command('Page.navigate', { url: `${BASE}/?smoke=product#/product/${product.id}` });
  await waitFor(async () => Boolean(await evaluate(`document.querySelector('[data-tree-count="F003"]')`)), '配置单树形编辑器');
  assert.ok(await evaluate(`document.body.textContent.includes('数量填 0 停用该项')`));
  assert.ok(await evaluate(`Boolean(document.querySelector('[data-tree-value="F003-001-001@1.1"]'))`), '默认应有一路 CAN');
  console.log('✔ 配置单树形编辑器渲染');

  await evaluate(`(() => {
    const input = document.querySelector('[data-tree-count="F003-001@1"]');
    input.value = '2';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(async () => await evaluate(`Boolean(document.querySelector('[data-tree-value="F003-001-001@1.2"]'))`), '第二路 CAN 展开');
  assert.ok(await evaluate(`Boolean(document.querySelector('[data-tree-value="F003-001-004-001@1.2.1"]'))`), '第二路下应有第三层诊断项');
  console.log('✔ CAN 通道数改为 2 后递归展开');

  await evaluate(`(() => {
    const type = document.querySelector('[data-tree-value="F003-001-001@1.2"]');
    type.value = 'CAN FD';
    type.dispatchEvent(new Event('change', { bubbles: true }));
    const diag = document.querySelector('[data-tree-value="F003-001-004-001@1.2.1"]');
    diag.value = '1793';
    diag.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(async () => {
    const current = await state();
    const saved = current.products.find((item) => item.id === product.id)?.selections;
    return saved?.['F003-001-001@1.2']?.value === 'CAN FD' && saved?.['F003-001-004-001@1.2.1']?.value === 1793;
  }, '递归实例自动保存');
  console.log('✔ 第二路及第三层实例值自动保存');

  await command('Page.reload');
  await waitFor(async () => await evaluate(`document.querySelector('[data-tree-value="F003-001-001@1.2"]')?.value === 'CAN FD' && document.querySelector('[data-tree-value="F003-001-004-001@1.2.1"]')?.value === '1793'`), '刷新后递归值回显');
  console.log('✔ 刷新后递归实例值正常回显');

  await evaluate(`(() => {
    window.confirm = () => true;
    const input = document.querySelector('[data-tree-count="F003-001-004@1.2"]');
    input.value = '0';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(async () => {
    const current = await state();
    const saved = current.products.find((item) => item.id === product.id)?.selections;
    return saved?.['F003-001-004@1.2']?.value === 0 && saved?.['F003-001-004-001@1.2.1'] === undefined;
  }, '数量归零裁剪子树');
  assert.equal(await evaluate(`Boolean(document.querySelector('[data-tree-value="F003-001-004-001@1.2.1"]'))`), false, '裁减后页面不应再显示子项');
  console.log('✔ 数量填 0 会确认并裁减整棵子树');

  await evaluate(`document.querySelector('[data-act="save-now"]')?.click()`);
  await sleep(500);
  const savedText = await evaluate(`document.querySelector('#save-state')?.textContent || ''`);
  assert.ok(savedText.includes('已保存') || savedText.includes('自动保存'), `保存状态异常：${savedText}`);

  const offline = await fetch(`${BASE}/api/template/html?productId=${product.id}`);
  assert.ok(offline.ok, '下载离线填写包');
  const offlineHtml = Buffer.from(await offline.arrayBuffer()).toString('base64');
  await command('Page.navigate', { url: `data:text/html;charset=utf-8;base64,${offlineHtml}` });
  await waitFor(async () => await evaluate(`document.querySelector('[data-value-id="F003-001@1"]')?.value === '2'`), '离线包递归值回显');
  await evaluate(`(() => {
    const input = document.querySelector('[data-value-id="F003-001-004@1.2"]');
    input.value = '1';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(async () => await evaluate(`document.querySelector('[data-value-id="F003-001-004-001@1.2.1"]')?.value === '1792'`), '离线包数量重新展开');
  console.log('✔ 离线包递归数据回显和数量重展开正常');

  await command('Page.navigate', { url: `${BASE}/#/features` });
  await waitFor(async () => (await evaluate(`document.querySelector('.page-head h1')?.textContent`)) === '功能库', '返回功能库');
  await evaluate(`document.querySelector('[data-act="delete-feature"][data-id="F003-001-004"]')?.click()`);
  await waitFor(async () => await evaluate(`document.querySelector('.modal')?.textContent.includes('递归删除功能树') && document.querySelector('.modal')?.textContent.includes('2 项')`), '递归删除确认弹窗');
  await evaluate(`document.querySelector('.modal [data-ok]')?.click()`);
  await waitFor(async () => {
    const db = await state();
    return !db.features.some((feature) => feature.id === 'F003-001-004' || feature.id === 'F003-001-004-001');
  }, '递归删除生效');
  console.log('✔ 界面可递归删除功能子树');

  console.log('\nUI 冒烟全部通过 ✅');
} catch (error) {
  console.error(`\nUI 冒烟失败：${error.message}`);
  if (ws) {
    try {
      console.error(`页面内容摘要：${await evaluate(`document.body.innerText.slice(0, 800)`)}`);
    } catch {
      /* 忽略调试输出失败 */
    }
  }
  process.exitCode = 1;
} finally {
  try {
    ws?.close();
  } catch {
    /* 忽略 */
  }
  chrome.kill();
  server.kill();
  await sleep(400);
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* 忽略 */
  }
}

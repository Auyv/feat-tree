import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import { buildOfflinePack } from '../lib/offline-pack.js';

/* ---------------- 夹具：3 个分类、21 个配置项 ----------------
 * 12 bool + 9 参数（含 CAN 通道数=2 + 3 个通道字段、APN 通道数=1 + 1 个通道字段）。
 * 另含两层依赖、互斥、bool 前置、参数前置、中文与 `& < > " '`、`</script>`。
 */

const categories = [
  { id: 'C-03', name: '存储与升级', order: 30, description: '文件系统、SD 卡与 OTA 升级' },
  { id: 'C-01', name: '系统与内核', order: 10, description: '内核、看门狗与安全启动 & 算法' },
  { id: 'C-02', name: '通信 & 网络', order: 20, description: '以太网、蜂窝与 Wi-Fi' },
];

const features = [
  {
    id: 'F-0001', type: 'bool', name: '内核 & 驱动框架', code: 'FEATURE_KERNEL', categoryId: 'C-01', priority: 'P0',
    summary: '内核 <稳定版> & 设备驱动框架', description: 'Linux 内核、驱动模型与设备树支持',
    status: 'active', defaultIncluded: true, dependencies: [], conflicts: [], requires: [], tags: ['内核'],
  },
  {
    id: 'F-0002', type: 'bool', name: '硬件看门狗', code: 'FEATURE_WATCHDOG', categoryId: 'C-01', priority: 'P0',
    summary: '独立看门狗，进程卡死自动复位', description: '', status: 'active', defaultIncluded: true,
    dependencies: ['F-0001'], conflicts: [], requires: [], tags: [],
  },
  {
    id: 'F-0003', type: 'bool', name: '安全启动 <可信>', code: 'FEATURE_SECURE_BOOT', categoryId: 'C-01', priority: 'P1',
    summary: '签名校验 "可信" 启动链', description: '', status: 'active', defaultIncluded: true,
    dependencies: ['F-0002'], conflicts: [], requires: [], tags: ['安全'],
  },
  {
    id: 'F-0010', type: 'bool', name: '特殊字符 & 宏名', code: 'FEATURE BAD', categoryId: 'C-01', priority: 'P2',
    summary: '宏名含空格 & 特殊字符 </script> <b>', description: '', status: 'active', defaultIncluded: false,
    dependencies: [], conflicts: [], requires: [], tags: [],
  },
  {
    id: 'F-0004', type: 'bool', name: 'TCP/IP 协议栈', code: 'FEATURE_NET_STACK', categoryId: 'C-02', priority: 'P0',
    summary: 'IPv4/IPv6、DHCP、DNS', description: '', status: 'active', defaultIncluded: true,
    dependencies: [], conflicts: [], requires: [], tags: ['网络'],
  },
  {
    id: 'F-0005', type: 'bool', name: 'Wi-Fi 接入', code: '  FEATURE_WIFI  ', categoryId: 'C-02', priority: 'P2',
    summary: '2.4G Wi-Fi Station / AP', description: '', status: 'active', defaultIncluded: false,
    dependencies: ['F-0004'], conflicts: [], requires: [], tags: [],
  },
  {
    id: 'F-0006', type: 'bool', name: '4G Cat.1 & 蜂窝', code: 'FEATURE_4G', categoryId: 'C-02', priority: 'P1',
    summary: '4G 全网通模组', description: '', status: 'active', defaultIncluded: false,
    dependencies: ['F-0004'], conflicts: [], requires: [], tags: [],
  },
  {
    id: 'F-0011', type: 'bool', name: '双卡双待', code: 'FEATURE_DUAL_SIM', categoryId: 'C-02', priority: 'P2',
    summary: '双 SIM 卡冗余', description: '', status: 'active', defaultIncluded: false,
    dependencies: [], conflicts: [], requires: ['F-0006'], tags: [],
  },
  {
    id: 'F-0020', type: 'int', name: 'MQTT 最大连接数', code: 'CFG_MQTT_MAX_CONN', categoryId: 'C-02', priority: 'P1',
    summary: 'MQTT 客户端并发连接上限', description: '', status: 'active', defaultIncluded: false,
    defaultValue: 16, min: 1, max: 64, step: 1, unit: '个',
    dependencies: [], conflicts: [], requires: ['F-0005'], tags: ['MQTT'],
  },
  {
    id: 'F-0021', type: 'string', name: 'Broker 地址', code: 'CFG_BROKER_URL', categoryId: 'C-02', priority: 'P1',
    summary: 'MQTT Broker 地址', description: '', status: 'active', defaultIncluded: false,
    defaultValue: 'mqtt://broker:1883', maxLength: 64, placeholder: 'mqtt://broker:1883',
    dependencies: [], conflicts: [], requires: ['F-0004', 'F-0005'], tags: ['MQTT'],
  },
  {
    id: 'F-0022', type: 'int', name: '心跳间隔', code: 'CFG_HEARTBEAT_SEC', categoryId: 'C-02', priority: 'P2',
    summary: 'MQTT 心跳间隔', description: '', status: 'active', defaultIncluded: false,
    defaultValue: 30, min: 5, max: 300, step: 5, unit: '秒',
    dependencies: [], conflicts: [], requires: ['F-0004'], tags: [],
  },
  {
    id: 'F-0035', type: 'bool', name: 'CAN 使能', code: 'FEATURE_CAN', categoryId: 'C-02', priority: 'P1',
    summary: '启用 CAN 总线', description: '', status: 'active', defaultIncluded: false,
    dependencies: [], conflicts: [], requires: [], tags: ['CAN'],
  },
  {
    id: 'F-0030', type: 'int', name: 'CAN 通道数', code: 'CFG_CAN_COUNT', categoryId: 'C-02', priority: 'P1',
    summary: 'CAN 通道数量', description: '', status: 'active', defaultIncluded: false,
    channelCount: true, channelLabel: 'CH', channelMax: 4,
    defaultValue: 1, min: 0, max: 4, step: 1, unit: '路',
    dependencies: [], conflicts: [], requires: ['F-0035'], tags: ['CAN'],
  },
  {
    id: 'F-0032', type: 'string', name: '通道类型', code: 'CFG_CAN_TYPE', categoryId: 'C-02', priority: 'P2',
    summary: 'CAN 通道协议类型', description: '', status: 'active', defaultIncluded: false,
    repeatOf: 'F-0030', defaultValue: 'CAN 2.0B', maxLength: 16,
    dependencies: [], conflicts: [], requires: [], tags: ['CAN'],
  },
  {
    id: 'F-0033', type: 'int', name: '采样点', code: 'CFG_CAN_SAMPLE', categoryId: 'C-02', priority: 'P2',
    summary: 'CAN 采样点百分比', description: '', status: 'active', defaultIncluded: false,
    repeatOf: 'F-0030', defaultValue: 75, min: 50, max: 90, step: 5, unit: '%',
    dependencies: [], conflicts: [], requires: ['F-0006'], tags: ['CAN'],
  },
  {
    id: 'F-0034', type: 'int', name: '波特率', code: 'CFG_CAN_BAUD', categoryId: 'C-02', priority: 'P2',
    summary: 'CAN 波特率', description: '', status: 'active', defaultIncluded: false,
    repeatOf: 'F-0030', defaultValue: 500, min: 125, max: 1000, step: 125, unit: 'kbps',
    dependencies: [], conflicts: [], requires: [], tags: ['CAN'],
  },
  {
    id: 'F-0036', type: 'int', name: 'APN 通道数', code: 'CFG_APN_COUNT', categoryId: 'C-02', priority: 'P2',
    summary: 'APN 通道数量', description: '', status: 'active', defaultIncluded: false,
    channelCount: true, channelLabel: 'APN', channelMax: 3,
    defaultValue: 1, min: 0, max: 3, step: 1, unit: '路',
    dependencies: [], conflicts: [], requires: [], tags: ['APN'],
  },
  {
    id: 'F-0037', type: 'string', name: 'APN 名称', code: 'CFG_APN_NAME', categoryId: 'C-02', priority: 'P2',
    summary: 'APN 接入点名称', description: '', status: 'active', defaultIncluded: false,
    repeatOf: 'F-0036', defaultValue: 'cmnet', maxLength: 32, placeholder: '例如 cmnet',
    dependencies: [], conflicts: [], requires: [], tags: ['APN'],
  },
  {
    id: 'F-0007', type: 'bool', name: '差分升级', code: 'FEATURE_OTA_DELTA', categoryId: 'C-03', priority: 'P2',
    summary: '差分包升级，节省流量', description: '依赖 SD 卡存储', status: 'active', defaultIncluded: false,
    dependencies: ['F-0009'], conflicts: ['F-0008'], requires: [], tags: ['升级'],
  },
  {
    id: 'F-0008', type: 'bool', name: '仅整包升级', code: 'FEATURE_OTA_FULL_ONLY', categoryId: 'C-03', priority: 'P2',
    summary: '只支持整包的轻量方案', description: '', status: 'active', defaultIncluded: false,
    dependencies: [], conflicts: ['F-0007'], requires: [], tags: [],
  },
  {
    id: 'F-0009', type: 'bool', name: 'SD 卡存储', code: 'FEATURE_SD_CARD', categoryId: 'C-03', priority: 'P3',
    summary: 'SD/TF 卡热插拔与容量管理', description: '', status: 'planned', defaultIncluded: false,
    dependencies: [], conflicts: [], requires: [], tags: [],
  },
];

const product = {
  id: 'P-20261213-001',
  name: '智能网关 X1 & <旗舰> "双模"',
  code: 'GW-X1',
  customer: 'ACME & Sons "中国"',
  note: '客户要求支持差分升级',
  status: 'draft',
};

const settings = { orgName: 'azToolXxxx', adminPin: '', note: '测试数据' };
const version = { id: 'LV-001', version: '1.0', note: '首个基线版本' };
const generatedAt = '2026-12-13T12:00:00.000Z';

const selections = {
  'F-0001': { enabled: true, note: '内核 <稳定版> & "可信" 组件' },
  'F-0002': { enabled: true, note: '看门狗, 需硬件支持' },
  'F-0003': { enabled: true, note: '第一行\n第二行' },
  'F-0004': { enabled: true, note: 'IPv4/IPv6 双栈' },
  'F-0007': { enabled: false, note: '显式 false 不应被视为启用' },
  'F-9999': { enabled: true, note: '功能库中已不存在' },
  'F-0020': { value: 32, note: '客户要求 32' },
  'F-0021': { value: 'mqtt://broker:1883', note: '' },
  'F-0022': { value: 60, note: '现场调试' },
  'F-0030': { value: 2, note: '' },
  'F-0032': { values: ['CAN 2.0B', 'CAN FD'], note: '客户指定' },
  'F-0033': { values: [75, 80], note: '' },
  'F-0034': { values: [500, 500], note: '' },
  'F-0036': { value: 1, note: '' },
  'F-0037': { values: ['cmnet'], note: '' },
};

const ctx = { settings, generatedAt, version, product, categories, features, selections };
const BOOL_TOTAL = 12;
const PARAM_TOTAL = 9;
const SELECTED_BOOLS = 4;

const esc = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const extractPack = (html) => {
  const match = html.match(/^window\.__PACK__ = (\{.*\});$/m);
  assert.ok(match, '应能提取 window.__PACK__');
  return JSON.parse(match[1]);
};

const inputTag = (html, id) => {
  const match = html.match(new RegExp(`<input[^>]*data-value-id="${id}"[^>]*>`));
  assert.ok(match, `应存在参数输入框 ${id}`);
  return match[0];
};

const channelTag = (html, id, index) => {
  const match = html.match(new RegExp(`<input[^>]*data-channel-id="${id}"[^>]*data-index="${index}"[^>]*>`));
  assert.ok(match, `应存在通道输入框 ${id}[${index}]`);
  return match[0];
};

/* ---------------- 文档与外链 ---------------- */

test('buildOfflinePack：完整单文件、零外部资源、无内联事件', () => {
  const html = buildOfflinePack(ctx);

  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.trimEnd().endsWith('</html>'));
  assert.ok(!html.startsWith('\uFEFF'), '不应带 BOM');
  assert.ok(html.includes('<html lang="zh-CN">'));
  assert.ok(html.includes('<meta charset="utf-8">'));
  assert.ok(html.includes('<meta name="viewport"'));
  assert.ok(html.includes('<style>') && html.includes('</style>'));
  assert.ok(html.includes('@media print'));
  assert.ok(html.includes('break-inside: avoid'));
  assert.ok(html.includes('page-break-inside: avoid'));
  const printCss = html.slice(html.indexOf('@media print'), html.indexOf('</style>'));
  assert.ok(printCss.includes('.channel-panel'), '打印样式应覆盖通道表');
  assert.ok(printCss.includes('break-inside: avoid'), '打印时通道表不应跨页');
  assert.ok(printCss.includes('.requires-hint'));

  assert.ok(!/https?:\/\//i.test(html), '不应出现外部 URL');
  assert.ok(!html.includes('<script src'));
  assert.ok(!/<script[^>]+src=/i.test(html));
  assert.ok(!/<link\b/i.test(html));
  assert.ok(!/<img\b/i.test(html));
  assert.ok(!html.includes('<iframe'));
  assert.ok(!/javascript:/i.test(html));

  const markup = html.replace(/<script>[\s\S]*?<\/script>/g, '').replace(/<style>[\s\S]*?<\/style>/g, '');
  assert.ok(!/onclick\s*=/i.test(html), '不应出现 onclick 内联事件');
  assert.ok(!/\son[a-z]+\s*=/i.test(markup), '标记中不应出现任何内联事件属性');
  assert.ok(html.includes('addEventListener'));
  assert.ok(html.includes('beforeunload'));

  assert.ok(html.includes('class="toolbar no-print"'));
  assert.ok(html.includes('class="actionbar no-print"'));
});

/* ---------------- 内嵌 JSON ---------------- */

test('内嵌 window.__PACK__：通道元数据、默认值数组与统计', () => {
  const html = buildOfflinePack(ctx);
  const raw = html.match(/^window\.__PACK__ = (\{.*\});$/m)[1];
  assert.ok(raw.includes('\\u003c'), '`<` 应转义为 \\u003c');
  assert.ok(!raw.includes('</script'), 'JSON 内不应出现裸 </script');
  assert.equal((html.match(/<\/script>/g) || []).length, 1);

  const pack = extractPack(html);
  assert.equal(pack.format, 'feature-config-pack/v1');
  assert.equal(pack.features.length, 21);
  assert.equal(pack.categories.length, 3);

  const byId = new Map(pack.features.map((item) => [item.id, item]));
  assert.equal(pack.features.filter((item) => item.type === 'bool').length, BOOL_TOTAL);
  assert.equal(pack.features.filter((item) => item.type !== 'bool').length, PARAM_TOTAL);

  const canCount = byId.get('F-0030');
  assert.equal(canCount.type, 'int');
  assert.equal(canCount.channelCount, true);
  assert.equal(canCount.channelLabel, 'CH');
  assert.equal(canCount.channelMax, 4);
  assert.equal(canCount.defaultValue, 1);
  assert.equal(canCount.min, 0);
  assert.equal(canCount.max, 4);
  assert.deepEqual(canCount.requires, ['F-0035']);

  const canType = byId.get('F-0032');
  assert.equal(canType.type, 'string');
  assert.equal(canType.repeatOf, 'F-0030');
  assert.equal(canType.maxLength, 16);
  assert.deepEqual(byId.get('F-0033').requires, ['F-0006']);
  assert.equal(byId.get('F-0036').channelLabel, 'APN');
  assert.equal(byId.get('F-0036').channelMax, 3);
  assert.equal(byId.get('F-0037').repeatOf, 'F-0036');

  assert.deepEqual(pack.defaults.bools.map((item) => item.id), ['F-0001', 'F-0002', 'F-0003', 'F-0004']);
  assert.deepEqual(pack.defaults.params.map((item) => item.id), ['F-0020', 'F-0021', 'F-0022', 'F-0030', 'F-0036']);
  const paramById = new Map(pack.defaults.params.map((item) => [item.id, item]));
  assert.equal(paramById.get('F-0030').value, 2);
  assert.equal(paramById.get('F-0036').value, 1);

  const channelById = new Map(pack.defaults.channels.map((item) => [item.id, item]));
  assert.deepEqual(channelById.get('F-0032').values, ['CAN 2.0B', 'CAN FD']);
  assert.deepEqual(channelById.get('F-0033').values, [75, 80]);
  assert.deepEqual(channelById.get('F-0034').values, [500, 500]);
  assert.deepEqual(channelById.get('F-0037').values, ['cmnet']);
  assert.equal(channelById.get('F-0032').note, '客户指定');

  assert.deepEqual(pack.stats, {
    boolTotal: BOOL_TOTAL,
    boolSelected: SELECTED_BOOLS,
    subItemTotal: PARAM_TOTAL,
    subItemActive: 3,
    subItemInactive: 6,
  });
});

/* ---------------- 通道初始渲染 ---------------- */

test('通道渲染：CAN CH1/CH2、APN1、表头、默认值与前置禁用', () => {
  const html = buildOfflinePack(ctx);

  const canCountInput = inputTag(html, 'F-0030');
  assert.ok(canCountInput.includes('value="2"'));
  assert.ok(canCountInput.includes('min="0"'));
  assert.ok(canCountInput.includes('max="4"'));
  assert.ok(canCountInput.includes('disabled'), 'CAN 计数前置未满足应禁用');
  assert.ok(html.includes('最大 4 路'));

  const apnCountInput = inputTag(html, 'F-0036');
  assert.ok(apnCountInput.includes('value="1"'));
  assert.ok(apnCountInput.includes('max="3"'));
  assert.ok(!apnCountInput.includes('disabled'));
  assert.ok(html.includes('最大 3 路'));

  assert.ok(html.includes('data-count-id="F-0030"'));
  assert.ok(html.includes('data-count-id="F-0036"'));
  assert.ok(html.includes('<span class="ch-name">通道类型</span>'));
  assert.ok(html.includes('<span class="ch-name">采样点</span>'));
  assert.ok(html.includes('<span class="ch-name">波特率</span>'));
  assert.ok(html.includes('<span class="ch-name">APN 名称</span>'));

  const canLabels = [...html.matchAll(/<th scope="row" class="ch-row-label">([^<]+)<\/th>/g)].map((match) => match[1]);
  assert.deepEqual(canLabels, ['CH1', 'CH2', 'APN1']);

  const canTypeCh1 = channelTag(html, 'F-0032', 0);
  assert.ok(canTypeCh1.includes('value="CAN 2.0B"'));
  assert.ok(canTypeCh1.includes('maxlength="16"'));
  assert.ok(canTypeCh1.includes('disabled'));
  assert.ok(channelTag(html, 'F-0032', 1).includes('value="CAN FD"'));
  assert.ok(channelTag(html, 'F-0033', 0).includes('value="75"'));
  assert.ok(channelTag(html, 'F-0034', 1).includes('value="500"'));
  assert.ok(channelTag(html, 'F-0033', 0).includes('min="50"'));
  assert.ok(channelTag(html, 'F-0033', 0).includes('max="90"'));
  assert.ok(channelTag(html, 'F-0033', 0).includes('step="5"'));
  assert.ok(channelTag(html, 'F-0037', 0).includes('value="cmnet"'));
  assert.ok(!channelTag(html, 'F-0037', 0).includes('disabled'));

  assert.ok(html.includes('<p class="channel-empty" hidden>通道数为 0，无通道配置</p>'));
  assert.ok(html.includes('class="channel-panel is-blocked" data-count-id="F-0030"'));
  assert.ok(html.includes('<b id="stat-bool-selected">4</b>'));
  assert.ok(html.includes('<b id="stat-bool-total">12</b>'));
  assert.ok(html.includes('<b id="stat-sub-items-active">3</b>'));
  assert.ok(html.includes('<b id="stat-sub-items-total">9</b>'));
  assert.ok(html.includes('<b id="stat-sub-items-inactive">6</b>'));
  assert.ok(html.includes('全部 17 项'));
});

/* ---------------- 内容与导出契约 ---------------- */

test('内容呈现：产品、客户、分类、功能名与特殊字符均正确转义', () => {
  const html = buildOfflinePack(ctx);

  assert.ok(html.includes(esc(product.name)));
  assert.ok(html.includes(esc(product.customer)));
  assert.ok(html.includes(esc(settings.orgName)));
  assert.ok(html.includes('1.0（LV-001）'));

  for (const category of categories) {
    assert.ok(html.includes(esc(category.name)), `分类名缺失：${category.name}`);
  }
  for (const feature of features) {
    assert.ok(html.includes(esc(feature.name)), `功能名缺失：${feature.name}`);
  }

  assert.ok(!html.includes('<旗舰>'));
  assert.ok(html.includes('&lt;旗舰&gt;'));
  assert.ok(html.includes('宏名含空格 &amp; 特殊字符 &lt;/script&gt; &lt;b&gt;'));
  assert.ok(!html.includes('  FEATURE_WIFI  '));
  assert.ok(html.includes('FEATURE_KERNEL'));
  assert.ok(html.includes('导出填写结果'));
  assert.ok(html.includes('回传研发'));
});

test('导出契约：通道字段写 values 数组，计数项写 value', () => {
  const html = buildOfflinePack(ctx);

  assert.ok(html.includes('feature-config-answer/v1'));
  assert.ok(html.includes("'配置单_'"));
  assert.ok(html.includes('values: exportChannelValues(feature)'));
  assert.ok(html.includes('function exportChannelValues'));
  assert.ok(html.includes('value: exportParamValue(feature)'));
  assert.ok(html.includes('enabled: true'));
  assert.ok(html.includes('通道数由 '));
  assert.ok(html.includes('通道数为 0，无通道配置'));
  assert.ok(html.includes('new window.Blob'));
  assert.ok(html.includes('execCommand(\'copy\')'));
  assert.ok(html.includes('互斥，无法同时勾选'));
  assert.ok(html.includes('已自动勾选依赖：'));
});

/* ---------------- 边界数据 ---------------- */

test('缺省 ctx 不抛错，空功能库显示空状态', () => {
  for (const input of [undefined, {}, { product: null, features: null, categories: null, selections: null }]) {
    assert.doesNotThrow(() => buildOfflinePack(input));
    const html = buildOfflinePack(input);
    assert.ok(html.startsWith('<!DOCTYPE html>'));
    assert.ok(html.trimEnd().endsWith('</html>'));
  }

  const empty = buildOfflinePack({});
  assert.deepEqual(extractPack(empty).features, []);
  assert.ok(empty.includes('没有可填写'));
  assert.ok(empty.includes('<b id="stat-bool-selected">0</b>'));
  assert.ok(empty.includes('<b id="stat-sub-items-active">0</b>'));
  assert.ok(empty.includes('<b id="stat-sub-items-total">0</b>'));
  assert.ok(empty.includes('<b id="stat-sub-items-inactive">0</b>'));
});

test('类型兜底、参数默认值与 requires 过滤', () => {
  const html = buildOfflinePack({
    categories: [],
    features: [
      { id: 'B1', name: '缺省类型', code: 'FEATURE_B1' },
      { id: 'P1', type: 'int', name: '数量', code: 'CFG_P1', defaultValue: 5, requires: ['B1', 'P-MISSING', 'P2'] },
      { id: 'P2', type: 'string', name: '名称', code: 'CFG_P2' },
      { id: 'P3', type: 'int', name: '无默认值', code: 'CFG_P3' },
    ],
    selections: {},
  });
  const pack = extractPack(html);
  const byId = new Map(pack.features.map((item) => [item.id, item]));

  assert.equal(byId.get('B1').type, 'bool');
  assert.deepEqual(byId.get('P1').requires, ['B1']);
  assert.equal(byId.get('P1').defaultValue, 5);
  assert.equal(byId.get('P2').defaultValue, '');
  assert.equal(byId.get('P3').defaultValue, 0);

  const params = new Map(pack.defaults.params.map((item) => [item.id, item]));
  assert.equal(params.get('P1').value, 5);
  assert.equal(params.get('P2').value, '');
  assert.equal(params.get('P3').value, 0);
  assert.deepEqual(pack.stats, {
    boolTotal: 1,
    boolSelected: 0,
    subItemTotal: 3,
    subItemActive: 2,
    subItemInactive: 1,
  });
});

/* ---------------- 浏览器端行为（轻量 DOM shim，零依赖） ---------------- */

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

class ClassList {
  constructor() { this.set = new Set(); }
  contains(name) { return this.set.has(name); }
  add(...names) { names.forEach((name) => this.set.add(name)); }
  remove(...names) { names.forEach((name) => this.set.delete(name)); }
  toggle(name, force) {
    if (force === undefined) {
      if (this.set.has(name)) { this.set.delete(name); return false; }
      this.set.add(name); return true;
    }
    if (force) { this.set.add(name); return true; }
    this.set.delete(name); return false;
  }
  toString() { return [...this.set].join(' '); }
}

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.nodeType = 1;
    this.attrs = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.checked = false;
    this.classList = new ClassList();
    this._text = '';
  }
  get id() { return this.attrs.id || ''; }
  get type() { return this.attrs.type || ''; }
  get scrollHeight() { return 36; }
  get className() { return this.classList.toString(); }
  set className(value) { this.classList.set = new Set(String(value).split(/\s+/).filter(Boolean)); }
  get textContent() {
    if (this.children.length) return this.children.map((child) => child.textContent).join('');
    return this._text;
  }
  set textContent(value) { this.children = []; this._text = String(value); }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === 'class') this.className = value;
  }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; }
  hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name); }
  appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  addEventListener(type, handler) { (this.listeners[type] = this.listeners[type] || []).push(handler); }
  dispatch(type, extra) {
    const event = Object.assign({
      type,
      target: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
    }, extra || {});
    (this.listeners[type] || []).forEach((handler) => handler.call(this, event));
    return event;
  }
  click() {
    if (this.download) this._owner.downloads.push({ name: this.download, href: this.href, blob: this._owner.blobs.get(this.href) });
  }
  focus() {}
  select() {}
  querySelectorAll(selector) { return queryAll(this, selector); }
  querySelector(selector) { return queryAll(this, selector)[0] || null; }
  closest(selector) {
    let node = this;
    while (node && node.nodeType === 1) {
      if (matchesSimple(node, selector)) return node;
      node = node.parentNode;
    }
    return null;
  }
}

function matchesSimple(el, selector) {
  if (!el || el.nodeType !== 1) return false;
  let rest = selector.trim();
  const attr = rest.match(/\[([\w:-]+)(?:="([^"]*)")?\]/);
  if (attr) {
    if (!Object.prototype.hasOwnProperty.call(el.attrs, attr[1])) return false;
    if (attr[2] !== undefined && el.attrs[attr[1]] !== attr[2]) return false;
    rest = rest.replace(attr[0], '');
  }
  if (rest.startsWith('#')) return el.id === rest.slice(1);
  if (rest && !rest.startsWith('.')) {
    if (el.tagName !== rest.toUpperCase()) return false;
    const dot = rest.indexOf('.');
    rest = dot === -1 ? '' : rest.slice(dot);
  }
  for (const match of rest.matchAll(/\.([\w-]+)/g)) {
    if (!el.classList.contains(match[1])) return false;
  }
  return true;
}

function walk(node, visit) {
  for (const child of node.children) {
    if (child.nodeType !== 1) continue;
    visit(child);
    walk(child, visit);
  }
}

function queryAll(root, selector) {
  let current = [root];
  for (const part of selector.trim().split(/\s+/)) {
    const next = [];
    for (const base of current) walk(base, (el) => { if (matchesSimple(el, part)) next.push(el); });
    current = [...new Set(next)];
  }
  return current;
}

function parseAttrs(raw, el) {
  for (const match of raw.matchAll(/([\w:-]+)(?:\s*=\s*"([^"]*)")?/g)) {
    const value = match[2] === undefined ? '' : decode(match[2]);
    el.setAttribute(match[1], value);
    if (match[1] === 'checked') el.checked = true;
    if (match[1] === 'hidden') el.hidden = true;
    if (match[1] === 'disabled') el.disabled = true;
  }
}

function parseInto(root, html) {
  const stack = [root];
  const token = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)/g;
  let match;
  while ((match = token.exec(html))) {
    if (match[5] !== undefined) {
      const value = decode(match[5]);
      if (value.trim()) stack[stack.length - 1].children.push({ nodeType: 3, textContent: value });
      continue;
    }
    const closing = match[1] === '/';
    const tag = match[2];
    if (closing) {
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tagName === tag.toUpperCase()) { stack.length = i; break; }
      }
      continue;
    }
    const el = new El(tag);
    parseAttrs(match[3] || '', el);
    stack[stack.length - 1].appendChild(el);
    if (!VOID.has(tag.toLowerCase()) && match[4] !== '/') stack.push(el);
  }
}

function runPage(html) {
  const owner = { downloads: [], blobs: new Map(), seq: 0 };
  const document = {
    nodeType: 9,
    body: new El('body'),
    listeners: {},
    createElement(tag) {
      const el = new El(tag);
      el._owner = owner;
      return el;
    },
    getElementById(id) {
      let found = null;
      walk(this.body, (el) => { if (!found && el.id === id) found = el; });
      return found;
    },
    querySelectorAll(selector) { return queryAll(this.body, selector); },
    querySelector(selector) { return queryAll(this.body, selector)[0] || null; },
    addEventListener(type, handler) { (this.listeners[type] = this.listeners[type] || []).push(handler); },
    execCommand() { return false; },
  };
  const window = {
    __PACK__: undefined,
    listeners: {},
    setTimeout() { return 1; },
    addEventListener(type, handler) { (this.listeners[type] = this.listeners[type] || []).push(handler); },
    print() {},
    Blob: class Blob { constructor(parts, options) { this.parts = parts; this.type = options && options.type; } },
    URL: {
      createObjectURL(blob) {
        const url = 'blob:mock/' + (owner.seq += 1);
        owner.blobs.set(url, blob);
        return url;
      },
      revokeObjectURL() {},
    },
  };
  parseInto(document.body, html.slice(html.indexOf('<body>') + 6, html.indexOf('<script>')));
  const sandbox = { window, document, navigator: {}, Blob: window.Blob, URL: window.URL, console, setTimeout() {}, clearTimeout() {} };
  vm.createContext(sandbox);
  vm.runInContext(html.match(/<script>([\s\S]*)<\/script>/)[1], sandbox, { filename: 'pack-client.js' });
  return { document, window, downloads: owner.downloads };
}

test('运行时：通道增删、前置恢复、值保留、搜索/分类与 values 导出', () => {
  const html = buildOfflinePack(ctx);
  const page = runPage(html);
  const doc = page.document;
  const stat = (id) => Number(doc.getElementById(id).textContent);
  const row = (id) => doc.querySelectorAll('.feature-row').find((el) => el.getAttribute('data-id') === id);
  const box = (id) => row(id).querySelector('input[type="checkbox"]');
  const valueInput = (id) => row(id).querySelector('.value-input');
  const panel = (id) => doc.querySelectorAll('.channel-panel').find((el) => el.getAttribute('data-count-id') === id);
  const channelInput = (id, index) => doc.querySelectorAll('.channel-input').find((el) => el.getAttribute('data-channel-id') === id && Number(el.getAttribute('data-index')) === index);
  const rowLabels = (countId) => panel(countId).querySelectorAll('.ch-row-label').map((el) => el.textContent);
  const toggle = (id, on) => { const input = box(id); input.checked = on; input.dispatch('change'); };
  const setCount = (id, value) => { const input = valueInput(id); input.value = value; input.dispatch('input'); };
  const setChannel = (id, index, value) => { const input = channelInput(id, index); input.value = value; input.dispatch('input'); };

  assert.equal(stat('stat-bool-selected'), 4);
  assert.equal(stat('stat-bool-total'), 12);
  assert.equal(stat('stat-sub-items-active'), 3);
  assert.equal(stat('stat-sub-items-total'), 9);
  assert.equal(stat('stat-sub-items-inactive'), 6);
  assert.equal(valueInput('F-0030').value, '2');
  assert.equal(valueInput('F-0030').disabled, true);
  assert.equal(valueInput('F-0036').disabled, false);
  assert.deepEqual(rowLabels('F-0030'), ['CH1', 'CH2']);
  assert.deepEqual(rowLabels('F-0036'), ['APN1']);
  assert.equal(channelInput('F-0032', 0).disabled, true);
  assert.equal(channelInput('F-0033', 0).disabled, true);
  assert.equal(channelInput('F-0034', 0).disabled, true);
  assert.equal(channelInput('F-0037', 0).disabled, false);
  assert.equal(channelInput('F-0032', 0).value, 'CAN 2.0B');
  assert.equal(channelInput('F-0032', 1).value, 'CAN FD');
  assert.equal(channelInput('F-0033', 1).value, '80');
  assert.match(panel('F-0030').className, /is-blocked/);

  // 启用 CAN 使能：计数与通道输入恢复，采样点仍受 4G 前置限制
  toggle('F-0035', true);
  assert.equal(valueInput('F-0030').disabled, false);
  assert.equal(channelInput('F-0032', 0).disabled, false);
  assert.equal(channelInput('F-0033', 0).disabled, true);
  assert.equal(channelInput('F-0034', 0).disabled, false);
  assert.equal(stat('stat-sub-items-active'), 6);
  assert.equal(stat('stat-sub-items-inactive'), 3);

  // 通道数 2 -> 3，新增 CH3 使用默认值
  setCount('F-0030', '3');
  assert.deepEqual(rowLabels('F-0030'), ['CH1', 'CH2', 'CH3']);
  assert.equal(channelInput('F-0032', 2).value, 'CAN 2.0B');
  assert.equal(channelInput('F-0033', 2).value, '75');
  assert.equal(channelInput('F-0034', 2).value, '500');
  assert.equal(valueInput('F-0030').value, '3');

  setChannel('F-0032', 2, 'CAN XL');
  setChannel('F-0034', 2, '1000');

  // 启用 4G 后采样点列恢复
  toggle('F-0006', true);
  assert.equal(channelInput('F-0033', 0).disabled, false);
  assert.equal(stat('stat-sub-items-active'), 7);
  assert.equal(stat('stat-sub-items-inactive'), 2);

  doc.getElementById('btn-export').dispatch('click');
  assert.equal(page.downloads.length, 1);
  const answer = JSON.parse(page.downloads[0].blob.parts.join(''));
  assert.equal(answer.selected.length, 15);

  const canCountEntry = answer.selected.find((item) => item.id === 'F-0030');
  assert.deepEqual(Object.keys(canCountEntry), ['id', 'code', 'value', 'note']);
  assert.equal(canCountEntry.value, 3);

  const canTypeEntry = answer.selected.find((item) => item.id === 'F-0032');
  assert.deepEqual(Object.keys(canTypeEntry), ['id', 'code', 'values', 'note']);
  assert.deepEqual(canTypeEntry.values, ['CAN 2.0B', 'CAN FD', 'CAN XL']);
  assert.equal(canTypeEntry.note, '客户指定');

  assert.deepEqual(answer.selected.find((item) => item.id === 'F-0033').values, [75, 80, 75]);
  assert.deepEqual(answer.selected.find((item) => item.id === 'F-0034').values, [500, 500, 1000]);
  assert.deepEqual(answer.selected.find((item) => item.id === 'F-0037').values, ['cmnet']);
  assert.equal(answer.selected.filter((item) => Object.prototype.hasOwnProperty.call(item, 'values')).length, 4);

  // 通道数 3 -> 0：表隐藏、空提示、值数组清空
  setCount('F-0030', '0');
  assert.equal(panel('F-0030').querySelector('.channel-table').hidden, true);
  assert.equal(panel('F-0030').querySelector('.channel-empty').hidden, false);
  assert.ok(panel('F-0030').querySelector('.channel-empty').textContent.includes('通道数为 0，无通道配置'));
  assert.ok(panel('F-0030').classList.contains('is-empty'));
  assert.ok(doc.getElementById('toasts').children.map((el) => el.textContent).some((text) => text.includes('已移除 CH1、CH2、CH3')));
  assert.equal(stat('stat-sub-items-active'), 4);
  assert.equal(stat('stat-sub-items-inactive'), 5);

  doc.getElementById('btn-export').dispatch('click');
  assert.equal(page.downloads.length, 2);
  const emptyAnswer = JSON.parse(page.downloads[1].blob.parts.join(''));
  assert.equal(emptyAnswer.selected.find((item) => item.id === 'F-0030').value, 0);
  assert.deepEqual(emptyAnswer.selected.find((item) => item.id === 'F-0032').values, []);
  assert.deepEqual(emptyAnswer.selected.find((item) => item.id === 'F-0033').values, []);
  assert.deepEqual(emptyAnswer.selected.find((item) => item.id === 'F-0034').values, []);
  assert.deepEqual(emptyAnswer.selected.find((item) => item.id === 'F-0037').values, ['cmnet']);

  // 搜索通道字段名时计数项与通道表一起显示；分类过滤一起隐藏
  const search = doc.getElementById('search');
  search.value = '采样点';
  search.dispatch('input');
  const visible = doc.querySelectorAll('.feature-row').filter((el) => !el.hidden);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].getAttribute('data-id'), 'F-0030');
  assert.equal(panel('F-0030').hidden, false);
  assert.equal(panel('F-0036').hidden, true);

  search.value = 'APN 名称';
  search.dispatch('input');
  assert.equal(panel('F-0036').hidden, false);
  assert.equal(panel('F-0030').hidden, true);

  search.value = '';
  search.dispatch('input');
  const category = doc.getElementById('category-filter');
  category.value = 'C-01';
  category.dispatch('change');
  assert.equal(panel('F-0030').hidden, true);
  assert.equal(panel('F-0036').hidden, true);
  category.value = '*';
  category.dispatch('change');
});

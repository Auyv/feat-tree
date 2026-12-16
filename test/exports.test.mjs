import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildJsonConfig,
  buildCHeader,
  buildConfigTableHtml,
  buildConfigCsv,
  diffSelections,
  buildDiffHtml,
  buildDiffMarkdown,
  buildLibraryCsv,
} from '../lib/exports.js';

/* ---------------- 夹具：3 个分类、10 个 bool（无 type，兼容旧数据）+ 6 个参数 + 8 个通道项 ---------------- */

const categories = [
  { id: 'C-03', name: '存储与升级', order: 30, description: '文件系统、SD 卡与 OTA 升级' },
  { id: 'C-01', name: '系统与内核', order: 10, description: '内核、看门狗与安全启动 & 算法' },
  { id: 'C-02', name: '通信 & 网络', order: 20, description: '以太网、蜂窝与 Wi-Fi' },
];

const features = [
  {
    id: 'F-0001', name: '内核 & 驱动框架', code: 'FEATURE_KERNEL', categoryId: 'C-01', priority: 'P0',
    summary: '内核 <稳定版> & 设备驱动框架', status: 'active', defaultIncluded: true,
    dependencies: [], conflicts: [], tags: ['内核'], owner: '张工', note: '基础项',
  },
  {
    id: 'F-0002', name: '硬件看门狗', code: 'FEATURE_WATCHDOG', categoryId: 'C-01', priority: 'P0',
    summary: '独立看门狗，进程卡死自动复位', status: 'active', defaultIncluded: true,
    dependencies: ['F-0001'], conflicts: [],
  },
  {
    id: 'F-0003', name: '安全启动', code: 'FEATURE_SECURE_BOOT', categoryId: 'C-01', priority: 'P1',
    summary: '签名校验 "可信" 启动链', status: 'active', defaultIncluded: true,
    dependencies: ['F-0001'], conflicts: [],
  },
  {
    id: 'F-0010', name: '非法宏 & 特殊字符功能', code: 'FEATURE BAD', categoryId: 'C-01', priority: 'P2',
    summary: '宏名含空格，导出时应跳过并告警', status: 'active', defaultIncluded: false,
    dependencies: [], conflicts: [],
  },
  {
    id: 'F-0004', name: 'TCP/IP 协议栈', code: 'FEATURE_NET_STACK', categoryId: 'C-02', priority: 'P0',
    summary: 'IPv4/IPv6、DHCP、DNS', status: 'active', defaultIncluded: true,
    dependencies: [], conflicts: [],
  },
  {
    id: 'F-0005', name: 'Wi-Fi 接入', code: '  FEATURE_WIFI  ', categoryId: 'C-02', priority: 'P2',
    summary: '2.4G Wi-Fi Station/AP', status: 'active', defaultIncluded: false,
    dependencies: ['F-0004'], conflicts: [],
  },
  {
    id: 'F-0006', name: '4G Cat.1 蜂窝', code: 'FEATURE_4G', categoryId: 'C-02', priority: 'P1',
    summary: '4G 全网通模组', status: 'active', defaultIncluded: false,
    dependencies: ['F-0004'], conflicts: [],
  },
  {
    id: 'F-0007', name: '差分升级', code: 'FEATURE_OTA_DELTA', categoryId: 'C-03', priority: 'P2',
    summary: '差分包升级，节省流量', status: 'active', defaultIncluded: false,
    dependencies: ['F-0009'], conflicts: ['F-0008'],
  },
  {
    id: 'F-0008', name: '仅整包升级', code: 'FEATURE_OTA_FULL_ONLY', categoryId: 'C-03', priority: 'P2',
    summary: '只支持整包的轻量方案', status: 'active', defaultIncluded: false,
    dependencies: [], conflicts: ['F-0007'],
  },
  {
    id: 'F-0009', name: 'SD 卡存储', code: 'FEATURE_SD_CARD', categoryId: 'C-03', priority: 'P3',
    summary: 'SD/TF 卡热插拔与容量管理', status: 'planned', defaultIncluded: false,
    dependencies: [], conflicts: [],
  },

  /* ---- 普通参数：int / string ---- */
  {
    id: 'F-0020', name: 'MQTT 端口', code: 'CFG_MQTT_PORT', type: 'int', categoryId: 'C-02', priority: 'P1',
    summary: 'MQTT 服务监听端口', status: 'active', defaultValue: 1883, min: 1, max: 65535, step: 1, unit: '个',
    dependencies: [], conflicts: [], requires: [],
  },
  {
    id: 'F-0021', name: 'Broker 地址', code: 'CFG_BROKER_URL', type: 'string', categoryId: 'C-02', priority: 'P1',
    summary: 'MQTT Broker 连接地址', status: 'active', defaultValue: 'mqtt://broker:1883', maxLength: 128,
    placeholder: 'mqtt://broker:1883', dependencies: [], conflicts: [], requires: [],
  },
  {
    id: 'F-0022', name: 'Wi-Fi 最大连接数', code: 'CFG_WIFI_MAX_CONN', type: 'int', categoryId: 'C-02', priority: 'P2',
    summary: 'Wi-Fi AP 模式最大客户端数', status: 'active', defaultValue: 8, min: 1, max: 32,
    dependencies: [], conflicts: [], requires: ['F-0005'],
  },
  {
    id: 'F-0023', name: '离线缓存上限', code: 'CFG_CACHE_LIMIT', type: 'int', categoryId: 'C-03', priority: 'P2',
    summary: '断网缓存的最大记录数', status: 'active', defaultValue: 32, min: 1, max: 512,
    dependencies: [], conflicts: [], requires: ['F-0006'],
  },
  {
    id: 'F-0024', name: '设备名称前缀', code: 'CFG_DEVICE_PREFIX', type: 'string', categoryId: 'C-01', priority: 'P3',
    summary: '设备注册时使用的名称前缀', status: 'active', defaultValue: 'DEV', maxLength: 16,
    dependencies: [], conflicts: [], requires: ['F-0006'],
  },
  {
    id: 'F-0025', name: '非法参数宏', code: 'CFG INVALID', type: 'int', categoryId: 'C-01', priority: 'P3',
    summary: '参数宏名含空格，应跳过并告警', status: 'active', defaultValue: 5,
    dependencies: [], conflicts: [], requires: [],
  },

  /* ---- 通道化：CAN CH1..CH4、APN1..APN3、UART1..UART2 ---- */
  {
    id: 'F-0030', name: 'CAN 通道数', code: 'CFG_CAN_CHANNELS', type: 'int', channelCount: true,
    channelLabel: 'CH', channelMax: 4, categoryId: 'C-02', priority: 'P1',
    summary: 'CAN 控制器通道数量', status: 'active', defaultValue: 2, min: 0, max: 4,
    dependencies: [], conflicts: [], requires: [],
  },
  {
    id: 'F-0031', name: 'CAN 通道类型', code: 'CFG_CAN_CH_TYPE', type: 'string', repeatOf: 'F-0030',
    categoryId: 'C-02', priority: 'P1', summary: '每路 CAN 的协议类型', status: 'active',
    defaultValue: 'CAN 2.0B', maxLength: 16, dependencies: [], conflicts: [], requires: [],
  },
  {
    id: 'F-0032', name: 'CAN 采样点', code: 'CFG_CAN_SAMPLE_POINT', type: 'int', repeatOf: 'F-0030',
    categoryId: 'C-02', priority: 'P2', summary: '每路 CAN 的采样点（%）', status: 'active',
    defaultValue: 75, min: 50, max: 90, dependencies: [], conflicts: [], requires: [],
  },
  {
    id: 'F-0033', name: 'CAN 波特率', code: 'CFG_CAN_BITRATE', type: 'int', repeatOf: 'F-0030',
    categoryId: 'C-02', priority: 'P2', summary: '每路 CAN 的波特率', status: 'active',
    defaultValue: 500000, min: 10000, max: 1000000, dependencies: [], conflicts: [], requires: [],
  },
  {
    id: 'F-0034', name: 'APN 数量', code: 'CFG_APN_COUNT', type: 'int', channelCount: true,
    channelLabel: 'APN', channelMax: 3, categoryId: 'C-02', priority: 'P1',
    summary: '蜂窝 APN 数量', status: 'active', defaultValue: 1, min: 0, max: 3,
    dependencies: [], conflicts: [], requires: [],
  },
  {
    id: 'F-0035', name: 'APN 名称', code: 'CFG_APN_NAME', type: 'string', repeatOf: 'F-0034',
    categoryId: 'C-02', priority: 'P1', summary: '每个 APN 的名称', status: 'active',
    defaultValue: 'CMNET', maxLength: 32, dependencies: [], conflicts: [], requires: [],
  },
  {
    id: 'F-0036', name: 'UART 通道数', code: 'CFG_UART_COUNT', type: 'int', channelCount: true,
    channelLabel: 'UART', channelMax: 2, categoryId: 'C-01', priority: 'P2',
    summary: '串口通道数量（示例为 0）', status: 'active', defaultValue: 0, min: 0, max: 2,
    dependencies: [], conflicts: [], requires: [],
  },
  {
    id: 'F-0037', name: 'UART 波特率', code: 'CFG_UART_BAUD', type: 'int', repeatOf: 'F-0036',
    categoryId: 'C-01', priority: 'P2', summary: '每路串口波特率', status: 'active',
    defaultValue: 115200, min: 9600, max: 921600, dependencies: [], conflicts: [], requires: [],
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

const brokerUrl = 'mqtt://broker.example:1883?x="1"&y=2';

const selections = {
  'F-0001': { enabled: true, note: '内核 <稳定版> & "可信" 组件' },
  'F-0002': { enabled: true, note: '看门狗, 需硬件支持' },
  'F-0003': { enabled: true, note: '第一行\n第二行' },
  'F-0004': { enabled: true, note: 'IPv4/IPv6 双栈' },
  'F-0005': { enabled: true, note: '' },
  'F-0010': { enabled: true, note: '含 "引号" & 特殊字符' },
  'F-0007': { enabled: false, note: '显式 false 不应被视为启用' },
  'F-9999': { enabled: true, note: '功能库中已不存在' },
  'F-0020': { value: 1884, note: '自定义端口' },
  'F-0021': { value: brokerUrl, note: 'Broker 地址' },
  'F-0022': { note: '未填值，用默认值' },
  'F-0023': { value: 64, note: '前置未满足，保留值' },
  'F-0024': { value: 'GW-', note: '前置未满足' },
  'F-0025': { value: 6, note: '非法宏' },
  'F-0030': { value: 2, note: '双通道' },
  'F-0031': { values: ['CAN 2.0B', 'CAN FD'], note: '' },
  'F-0032': { values: [75, 80], note: '' },
  'F-0033': { values: [500000, 250000], note: '' },
  'F-0034': { value: 1, note: '' },
  'F-0035': { values: ['CTNET'], note: '' },
  'F-0036': { value: 0, note: '' },
  'F-0037': { values: [], note: '' },
};

const ctx = { settings, generatedAt, version, product, categories, features, selections };
const BOOL_SELECTED = 6;
const PARAM_TOTAL = 14;
const PARAM_ACTIVE = 12;
const PARAM_INACTIVE = 2;

/* ---------------- CSV 解析（RFC 4180，用于回读验证） ---------------- */

function parseCsv(source) {
  const raw = source.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quoted) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && raw[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/* ---------------- JSON ---------------- */

test('buildJsonConfig：bool/参数/通道字段的 type/value/values/count/active 正确', () => {
  const config = JSON.parse(buildJsonConfig(ctx));
  assert.equal(config.schema, 'feature-config/v1');
  assert.equal(config.generatedAt, generatedAt);
  assert.deepEqual(config.product, {
    id: 'P-20261213-001',
    name: '智能网关 X1 & <旗舰> "双模"',
    code: 'GW-X1',
    customer: 'ACME & Sons "中国"',
    status: 'draft',
  });
  assert.deepEqual(config.library, { id: 'LV-001', version: '1.0' });

  // bool 启用项 + 全部参数 = 6 + 14
  assert.equal(config.features.length, BOOL_SELECTED + PARAM_TOTAL);
  const byId = new Map(config.features.map((item) => [item.id, item]));
  const ids = config.features.map((item) => item.id);
  assert.ok(!ids.includes('F-0007'), '未启用 bool 不应出现');
  assert.ok(!ids.includes('F-0006'), '未启用 bool 不应出现');
  assert.ok(!ids.includes('F-9999'), '无效 id 不应出现');

  const kernel = byId.get('F-0001');
  assert.equal(kernel.type, 'bool');
  assert.equal(kernel.enabled, true);
  assert.equal(kernel.value, null);
  assert.equal(kernel.active, true);
  assert.deepEqual(kernel.requires, []);

  const port = byId.get('F-0020');
  assert.equal(port.type, 'int');
  assert.equal(port.enabled, false);
  assert.equal(port.value, 1884);
  assert.equal(port.active, true);
  assert.equal(port.values, undefined, '普通参数不应有 values');

  const cache = byId.get('F-0023');
  assert.equal(cache.value, 64, '未生效参数也保留填写值');
  assert.equal(cache.active, false);

  // 计数项：普通 value
  const canCount = byId.get('F-0030');
  assert.equal(canCount.type, 'int');
  assert.equal(canCount.value, 2);
  assert.equal(canCount.active, true);
  assert.equal(canCount.values, undefined);

  // 通道字段：values + count
  const canType = byId.get('F-0031');
  assert.equal(canType.type, 'string');
  assert.equal(canType.value, null);
  assert.deepEqual(canType.values, ['CAN 2.0B', 'CAN FD']);
  assert.equal(canType.count, 2);
  assert.equal(canType.active, true);

  const samplePoint = byId.get('F-0032');
  assert.deepEqual(samplePoint.values, [75, 80]);
  assert.equal(samplePoint.count, 2);

  const apnName = byId.get('F-0035');
  assert.deepEqual(apnName.values, ['CTNET']);
  assert.equal(apnName.count, 1);

  // 通道数为 0：values 为空数组，count 0
  const uartCount = byId.get('F-0036');
  assert.equal(uartCount.value, 0);
  const uartBaud = byId.get('F-0037');
  assert.deepEqual(uartBaud.values, []);
  assert.equal(uartBaud.count, 0);
  assert.equal(uartBaud.active, true);

  assert.deepEqual(config.enabledCodes, [
    'FEATURE_KERNEL',
    'FEATURE_WATCHDOG',
    'FEATURE_SECURE_BOOT',
    'FEATURE BAD',
    'FEATURE_NET_STACK',
    'FEATURE_WIFI',
  ]);
  assert.ok(config.enabledCodes.every((code) => !code.startsWith('CFG_')));
  assert.deepEqual(config.counts, {
    enabled: BOOL_SELECTED,
    params: PARAM_ACTIVE,
    inactiveParams: PARAM_INACTIVE,
    total: features.length,
  });
});

/* ---------------- C 头文件 ---------------- */

test('buildCHeader：bool 1/0、参数值、通道 _1/_2 展开、未生效占位、非法宏告警', () => {
  const header = buildCHeader(ctx);

  assert.ok(header.includes('#ifndef APP_FEATURE_CONFIG_H'));
  assert.ok(header.includes('#define APP_FEATURE_CONFIG_H'));
  assert.ok(header.trimEnd().endsWith('#endif /* APP_FEATURE_CONFIG_H */'));
  assert.ok(header.includes('#define CFG_PRODUCT_NAME "智能网关 X1 & <旗舰> \\"双模\\""'));
  assert.ok(header.includes('#define CFG_CUSTOMER "ACME & Sons \\"中国\\""'));
  assert.ok(/#define CFG_GENERATED_AT "[^"]+"/.test(header));

  // bool 宏：9 个合法 + 1 个非法跳过
  const boolDefines = [...header.matchAll(/#define (FEATURE[A-Za-z0-9_]*) ([01])\b/g)].map((m) => m[1]);
  assert.equal(boolDefines.length, 9);
  assert.equal(new Set(boolDefines).size, 9, 'bool 宏不应重复');
  assert.ok(header.includes('#define FEATURE_KERNEL 1'));
  assert.ok(header.includes('#define FEATURE_WIFI 1'), '宏名应先 trim 再校验');
  assert.ok(header.includes('#define FEATURE_4G 0'));
  assert.ok(!header.includes('#define FEATURE BAD'));
  assert.ok(header.includes('跳过非法宏：FEATURE BAD'));

  // 普通参数
  assert.ok(header.includes('#define CFG_MQTT_PORT 1884'));
  assert.ok(header.includes('#define CFG_WIFI_MAX_CONN 8'), '缺省值兜底');
  assert.ok(header.includes('#define CFG_BROKER_URL "mqtt://broker.example:1883?x=\\"1\\"&y=2"'));

  // 通道计数项 + 通道字段按通道数展开
  assert.ok(header.includes('#define CFG_CAN_CHANNELS 2'));
  assert.ok(header.includes('#define CFG_CAN_CH_TYPE_1 "CAN 2.0B"'));
  assert.ok(header.includes('#define CFG_CAN_CH_TYPE_2 "CAN FD"'));
  assert.ok(header.includes('#define CFG_CAN_SAMPLE_POINT_1 75'));
  assert.ok(header.includes('#define CFG_CAN_SAMPLE_POINT_2 80'));
  assert.ok(header.includes('#define CFG_CAN_BITRATE_1 500000'));
  assert.ok(header.includes('#define CFG_CAN_BITRATE_2 250000'));
  assert.ok(header.includes('#define CFG_APN_COUNT 1'));
  assert.ok(header.includes('#define CFG_APN_NAME_1 "CTNET"'));
  assert.ok(!header.includes('CFG_CAN_CH_TYPE_3'), '不应超过当前通道数');
  assert.ok(!header.includes('CFG_APN_NAME_2'), 'APN 只有 1 个通道');

  // 通道数为 0：不输出该组通道字段宏，但计数项本身仍输出
  assert.ok(header.includes('#define CFG_UART_COUNT 0'));
  assert.ok(!header.includes('CFG_UART_BAUD'), 'count=0 不应输出通道字段宏');

  // 未生效参数：占位 + 前置注释
  assert.ok(header.includes('/* 前置未满足：FEATURE_4G */'));
  assert.ok(header.includes('#define CFG_CACHE_LIMIT 0'));
  assert.ok(header.includes('#define CFG_DEVICE_PREFIX ""'));
  assert.ok(header.indexOf('未生效参数') < header.indexOf('#define CFG_CACHE_LIMIT 0'));
  assert.ok(header.indexOf('/* 前置未满足：FEATURE_4G */') < header.indexOf('#define CFG_CACHE_LIMIT 0'));

  // 非法参数宏跳过
  assert.ok(header.includes('跳过非法宏：CFG INVALID'));
  assert.ok(!header.includes('#define CFG INVALID'));

  // 分节顺序：功能开关 → 数值参数 → 文本参数 → 未生效参数
  const order = ['已启用功能', '未启用功能', '数值参数', '文本参数', '未生效参数'].map((key) => header.indexOf(key));
  assert.ok(order.every((index) => index > -1), '各分节都应存在');
  assert.deepEqual([...order].sort((a, b) => a - b), order, '分节顺序错误');
  assert.ok(header.indexOf('#define CFG_MQTT_PORT 1884') < header.indexOf('文本参数'));
  assert.ok(header.indexOf('文本参数') < header.indexOf('#define CFG_BROKER_URL'));
  assert.ok(header.indexOf('文本参数') < header.indexOf('#define CFG_CAN_CH_TYPE_1'));
});

test('buildCHeader：未生效通道字段按通道数写占位并附前置注释', () => {
  const channelCtx = {
    features: [
      { id: 'C-1', name: '通道数量', code: 'CFG_GROUP_COUNT', type: 'int', channelCount: true, channelLabel: 'CH', channelMax: 2, defaultValue: 2 },
      { id: 'C-2', name: '通道字段', code: 'CFG_GROUP_ITEM', type: 'int', repeatOf: 'C-1', defaultValue: 7, requires: ['MISSING'] },
    ],
    selections: { 'C-1': { value: 2 }, 'C-2': { values: [7, 8] } },
  };
  const header = buildCHeader(channelCtx);
  assert.ok(header.includes('#define CFG_GROUP_COUNT 2'));
  assert.ok(header.includes('/* 前置未满足：MISSING */'));
  assert.ok(header.includes('#define CFG_GROUP_ITEM_1 0'));
  assert.ok(header.includes('#define CFG_GROUP_ITEM_2 0'));

  const json = JSON.parse(buildJsonConfig(channelCtx));
  const item = json.features.find((feature) => feature.id === 'C-2');
  assert.equal(item.active, false);
  assert.deepEqual(item.values, [7, 8]);
  assert.equal(item.count, 2);

  const html = buildConfigTableHtml(channelCtx);
  assert.ok(html.includes('未生效参数'));
  assert.ok(html.includes('CFG_GROUP_ITEM_1'));
  assert.ok(html.includes('<td class="chan">CH2</td>'));
});

test('buildCHeader：重复宏只定义一次并告警', () => {
  const header = buildCHeader({
    features: [
      { id: 'F-1', name: '甲', code: 'FEATURE_DUP' },
      { id: 'F-2', name: '乙', code: 'FEATURE_DUP' },
    ],
    selections: { 'F-1': { enabled: true } },
  });
  assert.equal((header.match(/#define FEATURE_DUP /g) || []).length, 1);
  assert.ok(header.includes('跳过重复宏：FEATURE_DUP'));
});

test('旧数据缺 type 时按 bool 导出', () => {
  const legacy = {
    features: [{ id: 'F-1', name: '旧功能', code: 'FEATURE_OLD' }],
    selections: { 'F-1': { enabled: true } },
  };
  const config = JSON.parse(buildJsonConfig(legacy));
  assert.equal(config.features[0].type, 'bool');
  assert.equal(config.features[0].value, null);
  assert.equal(config.features[0].active, true);
  assert.deepEqual(config.counts, { enabled: 1, params: 0, inactiveParams: 0, total: 1 });
  assert.ok(buildCHeader(legacy).includes('#define FEATURE_OLD 1'));
  assert.ok(buildCHeader({ features: [{ id: 'F-1', name: '旧功能', code: 'FEATURE_OLD' }] }).includes('#define FEATURE_OLD 0'));
  assert.ok(buildConfigCsv(legacy).includes('旧功能'));
});

test('参数缺 selection 时用 defaultValue 兜底，前置缺失 id 也可告警', () => {
  const paramCtx = {
    features: [
      { id: 'F-1', name: '端口', code: 'CFG_PORT', type: 'int', defaultValue: 1883 },
      { id: 'F-2', name: '地址', code: 'CFG_URL', type: 'string' },
      { id: 'F-3', name: '受限参数', code: 'CFG_GATED', type: 'int', defaultValue: 9, requires: ['F-404'] },
    ],
    selections: {},
  };
  const config = JSON.parse(buildJsonConfig(paramCtx));
  const byId = new Map(config.features.map((item) => [item.id, item]));
  assert.equal(byId.get('F-1').value, 1883);
  assert.equal(byId.get('F-1').active, true);
  assert.equal(byId.get('F-2').value, '');
  assert.equal(byId.get('F-2').active, true);
  assert.equal(byId.get('F-3').value, 9);
  assert.equal(byId.get('F-3').active, false);
  assert.deepEqual(config.counts, { enabled: 0, params: 2, inactiveParams: 1, total: 3 });

  const header = buildCHeader(paramCtx);
  assert.ok(header.includes('#define CFG_PORT 1883'));
  assert.ok(header.includes('#define CFG_URL ""'));
  assert.ok(header.includes('/* 前置未满足：F-404 */'));
  assert.ok(header.includes('#define CFG_GATED 0'));
});

/* ---------------- HTML 配置表 ---------------- */

test('buildConfigTableHtml：类型/通道/值列、通道逐行、未生效小节、无外部资源', () => {
  const html = buildConfigTableHtml(ctx);

  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.trimEnd().endsWith('</html>'));
  assert.ok(html.includes('<html lang="zh-CN">'));
  assert.ok(html.includes('<style>'));
  assert.ok(html.includes('@media print'));
  assert.ok(html.includes('A4 portrait'));
  assert.ok(html.includes('@page'));

  assert.ok(html.includes('<th>类型</th>') && html.includes('<th>通道</th>') && html.includes('<th>值</th>'));
  assert.ok(html.includes('<td class="type">int</td>'));
  assert.ok(html.includes('<td class="type">string</td>'));

  // 普通项通道列为空
  assert.ok(html.includes('<td class="chan"></td>'));
  // 通道字段逐通道一行
  assert.ok(html.includes('<td class="chan">CH1</td>') && html.includes('<td class="chan">CH2</td>'));
  assert.ok(html.includes('<td class="chan">APN1</td>'));
  assert.ok(html.includes('CFG_CAN_CH_TYPE_1') && html.includes('CFG_CAN_CH_TYPE_2'));
  assert.ok(html.includes('CFG_CAN_SAMPLE_POINT_1') && html.includes('CFG_CAN_SAMPLE_POINT_2'));
  assert.ok(html.includes('CFG_APN_NAME_1'));
  assert.ok(html.includes('<td class="val mono">500000</td>'));
  assert.ok(html.includes('mqtt://broker.example:1883?x=&quot;1&quot;&amp;y=2'));

  // 通道数为 0 时该组无行
  assert.ok(html.includes('CFG_UART_COUNT'));
  assert.ok(!html.includes('CFG_UART_BAUD'));

  assert.ok(html.includes('智能网关 X1 &amp; &lt;旗舰&gt; &quot;双模&quot;'));
  assert.ok(html.includes('系统与内核'));
  assert.ok(html.includes('通信 &amp; 网络'));
  assert.ok(html.includes('&lt;稳定版&gt;'));
  assert.ok(html.includes('<br>'), '备注换行应转为 <br>');

  // 未生效参数小节
  assert.ok(html.includes('未生效参数'));
  assert.ok(html.includes('缺失前置'));
  assert.ok(html.includes('CFG_CACHE_LIMIT'));
  assert.ok(html.includes('CFG_DEVICE_PREFIX'));
  assert.ok(html.includes('FEATURE_4G'));
  assert.ok(html.indexOf('未生效参数') < html.indexOf('CFG_CACHE_LIMIT'));
  assert.ok(html.indexOf('未生效参数') < html.indexOf('离线缓存上限'), '未生效参数不应进主表');

  assert.ok(!html.includes('4G Cat.1 蜂窝'));
  assert.ok(!html.includes('FEATURE_OTA_DELTA'));
  assert.ok(!html.includes('F-9999'));

  // 统计：功能总数 24 / 已启用 6 / 生效参数 12 / 未生效 2
  assert.ok(html.includes('<div class="stat-value">24</div>'));
  assert.ok(html.includes('<div class="stat-value">6</div>'));
  assert.ok(html.includes('<div class="stat-value">12</div>'));
  assert.ok(html.includes('<div class="stat-value">2</div>'));
  assert.ok(html.includes('stat warn'));

  assert.ok(html.includes('编制') && html.includes('审核') && html.includes('日期'));
  assert.ok(html.indexOf('系统与内核') < html.indexOf('通信 &amp; 网络'), '分类按 order 排序');

  assert.ok(!/https?:\/\//.test(html), '不应出现外部 URL');
  assert.ok(!html.includes('<script src'));
  assert.ok(!/<link\s[^>]*href=/i.test(html), '不应引用外部样式');
});

/* ---------------- CSV ---------------- */

test('buildConfigCsv：BOM/转义、通道逐行、类型/值列、仅生效项', () => {
  const csv = buildConfigCsv(ctx);
  assert.ok(csv.startsWith('\uFEFF'), '必须带 UTF-8 BOM');
  assert.ok(csv.includes('\r\n'), '应使用 CRLF');

  const rows = parseCsv(csv);
  assert.deepEqual(rows[0], ['分类', '功能ID', '功能名称', '宏', '类型', '通道', '值', '优先级', '说明', '备注']);
  assert.equal(rows.length, 1 + 6 + 7 + 7, '6 bool + 7 普通生效参数 + 7 通道行');

  const byId = new Map(rows.slice(1).map((row) => [row[1], row]));
  const byMacro = new Map(rows.slice(1).map((row) => [row[3], row]));
  assert.ok(!byId.has('F-0023'), '未生效参数不应导出');
  assert.ok(!byId.has('F-9999'));
  assert.ok(!byMacro.has('CFG_UART_BAUD_1'));

  const kernel = byId.get('F-0001');
  assert.equal(kernel[4], 'bool');
  assert.equal(kernel[5], '', '普通项通道列为空');
  assert.equal(kernel[6], '1');

  const port = byId.get('F-0020');
  assert.equal(port[4], 'int');
  assert.equal(port[6], '1884');
  assert.equal(port[0], '通信 & 网络');

  const broker = byId.get('F-0021');
  assert.equal(broker[6], brokerUrl, '引号/逗号/换行应被转义并原样回读');

  const canType1 = byMacro.get('CFG_CAN_CH_TYPE_1');
  assert.equal(canType1[4], 'string');
  assert.equal(canType1[5], 'CH1');
  assert.equal(canType1[6], 'CAN 2.0B');
  const canType2 = byMacro.get('CFG_CAN_CH_TYPE_2');
  assert.equal(canType2[5], 'CH2');
  assert.equal(canType2[6], 'CAN FD');

  const sample2 = byMacro.get('CFG_CAN_SAMPLE_POINT_2');
  assert.equal(sample2[5], 'CH2');
  assert.equal(sample2[6], '80');

  const apn = byMacro.get('CFG_APN_NAME_1');
  assert.equal(apn[5], 'APN1');
  assert.equal(apn[6], 'CTNET');

  const watchdog = byId.get('F-0002');
  assert.equal(watchdog[9], '看门狗, 需硬件支持', '逗号应被引号包裹并原样回读');
  const secureBoot = byId.get('F-0003');
  assert.equal(secureBoot[9], '第一行\n第二行', '引号内换行应原样回读');
  const badMacro = byId.get('F-0010');
  assert.equal(badMacro[9], '含 "引号" & 特殊字符');
});

/* ---------------- diffSelections ---------------- */

const baseSelections = {
  'F-0001': { enabled: true, note: '基线备注一' },
  'F-0002': { enabled: true, note: '基线备注二' },
  'F-0003': { enabled: true, note: '' },
  'F-0005': { enabled: true, note: '' },
  'F-0007': { enabled: true, note: '基线差分' },
  'F-0008': { enabled: true, note: '基线整包' },
  'F-9999': { enabled: true, note: '旧库已删除' },
  'F-0020': { value: 1883, note: '基线端口' },
  'F-0021': { value: brokerUrl, note: '' },
  'F-0022': { value: 8, note: '' },
  'F-0023': { value: 32, note: '基线未生效' },
  'F-0024': { value: 'OLD-', note: '基线未生效' },
  'F-0025': { value: 6, note: '' },
};

const targetSelections = {
  'F-0001': { enabled: true, note: '目标备注一' },
  'F-0003': { enabled: true, note: '目标备注三' },
  'F-0004': { enabled: true, note: '新增 TCP' },
  'F-0005': { enabled: true, note: '' },
  'F-0006': { enabled: true, note: '新增 4G' },
  'F-0020': { value: 1884, note: '自定义端口' },
  'F-0021': { value: brokerUrl, note: '' },
  'F-0023': { value: 64, note: '前置满足后生效' },
  'F-0024': { value: 'GW-', note: '前置满足后生效' },
  'F-0025': { value: 6, note: '' },
};

// 通道项单独做 diff，避免影响普通参数夹具的计数
const diffFeatures = features.filter((feature) => !feature.channelCount && !feature.repeatOf);

test('diffSelections：参数值变化为 changed，前置满足触发 added，计数正确', () => {
  const diff = diffSelections({ features: diffFeatures, baseSelections, targetSelections });

  assert.deepEqual(diff.counts, { added: 4, removed: 4, kept: 6, changed: 1, total: 15 });

  const byStatus = (status) => diff.rows.filter((row) => row.status === status);
  assert.deepEqual(byStatus('added').map((row) => row.feature.id), ['F-0004', 'F-0006', 'F-0023', 'F-0024']);
  assert.deepEqual(byStatus('removed').map((row) => row.feature.id), ['F-0002', 'F-0007', 'F-0008', 'F-9999']);
  assert.deepEqual(byStatus('kept').map((row) => row.feature.id), ['F-0001', 'F-0003', 'F-0005', 'F-0021', 'F-0022', 'F-0025']);
  assert.deepEqual(byStatus('changed').map((row) => row.feature.id), ['F-0020']);

  const changed = byStatus('changed')[0];
  assert.equal(changed.baseValue, 1883);
  assert.equal(changed.value, 1884);

  const keptParam = diff.rows.find((row) => row.feature.id === 'F-0021');
  assert.equal(keptParam.status, 'kept');
  assert.equal(keptParam.value, brokerUrl);

  const addedParam = diff.rows.find((row) => row.feature.id === 'F-0023');
  assert.equal(addedParam.status, 'added');
  assert.equal(addedParam.baseValue, null);
  assert.equal(addedParam.value, 64);

  const orphan = diff.rows.find((row) => row.feature.id === 'F-9999');
  assert.equal(orphan.status, 'removed');
  assert.equal(orphan.feature.name, '已删除功能 F-9999');
});

test('diffSelections：通道字段按数组逐通道比较（长度/值任一不同 → changed）', () => {
  const channelFeatures = [features[16], features[17], features[18]]; // F-0030 / F-0031 / F-0032
  const diff = diffSelections({
    features: channelFeatures,
    baseSelections: {
      'F-0030': { value: 2 },
      'F-0031': { values: ['CAN 2.0B', 'CAN FD'] },
      'F-0032': { values: [75, 80] },
    },
    targetSelections: {
      'F-0030': { value: 2 },
      'F-0031': { values: ['CAN 2.0B', 'CAN 3.0'] },
      'F-0032': { values: [75, 80] },
    },
  });
  assert.deepEqual(diff.counts, { added: 0, removed: 0, kept: 2, changed: 1, total: 3 });
  const changed = diff.rows.find((row) => row.status === 'changed');
  assert.equal(changed.feature.id, 'F-0031');
  assert.deepEqual(changed.baseValue, ['CAN 2.0B', 'CAN FD']);
  assert.deepEqual(changed.value, ['CAN 2.0B', 'CAN 3.0']);

  const lengthDiff = diffSelections({
    features: [features[18]], // F-0032
    baseSelections: { 'F-0032': { values: [75, 80] } },
    targetSelections: { 'F-0032': { values: [75] } },
  });
  assert.equal(lengthDiff.rows[0].status, 'changed');

  const countDiff = diffSelections({
    features: [features[16]], // F-0030
    baseSelections: { 'F-0030': { value: 2 } },
    targetSelections: { 'F-0030': { value: 3 } },
  });
  assert.equal(countDiff.rows[0].status, 'changed');
});

test('diffSelections：空输入不抛错', () => {
  const diff = diffSelections({});
  assert.deepEqual(diff.rows, []);
  assert.deepEqual(diff.counts, { added: 0, removed: 0, kept: 0, changed: 0, total: 0 });
  assert.doesNotThrow(() => diffSelections());
});

/* ---------------- 差异报告 ---------------- */

function makeDiffCtx() {
  const diff = diffSelections({ features: diffFeatures, baseSelections, targetSelections });
  return {
    settings,
    generatedAt,
    product,
    targetLabel: '智能网关 X1 新配置',
    baseLabel: 'GW-X1 标准版（已确认）',
    categories,
    features: diffFeatures,
    rows: diff.rows,
    counts: diff.counts,
  };
}

test('buildDiffHtml：参数变更橙色、原值→新值、统计卡、自包含可打印', () => {
  const html = buildDiffHtml(makeDiffCtx());

  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.trimEnd().endsWith('</html>'));
  assert.ok(html.includes('功能配置差异报告'));
  assert.ok(html.includes('@media print'));
  assert.ok(html.includes('新增功能') && html.includes('移除功能') && html.includes('保留功能'));
  assert.ok(html.includes('参数变更'));
  assert.ok(html.includes('差异合计'));
  assert.ok(html.includes('<div class="stat-value">4</div>'));
  assert.ok(html.includes('<div class="stat-value">6</div>'));
  assert.ok(html.includes('<div class="stat-value">15</div>'));
  assert.ok(html.includes('badge-added') && html.includes('badge-removed') && html.includes('badge-kept'));
  assert.ok(html.includes('badge-changed'));
  assert.ok(html.includes('1883</span> → <span class="value-new">1884'), '变更应显示原值 → 新值');
  assert.ok(html.includes('已删除功能 F-9999'));
  assert.ok(html.includes('GW-X1 标准版（已确认）'));
  assert.ok(html.includes('<td class="type">int</td>'));

  assert.ok(!/https?:\/\//.test(html));
  assert.ok(!html.includes('<script src'));
});

test('buildDiffHtml / Markdown：通道数组变化显示为数组', () => {
  const channelFeatures = [features[16], features[17]];
  const diff = diffSelections({
    features: channelFeatures,
    baseSelections: { 'F-0030': { value: 2 }, 'F-0031': { values: ['CAN 2.0B', 'CAN FD'] } },
    targetSelections: { 'F-0030': { value: 2 }, 'F-0031': { values: ['CAN 2.0B', 'CAN 3.0'] } },
  });
  const diffCtx = {
    settings, generatedAt, product, categories, features: channelFeatures,
    rows: diff.rows, counts: diff.counts, targetLabel: '新配置', baseLabel: '基线 1.0',
  };
  const html = buildDiffHtml(diffCtx);
  assert.ok(html.includes('badge-changed'));
  assert.ok(html.includes('CAN FD'));
  assert.ok(html.includes('CAN 3.0'));
  assert.ok(html.includes('→'));
  assert.ok(html.includes('&quot;CAN 2.0B&quot;'), '数组应 JSON 化并转义');

  const markdown = buildDiffMarkdown(diffCtx);
  assert.ok(markdown.includes('## 参数变更（1）'));
  assert.ok(markdown.includes('["CAN 2.0B","CAN FD"]'));
  assert.ok(markdown.includes('["CAN 2.0B","CAN 3.0"]'));
  assert.ok(markdown.includes('["CAN 2.0B","CAN FD"] → ["CAN 2.0B","CAN 3.0"]'));
});

test('buildDiffMarkdown：统计表含参数变更、参数变更小节', () => {
  const markdown = buildDiffMarkdown(makeDiffCtx());

  assert.ok(markdown.startsWith('# 功能配置差异报告'));
  assert.ok(markdown.includes('## 差异统计'));
  assert.ok(markdown.includes('| 新增 | 移除 | 参数变更 | 保留 | 合计 |'));
  assert.ok(markdown.includes('| 4 | 4 | 1 | 6 | 15 |'));
  assert.ok(markdown.includes('## 新增功能（4）'));
  assert.ok(markdown.includes('## 移除功能（4）'));
  assert.ok(markdown.includes('## 参数变更（1）'));
  assert.ok(markdown.includes('## 保留功能（6）'));
  assert.ok(markdown.includes('| 1883 | 1884 |'));
  assert.ok(markdown.includes('1883 → 1884'));
  assert.ok(markdown.includes('已删除功能 F-9999'));
  assert.ok(markdown.includes('GW-X1 标准版（已确认）'));
  assert.ok(markdown.includes('CFG_MQTT_PORT'));

  const empty = buildDiffMarkdown({});
  assert.ok(empty.includes('## 新增功能（0）'));
  assert.ok(empty.includes('## 参数变更（0）'));
});

/* ---------------- 功能库 CSV ---------------- */

test('buildLibraryCsv：类型/通道/默认值/前置条件列与全量功能', () => {
  const csv = buildLibraryCsv({ settings, categories, features });
  assert.ok(csv.startsWith('\uFEFF'));

  const rows = parseCsv(csv);
  assert.deepEqual(rows[0], [
    '分类', '功能ID', '功能名称', '宏', '类型', '通道', '优先级', '状态', '默认启用', '默认值',
    '前置条件', '依赖功能', '互斥功能', '标签', '负责人', '简介', '说明', '备注',
  ]);
  assert.equal(rows.length, features.length + 1);

  const byId = new Map(rows.slice(1).map((row) => [row[1], row]));
  assert.equal(byId.get('F-0001')[4], 'bool');
  assert.equal(byId.get('F-0001')[5], '', '普通项通道列为空');
  assert.equal(byId.get('F-0001')[6], 'P0');
  assert.equal(byId.get('F-0020')[4], 'int');
  assert.equal(byId.get('F-0020')[9], '1883');
  assert.equal(byId.get('F-0020')[10], '');
  assert.equal(byId.get('F-0022')[10], 'Wi-Fi 接入', '前置条件显示功能名称');
  assert.equal(byId.get('F-0023')[10], '4G Cat.1 蜂窝');
  assert.equal(byId.get('F-0005')[3], 'FEATURE_WIFI');
  assert.equal(byId.get('F-0007')[11], 'SD 卡存储');
  assert.equal(byId.get('F-0007')[12], '仅整包升级');
  assert.equal(byId.get('F-0009')[7], '规划中');

  // 通道信息：计数项与通道字段都显示 label + channelMax
  assert.equal(byId.get('F-0030')[5], 'CH1..CH4');
  assert.equal(byId.get('F-0031')[5], 'CH1..CH4');
  assert.equal(byId.get('F-0034')[5], 'APN1..APN3');
  assert.equal(byId.get('F-0035')[5], 'APN1..APN3');
  assert.equal(byId.get('F-0036')[5], 'UART1..UART2');
  assert.equal(byId.get('F-0037')[5], 'UART1..UART2');
});

/* ---------------- 缺省字段健壮性 ---------------- */

test('所有导出函数对空选择、零功能不抛错', () => {
  for (const fn of [buildJsonConfig, buildCHeader, buildConfigTableHtml, buildConfigCsv, buildLibraryCsv]) {
    for (const input of [undefined, {}, { settings: {}, selections: {}, features: [], categories: [] }]) {
      assert.doesNotThrow(() => fn(input), `${fn.name} 不应抛错`);
      assert.equal(typeof fn(input), 'string');
    }
  }

  const emptyJson = JSON.parse(buildJsonConfig({}));
  assert.deepEqual(emptyJson.features, []);
  assert.deepEqual(emptyJson.enabledCodes, []);
  assert.deepEqual(emptyJson.counts, { enabled: 0, params: 0, inactiveParams: 0, total: 0 });

  assert.ok(buildCHeader({}).includes('#ifndef APP_FEATURE_CONFIG_H'));
  assert.ok(buildConfigTableHtml({}).includes('尚未选择任何功能'));
  assert.ok(buildConfigCsv({}).startsWith('\uFEFF'));
  assert.equal(parseCsv(buildConfigCsv({})).length, 1);
  assert.ok(buildConfigTableHtml().includes('@media print'));

  const emptyDiffHtml = buildDiffHtml({});
  assert.ok(emptyDiffHtml.includes('无差异行') || emptyDiffHtml.includes('差异明细'));
  assert.ok(buildDiffHtml({}).includes('<div class="stat-value">0</div>'));
});

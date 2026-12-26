/**
 * 初始配置库：按客户提供的四组配置项建立。
 * 首次运行（data/db.json 不存在）时写入；之后以 db.json 为准。
 *
 * 通道化配置：
 * - “CAN 通道数”“APN 通道数”是 channelCount 计数项；
 * - “通道类型/采样点/波特率”“APN 名称”通过 repeatOf 挂到计数项下，
 *   填写时按通道数自动展开 CH1..CHn / APN1..APNn。
 */

const CREATED = '2026-12-13T10:00:00.000Z';

const CATEGORIES = [
  { id: 'C-01', name: '基本信息', order: 10, description: '项目与硬件基础信息' },
  { id: 'C-02', name: '芯片配置', order: 20, description: '主控芯片、存储与操作系统' },
  { id: 'C-03', name: 'CAN 功能', order: 30, description: 'CAN 通道数量与每通道参数', rootType: 'bool' },
  { id: 'C-04', name: '网络配置', order: 40, description: 'APN 通道与网络异常恢复策略' },
];

// [名称, 宏, 分类, 优先级, 说明, 扩展字段]
const DEFS = [
  ['项目名', 'CFG_PROJECT_NAME', 'C-01', 'P1', '项目/产品项目名称', {
    type: 'string', defaultValue: '', maxLength: 60, placeholder: '例如：X1 网关项目',
  }],
  ['产成品编码', 'CFG_PRODUCT_CODE', 'C-01', 'P1', '产成品物料编码', {
    type: 'string', defaultValue: '', maxLength: 60, placeholder: '例如：P-2026-X1-001',
  }],
  ['CPU1 型号', 'CFG_CPU1_MODEL', 'C-01', 'P0', '主控 CPU 型号', {
    type: 'string', defaultValue: '', maxLength: 60, placeholder: '例如：STM32H743VIT6',
  }],
  ['CPU2 型号', 'CFG_CPU2_MODEL', 'C-01', 'P2', '协处理/第二颗 CPU 型号，无则填“无”', {
    type: 'string', defaultValue: '无', maxLength: 60, placeholder: '无 / 型号',
  }],

  ['芯片型号', 'CFG_CHIP_MODEL', 'C-02', 'P0', '板载主芯片/模组型号', {
    type: 'string', defaultValue: '', maxLength: 60, placeholder: '例如：GD32F470',
  }],
  ['外置 Flash', 'CFG_EXT_FLASH', 'C-02', 'P2', '外置 Flash 型号或容量，无则填“无”', {
    type: 'string', defaultValue: '无', maxLength: 60, placeholder: '无 / W25Q128JV / 16MB',
  }],
  ['操作系统类型', 'CFG_OS_TYPE', 'C-02', 'P1', '运行的操作系统/RTOS', {
    type: 'string', defaultValue: 'FreeRTOS', maxLength: 40, placeholder: 'FreeRTOS / Linux / 裸机',
  }],

  ['CAN 通道数', 'CFG_CAN_CHANNELS', 'C-03', 'P0', 'CAN 通道数量，0 表示不使用 CAN', {
    type: 'int', defaultValue: 1, min: 0, max: 4, step: 1, unit: '路',
    channelCount: true, channelLabel: 'CH', channelMax: 4,
  }],
  ['通道类型', 'CFG_CAN_CH_TYPE', 'C-03', 'P1', '每个通道的 CAN 类型', {
    type: 'string', defaultValue: 'CAN 2.0B', maxLength: 40, repeatOfCode: 'CFG_CAN_CHANNELS',
    placeholder: 'CAN 2.0A / CAN 2.0B / CAN FD',
  }],
  ['采样点', 'CFG_CAN_SAMPLE_POINT', 'C-03', 'P2', '每个通道的采样点百分比', {
    type: 'int', defaultValue: 88, min: 50, max: 95, step: 1, unit: '%',
    repeatOfCode: 'CFG_CAN_CHANNELS',
  }],
  ['波特率', 'CFG_CAN_BAUDRATE', 'C-03', 'P1', '每个通道的 CAN 波特率', {
    type: 'int', defaultValue: 500000, min: 1000, max: 1000000, step: 1000, unit: 'bps',
    repeatOfCode: 'CFG_CAN_CHANNELS',
  }],

  ['APN 通道数', 'CFG_APN_CHANNELS', 'C-04', 'P0', 'APN 通道数量，0 表示不使用蜂窝网络', {
    type: 'int', defaultValue: 1, min: 0, max: 8, step: 1, unit: '路',
    channelCount: true, channelLabel: 'APN', channelMax: 8,
  }],
  ['APN 名称', 'CFG_APN_NAME', 'C-04', 'P1', '每个 APN 通道的接入点名称', {
    type: 'string', defaultValue: '', maxLength: 32, repeatOfCode: 'CFG_APN_CHANNELS',
    placeholder: '例如：CMNET',
  }],
  ['异常恢复逻辑', 'CFG_RECOVERY_POLICY', 'C-04', 'P2', '网络/系统异常时的恢复策略', {
    type: 'string', defaultValue: '看门狗 + 自动重连', maxLength: 200,
    placeholder: '看门狗复位 / 自动重连 / 重启模组 / 上报平台',
  }],
];

const CODE_TO_ID = new Map();
const FEATURES = DEFS.map(([name, code, categoryId, priority, summary, extra], index) => {
  const id = `F-${String(index + 1).padStart(4, '0')}`;
  CODE_TO_ID.set(code, id);
  return {
    id,
    type: extra.type,
    name,
    code,
    categoryId,
    summary,
    description: summary,
    priority,
    status: 'active',
    defaultIncluded: false,
    defaultValue: extra.defaultValue,
    min: extra.min,
    max: extra.max,
    step: extra.step,
    unit: extra.unit,
    maxLength: extra.maxLength,
    placeholder: extra.placeholder,
    channelCount: Boolean(extra.channelCount),
    channelLabel: extra.channelLabel || '',
    channelMax: extra.channelMax,
    repeatOf: extra.repeatOfCode ? CODE_TO_ID.get(extra.repeatOfCode) : '',
    dependencies: [],
    conflicts: [],
    requires: [],
    tags: [],
    owner: '',
    note: '',
    createdAt: CREATED,
    updatedAt: CREATED,
  };
});

// 清理 bool 专属字段，保证数据干净
for (const feature of FEATURES) {
  if (!feature.channelCount) delete feature.channelCount;
  if (!feature.channelLabel) delete feature.channelLabel;
  if (feature.channelMax == null) delete feature.channelMax;
  if (!feature.repeatOf) delete feature.repeatOf;
  if (feature.type === 'bool') delete feature.defaultValue;
}

export function createSeedDb() {
  const snapshot = {
    categories: CATEGORIES.map((category) => ({ ...category })),
    features: FEATURES.map((feature) => ({ ...feature })),
  };
  return {
    schemaVersion: 1,
    settings: {
      orgName: 'azToolXxxx',
      adminPin: '',
      note: '初始配置库，可直接在功能库中继续增删。',
    },
    categories: CATEGORIES.map((category) => ({ ...category })),
    features: FEATURES.map((feature) => ({ ...feature })),
    libraryVersions: [
      {
        id: 'LV-001',
        version: '1.0',
        note: '初始版本：基本信息、芯片配置、CAN 通道、APN 通道与异常恢复。',
        createdAt: CREATED,
        createdBy: '研发',
        featureCount: FEATURES.length,
        snapshot,
      },
    ],
    products: [],
  };
}

export { CATEGORIES, FEATURES };

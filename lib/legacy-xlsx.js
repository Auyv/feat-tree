import { readXlsx } from './xlsx.js';
import { bad } from './http.js';
import { defaultValueOf, featureType, isChannelField, isParam } from './logic.js';

const AFFIRMATIVE = new Set(['√', '✓', '✔', 'Y', 'YES', '是', 'TRUE', '1', 'X', '■', '●']);

function parseCellText(value) {
  return value == null ? '' : String(value).replace(/\r/g, '').trim();
}

function isChecked(value) {
  if (value === true) return true;
  if (typeof value === 'number') return value === 1;
  return AFFIRMATIVE.has(parseCellText(value).toUpperCase());
}

export function buildTemplateWorkbook({ library, product, settings, defaultSelections }) {
  const generatedAt = new Date().toLocaleString('zh-CN', { hour12: false });
  const selections = product ? product.selections || {} : defaultSelections(library);
  const names = new Map(library.features.map((feature) => [feature.id, feature.name]));
  const boolCount = library.features.filter((feature) => featureType(feature) === 'bool').length;
  const paramCount = library.features.length - boolCount;
  const header = [
    '序号', '分类', '功能ID', '功能名称', '通道', '类型', '功能说明', '优先级',
    '前置条件', '是否选中', '参数值', '备注',
  ];
  const rows = [
    [{ v: `${product ? product.name : '全量功能'} · 产品功能配置表`, s: 'title' }],
    [{
      v: `功能库版本 ${library.version.version} · ${boolCount ? `${boolCount} 个功能开关 + ` : ''}${paramCount} 个配置项 · 生成时间 ${generatedAt} · 布尔项在“是否选中”填 √，其他填“参数值”`,
      s: 'subtitle',
    }],
    header.map((text) => ({ v: text, s: 'header' })),
  ];

  let index = 0;
  for (const category of library.categories) {
    const list = library.features.filter((feature) => feature.categoryId === category.id);
    for (const feature of list) {
      const type = featureType(feature);
      const selected = type === 'bool' && selections[feature.id]?.enabled === true;
      const requiresText = (feature.requires || []).map((id) => names.get(id) || id).join('、');
      const typeText = type === 'bool' ? '布尔' : type === 'int' ? '整数' : '文本';
      const baseNote = selections[feature.id]?.note || '';

      if (isChannelField(feature)) {
        const countFeature = library.features.find((item) => item.id === feature.repeatOf);
        const channelMax = Number(countFeature?.channelMax) || 0;
        const label = countFeature?.channelLabel || 'CH';
        const count = countFeature ? Number(selections[countFeature.id]?.value) || 0 : 0;
        const values = Array.isArray(selections[feature.id]?.values) ? selections[feature.id].values : [];
        for (let channel = 1; channel <= channelMax; channel += 1) {
          index += 1;
          const beyond = channel > count;
          const value = values[channel - 1] !== undefined ? values[channel - 1] : defaultValueOf(feature);
          rows.push([
            { v: index, s: beyond ? 'muted' : 'center' },
            { v: category.name, s: 'center' },
            { v: feature.id, s: 'mono' },
            { v: feature.name, s: beyond ? 'muted' : 'wrap' },
            { v: `${label}${channel}`, s: beyond ? 'muted' : 'center' },
            { v: typeText, s: 'center' },
            { v: feature.summary || feature.description || '', s: 'wrap' },
            { v: feature.priority, s: feature.priority.toLowerCase() },
            { v: requiresText, s: 'wrap' },
            { v: '—', s: 'muted' },
            { v: beyond ? '' : value, s: beyond ? 'muted' : 'note' },
            { v: beyond ? '（超出当前通道数，忽略）' : baseNote, s: 'wrap' },
          ]);
        }
        continue;
      }

      index += 1;
      const value = isParam(feature) ? selections[feature.id]?.value ?? defaultValueOf(feature) : '';
      rows.push([
        { v: index, s: 'center' },
        { v: category.name, s: 'center' },
        { v: feature.id, s: 'mono' },
        { v: feature.name, s: 'wrap' },
        { v: '', s: 'center' },
        { v: typeText, s: 'center' },
        { v: feature.summary || feature.description || '', s: 'wrap' },
        { v: feature.priority, s: feature.priority.toLowerCase() },
        { v: requiresText, s: 'wrap' },
        { v: type === 'bool' ? (selected ? '√' : '') : '—', s: type === 'bool' && selected ? 'selected' : type === 'bool' ? 'center' : 'muted' },
        { v: isParam(feature) ? value : '', s: isParam(feature) ? 'note' : 'wrap' },
        { v: baseNote, s: selected ? 'note' : 'wrap' },
      ]);
    }
  }

  const metaRows = [
    [{ v: '字段', s: 'header' }, { v: '值', s: 'header' }],
    ['format', 'feature-config-xlsx/v1'],
    ['generator', 'FeatTree'],
    ['generatedAt', new Date().toISOString()],
    ['productId', product?.id || ''],
    ['productName', product?.name || ''],
    ['productCode', product?.code || ''],
    ['customer', product?.customer || ''],
    ['baseVersionId', library.version.id || ''],
    ['baseVersion', library.version.version],
    ['featureCount', String(library.features.length)],
    ['boolCount', String(boolCount)],
    ['paramCount', String(paramCount)],
    ['orgName', settings?.orgName || ''],
  ].map((row) => row.map((cell) => (typeof cell === 'string' ? { v: cell, s: 'wrap' } : cell)));

  const instructions = [
    [{ v: '产品功能配置表 · 填写说明', s: 'title' }],
    [{ v: '一、填写步骤', s: 'category' }],
    ['1. “类型”为“布尔”的功能：需要启用的，在“是否选中”列填写 √（也支持 Y / 是 / 1）。'],
    ['2. “类型”为“整数”或“文本”的参数：直接修改“参数值”列，填写数字或文字；不需要额外打勾。'],
    ['3. 带“通道”列的项按通道重复：先填“通道数”，再填 CH1..CHn / APN1..APNn 对应的值；超出通道数的行标灰，导入时忽略。'],
    ['4. 参数只有在“前置条件”中的功能全部启用后才生效。前置未满足时参数值会保留，但不会进入最终配置。'],
    ['5. 若某功能依赖其他功能，启用它会自动带上依赖项；与已选功能互斥时导入会提示。'],
    ['6. 不要删除行、不要修改“功能ID”列，否则回传后可能无法导入。'],
    ['7. 客户有特殊要求时，填写在“备注”列；填写完成后把本文件原样回传研发。'],
    [{ v: '二、产品信息', s: 'category' }],
    ['产品名称：', product?.name || '（新建配置单时填写）'],
    ['产品型号：', product?.code || ''],
    ['客户名称：', product?.customer || ''],
    ['功能库版本：', library.version.version],
    ['功能开关：', `${boolCount} 项`],
    ['可配置参数：', `${paramCount} 项`],
    [{ v: '三、说明', s: 'category' }],
    ['“是否选中”和“参数值”已按默认配置预填，可直接在此基础上调整。'],
    ['本文件由FeatTree生成，导入时以“功能ID”为准，请勿手工改动该列。'],
  ].map((row) => row.map((cell) => (typeof cell === 'string' ? { v: cell, s: 'wrap' } : cell)));

  return {
    sheets: [
      { name: '填写说明', columns: [{ width: 18 }, { width: 90 }], merges: ['A1:B1'], rows: instructions },
      {
        name: '配置表',
        columns: [6, 14, 10, 30, 8, 8, 50, 8, 24, 9, 22, 30].map((width) => ({ width })),
        merges: ['A1:L1', 'A2:L2'],
        freeze: { row: 3, col: 0 },
        autoFilter: `A3:L${rows.length}`,
        rows,
      },
      { name: '元数据', columns: [{ width: 18 }, { width: 60 }], rows: metaRows },
    ],
  };
}

export function parseTemplateWorkbook(buffer) {
  const { sheets } = readXlsx(buffer);
  const sheet =
    sheets.find((item) => item.name === '配置表') ||
    sheets.find((item) => item.rows.some((row) => row.some((cell) => parseCellText(cell) === '功能ID')));
  if (!sheet) throw bad('未找到“配置表”工作表，请使用本系统导出的模板填写');

  const headerIndex = sheet.rows.findIndex((row) => row.some((cell) => parseCellText(cell) === '功能ID'));
  if (headerIndex < 0) throw bad('“配置表”中未找到表头（功能ID）');
  const header = sheet.rows[headerIndex].map((cell) => parseCellText(cell));
  const col = (name) => header.findIndex((text) => text === name);
  const idCol = col('功能ID');
  const selectCol = col('是否选中');
  const noteCol = col('备注');
  const codeCol = col('宏定义');
  const nameCol = col('功能名称');
  const valueCol = col('参数值');
  const channelCol = col('通道');
  if (selectCol < 0) throw bad('“配置表”中缺少“是否选中”列');

  const metaSheet = sheets.find((item) => item.name === '元数据');
  const meta = {};
  if (metaSheet) {
    for (const row of metaSheet.rows) {
      const key = parseCellText(row[0]);
      if (!key || key === '字段') continue;
      meta[key] = row[1] == null ? '' : String(row[1]).trim();
    }
  }

  const entries = [];
  for (let rowIndex = headerIndex + 1; rowIndex < sheet.rows.length; rowIndex += 1) {
    const row = sheet.rows[rowIndex];
    if (!row) continue;
    const id = parseCellText(row[idCol]);
    if (!id) continue;
    entries.push({
      id,
      name: nameCol >= 0 ? parseCellText(row[nameCol]) : '',
      code: codeCol >= 0 ? parseCellText(row[codeCol]) : '',
      selected: selectCol >= 0 ? isChecked(row[selectCol]) : false,
      value: valueCol >= 0 ? parseCellText(row[valueCol]) : '',
      channel: channelCol >= 0 ? parseCellText(row[channelCol]) : '',
      note: noteCol >= 0 ? parseCellText(row[noteCol]).slice(0, 500) : '',
    });
  }
  if (!entries.length) throw bad('“配置表”中没有可识别的功能行');
  return { meta, entries, rows: sheet.rows };
}

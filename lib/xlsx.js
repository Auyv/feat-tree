/**
 * 零依赖 Excel .xlsx 读写模块。
 *
 * 只使用 Node 内置模块（node:zlib）：
 *   - 写入：自行拼 ZIP（deflate 压缩 + CRC32）；
 *   - 读取：解析 ZIP 中央目录（stored / deflate），再按 OOXML 关系读取工作表。
 *
 * 对外接口（见 docs/spec.md 5.1）：
 *   writeXlsx(spec) -> Buffer
 *   readXlsx(buffer) -> { sheets: [{ name, rows }] }
 */
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const REL_TYPE = `${NS_REL}`;
const MAX_ROWS = 200000;

// ---------------------------------------------------------------------------
// 样式：每个名字对应一个 cellXf，字体/填充/边框自动去重。
// ---------------------------------------------------------------------------
const BASE_FONT = { name: 'Microsoft YaHei', size: 11, color: 'FF111827' };
const THIN_BORDER = { color: 'FFCBD5E1' };

const STYLE_SPECS = [
  {
    key: 'header',
    font: { bold: true, color: 'FFFFFFFF' },
    fill: 'FF1E3A8A',
    border: THIN_BORDER,
    align: { horizontal: 'center', vertical: 'center', wrapText: true },
  },
  { key: 'title', font: { bold: true, size: 14 }, align: { vertical: 'center' } },
  { key: 'subtitle', font: { size: 10, color: 'FF6B7280' } },
  { key: 'category', font: { bold: true, color: 'FF1E3A8A' }, fill: 'FFDBEAFE' },
  { key: 'center', align: { horizontal: 'center', vertical: 'center' } },
  { key: 'wrap', align: { vertical: 'top', wrapText: true } },
  { key: 'note', fill: 'FFFEF3C7' },
  { key: 'selected', fill: 'FFDCFCE7' },
  { key: 'muted', font: { color: 'FF9CA3AF' } },
  { key: 'mono', font: { name: 'Consolas' } },
  { key: 'p0', font: { bold: true, color: 'FF991B1B' }, fill: 'FFFEE2E2' },
  { key: 'p1', font: { bold: true, color: 'FF9A3412' }, fill: 'FFFFEDD5' },
  { key: 'p2', font: { bold: true, color: 'FF1E40AF' }, fill: 'FFDBEAFE' },
  { key: 'p3', font: { bold: true, color: 'FF4B5563' }, fill: 'FFF3F4F6' },
];

const DATE_NUMFMT_ID = 164;
const DATE_STYLE = STYLE_SPECS.length + 1;
const STYLE_INDEX = new Map(STYLE_SPECS.map((spec, i) => [spec.key, i + 1]));

let cachedStyleTable = null;

function getStyleTable() {
  if (cachedStyleTable) return cachedStyleTable;
  const fonts = [{ ...BASE_FONT }];
  const fills = [{ color: null }, { color: 'gray125' }];
  const borders = [null];
  const maps = {
    font: new Map([[fontKey(fonts[0]), 0]]),
    fill: new Map([['none', 0], ['gray125', 1]]),
    border: new Map([['none', 0]]),
  };
  const xfs = [{ numFmtId: 0, fontId: 0, fillId: 0, borderId: 0, align: null }];

  for (const spec of STYLE_SPECS) {
    const font = { ...BASE_FONT, ...(spec.font || {}) };
    const fontId = intern(fonts, maps.font, fontKey(font), font);
    const fillId = spec.fill ? intern(fills, maps.fill, spec.fill, { color: spec.fill }) : 0;
    const borderId = spec.border ? intern(borders, maps.border, 'thin', spec.border) : 0;
    xfs.push({ numFmtId: 0, fontId, fillId, borderId, align: spec.align || null });
  }
  // 日期单元格使用内部样式（不暴露给调用方，未知样式名仍然报错）
  xfs.push({ numFmtId: DATE_NUMFMT_ID, fontId: 0, fillId: 0, borderId: 0, align: null });
  cachedStyleTable = { fonts, fills, borders, xfs };
  return cachedStyleTable;
}

function fontKey(font) {
  return `${font.name}|${font.size}|${font.color}|${font.bold ? 1 : 0}`;
}

function intern(list, map, key, item) {
  if (map.has(key)) return map.get(key);
  const index = list.length;
  map.set(key, index);
  list.push(item);
  return index;
}

function resolveStyle(value) {
  if (value === undefined || value === null || value === '') return 0;
  if (typeof value !== 'string') throw new TypeError(`样式名必须是字符串：${String(value)}`);
  const index = STYLE_INDEX.get(value);
  if (index === undefined) throw new Error(`未知样式名：${value}`);
  return index;
}

function buildStylesXml() {
  const table = getStyleTable();
  const fontsXml = table.fonts
    .map((font) => {
      const parts = [];
      if (font.bold) parts.push('<b/>');
      parts.push(`<sz val="${font.size}"/>`, `<color rgb="${font.color}"/>`);
      parts.push(`<name val="${escapeXml(font.name)}"/>`, '<charset val="134"/>', '<family val="2"/>');
      return `<font>${parts.join('')}</font>`;
    })
    .join('');

  const fillsXml = table.fills
    .map((fill, index) => {
      if (index === 0) return '<fill><patternFill patternType="none"/></fill>';
      if (index === 1) return '<fill><patternFill patternType="gray125"/></fill>';
      return `<fill><patternFill patternType="solid"><fgColor rgb="${fill.color}"/><bgColor indexed="64"/></patternFill></fill>`;
    })
    .join('');

  const bordersXml = table.borders
    .map((border) => {
      if (!border) return '<border><left/><right/><top/><bottom/><diagonal/></border>';
      const side = (tag) => `<${tag} style="thin"><color rgb="${border.color}"/></${tag}>`;
      return `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`;
    })
    .join('');

  const xfsXml = table.xfs
    .map((xf) => {
      const attrs = [
        `numFmtId="${xf.numFmtId}"`,
        `fontId="${xf.fontId}"`,
        `fillId="${xf.fillId}"`,
        `borderId="${xf.borderId}"`,
        'xfId="0"',
      ];
      if (xf.numFmtId) attrs.push('applyNumberFormat="1"');
      if (xf.fontId) attrs.push('applyFont="1"');
      if (xf.fillId) attrs.push('applyFill="1"');
      if (xf.borderId) attrs.push('applyBorder="1"');
      if (xf.align) attrs.push('applyAlignment="1"');
      const align = xf.align ? `<alignment ${alignmentAttrs(xf.align)}/>` : '';
      return align ? `<xf ${attrs.join(' ')}>${align}</xf>` : `<xf ${attrs.join(' ')}/>`;
    })
    .join('');

  return (
    `${XML_HEAD}<styleSheet xmlns="${NS_MAIN}">` +
    `<numFmts count="1"><numFmt numFmtId="${DATE_NUMFMT_ID}" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts>` +
    `<fonts count="${table.fonts.length}">${fontsXml}</fonts>` +
    `<fills count="${table.fills.length}">${fillsXml}</fills>` +
    `<borders count="${table.borders.length}">${bordersXml}</borders>` +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${table.xfs.length}">${xfsXml}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '<dxfs count="0"/>' +
    '<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>' +
    '</styleSheet>'
  );
}

function alignmentAttrs(align) {
  const attrs = [];
  if (align.horizontal) attrs.push(`horizontal="${align.horizontal}"`);
  if (align.vertical) attrs.push(`vertical="${align.vertical}"`);
  if (align.wrapText) attrs.push('wrapText="1"');
  return attrs.join(' ');
}

// ---------------------------------------------------------------------------
// XML / 单元格引用工具
// ---------------------------------------------------------------------------
function escapeXml(value) {
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeXml(value) {
  return String(value).replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (all, entity) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X'
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
      if (Number.isInteger(code) && code >= 0 && code <= 0x10ffff) return String.fromCodePoint(code);
    }
    return all;
  });
}

function parseAttrs(text) {
  const attrs = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(text))) attrs[match[1]] = decodeXml(match[2] ?? match[3] ?? '');
  return attrs;
}

function colName(index) {
  let n = Number(index);
  let name = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    name = String.fromCharCode(65 + rest) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function colIndex(letters) {
  let index = 0;
  for (const char of letters.toUpperCase()) index = index * 26 + (char.charCodeAt(0) - 64);
  return index;
}

function parseCellRef(ref) {
  const match = /^\$?([A-Za-z]{1,3})\$?([0-9]+)$/.exec(String(ref).trim());
  if (!match) return null;
  return { col: colIndex(match[1]), row: Number(match[2]) };
}

function formatNumber(value) {
  return Object.is(value, -0) ? '0' : String(value);
}

// ---------------------------------------------------------------------------
// ZIP 写入（deflate + CRC32）
// ---------------------------------------------------------------------------
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  const time = ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | (Math.floor(date.getSeconds() / 2) & 31);
  const day = ((year - 1980) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31);
  return { time, date: day };
}

function buildZip(files) {
  if (files.length > 0xffff) throw new Error('文件条目过多，超出 ZIP 限制');
  const stamp = dosDateTime();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const [name, content] of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const compressed = deflateRawSync(raw, { level: 9 });
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(stamp.time, 12);
    central.writeUInt16LE(stamp.date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    localParts.push(local, nameBuf, compressed);
    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }

  if (offset > 0xffffffff) throw new Error('生成的文件超过 4GB，不支持 ZIP64');
  const centralDir = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDir.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDir, end]);
}

// ---------------------------------------------------------------------------
// ZIP 读取
// ---------------------------------------------------------------------------
function unzip(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    if (buffer instanceof Uint8Array) buffer = Buffer.from(buffer);
    else if (buffer instanceof ArrayBuffer) buffer = Buffer.from(buffer);
    else throw new TypeError('readXlsx 需要 Buffer 或 Uint8Array');
  }
  if (buffer.length < 22) throw new Error('不是有效的 xlsx：文件过小，缺少 ZIP 目录结尾');

  let eocd = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('不是有效的 xlsx：未找到 ZIP 目录结尾（EOCD）');

  const total = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (total === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new Error('不支持 ZIP64 格式的 xlsx 文件');
  }
  if (centralOffset + centralSize > buffer.length || centralOffset > eocd) {
    throw new Error('不是有效的 xlsx：ZIP 中央目录损坏');
  }

  const entries = new Map();
  let pointer = centralOffset;
  for (let i = 0; i < total; i += 1) {
    if (pointer + 46 > buffer.length || buffer.readUInt32LE(pointer) !== 0x02014b50) {
      throw new Error('不是有效的 xlsx：ZIP 中央目录损坏');
    }
    const flags = buffer.readUInt16LE(pointer + 8);
    const method = buffer.readUInt16LE(pointer + 10);
    const crc = buffer.readUInt32LE(pointer + 16);
    const compressedSize = buffer.readUInt32LE(pointer + 20);
    const rawSize = buffer.readUInt32LE(pointer + 24);
    const nameLength = buffer.readUInt16LE(pointer + 28);
    const extraLength = buffer.readUInt16LE(pointer + 30);
    const commentLength = buffer.readUInt16LE(pointer + 32);
    const localOffset = buffer.readUInt32LE(pointer + 42);
    const name = buffer.toString('utf8', pointer + 46, pointer + 46 + nameLength);

    if (compressedSize === 0xffffffff || rawSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error('不支持 ZIP64 格式的 xlsx 文件');
    }
    if (flags & 0x0001) throw new Error(`不支持加密的 ZIP 条目：${name}`);
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`ZIP 条目损坏：${name}`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    if (compressed.length !== compressedSize) throw new Error(`ZIP 条目数据不完整：${name}`);

    let content;
    if (method === 0) {
      content = Buffer.from(compressed);
    } else if (method === 8) {
      try {
        content = inflateRawSync(compressed);
      } catch {
        throw new Error(`ZIP 条目解压失败：${name}`);
      }
      if (content.length !== rawSize) throw new Error(`ZIP 条目长度不符：${name}`);
    } else {
      throw new Error(`不支持的 ZIP 压缩方法：${method}（${name}）`);
    }
    if (crc32(content) !== crc) throw new Error(`ZIP 条目校验失败：${name}`);
    entries.set(name, content);
    pointer += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

// ---------------------------------------------------------------------------
// 写入 .xlsx
// ---------------------------------------------------------------------------
export function writeXlsx(spec) {
  if (!spec || !Array.isArray(spec.sheets) || spec.sheets.length === 0) {
    throw new TypeError('writeXlsx 需要至少一个工作表（spec.sheets）');
  }
  const shared = { list: [], map: new Map(), count: 0 };
  const sheetNames = [];
  const sheetFiles = [];
  const seenNames = new Set();

  spec.sheets.forEach((sheet, index) => {
    const name = validateSheetName(sheet?.name, index, seenNames);
    sheetNames.push(name);
    sheetFiles.push([`xl/worksheets/sheet${index + 1}.xml`, buildSheetXml(sheet, shared)]);
  });

  const files = [
    ['[Content_Types].xml', buildContentTypesXml(sheetNames.length)],
    ['_rels/.rels', buildRootRelsXml()],
    ['xl/workbook.xml', buildWorkbookXml(sheetNames)],
    ['xl/_rels/workbook.xml.rels', buildWorkbookRelsXml(sheetNames.length)],
    ['xl/styles.xml', buildStylesXml()],
    ['xl/sharedStrings.xml', buildSharedStringsXml(shared)],
    ...sheetFiles,
  ];
  return buildZip(files);
}

function validateSheetName(name, index, seen) {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new TypeError(`工作表 ${index + 1} 缺少名称`);
  }
  if (name.length > 31) throw new Error(`工作表名过长（最多 31 字符）：${name}`);
  if (/[[\]:*?/\\]/.test(name)) throw new Error(`工作表名包含 Excel 不允许的字符：${name}`);
  const key = name.toLowerCase();
  if (seen.has(key)) throw new Error(`工作表名重复：${name}`);
  seen.add(key);
  return name;
}

function buildSheetXml(sheet, shared) {
  const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
  const columns = Array.isArray(sheet.columns) ? sheet.columns : [];
  const merges = Array.isArray(sheet.merges) ? sheet.merges : [];
  const freeze = sheet.freeze && typeof sheet.freeze === 'object' ? sheet.freeze : null;
  const autoFilter = sheet.autoFilter ? String(sheet.autoFilter) : '';
  const maxCols = rows.reduce((max, row) => Math.max(max, Array.isArray(row) ? row.length : 0), 0);
  const dimension = rows.length > 0 && maxCols > 0 ? `A1:${colName(maxCols)}${rows.length}` : 'A1';

  const parts = [XML_HEAD, `<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">`];
  parts.push(`<dimension ref="${dimension}"/>`);
  parts.push(buildSheetViews(freeze));
  parts.push('<sheetFormatPr defaultRowHeight="15"/>');

  const colXml = columns
    .map((column, index) => {
      const width = typeof column === 'number' ? column : Number(column?.width);
      if (!Number.isFinite(width) || width <= 0) return '';
      return `<col min="${index + 1}" max="${index + 1}" width="${formatNumber(width)}" customWidth="1"/>`;
    })
    .filter(Boolean);
  if (colXml.length) parts.push(`<cols>${colXml.join('')}</cols>`);

  parts.push('<sheetData>');
  rows.forEach((row, rowIndex) => {
    const cells = [];
    if (Array.isArray(row)) {
      row.forEach((value, colIndexValue) => {
        const cell = normalizeCell(value);
        if (!cell) return;
        cells.push(buildCellXml(`${colName(colIndexValue + 1)}${rowIndex + 1}`, cell, shared));
      });
    }
    const rowNumber = rowIndex + 1;
    parts.push(cells.length ? `<row r="${rowNumber}">${cells.join('')}</row>` : `<row r="${rowNumber}"/>`);
  });
  parts.push('</sheetData>');

  if (autoFilter) parts.push(`<autoFilter ref="${escapeXml(autoFilter)}"/>`);
  if (merges.length) {
    const mergeXml = merges.map((ref) => `<mergeCell ref="${escapeXml(ref)}"/>`).join('');
    parts.push(`<mergeCells count="${merges.length}">${mergeXml}</mergeCells>`);
  }
  parts.push('</worksheet>');
  return parts.join('');
}

function buildSheetViews(freeze) {
  if (!freeze) return '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const row = Math.max(0, Math.floor(Number(freeze.row) || 0));
  const col = Math.max(0, Math.floor(Number(freeze.col) || 0));
  if (row === 0 && col === 0) return '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const topLeft = `${colName(col + 1)}${row + 1}`;
  const activePane = col && row ? 'bottomRight' : col ? 'topRight' : 'bottomLeft';
  return (
    `<sheetViews><sheetView workbookViewId="0">` +
    `<pane xSplit="${col}" ySplit="${row}" topLeftCell="${topLeft}" activePane="${activePane}" state="frozen"/>` +
    `<selection pane="${activePane}" activeCell="${topLeft}" sqref="${topLeft}"/>` +
    `</sheetView></sheetViews>`
  );
}

function normalizeCell(input) {
  let value = input;
  let style = 0;
  if (input && typeof input === 'object' && !(input instanceof Date)) {
    style = resolveStyle(input.s);
    value = input.v;
  }
  if (value === null || value === undefined) return style ? { kind: 'empty', style } : null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new TypeError('不能写入无效的日期值');
    // Excel 日期序列没有时区：按本地日历时间写入，读取时也按同一套时间展示
    const local = Date.UTC(
      value.getFullYear(),
      value.getMonth(),
      value.getDate(),
      value.getHours(),
      value.getMinutes(),
      value.getSeconds(),
      value.getMilliseconds(),
    );
    const serial = (local - Date.UTC(1899, 11, 30)) / 86400000;
    return { kind: 'number', number: serial, style: DATE_STYLE };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`不能写入非有限数字：${value}`);
    return { kind: 'number', number: value, style };
  }
  if (typeof value === 'boolean') return { kind: 'string', text: value ? 'TRUE' : 'FALSE', style };
  if (typeof value === 'bigint') return { kind: 'number', number: Number(value), style };
  const text = typeof value === 'string' ? value : String(value);
  if (text.length > 32767) throw new Error('单元格文本超过 Excel 上限 32767 字符');
  return { kind: 'string', text, style };
}

function buildCellXml(ref, cell, shared) {
  const styleAttr = cell.style ? ` s="${cell.style}"` : '';
  if (cell.kind === 'empty') return `<c r="${ref}"${styleAttr}/>`;
  if (cell.kind === 'number') {
    return `<c r="${ref}"${styleAttr}><v>${formatNumber(cell.number)}</v></c>`;
  }
  const index = sharedIndex(shared, cell.text);
  return `<c r="${ref}"${styleAttr} t="s"><v>${index}</v></c>`;
}

function sharedIndex(shared, text) {
  let index = shared.map.get(text);
  if (index === undefined) {
    index = shared.list.length;
    shared.map.set(text, index);
    shared.list.push(text);
  }
  shared.count += 1;
  return index;
}

function buildSharedStringsXml(shared) {
  if (shared.list.length === 0) {
    return `${XML_HEAD}<sst xmlns="${NS_MAIN}" count="0" uniqueCount="0"/>`;
  }
  const items = shared.list
    .map((text) => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`)
    .join('');
  return (
    `${XML_HEAD}<sst xmlns="${NS_MAIN}" count="${shared.count}" uniqueCount="${shared.list.length}">` +
    `${items}</sst>`
  );
}

function buildWorkbookXml(sheetNames) {
  const sheets = sheetNames
    .map((name, index) => `<sheet name="${escapeXml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join('');
  return (
    `${XML_HEAD}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    `<bookViews><workbookView/></bookViews><sheets>${sheets}</sheets></workbook>`
  );
}

function buildRootRelsXml() {
  return (
    `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}">` +
    `<Relationship Id="rId1" Type="${REL_TYPE}/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`
  );
}

function buildWorkbookRelsXml(sheetCount) {
  const sheetRels = Array.from(
    { length: sheetCount },
    (_, i) =>
      `<Relationship Id="rId${i + 1}" Type="${REL_TYPE}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
  ).join('');
  return (
    `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}">` +
    sheetRels +
    `<Relationship Id="rId${sheetCount + 1}" Type="${REL_TYPE}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId${sheetCount + 2}" Type="${REL_TYPE}/sharedStrings" Target="sharedStrings.xml"/>` +
    `</Relationships>`
  );
}

function buildContentTypesXml(sheetCount) {
  const sheetOverrides = Array.from(
    { length: sheetCount },
    (_, i) =>
      `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join('');
  return (
    `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheetOverrides +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
    '</Types>'
  );
}

// ---------------------------------------------------------------------------
// 读取 .xlsx
// ---------------------------------------------------------------------------
export function readXlsx(buffer) {
  const entries = unzip(buffer);
  const workbookXml = readTextEntry(entries, 'xl/workbook.xml');
  if (workbookXml === null) throw new Error('不是有效的 xlsx：缺少 xl/workbook.xml');

  const rels = parseRelationships(readTextEntry(entries, 'xl/_rels/workbook.xml.rels') || '');
  const sheetList = parseSheetList(workbookXml);
  if (sheetList.length === 0) throw new Error('不是有效的 xlsx：工作簿中没有工作表');

  const sharedStrings = parseSharedStrings(readTextEntry(entries, 'xl/sharedStrings.xml') || '');
  const styles = parseStyles(readTextEntry(entries, 'xl/styles.xml') || '');

  const sheets = sheetList.map((sheet, index) => {
    const target = rels.get(sheet.rid) || `xl/worksheets/sheet${index + 1}.xml`;
    const sheetXml = readTextEntry(entries, target);
    if (sheetXml === null) throw new Error(`不是有效的 xlsx：缺少工作表文件 ${target}`);
    return { name: sheet.name, rows: parseWorksheet(sheetXml, sharedStrings, styles) };
  });

  return { sheets };
}

function readTextEntry(entries, name) {
  const data = entries.get(name);
  if (!data) return null;
  return data.toString('utf8').replace(/^\uFEFF/, '');
}

function parseRelationships(xml) {
  const map = new Map();
  const re = /<Relationship\b([^>]*?)\/?>/g;
  let match;
  while ((match = re.exec(xml))) {
    const attrs = parseAttrs(match[1]);
    if (!attrs.Id || !attrs.Type || !attrs.Target) continue;
    if (!attrs.Type.endsWith('/worksheet')) continue;
    map.set(attrs.Id, resolveRelationshipTarget(attrs.Target));
  }
  return map;
}

function resolveRelationshipTarget(target) {
  let value = target.replace(/\\/g, '/');
  try {
    value = decodeURIComponent(value);
  } catch {
    /* 保持原始值 */
  }
  const segments = value.startsWith('/')
    ? value.slice(1)
    : value.startsWith('xl/')
      ? value
      : `xl/${value}`;
  const output = [];
  for (const segment of segments.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') output.pop();
    else output.push(segment);
  }
  return output.join('/');
}

function parseSheetList(xml) {
  const sheets = [];
  const re = /<sheet\b([^>]*?)\/?>/g;
  let match;
  while ((match = re.exec(xml))) {
    const attrs = parseAttrs(match[1]);
    const rid = attrs['r:id'] || attrs['relationships:id'] || attrs.id || '';
    const name = attrs.name || `工作表${sheets.length + 1}`;
    sheets.push({ name, rid });
  }
  return sheets;
}

function extractText(xml) {
  const cleaned = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let text = '';
  const re = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let match;
  while ((match = re.exec(cleaned))) text += decodeXml(match[1]);
  return text;
}

function parseSharedStrings(xml) {
  const strings = [];
  const re = /<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g;
  let match;
  while ((match = re.exec(xml))) strings.push(match[1] === undefined ? '' : extractText(match[1]));
  return strings;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

function parseStyles(xml) {
  if (!xml) return { isDate: () => false };
  const customFormats = new Map();
  const numFmtsBlock = /<numFmts\b[^>]*>([\s\S]*?)<\/numFmts>/.exec(xml);
  if (numFmtsBlock) {
    for (const match of numFmtsBlock[1].matchAll(/<numFmt\b([^>]*?)\/?>/g)) {
      const attrs = parseAttrs(match[1]);
      const id = Number(attrs.numFmtId);
      if (Number.isInteger(id)) customFormats.set(id, attrs.formatCode || '');
    }
  }

  const dateFlags = [];
  const cellXfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
  if (cellXfsBlock) {
    for (const match of cellXfsBlock[1].matchAll(/<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g)) {
      const attrs = parseAttrs(match[1]);
      const numFmtId = Number(attrs.numFmtId || 0);
      const custom = customFormats.get(numFmtId);
      dateFlags.push(
        custom !== undefined ? isDateFormatCode(custom) : BUILTIN_DATE_FORMATS.has(numFmtId),
      );
    }
  }
  return { isDate: (index) => Boolean(dateFlags[index]) };
}

function isDateFormatCode(code) {
  if (!code) return false;
  const cleaned = code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/_.?/g, '')
    .replace(/\*./g, '');
  return /[ymdhs]/i.test(cleaned.replace(/General/gi, ''));
}

function parseWorksheet(xml, sharedStrings, styles) {
  const rows = new Map();
  let lastRow = 0;
  let maxRow = 0;
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rowMatch;

  while ((rowMatch = rowRe.exec(xml))) {
    const rowAttrs = parseAttrs(rowMatch[1]);
    const rowNumber = rowAttrs.r ? Number(rowAttrs.r) : lastRow + 1;
    if (!Number.isInteger(rowNumber) || rowNumber < 1) throw new Error('工作表行号无效');
    if (rowNumber > MAX_ROWS) throw new Error(`工作表行号超出支持范围：${rowNumber}`);
    lastRow = rowNumber;
    maxRow = Math.max(maxRow, rowNumber);

    const cells = new Map();
    let lastCol = 0;
    const body = rowMatch[2] || '';
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch;
    while ((cellMatch = cellRe.exec(body))) {
      const attrs = parseAttrs(cellMatch[1]);
      let col;
      if (attrs.r) {
        const ref = parseCellRef(attrs.r);
        if (!ref) throw new Error(`单元格引用无效：${attrs.r}`);
        col = ref.col;
      } else {
        col = lastCol + 1;
      }
      lastCol = col;
      const value = readCellValue(attrs, cellMatch[2] || '', sharedStrings, styles);
      if (value !== null) cells.set(col, value);
    }

    if (cells.size > 0) {
      const maxCol = Math.max(...cells.keys());
      const values = new Array(maxCol).fill(null);
      for (const [col, value] of cells) values[col - 1] = value;
      rows.set(rowNumber, values);
    } else if (!rows.has(rowNumber)) {
      rows.set(rowNumber, []);
    }
  }

  const result = [];
  for (let row = 1; row <= maxRow; row += 1) result.push(rows.get(row) || []);
  return result;
}

function readCellValue(attrs, inner, sharedStrings, styles) {
  const type = attrs.t || 'n';
  const valueMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
  const rawValue = valueMatch ? decodeXml(valueMatch[1]) : null;

  if (type === 'inlineStr') {
    const inline = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner);
    if (!inline) return rawValue;
    return extractText(inline[1]);
  }
  if (type === 's') {
    if (rawValue === null || rawValue === '') return null;
    const index = Number(rawValue);
    return Number.isInteger(index) && index >= 0 && index < sharedStrings.length
      ? sharedStrings[index]
      : '';
  }
  // 公式单元格：<f> 只是公式文本，缓存值在 <v> 中；没有缓存值则视为空
  if (rawValue === null || rawValue === '') return null;
  if (type === 'str') return rawValue;
  if (type === 'b') return rawValue === '1' || rawValue.toLowerCase() === 'true';
  if (type === 'e') return rawValue;
  if (type === 'd') return rawValue;

  const number = Number(rawValue);
  if (!Number.isFinite(number)) return rawValue;
  const styleIndex = attrs.s === undefined ? 0 : Number(attrs.s);
  return styles.isDate(styleIndex) ? formatExcelDate(number) : number;
}

function formatExcelDate(serial) {
  if (!Number.isFinite(serial)) return String(serial);
  const milliseconds = Math.round((serial - 25569) * 86400000);
  const date = new Date(milliseconds);
  if (Number.isNaN(date.getTime())) return String(serial);
  const pad = (value) => String(value).padStart(2, '0');
  const text = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  if (Math.abs(serial - Math.round(serial)) < 1e-9) return text;
  return `${text} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

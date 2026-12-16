import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { writeXlsx, readXlsx } from '../lib/xlsx.js';

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

// ---------------------------------------------------------------------------
// 测试辅助：极简 ZIP 写入 / 读取（用于手工拼装最小 xlsx）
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

function makeZip(files, { deflate = false } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const data = deflate ? deflateRawSync(raw) : raw;
    const method = deflate ? 8 : 0;
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDir, eocd]);
}

function readEntries(buffer) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, '测试 ZIP 应包含 EOCD');
  const total = buffer.readUInt16LE(eocd + 10);
  let pointer = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < total; i += 1) {
    assert.equal(buffer.readUInt32LE(pointer), 0x02014b50);
    const method = buffer.readUInt16LE(pointer + 10);
    const compressedSize = buffer.readUInt32LE(pointer + 20);
    const nameLength = buffer.readUInt16LE(pointer + 28);
    const extraLength = buffer.readUInt16LE(pointer + 30);
    const commentLength = buffer.readUInt16LE(pointer + 32);
    const localOffset = buffer.readUInt32LE(pointer + 42);
    const name = buffer.toString('utf8', pointer + 46, pointer + 46 + nameLength);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(start, start + compressedSize);
    entries.set(name, {
      method,
      data: method === 8 ? inflateRawSync(compressed) : Buffer.from(compressed),
    });
    pointer += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function entryText(buffer, name) {
  const entry = readEntries(buffer).get(name);
  assert.ok(entry, `ZIP 中应存在 ${name}`);
  return entry.data.toString('utf8');
}

function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

function worksheetXml(body) {
  return `${HEAD}<worksheet xmlns="${NS}"><sheetData>${body}</sheetData></worksheet>`;
}

function inlineSheet(value) {
  return worksheetXml(
    `<row r="1"><c r="A1" t="inlineStr"><is><t>${escapeAttr(value)}</t></is></c></row>`,
  );
}

/** 手工拼一个最小 xlsx：sheet 顺序、文件名、关系目标均可自定义。 */
function buildXlsx({ sheets, stylesXml = null, sharedStringsXml = null, deflate = false }) {
  const files = [];
  const sheetTags = [];
  const rels = [];
  const overrides = [];
  sheets.forEach((sheet, index) => {
    const file = sheet.file || `sheet${index + 1}.xml`;
    const target = sheet.target || `worksheets/${file}`;
    const rid = `rId${index + 1}`;
    sheetTags.push(`<sheet name="${escapeAttr(sheet.name)}" sheetId="${index + 1}" r:id="${rid}"/>`);
    rels.push(`<Relationship Id="${rid}" Type="${REL}/worksheet" Target="${escapeAttr(target)}"/>`);
    overrides.push(
      `<Override PartName="/xl/worksheets/${file}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );
    files.push([`xl/worksheets/${file}`, sheet.xml]);
  });
  if (stylesXml) rels.push(`<Relationship Id="rIdS" Type="${REL}/styles" Target="styles.xml"/>`);
  if (sharedStringsXml) {
    rels.push(`<Relationship Id="rIdT" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/>`);
  }

  files.unshift(
    [
      '[Content_Types].xml',
      `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        overrides.join('') +
        '</Types>',
    ],
    [
      '_rels/.rels',
      `${HEAD}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      'xl/workbook.xml',
      `${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${sheetTags.join('')}</sheets></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `${HEAD}<Relationships xmlns="${PKG_REL}">${rels.join('')}</Relationships>`,
    ],
  );
  if (stylesXml) files.push(['xl/styles.xml', stylesXml]);
  if (sharedStringsXml) files.push(['xl/sharedStrings.xml', sharedStringsXml]);
  return makeZip(files, { deflate });
}

const DATE_STYLES_XML =
  `${HEAD}<styleSheet xmlns="${NS}">` +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts>' +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>' +
  '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------
test('写读往返：中文、数字、null、多行文本、合并/冻结/列宽/autoFilter', () => {
  const buffer = writeXlsx({
    sheets: [
      {
        name: '配置表',
        columns: [{ width: 8 }, { width: 20 }, { width: 30 }],
        rows: [
          [{ v: '智能网关 X1 配置表', s: 'title' }],
          [{ v: '功能ID', s: 'header' }, { v: '名称', s: 'header' }, { v: '说明', s: 'header' }],
          ['F-0001', 'OTA 差分升级', { v: '第一行\n第二行', s: 'wrap' }],
          ['F-0002', null, { v: 42, s: 'center' }],
          [{ v: '备注', s: 'note' }, { v: '已选', s: 'selected' }, { v: 'P0', s: 'p0' }],
        ],
        merges: ['A1:C1'],
        freeze: { row: 2, col: 1 },
        autoFilter: 'A2:C2',
      },
    ],
  });

  const { sheets } = readXlsx(buffer);
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].name, '配置表');
  const rows = sheets[0].rows;
  assert.equal(rows.length, 5);
  assert.equal(rows[0][0], '智能网关 X1 配置表');
  assert.equal(rows[2][2], '第一行\n第二行');
  assert.equal(rows[3][0], 'F-0002');
  assert.equal(rows[3][1], null);
  assert.equal(rows[3][2], 42);
  assert.equal(rows[4][2], 'P0');

  const sheetXml = entryText(buffer, 'xl/worksheets/sheet1.xml');
  assert.match(sheetXml, /<pane xSplit="1" ySplit="2" topLeftCell="B3"/);
  assert.match(sheetXml, /<mergeCell ref="A1:C1"\/>/);
  assert.match(sheetXml, /<autoFilter ref="A2:C2"\/>/);
  assert.match(sheetXml, /<col min="1" max="1" width="8" customWidth="1"\/>/);
  assert.match(sheetXml, /<dimension ref="A1:C5"\/>/);
});

test('XML 特殊字符正确转义并还原', () => {
  const text = 'A&B <标签> "双引号" \'单引号\'';
  const sheetName = '转义 & < > " \'';
  const buffer = writeXlsx({ sheets: [{ name: sheetName, rows: [[text]] }] });
  const { sheets } = readXlsx(buffer);
  assert.equal(sheets[0].name, sheetName);
  assert.equal(sheets[0].rows[0][0], text);
});

test('500 行数据往返', () => {
  const rows = [];
  for (let i = 1; i <= 500; i += 1) {
    rows.push([`F-${String(i).padStart(4, '0')}`, `功能 ${i}`, i, i % 7]);
  }
  const buffer = writeXlsx({ sheets: [{ name: '大量数据', rows }] });
  const out = readXlsx(buffer).sheets[0];
  assert.equal(out.name, '大量数据');
  assert.equal(out.rows.length, 500);
  assert.deepEqual(out.rows[0], ['F-0001', '功能 1', 1, 1]);
  assert.deepEqual(out.rows[499], ['F-0500', '功能 500', 500, 3]);
  const sheetXml = entryText(buffer, 'xl/worksheets/sheet1.xml');
  assert.match(sheetXml, /<dimension ref="A1:D500"\/>/);
});

test('任意列引用：超过 26 列时生成 AA/AB/…/BA', () => {
  const row = Array.from({ length: 53 }, (_, i) => i + 1);
  row[26] = 'AA';
  row[51] = 'AZ';
  row[52] = 'BA';
  const buffer = writeXlsx({ sheets: [{ name: '宽表', rows: [row] }] });
  assert.match(entryText(buffer, 'xl/worksheets/sheet1.xml'), /<c r="BA1"/);
  const values = readXlsx(buffer).sheets[0].rows[0];
  assert.equal(values.length, 53);
  assert.equal(values[0], 1);
  assert.equal(values[26], 'AA');
  assert.equal(values[51], 'AZ');
  assert.equal(values[52], 'BA');
});

test('读取 deflate 压缩条目', () => {
  const buffer = buildXlsx({
    sheets: [{ name: '压缩', xml: inlineSheet('deflate 正常') }],
    deflate: true,
  });
  assert.equal(readEntries(buffer).get('xl/worksheets/sheet1.xml').method, 8);
  assert.equal(readXlsx(buffer).sheets[0].rows[0][0], 'deflate 正常');
});

test('读取 sharedStrings（含中文、多行、富文本拼接）', () => {
  const sharedStringsXml =
    `${HEAD}<sst xmlns="${NS}" count="4" uniqueCount="4">` +
    '<si><t>中文</t></si>' +
    '<si><t xml:space="preserve">多行\n文本</t></si>' +
    '<si><r><t>富</t></r><r><t>文本</t></r></si>' +
    '<si/>' +
    '</sst>';
  const sheetXml = worksheetXml(
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c>' +
      '<c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>',
  );
  const buffer = buildXlsx({
    sheets: [{ name: '共享字符串', xml: sheetXml }],
    sharedStringsXml,
  });
  assert.deepEqual(readXlsx(buffer).sheets[0].rows[0], ['中文', '多行\n文本', '富文本', '']);
});

test('读取 inlineStr（含换行与空字符串）', () => {
  const sheetXml = worksheetXml(
    '<row r="1">' +
      '<c r="A1" t="inlineStr"><is><t>内联</t></is></c>' +
      '<c r="B1" t="inlineStr"><is><t xml:space="preserve">第一行\n第二行</t></is></c>' +
      '<c r="C1" t="inlineStr"><is><t></t></is></c>' +
      '</row>',
  );
  const buffer = buildXlsx({ sheets: [{ name: '内联', xml: sheetXml }] });
  assert.deepEqual(readXlsx(buffer).sheets[0].rows[0], ['内联', '第一行\n第二行', '']);
});

test('公式单元格读取缓存值（数值/布尔/字符串/错误）', () => {
  const sheetXml = worksheetXml(
    '<row r="1">' +
      '<c r="A1"><f>SUM(B1:B2)</f><v>42</v></c>' +
      '<c r="B1" t="b"><v>1</v></c>' +
      '<c r="C1" t="b"><v>0</v></c>' +
      '<c r="D1" t="str"><f>&quot;完成&quot;</f><v>完成</v></c>' +
      '<c r="E1" t="e"><v>#DIV/0!</v></c>' +
      '</row>',
  );
  const buffer = buildXlsx({ sheets: [{ name: '公式', xml: sheetXml }] });
  assert.deepEqual(readXlsx(buffer).sheets[0].rows[0], [42, true, false, '完成', '#DIV/0!']);
});

test('空单元格按列号补齐 null', () => {
  const sheetXml = worksheetXml(
    '<row r="1"><c r="A1"><v>1</v></c><c r="C1"><v>3</v></c></row>' +
      '<row r="2"><c r="B2" t="inlineStr"><is><t>x</t></is></c></row>',
  );
  const buffer = buildXlsx({ sheets: [{ name: '补齐', xml: sheetXml }] });
  assert.deepEqual(readXlsx(buffer).sheets[0].rows, [
    [1, null, 3],
    [null, 'x'],
  ]);
});

test('日期单元格格式化为 YYYY-MM-DD / YYYY-MM-DD HH:mm:ss', () => {
  const sheetXml = worksheetXml(
    '<row r="1">' +
      '<c r="A1" s="1"><v>45292</v></c>' +
      '<c r="B1" s="2"><v>45292.5</v></c>' +
      '<c r="C1" s="1"><v>45300</v></c>' +
      '</row>',
  );
  const buffer = buildXlsx({
    sheets: [{ name: '日期', xml: sheetXml }],
    stylesXml: DATE_STYLES_XML,
  });
  assert.deepEqual(readXlsx(buffer).sheets[0].rows[0], [
    '2024-01-01',
    '2024-01-01 12:00:00',
    '2024-01-09',
  ]);
});

test('Date 对象写入后按日期样式读取', () => {
  const buffer = writeXlsx({
    sheets: [
      {
        name: '日期对象',
        rows: [[new Date(2024, 0, 1, 12, 0, 0)], [new Date(2024, 0, 9)]],
      },
    ],
  });
  assert.deepEqual(readXlsx(buffer).sheets[0].rows, [
    ['2024-01-01 12:00:00'],
    ['2024-01-09'],
  ]);
});

test('工作表顺序按 workbook.xml + rels 映射，不依赖文件名顺序', () => {
  const buffer = buildXlsx({
    sheets: [
      {
        name: '第二 & 张',
        file: 'sheetA.xml',
        target: 'worksheets/sheetA.xml',
        xml: inlineSheet('B'),
      },
      {
        name: '第一张',
        file: 'sheetB.xml',
        target: '/xl/worksheets/sheetB.xml',
        xml: inlineSheet('A'),
      },
    ],
  });
  const { sheets } = readXlsx(buffer);
  assert.deepEqual(sheets.map((sheet) => sheet.name), ['第二 & 张', '第一张']);
  assert.equal(sheets[0].rows[0][0], 'B');
  assert.equal(sheets[1].rows[0][0], 'A');
});

test('全部样式名可用，未知样式名抛错；空值保留样式', () => {
  const names = [
    'header',
    'title',
    'subtitle',
    'category',
    'center',
    'wrap',
    'note',
    'selected',
    'muted',
    'mono',
    'p0',
    'p1',
    'p2',
    'p3',
  ];
  const buffer = writeXlsx({
    sheets: [{ name: '样式', rows: names.map((name) => [{ v: name, s: name }]) }],
  });
  const stylesXml = entryText(buffer, 'xl/styles.xml');
  assert.match(stylesXml, /<numFmts/);
  assert.match(stylesXml, /<fonts/);
  assert.match(stylesXml, /<fills/);
  assert.match(stylesXml, /<borders/);
  assert.match(stylesXml, /<cellXfs/);
  assert.match(stylesXml, /1E3A8A/); // header 深蓝底
  assert.match(stylesXml, /FFFFFFFF/); // header 白字
  assert.match(stylesXml, /FEE2E2/); // p0 浅红底
  assert.match(stylesXml, /Consolas/); // mono 等宽字体

  assert.throws(
    () => writeXlsx({ sheets: [{ name: 'S', rows: [[{ v: 'x', s: '不存在的样式' }]] }] }),
    /未知样式名/,
  );

  const emptyStyled = writeXlsx({
    sheets: [{ name: '空样式', rows: [[{ v: null, s: 'note' }, 'x']] }],
  });
  assert.deepEqual(readXlsx(emptyStyled).sheets[0].rows, [[null, 'x']]);
  assert.match(entryText(emptyStyled, 'xl/worksheets/sheet1.xml'), /<c r="A1" s="7"\/>/);
});

test('ZIP64 与非法文件给出清晰错误', () => {
  const zip64 = Buffer.alloc(22);
  zip64.writeUInt32LE(0x06054b50, 0);
  zip64.writeUInt16LE(0xffff, 10);
  assert.throws(() => readXlsx(zip64), /不支持 ZIP64/);

  assert.throws(() => readXlsx(Buffer.from('definitely not a zip')), /xlsx/);
  assert.throws(() => readXlsx(Buffer.alloc(0)), /xlsx/);
  assert.throws(
    () => writeXlsx({ sheets: [{ name: 'a/b', rows: [] }] }),
    /不允许的字符/,
  );
  assert.throws(
    () => writeXlsx({ sheets: [{ name: '重名', rows: [] }, { name: '重名', rows: [] }] }),
    /工作表名重复/,
  );
});

test('多工作表写入与读取顺序', () => {
  const buffer = writeXlsx({
    sheets: [
      { name: '表一', rows: [['A']] },
      { name: '表二', rows: [['B']] },
    ],
  });
  const { sheets } = readXlsx(buffer);
  assert.deepEqual(sheets.map((sheet) => sheet.name), ['表一', '表二']);
  assert.equal(sheets[0].rows[0][0], 'A');
  assert.equal(sheets[1].rows[0][0], 'B');
});

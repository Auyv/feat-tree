/**
 * lib/exports.js —— 导出引擎（纯 ESM、零依赖）。
 * 契约见 docs/spec.md 第 2、2.1、5.2、6 节：bool / int / string 三类配置项与前置条件。
 * 旧数据缺 type 视为 bool；参数缺 selection 时用 defaultValue 兜底。
 */

import { isTree, instanceKey, materializeTree, resolveTreeMacros, macroWithInstancePath } from '../public/js/tree.js';

const BOM = '\uFEFF';
const MACRO_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const STATUS_LABELS = { draft: '草稿', submitted: '已提交', confirmed: '已确认', archived: '已归档' };
const PRIORITY_CLASS = { P0: 'p0', P1: 'p1', P2: 'p2', P3: 'p3' };
const DIFF_STATUS = {
  added: { label: '新增', tone: 'added' },
  removed: { label: '移除', tone: 'removed' },
  kept: { label: '保留', tone: 'kept' },
  changed: { label: '变更', tone: 'changed' },
};
const FEATURE_STATUS = { active: '启用', planned: '规划中', deprecated: '已废弃' };

const DOC_CSS = `@page { size: A4 portrait; margin: 16mm 14mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { background: #f5f6fa; color: #111827; font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, sans-serif; font-size: 13px; line-height: 1.55; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sheet { max-width: 210mm; margin: 16px auto; padding: 16mm 14mm; background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; box-shadow: 0 1px 2px rgba(16,24,40,.06); }
.doc-head { border-bottom: 2px solid #2563eb; padding-bottom: 10px; margin-bottom: 16px; }
.doc-head .org { color: #6b7280; font-size: 12px; letter-spacing: .12em; }
.doc-head h1 { margin: 6px 0 2px; font-size: 22px; letter-spacing: .04em; }
.doc-head .sub { color: #6b7280; font-size: 12px; }
h2 { margin: 20px 0 8px; font-size: 14px; padding-left: 8px; border-left: 3px solid #2563eb; }
h2 .count { margin-left: 6px; color: #6b7280; font-size: 12px; font-weight: 400; }
.cat-desc { margin: 0 0 6px; color: #6b7280; font-size: 12px; }
table { width: 100%; border-collapse: collapse; font-size: 12px; }
th, td { border: 1px solid #e5e7eb; padding: 6px 8px; text-align: left; vertical-align: top; word-break: break-word; }
thead th { background: #f3f4f6; font-weight: 600; white-space: nowrap; }
tbody tr:nth-child(even) { background: #fafafa; }
table.meta { margin: 6px 0 12px; }
table.meta th { width: 14%; background: #f9fafb; color: #374151; font-weight: 600; }
table.meta td { width: 36%; }
.num { width: 42px; text-align: center; color: #6b7280; }
.mono { font-family: "Consolas", "Courier New", monospace; font-size: 11px; }
.type { width: 54px; color: #6b7280; }
.chan { width: 66px; color: #6b7280; white-space: nowrap; }
.val { min-width: 72px; word-break: break-all; }
.pri { width: 62px; text-align: center; font-weight: 600; }
.p0 { color: #dc2626; }
.p1 { color: #d97706; }
.p2 { color: #2563eb; }
.p3 { color: #6b7280; }
.stats { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 4px; }
.stat { flex: 1 1 0; min-width: 88px; padding: 8px 10px; background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; }
.stat-value { font-size: 20px; font-weight: 700; line-height: 1.2; }
.stat-label { color: #6b7280; font-size: 11px; }
.stat.added .stat-value { color: #059669; }
.stat.removed .stat-value { color: #dc2626; }
.stat.kept .stat-value { color: #6b7280; }
.stat.changed .stat-value, .stat.warn .stat-value { color: #d97706; }
.badge { display: inline-block; min-width: 46px; padding: 1px 8px; border-radius: 999px; border: 1px solid transparent; font-size: 11px; text-align: center; }
.badge-added { background: #ecfdf5; border-color: #a7f3d0; color: #059669; }
.badge-removed { background: #fef2f2; border-color: #fecaca; color: #dc2626; }
.badge-kept { background: #f3f4f6; border-color: #e5e7eb; color: #6b7280; }
.badge-changed { background: #fffbeb; border-color: #fde68a; color: #d97706; }
.value-old { color: #6b7280; }
.value-new { color: #d97706; font-weight: 600; }
.muted-block { margin-top: 22px; padding: 10px 12px 4px; border: 1px dashed #d1d5db; border-radius: 8px; background: #fafafa; }
.muted-block h2 { margin-top: 4px; border-left-color: #9ca3af; color: #6b7280; }
.muted-block h2 .count, .muted-block table { color: #6b7280; }
.empty { padding: 12px; border: 1px dashed #d1d5db; border-radius: 8px; color: #6b7280; text-align: center; }
.sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; margin-top: 32px; }
.sign-cell { font-size: 12px; color: #374151; }
.sign-line { height: 30px; border-bottom: 1px solid #111827; margin-bottom: 6px; }
.screen-tip { margin-top: 18px; color: #9ca3af; font-size: 11px; }
@media screen {
  .group-check { position: absolute; opacity: 0; width: 1px; height: 1px; }
  .group-check + h2 label { display: block; cursor: pointer; }
  .group-check:focus-visible + h2 { outline: 2px solid #2563eb; }
  .group-check + h2 label::before { content: '▸ '; }
  .group-check:checked + h2 label::before { content: '▾ '; }
  .group-check:not(:checked) ~ :is(p,table) { display: none; }
}
@media print {
  .group-check { display: none; }
  body { background: #fff; }
  .sheet { max-width: none; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; }
  .no-print { display: none !important; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr, .doc-head, .sign, .stats, .stat, .muted-block { break-inside: avoid; page-break-inside: avoid; }
  h2 { break-after: avoid; page-break-after: avoid; }
  a { color: inherit; text-decoration: none; }
}
`;

/* ---------------- 内部工具 ---------------- */

const asArray = (value) => (Array.isArray(value) ? value : []);
const asObject = (value) => (value && typeof value === 'object' ? value : {});
const text = (value) => (value === null || value === undefined ? '' : String(value));
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function escapeHtml(value) {
  return text(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** HTML 单元格：先转义，再把换行变成 <br> */
const richText = (value) => escapeHtml(value).replace(/\r\n|\r|\n/g, '<br>');

const escapeCString = (value) => text(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r\n|[\r\n]/g, ' ');

/** 块注释内不能出现“星号 + 斜杠”，并把换行压成空格 */
const escapeBlockComment = (value) => text(value).replace(/\*\//g, '* /').replace(/\r\n|[\r\n]+/g, ' ');

const escapeCsv = (value) => {
  const raw = text(value);
  return /[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
};
const csvRow = (values) => values.map(escapeCsv).join(',') + '\r\n';

function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value);
  if (typeof value === 'string' && value.trim()) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return null;
}

function fmtTime(value) {
  const date = toDate(value);
  if (!date) return text(value);
  try {
    return date.toLocaleString('zh-CN', { hour12: false });
  } catch {
    return date.toISOString();
  }
}

/** 本地时区 ISO 8601，带 ±hh:mm 偏移 */
function isoLocal(value) {
  const date = toDate(value);
  if (!date) return text(value);
  const pad = (n) => String(Math.abs(n)).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${clock}` +
    `${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`;
}

const featureList = (ctx) => asArray(ctx.features).filter((f) => f && typeof f === 'object');
const isEnabled = (selection) => Boolean(selection) && asObject(selection).enabled === true;
const noteOf = (selection) => text(asObject(selection).note);
const generatedOf = (ctx) => text(ctx.generatedAt) || isoLocal(new Date());
const selectionOf = (selections, feature) => asObject(selections[feature.id]);
const featureIndex = (features) => new Map(features.map((feature) => [String(feature.id), feature]));

/** 每个有效实例是一条导出记录。统一在这里展开，确保各格式、差异报告使用相同的编号和层级。 */
function exportInstances(features, selections) {
  if (!isTree(features)) return { features, selections };
  const values = materializeTree(features, selections);
  const definitions = featureIndex(features);
  const macros = resolveTreeMacros(features);
  const instances = Object.keys(values).map(key => {
    const [id, suffix] = key.split('@');
    const path = suffix ? suffix.split('.').map(Number) : [];
    const node = definitions.get(id);
    const labels = [];
    let parentId = node.parentId;
    for (let i = path.length - 1; i >= 0; i--) {
      const parent = definitions.get(parentId);
      labels[i] = parent?.type === 'bool' ? '启用' : `${parent?.channelLabel || '项'}${path[i]}`;
      parentId = parent?.parentId;
    }
    const code = text(macroWithInstancePath(features, macros, id, path)).trim() || `CFG_${id.replaceAll('-', '_')}`;
    const requires = requiresOf(node).map(ref => {
      if (definitions.has(ref)) {
        const depth = ref.split('-').length - 1;
        return instanceKey(ref, path.slice(0, depth));
      }
      return ref;
    });
    return {
      ...node, id: key, definitionId: id, instancePath: path, instanceLabel: labels.filter(Boolean).join(' / '),
      parentId: node.parentId ? instanceKey(node.parentId, path.slice(0, -1)) : '',
      code, requires,
    };
  });
  return { features: instances, selections: values };
}

const configOf = ctx => exportInstances(featureList(ctx), asObject(ctx.selections));

/** 缺 type 或未知 type 一律按 bool（兼容旧数据） */
function typeOf(feature) {
  const type = text(asObject(feature).type).trim().toLowerCase();
  return type === 'int' || type === 'string' ? type : 'bool';
}

const requiresOf = (feature) => asArray(asObject(feature).requires).map((id) => text(id)).filter(Boolean);

/** 未满足的前置 id（requires 中 selection.enabled !== true 的项） */
const missingRequires = (feature, selections) => requiresOf(feature).filter((id) => !isEnabled(asObject(selections)[id]));

/** 前置未满足时的宏名列表（找不到功能时退回 id），用于 C 注释 */
const missingRequireCodes = (feature, selections, byId) =>
  missingRequires(feature, selections).map((id) => text(asObject(byId.get(id)).code) || id);

const intDefault = (feature) => {
  const fallback = asObject(feature).defaultValue;
  return Number.isFinite(Number(fallback)) ? Number(fallback) : 0;
};
const stringDefault = (feature) => {
  const fallback = asObject(feature).defaultValue;
  return fallback === null || fallback === undefined ? '' : text(fallback);
};

/** int 取数字并回退 default 0；string 取字符串并回退 default "" */
function selectionValue(feature, selections, type) {
  const raw = asObject(selections[feature.id]).value;
  if (type === 'int') {
    if (raw !== '' && raw !== null && raw !== undefined && Number.isFinite(Number(raw))) return Number(raw);
    return intDefault(feature);
  }
  if (raw !== null && raw !== undefined) return text(raw);
  return stringDefault(feature);
}

/* ---- 通道化（CAN CH1..CHn、APN1..APNn） ---- */

const isChannelCount = (feature) => asObject(feature).channelCount === true;
const isChannelField = (feature) => Boolean(text(asObject(feature).repeatOf).trim());
const channelLabelOf = (feature) => text(asObject(feature).channelLabel).trim() || 'CH';
const channelMaxOf = (feature) => {
  const max = Number(asObject(feature).channelMax);
  return Number.isFinite(max) && max >= 0 ? Math.trunc(max) : null;
};

/** 计数项当前通道数：取 int 值，截断为整数并限制在 0..channelMax */
function channelCountOf(feature, selections) {
  const raw = selectionValue(feature, selections, 'int');
  const max = channelMaxOf(feature);
  return Math.max(0, Math.trunc(max === null ? raw : Math.min(raw, max)));
}

/** 通道字段已存值数组（int 转数字，非法项回退默认值） */
function channelRawValues(feature, selections) {
  const type = typeOf(feature);
  return asArray(asObject(selections[feature.id]).values).map((value) => {
    if (type !== 'int') return text(value);
    const number = value !== '' && value !== null && value !== undefined ? Number(value) : NaN;
    return Number.isFinite(number) ? number : intDefault(feature);
  });
}

/** 按通道数补齐/截断，缺省通道用 defaultValue */
function channelValuesOf(feature, selections, count) {
  const raw = channelRawValues(feature, selections);
  const fallback = typeOf(feature) === 'int' ? intDefault(feature) : stringDefault(feature);
  const values = [];
  for (let index = 0; index < count; index += 1) values.push(index < raw.length ? raw[index] : fallback);
  return values;
}

/** 通道字段所属计数项信息；repeatOf 缺失/非法时 count=0（该组不导出） */
function channelInfoOf(feature, byId, selections) {
  const countFeature = byId.get(text(asObject(feature).repeatOf).trim());
  if (!countFeature || !isChannelCount(countFeature) || typeOf(countFeature) !== 'int') {
    return { count: 0, label: channelLabelOf(countFeature || feature), values: [] };
  }
  const count = channelCountOf(countFeature, selections);
  return { count, label: channelLabelOf(countFeature), values: channelValuesOf(feature, selections, count) };
}

/** bool 的“生效”= enabled；int/string 的“生效”= requires 全部启用；通道字段同参数 */
function stateOf(feature, selections) {
  const type = typeOf(feature);
  const enabled = asObject(selections[feature.id]).enabled === true;
  const missing = missingRequires(feature, selections);
  if (isChannelField(feature)) {
    return {
      type, enabled: false, active: missing.length === 0, missing,
      value: null, values: channelRawValues(feature, selections), channel: true,
    };
  }
  const value = type === 'bool' ? null : (isChannelCount(feature) ? channelCountOf(feature, selections) : selectionValue(feature, selections, type));
  return { type, enabled: type === 'bool' ? enabled : false, active: type === 'bool' ? enabled : missing.length === 0, missing, value, values: null, channel: false };
}

/** 表格/CSV 的值文本：数组按 JSON 显示，bool 用 1/0，空字符串显示 "" */
function displayValue(type, value) {
  if (Array.isArray(value)) return JSON.stringify(value);
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (type === 'string' && value === '') return '""';
  return String(value);
}

/** CSV 原始值：bool 转 1/0，其余保留数字/字符串 */
function csvValue(value) {
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (value === null || value === undefined) return '';
  return value;
}

/**
 * 导出行：通道字段按当前通道数展开成多行（CH1/CH2…，宏名 CODE_1/CODE_2…）；
 * 普通项一行，通道列留空。
 */
function rowEntries(feature, selections, byId) {
  if (isChannelField(feature)) {
    const info = channelInfoOf(feature, byId, selections);
    const base = text(feature.code).trim();
    return info.values.map((value, index) => ({
      feature, type: typeOf(feature), channel: `${info.label}${index + 1}`,
      macro: `${base}_${index + 1}`, value,
    }));
  }
  const state = stateOf(feature, selections);
  return [{
    feature, type: state.type, channel: feature.instanceLabel || '',
    macro: text(feature.code).trim(),
    value: state.type === 'bool' ? state.enabled : state.value,
  }];
}

/** 功能库 CSV 的通道说明：CH1..CH4 / APN1..APN3 */
function channelGroupText(feature, byId) {
  const source = isChannelCount(feature) ? feature : (isChannelField(feature) ? byId.get(text(asObject(feature).repeatOf).trim()) : null);
  if (!source || !isChannelCount(source)) return '';
  const label = channelLabelOf(source);
  const max = channelMaxOf(source);
  return max === null ? `${label}1..${label}n` : `${label}1..${label}${max}`;
}

function defaultValueText(feature) {
  const type = typeOf(feature);
  if (type === 'bool') return '';
  const fallback = asObject(feature).defaultValue;
  if (type === 'int') return Number.isFinite(Number(fallback)) ? String(Number(fallback)) : '0';
  return fallback === null || fallback === undefined ? '' : text(fallback);
}

function sortedCategories(categories) {
  return asArray(categories)
    .filter((c) => c && typeof c === 'object')
    .map((category, index) => ({ category, index }))
    .sort((a, b) => {
      const oa = Number.isFinite(Number(a.category.order)) ? Number(a.category.order) : Number.MAX_SAFE_INTEGER;
      const ob = Number.isFinite(Number(b.category.order)) ? Number(b.category.order) : Number.MAX_SAFE_INTEGER;
      return oa - ob || a.index - b.index;
    })
    .map((entry) => entry.category);
}

function categoryMap(categories) {
  const map = new Map();
  for (const category of sortedCategories(categories)) map.set(String(category.id), text(category.name) || '未分类');
  return map;
}

const categoryLabel = (map, categoryId) => map.get(String(categoryId)) || '未分类';
const statusLabel = (status) => STATUS_LABELS[status] || text(status) || '—';

/** 按分类 order 分组生效项（bool 启用 / 参数前置满足）；空分类丢弃，未知分类归“未分类” */
function groupedEffective(features, categories, selections) {
  const effective = features.filter((feature) => stateOf(feature, selections).active);
  const known = new Set(categories.map((c) => String(c.id)));
  const groups = categories
    .map((category) => ({ category, items: effective.filter((f) => String(f.categoryId) === String(category.id)) }))
    .filter((group) => group.items.length > 0);
  const rest = effective.filter((f) => !known.has(String(f.categoryId)));
  if (rest.length) groups.push({ category: { id: '', name: '未分类', description: '' }, items: rest });
  return { effective, groups };
}

function htmlShell(title, body) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${DOC_CSS}</style>
</head>
<body>
<main class="sheet">
${body}
</main>
</body>
</html>
`;
}

const docHeader = ({ org, title, subtitle }) => `<header class="doc-head">
${org ? `  <div class="org">${escapeHtml(org)}</div>\n` : ''}  <h1>${escapeHtml(title)}</h1>
  <div class="sub">${escapeHtml(subtitle)}</div>
</header>`;

function metaTable(pairs) {
  const cells = pairs.map(([key, value]) => `<th>${escapeHtml(key)}</th><td>${richText(value)}</td>`);
  const rows = [];
  for (let i = 0; i < cells.length; i += 2) rows.push(`<tr>${cells[i]}${cells[i + 1] || '<th></th><td></td>'}</tr>`);
  return `<table class="meta">\n${rows.join('\n')}\n</table>`;
}

const statCards = (items) => `<section class="stats">\n${items
  .map(([label, value, tone]) => `<div class="stat ${tone || ''}"><div class="stat-value">${escapeHtml(value)}</div><div class="stat-label">${escapeHtml(label)}</div></div>`)
  .join('\n')}\n</section>`;

const signatureBlock = (labels) => `<section class="sign">\n${labels
  .map((label) => `<div class="sign-cell"><div class="sign-line"></div>${escapeHtml(label)}</div>`)
  .join('\n')}\n</section>`;

const statusMetaOf = (status) => DIFF_STATUS[status] || { label: text(status), tone: 'kept' };

/* ---------------- JSON 配置 ---------------- */

/**
 * 输出 bool 项 + 全部参数（生效参数 active=true，未生效参数 active=false）。
 * 树形配置中 bool 与数量项一致，未启用时也明确输出 value=0；旧版扁平库保持只输出启用 bool。
 * bool 的 value 为 1/0；enabledCodes 只含启用 bool；counts 含 params / inactiveParams。
 */
export function buildJsonConfig(ctx) {
  const context = asObject(ctx);
  const product = asObject(context.product);
  const version = asObject(context.version);
  const tree = isTree(featureList(context));
  const { features, selections } = configOf(context);
  const names = categoryMap(context.categories);
  const byId = featureIndex(features);
  const states = new Map(features.map((feature) => [String(feature.id), stateOf(feature, selections)]));
  const selected = features.filter((feature) => {
    const state = states.get(String(feature.id));
    return state.type === 'bool' ? tree || state.enabled : true;
  });
  const list = context.scope === 'all' ? features : selected;
  const params = features.filter((feature) => states.get(String(feature.id)).type !== 'bool');
  const boolEnabled = features.filter((feature) => {
    const state = states.get(String(feature.id));
    return state.type === 'bool' && state.enabled;
  });
  const activeParams = params.filter((feature) => states.get(String(feature.id)).active);
  const payload = {
    schema: 'feature-config/v1',
    generatedAt: generatedOf(context),
    product: {
      id: text(product.id), name: text(product.name), code: text(product.code),
      customer: text(product.customer), status: text(product.status),
    },
    library: { id: text(version.id), version: text(version.version) },
    features: list.map((feature) => {
      const state = states.get(String(feature.id));
      const channel = isChannelField(feature) ? channelInfoOf(feature, byId, selections) : null;
      return {
        id: text(feature.id),
        ...(feature.definitionId ? {
          definitionId: feature.definitionId, parentId: feature.parentId,
          instancePath: feature.instancePath, instanceLabel: feature.instanceLabel,
        } : {}),
        code: text(feature.code).trim(),
        name: text(feature.name),
        type: state.type,
        category: categoryLabel(names, feature.categoryId),
        priority: text(feature.priority),
        enabled: state.enabled,
        value: state.type === 'bool' ? (state.enabled ? 1 : 0) : state.value,
        ...(channel ? { values: channel.values, count: channel.count } : {}),
        active: state.active,
        requires: requiresOf(feature),
        note: noteOf(selectionOf(selections, feature)),
      };
    }),
    enabledCodes: boolEnabled.map((feature) => text(feature.code).trim()).filter(Boolean),
    counts: {
      enabled: boolEnabled.length,
      params: activeParams.length,
      inactiveParams: params.length - activeParams.length,
      total: features.length,
    },
  };
  return JSON.stringify(payload, null, 2) + '\n';
}

/* ---------------- C 头文件 ---------------- */

/**
 * 功能开关（1/0）+ 生效的数值/文本参数值 + 未生效参数占位（0 / ""，附前置未满足注释）。
 * 宏名 trim 后校验，非法或重复时跳过并写注释告警。
 */
export function buildCHeader(ctx) {
  const context = asObject(ctx);
  const settings = asObject(context.settings);
  const product = asObject(context.product);
  const version = asObject(context.version);
  const { features, selections } = configOf(context);
  const byId = featureIndex(features);
  const bools = features.filter((feature) => typeOf(feature) === 'bool');
  const params = features.filter((feature) => typeOf(feature) !== 'bool');
  const boolEnabled = bools.filter((feature) => isEnabled(selections[feature.id]));
  const boolDisabled = bools.filter((feature) => !isEnabled(selections[feature.id]));
  const activeParams = params.filter((feature) => missingRequires(feature, selections).length === 0);
  const inactiveParams = params.filter((feature) => missingRequires(feature, selections).length > 0);
  const activeInts = activeParams.filter((feature) => typeOf(feature) === 'int');
  const activeStrings = activeParams.filter((feature) => typeOf(feature) === 'string');
  const generated = generatedOf(context);
  const macros = new Set();
  const lines = [];

  lines.push('#ifndef APP_FEATURE_CONFIG_H', '#define APP_FEATURE_CONFIG_H', '', '/*', ' * 由 FeatTree 生成');
  lines.push(` * 产品名称：${escapeBlockComment(product.name)}`);
  lines.push(` * 产品编号：${escapeBlockComment(product.code)}`);
  lines.push(` * 客户：${escapeBlockComment(product.customer)}`);
  lines.push(` * 功能库版本：${escapeBlockComment(version.version)}${version.id ? `（${escapeBlockComment(version.id)}）` : ''}`);
  lines.push(` * 生成时间：${escapeBlockComment(fmtTime(generated))}`);
  if (settings.orgName) lines.push(` * 生成单位：${escapeBlockComment(settings.orgName)}`);
  lines.push(' */', '');
  lines.push(`#define CFG_PRODUCT_NAME "${escapeCString(product.name)}"`);
  lines.push(`#define CFG_PRODUCT_CODE "${escapeCString(product.code)}"`);
  lines.push(`#define CFG_CUSTOMER "${escapeCString(product.customer)}"`);
  lines.push(`#define CFG_LIB_VERSION "${escapeCString(version.version)}"`);
  lines.push(`#define CFG_GENERATED_AT "${escapeCString(isoLocal(generated))}"`, '');

  /** 校验并占用宏名；失败时写跳过注释并返回 null */
  const reserveMacro = (feature) => {
    const code = text(feature.code).trim();
    const name = escapeBlockComment(feature.name);
    const id = escapeBlockComment(feature.id);
    if (!code) {
      lines.push(`/* 跳过非法宏：（空宏名）（功能：${name}，功能ID：${id}） */`);
      return null;
    }
    if (!MACRO_RE.test(code)) {
      lines.push(`/* 跳过非法宏：${escapeBlockComment(code)}（功能：${name}，功能ID：${id}） */`);
      return null;
    }
    if (macros.has(code)) {
      lines.push(`/* 跳过重复宏：${code}（功能：${name}，功能ID：${id}） */`);
      return null;
    }
    macros.add(code);
    return code;
  };

  const emitBool = (feature, value) => {
    const code = reserveMacro(feature);
    if (code) lines.push(`#define ${code} ${value}`);
  };
  const emitParam = (feature, active) => {
    const code = reserveMacro(feature);
    if (!code) return;
    const type = typeOf(feature);
    if (!active) {
      const missing = missingRequireCodes(feature, selections, byId).map(escapeBlockComment).join('、') || '未知前置';
      lines.push(`/* 前置未满足：${missing} */`);
    }
    const value = active ? stateOf(feature, selections).value : null;
    let literal;
    if (type === 'int') literal = active ? String(value) : '0';
    else literal = active ? `"${escapeCString(value)}"` : '""';
    lines.push(`#define ${code} ${literal}`);
  };

  /** 通道字段按当前通道数展开为 CODE_1..CODE_n；通道数为 0 时整组不输出 */
  const emitChannelGroup = (feature, active) => {
    const base = text(feature.code).trim();
    const name = escapeBlockComment(feature.name);
    const id = escapeBlockComment(feature.id);
    if (!base || !MACRO_RE.test(base)) {
      const detail = base ? `跳过非法宏：${escapeBlockComment(base)}` : '跳过非法宏：（空宏名）';
      lines.push(`/* ${detail}（通道字段，功能：${name}，功能ID：${id}） */`);
      return;
    }
    const info = channelInfoOf(feature, byId, selections);
    if (info.count === 0) return;
    const type = typeOf(feature);
    const missing = active ? '' : (missingRequireCodes(feature, selections, byId).map(escapeBlockComment).join('、') || '未知前置');
    for (let index = 0; index < info.count; index += 1) {
      const code = `${base}_${index + 1}`;
      if (macros.has(code)) {
        lines.push(`/* 跳过重复宏：${code}（通道字段，功能：${name}，功能ID：${id}） */`);
        continue;
      }
      macros.add(code);
      if (!active) lines.push(`/* 前置未满足：${missing} */`);
      const value = info.values[index];
      const literal = type === 'int' ? (active ? String(value) : '0') : (active ? `"${escapeCString(value)}"` : '""');
      lines.push(`#define ${code} ${literal}`);
    }
  };

  const emitParamEntry = (feature, active) => {
    if (isChannelField(feature)) emitChannelGroup(feature, active);
    else emitParam(feature, active);
  };

  lines.push(`/* ===== 已启用功能（${boolEnabled.length} 项） ===== */`);
  for (const feature of boolEnabled) emitBool(feature, 1);
  lines.push('', `/* ===== 未启用功能（${boolDisabled.length} 项） ===== */`);
  for (const feature of boolDisabled) emitBool(feature, 0);

  if (params.length) {
    lines.push('', '/* ===== 数值参数（前置满足时生效） ===== */');
    for (const feature of activeInts) emitParamEntry(feature, true);
    lines.push('', '/* ===== 文本参数（前置满足时生效） ===== */');
    for (const feature of activeStrings) emitParamEntry(feature, true);
    if (inactiveParams.length) {
      lines.push('', `/* ===== 未生效参数（${inactiveParams.length} 项，前置未满足，保留占位） ===== */`);
      for (const feature of inactiveParams) emitParamEntry(feature, false);
    }
  }

  lines.push('', '#endif /* APP_FEATURE_CONFIG_H */');
  return lines.join('\n') + '\n';
}

/* ---------------- 可打印 HTML 配置表 ---------------- */

/** 完整自包含 HTML 文档（A4 纵向、内联 CSS、无外部资源）。 */
export function buildConfigTableHtml(ctx) {
  const context = asObject(ctx);
  const settings = asObject(context.settings);
  const product = asObject(context.product);
  const version = asObject(context.version);
  const { features, selections } = configOf(context);
  const categories = sortedCategories(context.categories);
  const generated = generatedOf(context);
  const byId = featureIndex(features);
  const boolEnabled = features.filter((feature) => typeOf(feature) === 'bool' && isEnabled(selections[feature.id]));
  const params = features.filter((feature) => typeOf(feature) !== 'bool');
  const activeParams = params.filter((feature) => missingRequires(feature, selections).length === 0);
  const inactiveParams = params.filter((feature) => missingRequires(feature, selections).length > 0);
  const { groups } = groupedEffective(features, categories, selections);

  const head = docHeader({
    org: text(settings.orgName),
    title: '产品功能配置表',
    subtitle: `${text(product.name) || '未命名产品'}（${text(product.code) || '无编号'}） · 生成时间：${fmtTime(generated)}`,
  });
  const meta = metaTable([
    ['产品名称', text(product.name)], ['产品编号', text(product.code)],
    ['客户', text(product.customer)], ['配置单状态', statusLabel(product.status)],
    ['基准功能库', `${text(version.version) || '—'}${version.id ? `（${text(version.id)}）` : ''}`],
    ['生成时间', fmtTime(generated)],
    ['功能库说明', text(version.note)], ['配置单编号', text(product.id)],
  ]);
  const stats = statCards([
    ['功能总数', features.length, 'total'], ['已启用功能', boolEnabled.length, 'added'],
    ['生效参数', activeParams.length, 'added'], ['未生效参数', inactiveParams.length, 'warn'],
  ]);

  const renderEntry = (entry, index) => {
    const { feature } = entry;
    const value = displayValue(entry.type, entry.value);
    return `<tr>
<td class="num">${index + 1}</td><td class="mono">${escapeHtml(feature.id)}</td><td>${richText(feature.name)}</td>
<td class="mono">${escapeHtml(entry.macro)}</td><td class="type">${escapeHtml(entry.type)}</td><td class="chan">${escapeHtml(entry.channel)}</td><td class="val mono">${richText(value)}</td>
<td class="pri ${PRIORITY_CLASS[feature.priority] || ''}">${escapeHtml(feature.priority)}</td>
<td>${richText(feature.summary || feature.description)}</td><td>${richText(noteOf(selectionOf(selections, feature)))}</td>
</tr>`;
  };

  const sections = groups.map(({ category, items }, index) => {
    const rows = [];
    for (const feature of items) {
      for (const entry of rowEntries(feature, selections, byId)) rows.push(renderEntry(entry, rows.length));
    }
    return `<section class="category">
<input class="group-check" type="checkbox" id="group-${index}" checked>
<h2><label for="group-${index}">${escapeHtml(category.name)} <span class="count">${items.length} 项</span></label></h2>
${category.description ? `<p class="cat-desc">${escapeHtml(category.description)}</p>\n` : ''}<table class="grid">
<thead><tr><th class="num">序号</th><th>功能ID</th><th>功能名称</th><th>宏</th><th>类型</th><th>通道</th><th>值</th><th class="pri">优先级</th><th>说明</th><th>备注</th></tr></thead>
<tbody>
${rows.join('\n')}
</tbody>
</table>
</section>`;
  });

  const inactiveBlock = inactiveParams.length
    ? `<section class="muted-block">
<input class="group-check" type="checkbox" id="group-inactive" checked>
<h2><label for="group-inactive">未生效参数 <span class="count">${inactiveParams.length} 项</span></label></h2>
<p class="cat-desc">以下参数的前置条件未满足，填写值已保留，导出时按占位处理。</p>
<table class="grid">
<thead><tr><th>功能ID</th><th>功能名称</th><th>宏</th><th>类型</th><th>通道</th><th>值</th><th>缺失前置</th><th>说明</th></tr></thead>
<tbody>
${inactiveParams.flatMap((feature) => {
  const missing = missingRequireCodes(feature, selections, byId).join('、') || '—';
  return rowEntries(feature, selections, byId).map((entry) => `<tr><td class="mono">${escapeHtml(feature.id)}</td><td>${richText(feature.name)}</td><td class="mono">${escapeHtml(entry.macro)}</td><td class="type">${escapeHtml(entry.type)}</td><td class="chan">${escapeHtml(entry.channel)}</td><td class="val mono">${richText(displayValue(entry.type, entry.value))}</td><td class="mono">${escapeHtml(missing)}</td><td>${richText(feature.summary || feature.description)}</td></tr>`);
}).join('\n')}
</tbody>
</table>
</section>`
    : '';

  const body = [
    head, meta, stats,
    groups.length ? sections.join('\n') : '<p class="empty">当前配置单尚未选择任何功能。</p>',
    inactiveBlock,
    signatureBlock(['编制', '审核', '日期']),
    '<p class="screen-tip no-print">本文件为自包含正式文档，可直接打印或另存为 PDF。</p>',
  ].filter(Boolean).join('\n\n');
  return htmlShell('产品功能配置表', body);
}

/* ---------------- CSV ---------------- */

/** 配置表 CSV：UTF-8 BOM、RFC 4180、CRLF，只含生效项。 */
export function buildConfigCsv(ctx) {
  const context = asObject(ctx);
  const { features, selections } = configOf(context);
  const categories = sortedCategories(context.categories);
  const names = categoryMap(categories);
  const byId = featureIndex(features);
  const { groups } = groupedEffective(features, categories, selections);
  let out = BOM + csvRow(['分类', '功能ID', '功能名称', '宏', '类型', '通道', '值', '优先级', '说明', '备注']);
  for (const { category, items } of groups) {
    for (const feature of items) {
      for (const entry of rowEntries(feature, selections, byId)) {
        out += csvRow([
          text(category.name) || categoryLabel(names, feature.categoryId), text(feature.id), text(feature.name),
          entry.macro, entry.type, entry.channel, csvValue(entry.value), text(feature.priority),
          text(feature.summary || feature.description), noteOf(selectionOf(selections, feature)),
        ]);
      }
    }
  }
  return out;
}

/* ---------------- 差异 ---------------- */

/** int/string 的值比较；bool 用 enabled（由 stateOf 折算） */
const sameValue = (type, a, b) => (type === 'bool' ? a === b : Object.is(a, b));

/** 通道值数组逐项比较：长度或任一值不同即不同 */
function sameChannelValues(a, b) {
  const left = asArray(a);
  const right = asArray(b);
  return left.length === right.length && left.every((value, index) => Object.is(value, right[index]));
}

/**
 * 以 targetSelections 为新配置、baseSelections 为基线。
 * bool 按 enabled；int/string 按“是否生效 + 值”。值为状态：added/removed/kept/changed。
 */
export function diffSelections({ features, baseFeatures, baseSelections, targetSelections } = {}) {
  const { features: list, selections: target } = configOf({ features, selections: targetSelections });
  const treeDiff = isTree(featureList({ features })) || isTree(featureList({ features: baseFeatures }));
  const { features: oldList, selections: base } = treeDiff
    ? configOf({ features: baseFeatures || features, selections: baseSelections })
    : { features: list, selections: asObject(baseSelections) };
  const oldById = featureIndex(oldList);
  const rows = [];
  const seen = new Set();
  const targetById = featureIndex(list);
  const all = treeDiff ? [...list, ...oldList.filter(f => !targetById.has(f.id))] : list;
  for (const feature of all) {
    const id = String(feature.id);
    seen.add(id);
    const type = typeOf(feature);
    const baseState = oldById.has(id) ? stateOf(oldById.get(id), base) : { active: false };
    const targetState = targetById.has(id) ? stateOf(feature, target) : { active: false };
    const channel = isChannelField(feature);
    const baseValue = baseState.active ? (type === 'bool' ? true : (channel ? baseState.values : baseState.value)) : (type === 'bool' ? false : null);
    const value = targetState.active ? (type === 'bool' ? true : (channel ? targetState.values : targetState.value)) : (type === 'bool' ? false : null);
    const baseNote = noteOf(base[id]);
    const note = noteOf(target[id]);
    if (targetState.active && baseState.active) {
      const changed = (treeDiff && baseState.type !== targetState.type) || type !== 'bool' && (channel
        ? !sameChannelValues(baseState.values, targetState.values)
        : !sameValue(type, baseState.value, targetState.value));
      const status = changed ? 'changed' : 'kept';
      rows.push({ feature, status, baseNote, note, baseValue, value });
    } else if (targetState.active) {
      rows.push({ feature, status: 'added', baseNote, note, baseValue, value });
    } else if (baseState.active) {
      rows.push({ feature, status: 'removed', baseNote, note, baseValue, value });
    }
  }
  for (const id of Object.keys(base)) {
    if (seen.has(id)) continue;
    const selection = asObject(base[id]);
    const hasValues = Array.isArray(selection.values);
    if (selection.enabled !== true && !hasOwn(selection, 'value') && !hasValues) continue;
    rows.push({
      feature: { id, name: `已删除功能 ${id}`, code: id },
      status: 'removed',
      baseNote: noteOf(selection),
      note: '',
      baseValue: hasValues ? selection.values : (hasOwn(selection, 'value') ? selection.value : true),
      value: null,
    });
  }
  const counts = { added: 0, removed: 0, kept: 0, changed: 0, total: rows.length };
  for (const row of rows) if (row.status in counts) counts[row.status] += 1;
  return { rows, counts };
}

function diffCounts(rawCounts, rows) {
  const computed = { added: 0, removed: 0, kept: 0, changed: 0 };
  for (const row of rows) if (row.status in computed) computed[row.status] += 1;
  const raw = asObject(rawCounts);
  const pick = (key, fallback) => (Number.isFinite(Number(raw[key])) ? Number(raw[key]) : fallback);
  return {
    added: pick('added', computed.added), removed: pick('removed', computed.removed),
    kept: pick('kept', computed.kept), changed: pick('changed', computed.changed),
    total: pick('total', rows.length),
  };
}

const diffRows = (ctx) => asArray(ctx.rows).filter((row) => row && row.feature && row.feature.id);

/** 差异报告 HTML（自包含可打印，新增绿 / 移除红 / 参数变更橙 / 保留灰）。 */
export function buildDiffHtml(diffCtx) {
  const context = asObject(diffCtx);
  const settings = asObject(context.settings);
  const product = asObject(context.product);
  const names = categoryMap(context.categories);
  const rows = diffRows(context);
  const counts = diffCounts(context.counts, rows);
  const baseLabel = text(context.baseLabel) || '基线配置';
  const targetLabel = text(context.targetLabel) || '目标配置';

  const head = docHeader({ org: text(settings.orgName), title: '功能配置差异报告', subtitle: `基线：${baseLabel} → 目标：${targetLabel}` });
  const meta = metaTable([
    ['产品名称', text(product.name)], ['产品编号', text(product.code)],
    ['客户', text(product.customer)], ['配置单状态', statusLabel(product.status)],
    ['基线', baseLabel], ['目标', targetLabel],
    ['生成时间', fmtTime(generatedOf(context))], ['配置单编号', text(product.id)],
  ]);
  const stats = statCards([
    ['新增功能', counts.added, 'added'], ['移除功能', counts.removed, 'removed'],
    ['参数变更', counts.changed, 'changed'], ['保留功能', counts.kept, 'kept'], ['差异合计', counts.total, 'total'],
  ]);
  const tableRows = rows.map((row) => {
    const metaInfo = statusMetaOf(row.status);
    const feature = asObject(row.feature);
    const type = typeOf(feature);
    const oldText = escapeHtml(displayValue(type, row.baseValue));
    const newText = escapeHtml(displayValue(type, row.value));
    let valueCell = newText;
    if (row.status === 'changed') valueCell = `<span class="value-old">${oldText}</span> → <span class="value-new">${newText}</span>`;
    else if (row.status === 'removed') valueCell = oldText;
    const note = row.status === 'removed' ? row.baseNote : (row.note || row.baseNote);
    return `<tr class="row-${metaInfo.tone}">
<td><span class="badge badge-${metaInfo.tone}">${escapeHtml(metaInfo.label)}</span></td>
<td class="mono">${escapeHtml(feature.id)}</td><td>${richText(feature.name)}</td>
<td class="mono">${escapeHtml(text(feature.code).trim())}</td><td class="type">${escapeHtml(type)}</td>
<td class="pri ${PRIORITY_CLASS[feature.priority] || ''}">${escapeHtml(feature.priority)}</td>
<td>${escapeHtml(categoryLabel(names, feature.categoryId))}</td><td class="val mono">${valueCell}</td>
<td>${richText(note)}</td>
</tr>`;
  });
  const table = rows.length
    ? `<table class="grid">
<thead><tr><th>状态</th><th>功能ID</th><th>功能名称</th><th>宏</th><th>类型</th><th class="pri">优先级</th><th>分类</th><th>值</th><th>备注</th></tr></thead>
<tbody>
${tableRows.join('\n')}
</tbody>
</table>`
    : '<p class="empty">基线与目标配置一致，无差异行。</p>';
  const body = [
    head, meta, stats, '<h2>差异明细</h2>', table,
    signatureBlock(['编制', '审核', '日期']),
    '<p class="screen-tip no-print">本文件为自包含正式文档，可直接打印或另存为 PDF。</p>',
  ].join('\n\n');
  return htmlShell('功能配置差异报告', body);
}

/* ---------------- Markdown 差异 ---------------- */

const mdCell = (value) => text(value).replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, '<br>');

const DIFF_SECTIONS = [
  {
    status: 'added', title: '新增功能',
    headers: ['功能ID', '功能名称', '宏', '类型', '优先级', '分类', '目标值', '目标备注'],
    cells: (row, names) => [row.feature.id, row.feature.name, text(row.feature.code).trim(), typeOf(row.feature), row.feature.priority, categoryLabel(names, row.feature.categoryId), displayValue(typeOf(row.feature), row.value), row.note],
  },
  {
    status: 'removed', title: '移除功能',
    headers: ['功能ID', '功能名称', '宏', '类型', '优先级', '分类', '基线值', '基线备注'],
    cells: (row, names) => [row.feature.id, row.feature.name, text(row.feature.code).trim(), typeOf(row.feature), row.feature.priority, categoryLabel(names, row.feature.categoryId), displayValue(typeOf(row.feature), row.baseValue), row.baseNote],
  },
  {
    status: 'changed', title: '参数变更',
    headers: ['功能ID', '功能名称', '宏', '类型', '优先级', '分类', '原值', '新值', '变化', '目标备注'],
    cells: (row, names) => {
      const oldText = displayValue(typeOf(row.feature), row.baseValue);
      const newText = displayValue(typeOf(row.feature), row.value);
      return [row.feature.id, row.feature.name, text(row.feature.code).trim(), typeOf(row.feature), row.feature.priority, categoryLabel(names, row.feature.categoryId), oldText, newText, `${oldText} → ${newText}`, row.note];
    },
  },
  {
    status: 'kept', title: '保留功能',
    headers: ['功能ID', '功能名称', '宏', '类型', '优先级', '分类', '值', '基线备注', '目标备注'],
    cells: (row, names) => [row.feature.id, row.feature.name, text(row.feature.code).trim(), typeOf(row.feature), row.feature.priority, categoryLabel(names, row.feature.categoryId), displayValue(typeOf(row.feature), row.value), row.baseNote, row.note],
  },
];

/** 差异报告 Markdown 文本。 */
export function buildDiffMarkdown(diffCtx) {
  const context = asObject(diffCtx);
  const settings = asObject(context.settings);
  const product = asObject(context.product);
  const names = categoryMap(context.categories);
  const rows = diffRows(context);
  const counts = diffCounts(context.counts, rows);
  const baseLabel = text(context.baseLabel) || '基线配置';
  const targetLabel = text(context.targetLabel) || '目标配置';
  const lines = ['# 功能配置差异报告', ''];
  lines.push(`- **产品**：${mdCell(product.name) || '—'}${product.code ? `（${mdCell(product.code)}）` : ''}`);
  if (product.customer) lines.push(`- **客户**：${mdCell(product.customer)}`);
  lines.push(`- **配置单状态**：${mdCell(statusLabel(product.status))}`);
  if (settings.orgName) lines.push(`- **编制单位**：${mdCell(settings.orgName)}`);
  lines.push(`- **基线**：${mdCell(baseLabel)}`, `- **目标**：${mdCell(targetLabel)}`);
  lines.push(`- **生成时间**：${mdCell(fmtTime(generatedOf(context)))}`, '', '## 差异统计', '');
  lines.push('| 新增 | 移除 | 参数变更 | 保留 | 合计 |', '| ---: | ---: | ---: | ---: | ---: |');
  lines.push(`| ${counts.added} | ${counts.removed} | ${counts.changed} | ${counts.kept} | ${counts.total} |`);
  for (const section of DIFF_SECTIONS) {
    const matched = rows.filter((row) => row.status === section.status);
    lines.push('', `## ${section.title}（${matched.length}）`, '');
    if (!matched.length) {
      lines.push('_无_');
      continue;
    }
    lines.push(`| ${section.headers.join(' | ')} |`, `| ${section.headers.map(() => '---').join(' | ')} |`);
    for (const row of matched) lines.push(`| ${section.cells(row, names).map(mdCell).join(' | ')} |`);
  }
  return lines.join('\n') + '\n';
}

/* ---------------- 功能库 CSV ---------------- */

/** 功能库全量清单 CSV：UTF-8 BOM、RFC 4180、CRLF。 */
export function buildLibraryCsv(ctx) {
  const context = asObject(ctx);
  const features = featureList(context);
  const names = categoryMap(context.categories);
  const byId = featureIndex(features);
  const tree = isTree(features);
  const macros = tree ? resolveTreeMacros(features) : new Map();
  const nameById = new Map(features.map((feature) => [String(feature.id), text(feature.name) || String(feature.id)]));
  const references = (ids) => asArray(ids).map((id) => nameById.get(String(id)) || String(id)).join('、');
  let out = BOM + csvRow([
    '分类', '功能ID', '功能名称', '宏', '类型', '通道', '优先级', '状态', '默认启用', '默认值',
    '前置条件', '依赖功能', '互斥功能', '标签', '负责人', '简介', '说明', '备注',
    ...(tree ? ['父项ID', '父项名称'] : []),
  ]);
  for (const feature of features) {
    out += csvRow([
      categoryLabel(names, feature.categoryId), text(feature.id), text(feature.name),
      text(tree ? macros.get(feature.id) : feature.code).trim(), typeOf(feature), channelGroupText(feature, byId), text(feature.priority),
      FEATURE_STATUS[feature.status] || text(feature.status), feature.defaultIncluded === true ? '是' : '否',
      defaultValueText(feature), references(feature.requires), references(feature.dependencies),
      references(feature.conflicts), asArray(feature.tags).join('、'), text(feature.owner),
      text(feature.summary), text(feature.description), text(feature.note),
      ...(tree ? [text(feature.parentId), nameById.get(feature.parentId) || ''] : []),
    ]);
  }
  return out;
}

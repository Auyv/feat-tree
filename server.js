import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { Store } from './lib/store.js';
import { listAudit, planRestore, publicEntry } from './lib/audit.js';
import {
  MIME,
  HttpError,
  bad,
  notFound,
  conflict,
  nowIso,
  dateStamp,
  cleanFileName,
  lanUrls,
  sendJson,
  sendError,
  sendDownload,
  readBody,
  readJson as parseJsonBody,
} from './lib/http.js';
import {
  resolveLibrary,
  libraryForProduct,
  expandDependencies,
  findConflicts,
  nextCategoryId,
  nextProductId,
  createProductDraft,
  featureType,
} from './lib/logic.js';
import {
  buildJsonConfig,
  buildCHeader,
  buildConfigTableHtml,
  buildConfigCsv,
  buildLibraryCsv,
  diffSelections,
  buildDiffHtml,
  buildDiffMarkdown,
} from './lib/exports.js';
import { writeXlsx } from './lib/xlsx.js';
import { buildTemplateWorkbook, parseTemplateWorkbook } from './lib/legacy-xlsx.js';
import { buildOfflinePack } from './lib/offline-pack.js';
import { analyzeTreeSelection, isBranchFeature, isTree, materializeTree } from './public/js/tree.js';
import { carryTree, migrateLibrary } from './lib/tree-model.js';
import { migrateTreeIds } from './lib/tree-ids.js';
import { buildTreeWorkbook } from './lib/tree-xlsx.js';
import { buildTreeOfflinePack } from './lib/tree-offline.js';
import {
  defaultSelections,
  normalizeFeaturePayload,
  syncConflictLinks,
  materializeParamSelections,
  sanitizeSelections,
  buildImportParse,
  computeProductDiff,
  computeLibraryDiff,
} from './lib/services.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const options = parseArgs(process.argv.slice(2));
const DATA_DIR = options.data ? path.resolve(options.data) : path.join(ROOT, 'data');
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const store = new Store(DATA_DIR);
store.init();
if (store.db.schemaVersion < 3) {
  store.backup();
  if (store.db.schemaVersion < 2) migrateLibrary(store.db, nowIso());
  migrateTreeIds(store.db, store.audit);
  store.writeFile({ ...store.db, auditLog: store.audit });
  store.saved = structuredClone(store.db);
  console.log(`功能库已升级为两位递归编号，共 ${store.db.features.length} 项`);
}

const pendingImports = new Map();
const IMPORT_TTL_MS = 30 * 60 * 1000;

function requireAdmin(req) {
  req.adminChecked = true;
  const pin = store.db.settings.adminPin;
  if (pin && req.headers['x-admin-pin'] !== pin) throw new HttpError(401, '需要工程师口令');
}

const readJson = (req) => parseJsonBody(req, requireAdmin);

function auditContext(req, pathname, undoOf) {
  let signature = '';
  try {
    signature = decodeURIComponent(req.headers['x-audit-actor'] || '').trim();
  } catch {
    /* ignore malformed optional signature */
  }
  const actor = (signature || String(req.auditBy || '').trim() || '未署名').slice(0, 40);
  return { path: pathname, actor, ip: req.socket.remoteAddress || '', targetId: req.targetId, undoOf };
}

function previewRestore(entry) {
  const plan = planRestore(store.db, store.audit, entry);
  if (plan.conflicts.length) return plan;
  for (const change of entry.changes) {
    if (change.kind !== 'products' || !change.before || !change.after) continue;
    if (!change.after.selections && !Object.hasOwn(change.after, 'baseVersionId')) continue;
    const product = plan.next.products.find((item) => item.id === change.id);
    try {
      const validated = sanitizeSelections(plan.next, product, product.selections, { allowConflicts: false });
      if (!isDeepStrictEqual(validated, product.selections)) {
        plan.conflicts.push(`「${product.name}」的通道、依赖或参数与当前版本不一致`);
      }
    } catch (error) {
      plan.conflicts.push(error.message);
    }
  }
  return plan;
}

function publicSettings() {
  const { orgName = '', note = '' } = store.db.settings;
  return { orgName, note };
}

function findProduct(id) {
  const product = store.db.products.find((item) => item.id === id);
  if (!product) throw notFound('配置单不存在');
  return product;
}

function buildCtx(product) {
  const library = libraryForProduct(store.db, product);
  return {
    settings: publicSettings(),
    generatedAt: nowIso(),
    version: library.version,
    product,
    categories: library.categories,
    features: library.features,
    selections: product.selections || {},
    library,
  };
}

function summarizeSelection(selections) {
  return Object.values(selections || {}).filter(
    (entry) => entry?.enabled === true || entry?.value !== undefined || Array.isArray(entry?.values),
  ).length;
}

function touchProduct(product, action, by, summary) {
  const at = nowIso();
  product.updatedAt = at;
  product.revision = (Number(product.revision) || 1) + 1;
  product.history = [...(product.history || []), { at, action, by: by || product.createdBy || '', summary }].slice(-50);
}

function cacheImport(parse) {
  const token = crypto.randomUUID();
  pendingImports.set(token, { parse, at: Date.now() });
  for (const [key, value] of pendingImports) {
    if (Date.now() - value.at > IMPORT_TTL_MS) pendingImports.delete(key);
  }
  return { token, ...parse };
}

function resolveRequestedLibrary(searchParams) {
  const productId = searchParams.get('productId');
  const product = productId ? findProduct(productId) : null;
  const versionId = searchParams.get('versionId');
  const library = product
    ? libraryForProduct(store.db, product)
    : resolveLibrary(store.db, versionId || store.db.libraryVersions.at(-1)?.id);
  return { product, library };
}

/* ------------------------------ 路由 ------------------------------ */

async function handleApi(req, res, url) {
  const { pathname, searchParams } = url;
  const method = req.method;
  const commit = () => store.save(auditContext(req, pathname));

  if (pathname === '/api/audit' && method === 'GET') {
    requireAdmin(req);
    sendJson(res, 200, listAudit(store.audit, searchParams));
    return;
  }

  const auditRoute = /^\/api\/audit\/([a-f0-9-]+)(\/restore)?$/.exec(pathname);
  if (auditRoute && method === (auditRoute[2] ? 'POST' : 'GET')) {
    requireAdmin(req);
    if (method === 'POST') await readJson(req);
    const entry = store.audit.find((item) => item.id === auditRoute[1]);
    if (!entry) throw notFound('审计记录不存在');
    const plan = previewRestore(entry);
    if (method === 'GET') {
      sendJson(res, 200, { entry: plan.entry, changes: entry.changes, conflicts: plan.conflicts });
      return;
    }
    if (plan.conflicts.length) throw conflict(plan.conflicts.join('；'), { conflicts: plan.conflicts });
    const context = auditContext(req, pathname, entry.id);
    for (const change of entry.changes) {
      if (!change.before) continue;
      if (change.kind === 'products') {
        const product = plan.next.products.find((item) => item.id === change.id);
        touchProduct(product, 'restore', context.actor, `还原${entry.action}（${entry.at}）`);
      }
      if (change.kind === 'features' && change.after) {
        plan.next.features.find((feature) => feature.id === change.id).updatedAt = nowIso();
      }
    }
    store.db = plan.next;
    const restored = store.save(context);
    sendJson(res, 200, { ok: true, entry: publicEntry(restored) });
    return;
  }

  if (pathname === '/api/health') {
    sendJson(res, 200, { ok: true, now: nowIso(), appVersion: APP_VERSION });
    return;
  }

  if (pathname === '/api/state' && method === 'GET') {
    sendJson(res, 200, {
      db: { ...store.db, settings: publicSettings() },
      meta: {
        appVersion: APP_VERSION,
        nodeVersion: process.version,
        now: nowIso(),
        pinRequired: Boolean(store.db.settings.adminPin),
        lanUrls: lanUrls(server.address()?.port || 0),
        dataFile: store.file.replace(ROOT + path.sep, ''),
      },
    });
    return;
  }

  if (pathname === '/api/admin/verify' && method === 'POST') {
    const { pin } = await readJson(req);
    const expected = store.db.settings.adminPin;
    if (!expected) {
      sendJson(res, 200, { ok: true, required: false });
      return;
    }
    sendJson(res, expected === pin ? 200 : 401, { ok: expected === pin, required: true });
    return;
  }

  if (pathname === '/api/settings' && method === 'POST') {
    requireAdmin(req);
    const body = await readJson(req);
    const pin = body.adminPin == null ? undefined : String(body.adminPin).trim();
    if (pin && pin.length < 4) throw bad('口令至少 4 位');
    if (body.orgName != null) store.db.settings.orgName = String(body.orgName).trim().slice(0, 60);
    if (body.note != null) store.db.settings.note = String(body.note).trim().slice(0, 500);
    if (pin !== undefined) store.db.settings.adminPin = pin;
    commit();
    sendJson(res, 200, { settings: { ...publicSettings(), hasPin: Boolean(store.db.settings.adminPin) } });
    return;
  }

  if (pathname === '/api/feature' && method === 'POST') {
    requireAdmin(req);
    const body = await readJson(req);
    const existing = body.id ? store.db.features.find((feature) => feature.id === body.id) : null;
    if (body.id && !existing) throw notFound('功能编号已变更或功能已删除，请刷新后重试');
    if (existing && featureType(existing) === 'bool' && body.type && body.type !== 'bool') {
      const refs = store.db.features.filter(
        (feature) =>
          (feature.dependencies || []).includes(existing.id) ||
          (feature.requires || []).includes(existing.id) ||
          (feature.conflicts || []).includes(existing.id),
      );
      if (refs.length) {
        throw bad(`「${existing.name}」正被 ${refs.map((feature) => feature.name).join('、')} 依赖、互斥或作为前置条件，不能改为参数类型`);
      }
    }
    const treeMode = store.db.schemaVersion >= 3 || isTree(store.db.features);
    if (!treeMode && existing && existing.channelCount && body.channelCount === false) {
      const children = store.db.features.filter((feature) => feature.repeatOf === existing.id);
      if (children.length) {
        throw bad(`「${existing.name}」是 ${children.map((feature) => feature.name).join('、')} 的通道计数组，不能取消通道属性`);
      }
    }
    if (!existing && treeMode && body.parentId) {
      const parent = store.db.features.find((feature) => feature.id === body.parentId);
      if (!parent) throw bad('父功能不存在');
      if (!['bool', 'int'].includes(featureType(parent))) throw bad('只有布尔或整数类型的功能项才能配置子功能');
    }
    const feature = normalizeFeaturePayload(store.db, body, existing, store.idPool('features'));
    if (existing && treeMode) {
      if (!isBranchFeature(feature) && store.db.features.some(item => item.parentId === existing.id)) {
        throw bad(`「${existing.name}」下还有子功能，只能选择布尔开关或数量型整数`);
      }
      if (existing.type !== feature.type && isBranchFeature(existing) && isBranchFeature(feature)) {
        const next = store.db.features.map(item => item === existing ? feature : item);
        const updates = [];
        for (const product of store.db.products) {
          if (product.baseVersionId) continue;
          try {
            const selections = carryTree(store.db.features, next, product.selections);
            if (!isDeepStrictEqual(selections, product.selections)) updates.push({ product, selections });
          } catch (error) {
            throw bad(`无法转换工作副本配置单「${product.name}」：${error.message}`);
          }
        }
        for (const { product, selections } of updates) {
          product.selections = selections;
          touchProduct(product, 'update', auditContext(req, pathname).actor, `「${feature.name}」改为 ${feature.type}`);
        }
      }
    }
    if (existing) {
      for (const key of Object.keys(existing)) {
        if (!(key in feature)) delete existing[key];
      }
      Object.assign(existing, feature);
      syncConflictLinks(store.db.features, existing);
    } else {
      store.db.features.push(feature);
      syncConflictLinks(store.db.features, feature);
    }
    commit();
    sendJson(res, 200, { feature });
    return;
  }

  if (pathname === '/api/feature/delete' && method === 'POST') {
    requireAdmin(req);
    const { id } = await readJson(req);
    const index = store.db.features.findIndex((feature) => feature.id === id);
    if (index < 0) throw notFound('功能项不存在');
    const rootFeature = store.db.features[index];
    const treeMode = isTree(store.db.features);
    const removalIds = new Set([id]);

    if (treeMode) {
      const childrenByParent = new Map();
      for (const feature of store.db.features) {
        const parent = feature.parentId || '';
        if (!childrenByParent.has(parent)) childrenByParent.set(parent, []);
        childrenByParent.get(parent).push(feature);
      }
      const stack = [id];
      while (stack.length) {
        const current = stack.pop();
        for (const child of childrenByParent.get(current) || []) {
          if (removalIds.has(child.id)) continue;
          removalIds.add(child.id);
          stack.push(child.id);
        }
      }
    } else {
      const channelChildren = store.db.features.filter((feature) => feature.repeatOf === id);
      if (channelChildren.length) {
        throw conflict(`无法删除：功能「${rootFeature.name}」是 ${channelChildren.map((f) => f.name).join('、')} 的通道计数组，请先处理这些通道字段`);
      }
    }

    const removedFeatures = store.db.features.filter((feature) => removalIds.has(feature.id));
    const survivors = store.db.features.filter((feature) => !removalIds.has(feature.id));
    const removedName = (refId) => removedFeatures.find((feature) => feature.id === refId)?.name || refId;
    const referenceBlockers = [];
    for (const feature of survivors) {
      const dependencyHits = (feature.dependencies || []).filter((refId) => removalIds.has(refId));
      const requireHits = (feature.requires || []).filter((refId) => removalIds.has(refId));
      if (dependencyHits.length) referenceBlockers.push(`「${feature.name}」依赖 ${dependencyHits.map((refId) => `「${removedName(refId)}」`).join('、')}`);
      if (requireHits.length) referenceBlockers.push(`「${feature.name}」以 ${requireHits.map((refId) => `「${removedName(refId)}」`).join('、')} 为前置条件`);
    }
    if (referenceBlockers.length) {
      throw conflict(`无法递归删除：${referenceBlockers.join('；')}，请先解除这些引用`);
    }

    store.db.features = survivors;
    for (const feature of store.db.features) {
      feature.conflicts = (feature.conflicts || []).filter((otherId) => !removalIds.has(otherId));
      feature.dependencies = (feature.dependencies || []).filter((otherId) => !removalIds.has(otherId));
      feature.requires = (feature.requires || []).filter((otherId) => !removalIds.has(otherId));
    }
    const matchesDeleted = (key) => removalIds.has(String(key).split('@')[0]);
    const affected = store.db.products.filter((product) => Object.keys(product.selections || {}).some(matchesDeleted));
    const actor = auditContext(req, pathname).actor;
    for (const product of store.db.products) {
      if (product.baseVersionId || !Object.keys(product.selections || {}).some(matchesDeleted)) continue;
      if (treeMode) product.selections = materializeTree(store.db.features, product.selections);
      else delete product.selections[id];
      touchProduct(product, 'update', actor, `功能库删除「${rootFeature.name}」`);
    }
    commit();
    sendJson(res, 200, {
      ok: true,
      removedCount: removedFeatures.length,
      removed: removedFeatures.map((feature) => ({ id: feature.id, name: feature.name })),
      affectedProducts: affected.map((product) => product.name),
    });
    return;
  }

  if (pathname === '/api/category' && method === 'POST') {
    requireAdmin(req);
    const body = await readJson(req);
    const name = String(body.name || '').trim();
    if (!name) throw bad('分类名称不能为空');
    if (name.length > 40) throw bad('分类名称不能超过 40 个字符');
    const existing = body.id ? store.db.categories.find((category) => category.id === body.id) : null;
    if (store.db.categories.some((category) => category.id !== existing?.id && category.name === name)) {
      throw bad('分类名称已存在');
    }
    if (existing) {
      existing.name = name;
      existing.description = String(body.description ?? existing.description ?? '').trim().slice(0, 200);
      if (body.order != null) existing.order = Number(body.order) || existing.order;
    } else {
      const maxOrder = Math.max(0, ...store.db.categories.map((category) => category.order || 0));
      store.db.categories.push({
        id: nextCategoryId(store.idPool('categories')),
        name,
        order: body.order != null ? Number(body.order) : maxOrder + 10,
        description: String(body.description || '').trim().slice(0, 200),
      });
    }
    commit();
    sendJson(res, 200, { categories: store.db.categories });
    return;
  }

  if (pathname === '/api/category/delete' && method === 'POST') {
    requireAdmin(req);
    const { id } = await readJson(req);
    const used = store.db.features.filter((feature) => feature.categoryId === id);
    if (used.length) throw bad(`该分类下还有 ${used.length} 个功能项，请先移动或删除`);
    store.db.categories = store.db.categories.filter((category) => category.id !== id);
    commit();
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/category/reorder' && method === 'POST') {
    requireAdmin(req);
    const { order } = await readJson(req);
    if (!Array.isArray(order)) throw bad('参数错误');
    order.forEach((id, index) => {
      const category = store.db.categories.find((item) => item.id === id);
      if (category) category.order = (index + 1) * 10;
    });
    commit();
    sendJson(res, 200, { categories: store.db.categories });
    return;
  }

  if (pathname === '/api/library/publish' && method === 'POST') {
    requireAdmin(req);
    const body = await readJson(req);
    const version = String(body.version || '').trim();
    if (!version) throw bad('请填写版本号');
    if (store.db.libraryVersions.some((item) => item.version === version)) throw bad(`版本号 ${version} 已存在`);
    if (!store.db.features.length) throw bad('功能库为空，无法发布');
    if (isTree(store.db.features)) {
      try {
        materializeTree(store.db.features, {});
      } catch (error) {
        throw bad(`功能树配置无效：${error.message}`);
      }
    }
    let maxSeq = 0;
    for (const item of store.idPool('libraryVersions')) {
      const match = /^LV-(\d+)$/.exec(item.id || '');
      if (match) maxSeq = Math.max(maxSeq, Number(match[1]));
    }
    const record = {
      id: `LV-${String(maxSeq + 1).padStart(3, '0')}`,
      version,
      note: String(body.note || '').trim().slice(0, 500),
      createdAt: nowIso(),
      createdBy: String(body.by || '').trim().slice(0, 40),
      featureCount: store.db.features.length,
      snapshot: {
        categories: structuredClone(store.db.categories),
        features: structuredClone(store.db.features),
      },
    };
    store.db.libraryVersions.push(record);
    commit();
    const { snapshot, ...meta } = record;
    sendJson(res, 200, { version: meta, featureCount: record.featureCount });
    return;
  }

  if (pathname === '/api/library/diff' && method === 'GET') {
    const fromVersion = store.db.libraryVersions.find((item) => item.id === searchParams.get('from'));
    const toVersion = store.db.libraryVersions.find((item) => item.id === searchParams.get('to'));
    if (!fromVersion || !toVersion) throw notFound('版本不存在');
    const { counts, rows } = computeLibraryDiff(fromVersion, toVersion);
    sendJson(res, 200, {
      from: { id: fromVersion.id, version: fromVersion.version, createdAt: fromVersion.createdAt },
      to: { id: toVersion.id, version: toVersion.version, createdAt: toVersion.createdAt },
      counts,
      rows,
    });
    return;
  }

  if (pathname === '/api/product' && method === 'POST') {
    const body = await readJson(req);
    if (!body.id) {
      const draft = createProductDraft({ ...store.db, products: store.idPool('products') }, {
        name: body.name,
        code: body.code,
        customer: body.customer,
        note: body.note,
        baseVersionId: body.baseVersionId,
        selections: body.selections && sanitizeSelections(store.db, body, body.selections, { allowConflicts: true }),
      });
      draft.createdBy = String(body.createdBy || '').slice(0, 40);
      draft.history[0].by = draft.createdBy;
      store.db.products.push(draft);
      commit();
      sendJson(res, 200, { product: draft });
      return;
    }

    const original = findProduct(body.id);
    const product = structuredClone(original);
    if (body.revision != null && Number(body.revision) !== Number(product.revision)) {
      throw conflict('配置单已被其他人修改，请刷新后重试', { current: product });
    }
    const library = libraryForProduct(store.db, product);
    if (body.name != null) {
      const name = String(body.name).trim();
      if (!name) throw bad('产品名称不能为空');
      product.name = name.slice(0, 80);
    }
    if (body.code != null) product.code = String(body.code).trim().slice(0, 40);
    if (body.customer != null) product.customer = String(body.customer).trim().slice(0, 60);
    if (body.note != null) product.note = String(body.note).trim().slice(0, 1000);
    if (body.selections != null) {
      product.selections = sanitizeSelections(store.db, product, body.selections, { allowConflicts: false, library });
    }

    const nextStatus = ['draft', 'submitted', 'confirmed', 'archived'].includes(body.status) ? body.status : product.status;
    if (['confirmed', 'archived'].includes(nextStatus) && nextStatus !== product.status) requireAdmin(req);
    if (nextStatus !== product.status) {
      const previous = product.status;
      product.status = nextStatus;
      if (nextStatus === 'submitted') product.submittedAt = nowIso();
      touchProduct(
        product,
        nextStatus === 'submitted' ? 'submit' : nextStatus === 'confirmed' ? 'confirm' : 'status',
        body.by,
        `状态由 ${previous} 变更为 ${nextStatus}`,
      );
    } else {
      touchProduct(product, 'update', body.by, `保存配置（已选 ${summarizeSelection(product.selections)} 项）`);
    }
    Object.assign(original, product);
    commit();
    sendJson(res, 200, { product, warnings: [] });
    return;
  }

  if (pathname === '/api/product/delete' && method === 'POST') {
    requireAdmin(req);
    const { id } = await readJson(req);
    const index = store.db.products.findIndex((product) => product.id === id);
    if (index < 0) throw notFound('配置单不存在');
    store.db.products.splice(index, 1);
    commit();
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/product/duplicate' && method === 'POST') {
    requireAdmin(req);
    const body = await readJson(req);
    const source = findProduct(body.id);
    const now = nowIso();
    const copy = {
      ...structuredClone(source),
      id: nextProductId(store.idPool('products')),
      name: String(body.name || `${source.name} 副本`).slice(0, 80),
      status: 'draft',
      revision: 1,
      createdAt: now,
      updatedAt: now,
      submittedAt: null,
      history: [{ at: now, action: 'create', by: body.by || '', summary: `复制自 ${source.name}` }],
    };
    store.db.products.push(copy);
    commit();
    sendJson(res, 200, { product: copy });
    return;
  }

  if (pathname === '/api/product/upgrade' && method === 'POST') {
    requireAdmin(req);
    const body = await readJson(req);
    const product = findProduct(body.id);
    const target = store.db.libraryVersions.find((item) => item.id === body.versionId);
    if (!target) throw notFound('目标版本不存在');
    if (target.id === product.baseVersionId) throw bad('配置单已基于该版本');
    const oldLibrary = libraryForProduct(store.db, product);
    const oldSelections = product.selections || {};
    const newLibrary = resolveLibrary(store.db, target.id);
    const newIds = new Set(newLibrary.features.map((feature) => feature.id));
    let selections;
    let addedCount = 0;
    let removedCount = 0;

    if (isTree(newLibrary.features) || isTree(oldLibrary.features)) {
      try {
        const carried = carryTree(oldLibrary.features, newLibrary.features, oldSelections);
        const analyzed = analyzeTreeSelection(newLibrary.features, carried);
        selections = analyzed.selections;
        addedCount = analyzed.autoAdded.length;
      } catch (error) {
        throw bad(`配置单无法升级到新功能树：${error.message}`);
      }
      const mappedLegacy = new Set(newLibrary.features.map((feature) => feature.legacyId).filter(Boolean));
      removedCount = Object.keys(oldSelections).filter((key) => {
        const id = key.split('@')[0];
        return !newIds.has(key) && !newIds.has(id) && !mappedLegacy.has(id);
      }).length;
    } else {
      const carried = {};
      for (const [id, entry] of Object.entries(oldSelections)) {
        const feature = newLibrary.features.find((item) => item.id === id);
        if (!feature) continue;
        if (featureType(feature) === 'bool') {
          if (entry?.enabled === true) carried[id] = { enabled: true, note: entry.note || '' };
        } else {
          carried[id] = { value: entry?.value, values: entry?.values, note: entry.note || '' };
        }
      }
      const expanded = expandDependencies(
        newLibrary.features,
        Object.keys(carried).filter((id) => featureType(newLibrary.features.find((feature) => feature.id === id)) === 'bool'),
      );
      selections = {};
      for (const id of expanded.ids) selections[id] = { enabled: true, note: carried[id]?.note || '' };
      Object.assign(selections, materializeParamSelections(newLibrary.features, carried));
      addedCount = expanded.added.length;
      removedCount = Object.keys(oldSelections).filter((id) => !newIds.has(id)).length;
    }

    product.selections = selections;
    product.baseVersionId = target.id;
    product.baseVersion = target.version;
    touchProduct(product, 'upgrade', body.by, `基准升级到 ${target.version}，自动补全 ${addedCount} 个依赖，${removedCount} 个功能在新版本中不存在`);
    commit();
    const diff = diffSelections({
      features: newLibrary.features,
      baseFeatures: oldLibrary.features,
      baseSelections: oldSelections,
      targetSelections: selections,
    });
    sendJson(res, 200, {
      product,
      diff: { ...diff, baseLabel: `${oldLibrary.version.version}`, targetLabel: target.version },
      added: addedCount,
      removed: removedCount,
    });
    return;
  }

  const diffMatch = /^\/api\/product\/([^/]+)\/diff$/.exec(pathname);
  if (diffMatch && method === 'GET') {
    const product = findProduct(decodeURIComponent(diffMatch[1]));
    const diff = computeProductDiff(store.db, product, searchParams.get('base'));
    const format = searchParams.get('format');
    const generatedAt = nowIso();
    const ctx = {
      settings: publicSettings(),
      generatedAt,
      product,
      categories: diff.library.categories,
      features: diff.library.features,
      baseLabel: diff.baseLabel,
      targetLabel: diff.targetLabel,
      rows: diff.rows,
      counts: diff.counts,
    };
    if (format === 'html') {
      sendDownload(res, `${cleanFileName(product.name)}_功能差异报告_${dateStamp()}.html`, buildDiffHtml(ctx), 'text/html; charset=utf-8');
      return;
    }
    if (format === 'md') {
      sendDownload(res, `${cleanFileName(product.name)}_功能差异报告_${dateStamp()}.md`, buildDiffMarkdown(ctx), 'text/markdown; charset=utf-8');
      return;
    }
    sendJson(res, 200, { ...diff, generatedAt });
    return;
  }

  const exportMatch = /^\/api\/product\/([^/]+)\/export$/.exec(pathname);
  if (exportMatch && method === 'GET') {
    const product = findProduct(decodeURIComponent(exportMatch[1]));
    const format = (searchParams.get('format') || 'json').toLowerCase();
    const ctx = buildCtx(product);
    const baseName = `${cleanFileName(product.name)}_功能配置_${dateStamp()}`;
    switch (format) {
      case 'json':
        sendDownload(res, `${baseName}.json`, buildJsonConfig(ctx), 'application/json; charset=utf-8');
        return;
      case 'c':
        sendDownload(res, `${baseName}.h`, buildCHeader(ctx), 'text/plain; charset=utf-8');
        return;
      case 'html':
        sendDownload(res, `${baseName}.html`, buildConfigTableHtml(ctx), 'text/html; charset=utf-8');
        return;
      case 'csv':
        sendDownload(res, `${baseName}.csv`, buildConfigCsv(ctx), 'text/csv; charset=utf-8');
        return;
      case 'xlsx': {
        const workbook = isTree(ctx.library.features)
          ? buildTreeWorkbook({ library: ctx.library, product, settings: publicSettings() })
          : buildTemplateWorkbook({ library: ctx.library, product, settings: publicSettings(), defaultSelections });
        sendDownload(res, `${baseName}.xlsx`, writeXlsx(workbook), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        return;
      }
      default:
        throw bad('不支持的导出格式');
    }
  }

  if (pathname === '/api/template/xlsx' && method === 'GET') {
    const { product, library } = resolveRequestedLibrary(searchParams);
    const workbook = isTree(library.features)
      ? buildTreeWorkbook({ library, product, settings: publicSettings() })
      : buildTemplateWorkbook({ library, product, settings: publicSettings(), defaultSelections });
    const name = `${cleanFileName(product ? product.name : `功能配置表_${library.version.version}`)}_${product ? '配置表_' : ''}${dateStamp()}.xlsx`;
    sendDownload(res, name, writeXlsx(workbook), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return;
  }

  if (pathname === '/api/template/html' && method === 'GET') {
    const { product, library } = resolveRequestedLibrary(searchParams);
    const ctx = {
      settings: publicSettings(),
      generatedAt: nowIso(),
      version: library.version,
      product: product
        ? { id: product.id, name: product.name, code: product.code, customer: product.customer, note: product.note }
        : { id: '', name: '新建产品', code: '', customer: '', note: '' },
      categories: library.categories,
      features: library.features,
      selections: product ? product.selections : defaultSelections(library),
    };
    const html = isTree(library.features) ? buildTreeOfflinePack(ctx) : buildOfflinePack(ctx);
    sendDownload(res, `${cleanFileName(ctx.product.name)}_离线填写包_${dateStamp()}.html`, html, 'text/html; charset=utf-8');
    return;
  }

  if (pathname === '/api/import/xlsx' && method === 'POST') {
    requireAdmin(req);
    const buffer = await readBody(req);
    if (!buffer.length) throw bad('未收到文件内容');
    const filename = searchParams.get('filename') || 'upload.xlsx';
    let parsed;
    try {
      parsed = parseTemplateWorkbook(buffer);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw bad(`Excel 解析失败：${error.message}`);
    }
    const parse = buildImportParse(store.db, {
      source: 'xlsx',
      fileName: filename,
      meta: parsed.meta,
      entries: parsed.entries,
      rows: parsed.rows,
      fallbackVersionId: searchParams.get('versionId'),
    });
    sendJson(res, 200, cacheImport(parse));
    return;
  }

  if (pathname === '/api/import/json' && method === 'POST') {
    requireAdmin(req);
    const body = await readJson(req);
    const data = body.data || body;
    if (!data || !Array.isArray(data.selected)) throw bad('JSON 格式不正确：缺少 selected 数组');
    const entries = data.selected.map((item) => ({
      id: String(item.id || ''),
      code: String(item.code || ''),
      name: String(item.name || ''),
      selected: item.enabled === true || Number(item.value) === 1,
      enabled: item.enabled,
      value: item.value,
      note: String(item.note || '').slice(0, 500),
    }));
    const parse = buildImportParse(store.db, {
      source: 'json',
      fileName: data.fileName || '离线填写结果.json',
      meta: {
        productId: data.productId || '',
        productName: data.productName || '',
        baseVersionId: data.baseVersionId || '',
        baseVersion: data.baseVersion || '',
        customer: data.customer || '',
        productCode: data.productCode || '',
      },
      entries,
      fallbackVersionId: null,
    });
    sendJson(res, 200, cacheImport(parse));
    return;
  }

  if (pathname === '/api/import/apply' && method === 'POST') {
    requireAdmin(req);
    const body = await readJson(req);
    const cached = pendingImports.get(body.token);
    if (!cached) throw bad('导入结果已过期，请重新上传文件');
    const parse = cached.parse;
    const library = resolveLibrary(store.db, parse.baseVersionId);
    const features = library.features;
    let selections;
    let conflicts;
    let enabledCount = 0;

    if (isTree(features)) {
      const analyzed = analyzeTreeSelection(features, parse.selections || {});
      selections = analyzed.selections;
      conflicts = analyzed.conflicts;
      enabledCount = Object.values(selections).filter((entry) => entry?.enabled === true).length;
    } else {
      const byId = new Map(features.map((feature) => [feature.id, feature]));
      const boolIds = Object.keys(parse.selections || {}).filter((id) => byId.get(id) && featureType(byId.get(id)) === 'bool');
      const expanded = expandDependencies(features, boolIds);
      selections = {};
      for (const id of expanded.ids) selections[id] = { enabled: true, note: parse.selections[id]?.note || '' };
      Object.assign(selections, materializeParamSelections(features, parse.selections || {}));
      conflicts = findConflicts(features, expanded.ids);
      enabledCount = expanded.ids.size;
    }

    const now = nowIso();
    const by = String(body.by || '').slice(0, 40);
    const warnings = [];
    const mode = body.mode === 'update' ? 'update' : body.mode === 'new' ? 'new' : parse.productId ? 'update' : 'new';
    let product = mode === 'update' ? store.db.products.find((item) => item.id === (body.productId || parse.productId)) || null : null;

    if (product) {
      product.selections = selections;
      product.baseVersionId = library.version.id;
      product.baseVersion = library.version.version;
      if (body.name) product.name = String(body.name).slice(0, 80);
      product.status = 'submitted';
      product.submittedAt = now;
      touchProduct(product, 'import', by, `导入${parse.source === 'xlsx' ? ' Excel' : '离线包'}，已选 ${enabledCount} 项`);
      warnings.push('已更新已有配置单，原配置已被覆盖（历史记录中保留操作痕迹）。');
    } else {
      product = createProductDraft({ ...store.db, products: store.idPool('products') }, {
        name: body.name || parse.productName || '导入的配置单',
        code: body.code || parse.productCode,
        customer: body.customer || parse.customer,
        note: '',
        baseVersionId: library.version.id,
        selections,
      });
      product.selections = selections;
      product.status = 'submitted';
      product.submittedAt = now;
      product.createdBy = by;
      product.history.push({ at: now, action: 'import', by, summary: `导入${parse.source === 'xlsx' ? ' Excel' : ' 离线包'}` });
      store.db.products.push(product);
    }

    commit();
    pendingImports.delete(body.token);
    const nameOf = (key) => {
      const [id, suffix] = String(key).split('@');
      const name = features.find((feature) => feature.id === id)?.name || id;
      return suffix ? `${name}@${suffix}` : name;
    };
    sendJson(res, 200, {
      product,
      warnings,
      conflicts: conflicts.map((pair) => ({ a: nameOf(pair.a), b: nameOf(pair.b) })),
    });
    return;
  }

  if (pathname === '/api/library/export' && method === 'GET') {
    const format = (searchParams.get('format') || 'csv').toLowerCase();
    const library = resolveLibrary(store.db, searchParams.get('versionId') || store.db.libraryVersions.at(-1)?.id);
    const ctx = {
      settings: publicSettings(),
      generatedAt: nowIso(),
      version: library.version,
      categories: library.categories,
      features: library.features,
    };
    if (format === 'csv') {
      sendDownload(res, `功能库_${library.version.version}_${dateStamp()}.csv`, buildLibraryCsv(ctx), 'text/csv; charset=utf-8');
      return;
    }
    if (format === 'json') {
      sendDownload(
        res,
        `功能库_${library.version.version}_${dateStamp()}.json`,
        JSON.stringify({ version: library.version, categories: library.categories, features: library.features }, null, 2),
        'application/json; charset=utf-8',
      );
      return;
    }
    throw bad('不支持的导出格式');
  }

  if (pathname === '/api/backup/list' && method === 'GET') {
    requireAdmin(req);
    sendJson(res, 200, { backups: store.listBackups().map(({ name, size, at }) => ({ name, size, at })) });
    return;
  }

  const backupMatch = /^\/api\/backup\/([\w.-]+\.json)$/.exec(pathname);
  if (backupMatch && method === 'GET') {
    requireAdmin(req);
    const name = backupMatch[1];
    const file = path.join(store.backupDir, name);
    if (!fs.existsSync(file)) throw notFound('备份不存在');
    sendDownload(res, name, fs.readFileSync(file), 'application/json; charset=utf-8');
    return;
  }

  throw notFound('接口不存在');
}

async function handleStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  const resolved = path.resolve(path.join(PUBLIC_DIR, pathname));
  if (!resolved.startsWith(path.resolve(PUBLIC_DIR) + path.sep)) throw notFound();
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) throw notFound('页面不存在');
  const ext = path.extname(resolved).toLowerCase();
  const data = fs.readFileSync(resolved);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': data.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else if (req.method === 'GET' || req.method === 'HEAD') await handleStatic(req, res, url);
    else throw notFound();
  } catch (error) {
    if (!res.headersSent) sendError(res, error);
    else res.end();
  }
});

function parseArgs(argv) {
  const parsed = { port: 60001, host: '0.0.0.0', open: false, data: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port' || arg === '-p') parsed.port = Number(argv[++i]) || parsed.port;
    else if (arg === '--host') parsed.host = argv[++i] || parsed.host;
    else if (arg === '--data') parsed.data = argv[++i] || '';
    else if (arg === '--open') parsed.open = true;
    else if (arg === '--help' || arg === '-h') parsed.help = true;
  }
  return parsed;
}

if (options.help) {
  console.log('用法：node server.js [--port 60001] [--host 0.0.0.0] [--data ./data] [--open]');
  process.exit(0);
}

let attempts = 0;
function listen(port) {
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE' && attempts < 10) {
      attempts += 1;
      console.log(`端口 ${port} 被占用，尝试 ${port + 1} ...`);
      setTimeout(() => listen(port + 1), 100);
    } else {
      console.error('启动失败：', error.message);
      process.exit(1);
    }
  });
  server.listen(port, options.host, () => {
    const actual = server.address().port;
    const urls = lanUrls(actual);
    console.log('');
    console.log('  ┌──────────────────────────────────────────────────────────┐');
    console.log('  │                    FeatTree · 已启动                       │');
    console.log('  └──────────────────────────────────────────────────────────┘');
    console.log(`   本机访问   http://localhost:${actual}`);
    for (const address of urls) console.log(`   局域网访问 ${address}`);
    console.log(`   数据文件   ${store.file}`);
    console.log('');
    console.log('   把「局域网访问」地址发给产品经理，即可在浏览器中填写配置单。');
    console.log('   按 Ctrl+C 停止服务。');
    console.log('');
    if (options.open) exec(`start "" "http://localhost:${actual}"`);
  });
}

listen(options.port);

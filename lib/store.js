import fs from 'node:fs';
import path from 'node:path';
import { createSeedDb } from './seed.js';
import { recordChanges } from './audit.js';

const MAX_BACKUPS = 60;
const BACKUP_MIN_INTERVAL_MS = 60 * 1000;

/**
 * JSON 文件存储：原子写入 + 滚动备份 + 损坏恢复。
 */
export class Store {
  constructor(dataDir) {
    this.dir = dataDir;
    this.file = path.join(dataDir, 'db.json');
    this.backupDir = path.join(dataDir, 'backups');
    this.db = null;
    this.audit = [];
    this.lastBackupAt = 0;
  }

  init() {
    fs.mkdirSync(this.backupDir, { recursive: true });
    const created = !fs.existsSync(this.file);
    if (created) {
      this.db = createSeedDb();
    } else this.load();
    // Keep the journal out of public state, exports and working copies.
    this.audit = this.db.auditLog ?? [];
    if (!Array.isArray(this.audit)) throw new Error('审计记录格式错误');
    delete this.db.auditLog;
    this.normalize();
    this.saved = JSON.parse(JSON.stringify(this.db));
    if (created) this.writeFile(this.saved);
    return { created };
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      this.db = JSON.parse(raw);
      this.normalize();
    } catch (error) {
      // 文件损坏时尝试最近一份备份，避免直接丢数据
      const backup = this.listBackups()[0];
      if (!backup) throw new Error(`数据库读取失败且无可用备份：${error.message}`);
      const broken = `${this.file}.broken-${Date.now()}`;
      fs.copyFileSync(this.file, broken);
      this.db = JSON.parse(fs.readFileSync(backup.path, 'utf8'));
      this.writeFile(this.db);
    }
  }

  normalize() {
    const db = this.db;
    db.schemaVersion = db.schemaVersion || 1;
    db.settings = db.settings || {};
    if (typeof db.settings.orgName !== 'string') db.settings.orgName = '';
    if (typeof db.settings.adminPin !== 'string') db.settings.adminPin = '';
    for (const key of ['categories', 'features', 'libraryVersions', 'products']) {
      if (!Array.isArray(db[key])) db[key] = [];
    }
    for (const feature of db.features) normalizeFeature(feature);
    for (const version of db.libraryVersions) {
      for (const feature of version.snapshot?.features || []) normalizeFeature(feature);
    }
    for (const product of db.products) {
      product.selections = product.selections && typeof product.selections === 'object' ? product.selections : {};
      product.history = Array.isArray(product.history) ? product.history : [];
      product.revision = Number(product.revision) || 1;
    }
  }

  idPool(kind) {
    // Avoid reusing the highest deleted ID while its deletion can still be reversed.
    const pool = [...this.db[kind]];
    for (const e of this.audit) for (const c of e.changes) if (c.kind === kind && !c.after) pool.push({ id: c.id });
    return pool;
  }

  save(context) {
    try {
      this.normalize();
      const current = JSON.parse(JSON.stringify(this.db));
      const entry = recordChanges(this.saved, current, context);
      if (!entry && context.undoOf) throw new Error('没有可还原的变更');
      const audit = entry ? [...this.audit, entry] : this.audit;
      this.backup();
      // One atomic rename commits both the operation and its audit record.
      this.writeFile({ ...current, auditLog: audit });
      this.saved = current;
      this.audit = audit;
      return entry;
    } catch (error) {
      this.db = structuredClone(this.saved);
      throw error;
    }
  }

  writeFile(db) {
    const tmp = `${this.file}.tmp-${process.pid}`;
    const text = `${JSON.stringify(db, null, 2)}\n`;
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, text, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.file);
  }

  backup() {
    if (!fs.existsSync(this.file)) return;
    const now = Date.now();
    if (now - this.lastBackupAt < BACKUP_MIN_INTERVAL_MS) return;
    this.lastBackupAt = now;
    const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(this.file, path.join(this.backupDir, `db-${stamp}.json`));
    const backups = this.listBackups();
    for (const old of backups.slice(MAX_BACKUPS)) {
      try {
        fs.unlinkSync(old.path);
      } catch {
        /* 忽略清理失败 */
      }
    }
  }

  listBackups() {
    if (!fs.existsSync(this.backupDir)) return [];
    return fs
      .readdirSync(this.backupDir)
      .filter((name) => name.startsWith('db-') && name.endsWith('.json'))
      .map((name) => {
        const full = path.join(this.backupDir, name);
        const stat = fs.statSync(full);
        return { name, path: full, size: stat.size, at: stat.mtime.toISOString() };
      })
      .sort((a, b) => b.name.localeCompare(a.name));
  }

  snapshot() {
    return structuredClone(this.db);
  }
}

const FEATURE_TYPES = new Set(['bool', 'int', 'string']);

function normalizeFeature(feature) {
  if (!FEATURE_TYPES.has(feature.type)) feature.type = 'bool';
  feature.requires = Array.isArray(feature.requires) ? feature.requires : [];
  feature.dependencies = Array.isArray(feature.dependencies) ? feature.dependencies : [];
  feature.conflicts = Array.isArray(feature.conflicts) ? feature.conflicts : [];
  feature.tags = Array.isArray(feature.tags) ? feature.tags : [];
  feature.defaultIncluded = Boolean(feature.defaultIncluded);
  feature.status = feature.status || 'active';
  feature.priority = feature.priority || 'P2';
  if (typeof feature.parentId !== 'string' || !feature.parentId) delete feature.parentId;
  feature.channelCount = Boolean(feature.channelCount);
  if (feature.channelCount) {
    feature.channelLabel = String(feature.channelLabel || 'CH').slice(0, 8);
    const max = Number(feature.channelMax);
    feature.channelMax = Number.isFinite(max) && max > 0 ? Math.min(Math.floor(max), 32) : 8;
    if (feature.type !== 'int') feature.type = 'int';
    if (feature.min == null || Number(feature.min) < 0) feature.min = 0;
    if (feature.max == null || Number(feature.max) < feature.channelMax) feature.max = feature.channelMax;
  } else {
    delete feature.channelLabel;
    delete feature.channelMax;
  }
  function normalizeRepeatOf() {
    if (feature.repeatOf && typeof feature.repeatOf === 'string') return;
    delete feature.repeatOf;
  }
  normalizeRepeatOf();
  if (feature.type === 'int') {
    const value = Number(feature.defaultValue);
    feature.defaultValue = Number.isFinite(value) ? value : 0;
    for (const key of ['min', 'max', 'step']) {
      if (feature[key] != null && feature[key] !== '') feature[key] = Number(feature[key]);
      else delete feature[key];
    }
    feature.unit = feature.unit == null ? '' : String(feature.unit);
  } else if (feature.type === 'string') {
    feature.defaultValue = feature.defaultValue == null ? '' : String(feature.defaultValue);
    if (feature.maxLength != null && feature.maxLength !== '') feature.maxLength = Number(feature.maxLength);
    else delete feature.maxLength;
    feature.placeholder = feature.placeholder == null ? '' : String(feature.placeholder);
  } else {
    delete feature.defaultValue;
    delete feature.min;
    delete feature.max;
    delete feature.step;
    delete feature.unit;
    delete feature.maxLength;
    delete feature.placeholder;
  }
}

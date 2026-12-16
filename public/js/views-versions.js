import {
  state,
  api,
  icon,
  esc,
  fmtDate,
  fmtDateTime,
  toast,
  ensureAdmin,
  requestRefresh,
  openModal,
  sortCats,
} from './core.js';

function featureSignature(feature) {
  return JSON.stringify({
    type: feature.type || 'bool',
    name: feature.name,
    code: feature.code,
    categoryId: feature.categoryId,
    priority: feature.priority,
    status: feature.status,
    summary: feature.summary,
    defaultIncluded: feature.defaultIncluded,
    defaultValue: feature.defaultValue,
    min: feature.min,
    max: feature.max,
    step: feature.step,
    unit: feature.unit,
    maxLength: feature.maxLength,
    placeholder: feature.placeholder,
    dependencies: feature.dependencies || [],
    conflicts: feature.conflicts || [],
    requires: feature.requires || [],
  });
}

function computeChanges(current, snapshot) {
  const currentMap = new Map(current.map((feature) => [feature.id, feature]));
  const snapshotMap = new Map(snapshot.map((feature) => [feature.id, feature]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const feature of current) {
    const before = snapshotMap.get(feature.id);
    if (!before) added.push(feature);
    else if (featureSignature(before) !== featureSignature(feature)) changed.push(feature);
  }
  for (const feature of snapshot) {
    if (!currentMap.has(feature.id)) removed.push(feature);
  }
  return { added, removed, changed };
}

function suggestVersion(latest) {
  if (!latest?.version) return '1.0';
  const parts = String(latest.version).split('.');
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (/^\d+$/.test(parts[i])) {
      parts[i] = String(Number(parts[i]) + 1);
      return parts.join('.');
    }
  }
  return `${latest.version}.1`;
}

export function renderVersions() {
  const versions = [...state.db.libraryVersions].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const latest = versions[0];
  const changes = latest ? computeChanges(state.db.features, latest.snapshot.features || []) : { added: state.db.features, removed: [], changed: [] };
  const dirtyCount = changes.added.length + changes.removed.length + changes.changed.length;

  const rows = versions
    .map((version, index) => {
      const previous = versions[index + 1];
      return `
      <div class="version-line">
        <span class="vbadge">v${esc(version.version)}</span>
        <div class="grow">
          <div class="note">${esc(version.note || '无版本说明')}</div>
          <div class="when">${fmtDateTime(version.createdAt)} 发布 · ${version.featureCount} 项功能${version.createdBy ? ` · ${esc(version.createdBy)}` : ''}</div>
          <div style="display:flex;gap:6px;margin-top:9px;flex-wrap:wrap">
            <a class="btn sm" href="/api/template/xlsx?versionId=${esc(version.id)}">${icon('download')} Excel 模板</a>
            <a class="btn sm" href="/api/template/html?versionId=${esc(version.id)}">${icon('fileText')} 离线填写包</a>
            ${
              previous
                ? `<a class="btn sm ghost" href="#/version-diff?from=${esc(previous.id)}&to=${esc(version.id)}">${icon('compare')} 与 v${esc(previous.version)} 对比</a>`
                : ''
            }
          </div>
        </div>
      </div>`;
    })
    .join('');

  return {
    html: `
      <div class="page-head">
        <div>
          <h1>版本管理</h1>
          <p class="sub">发布版本会把当前功能库固化为快照，产品经理据此填写配置单；后续研发迭代不影响历史配置。</p>
        </div>
        <div class="actions">
          <a class="btn" href="/api/library/export?format=csv">${icon('download')} 导出功能库</a>
          <button class="btn primary" data-act="publish">${icon('tag')} 发布新版本</button>
        </div>
      </div>

      <div class="card" style="margin-bottom:16px">
        <div class="card-head">
          <h3>当前工作副本</h3>
          <div class="actions"><a class="btn sm ghost" href="#/features">维护功能库 ${icon('arrowRight')}</a></div>
        </div>
        <div class="card-body" style="display:flex;gap:22px;flex-wrap:wrap;align-items:center">
          <div>
            <div class="small muted">功能项</div>
            <div style="font-size:22px;font-weight:700">${state.db.features.length}</div>
          </div>
          <div>
            <div class="small muted">较最新版本</div>
            <div style="font-size:13px;margin-top:4px">
              ${dirtyCount === 0 ? '<span class="badge active">无变更</span>' : `<span class="badge planned">${dirtyCount} 处变更</span>`}
              ${changes.added.length ? `<span class="small muted" style="margin-left:8px">新增 ${changes.added.length}</span>` : ''}
              ${changes.removed.length ? `<span class="small muted" style="margin-left:8px">删除 ${changes.removed.length}</span>` : ''}
              ${changes.changed.length ? `<span class="small muted" style="margin-left:8px">修改 ${changes.changed.length}</span>` : ''}
            </div>
          </div>
          ${
            latest
              ? `<div><div class="small muted">最新发布版本</div><div style="font-size:13px;margin-top:4px">v${esc(latest.version)} · ${fmtDate(latest.createdAt)}</div></div>`
              : '<div class="small muted">尚未发布过版本</div>'
          }
          <div style="margin-left:auto;display:flex;gap:8px">
            ${
              dirtyCount
                ? `<button class="btn primary" data-act="publish">${icon('upload')} 发布这 ${dirtyCount} 处变更</button>`
                : ''
            }
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>已发布版本</h3><span class="small muted">共 ${versions.length} 个</span></div>
        ${rows || `<div class="empty">还没有发布过版本。发布后即可把 Excel 模板发给产品经理。</div>`}
      </div>
    `,
    mount(root) {
      root.querySelectorAll('[data-act="publish"]').forEach((button) => button.addEventListener('click', () => openPublishDialog()));
    },
  };
}

function openPublishDialog() {
  ensureAdmin().then((ok) => {
    if (!ok) return;
    const latest = [...state.db.libraryVersions].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    const changes = latest
      ? computeChanges(state.db.features, latest.snapshot.features || [])
      : { added: state.db.features, removed: [], changed: [] };
    const totalChanges = changes.added.length + changes.removed.length + changes.changed.length;
    const list = (items, cls) =>
      items.length
        ? `<div class="small" style="margin-top:6px"><span class="diff-tag ${cls}">${cls === 'added' ? '新增' : cls === 'removed' ? '删除' : '修改'}</span> ${items
            .slice(0, 8)
            .map((feature) => esc(feature.name))
            .join('、')}${items.length > 8 ? ` 等 ${items.length} 项` : ''}</div>`
        : '';

    const body = `
      <div class="form-grid">
        <div class="field">
          <label>版本号 <span style="color:var(--danger)">*</span></label>
          <input class="input mono" id="pub-version" value="${esc(suggestVersion(latest))}" maxlength="30" />
        </div>
        <div class="field">
          <label>发布人</label>
          <input class="input" id="pub-by" placeholder="研发负责人（可选）" maxlength="40" />
        </div>
        <div class="field span-2">
          <label>版本说明</label>
          <textarea class="textarea" id="pub-note" placeholder="本版新增/调整了哪些功能，便于后续追溯">${latest ? `基于 v${esc(latest.version)}：` : ''}</textarea>
        </div>
      </div>
      <div class="field-label">本次发布内容</div>
      ${
        totalChanges === 0
          ? `<div class="notice warn">${icon('alert')}<div>当前功能库与 v${esc(latest.version)} 没有差异，发布将生成一个内容相同的版本。</div></div>`
          : `<div class="notice">${icon('info')}<div>共 <b>${totalChanges}</b> 处变更（新增 ${changes.added.length} / 删除 ${changes.removed.length} / 修改 ${changes.changed.length}）。
              ${list(changes.added, 'added')}${list(changes.removed, 'removed')}${list(changes.changed, 'changed')}</div></div>`
      }
      <p class="small muted" style="margin-top:12px">发布后，新配置单将基于此版本生成；已发布的旧版本保持只读。</p>`;

    openModal({
      title: '发布功能库版本',
      width: 'wide',
      body,
      footer: `<div class="spacer"></div><button class="btn" data-cancel>取消</button><button class="btn primary" data-ok>发布</button>`,
      onMount(el, close) {
        el.querySelector('[data-ok]').addEventListener('click', async () => {
          const version = el.querySelector('#pub-version').value.trim();
          if (!version) return toast('请填写版本号', 'warn');
          const button = el.querySelector('[data-ok]');
          button.disabled = true;
          button.textContent = '发布中…';
          try {
            await api('/api/library/publish', {
              method: 'POST',
              body: {
                version,
                note: el.querySelector('#pub-note').value.trim(),
                by: el.querySelector('#pub-by').value.trim(),
              },
            });
            toast(`版本 v${version} 已发布`);
            close();
            requestRefresh();
          } catch (error) {
            toast(error.message, 'error');
            button.disabled = false;
            button.textContent = '发布';
          }
        });
        el.querySelector('[data-cancel]').addEventListener('click', close);
        setTimeout(() => el.querySelector('#pub-version').select(), 40);
      },
    });
  });
}

export { computeChanges };

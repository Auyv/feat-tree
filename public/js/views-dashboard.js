import {
  state,
  icon,
  esc,
  fmtDate,
  relTime,
  statusBadge,
  priBadge,
  typeBadge,
  productCounts,
  productSelectionStats,
} from './core.js';
import { openNewProductDialog, openImportPicker } from './views-products.js';
import { resolveTreeMacros } from './tree.js';

export function renderDashboard() {
  const db = state.db;
  const macros = resolveTreeMacros(db.features);
  const products = [...db.products].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const versions = [...db.libraryVersions].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const latest = versions[0];
  const counts = productCounts();
  const branchParents = new Set(db.features.map((feature) => feature.parentId).filter(Boolean)).size;
  const p0 = db.features.filter((f) => f.priority === 'P0').length;
  const recentFeatures = [...db.features]
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, 6);

  const statCards = `
    <div class="stats">
      <a class="stat stat-link" href="#/features">
        <div class="spark">${icon('layers')}</div>
        <div class="label">功能定义项</div>
        <div class="value">${db.features.length}</div>
        <div class="hint">${branchParents} 个分支父项 · ${p0} 项核心 P0</div>
      </a>
      <a class="stat stat-link" href="#/versions">
        <div class="spark green">${icon('tag')}</div>
        <div class="label">已发布基线</div>
        <div class="value">${versions.length}</div>
        <div class="hint">${latest ? `当前 v${esc(latest.version)} · ${fmtDate(latest.createdAt)}` : '尚未发布基线'}</div>
      </a>
      <a class="stat stat-link" href="#/products">
        <div class="spark indigo">${icon('sliders')}</div>
        <div class="label">产品配置单</div>
        <div class="value">${counts.total}</div>
        <div class="hint">${counts.draft} 份草稿 · ${counts.confirmed} 份已确认</div>
      </a>
      <div class="stat stat-link" data-act="goto-submitted">
        <div class="spark amber">${icon('clock')}</div>
        <div class="label">待研发评审</div>
        <div class="value ${counts.submitted ? 'warn-text' : ''}">${counts.submitted}</div>
        <div class="hint">已提交等待确认的配置单</div>
      </div>
    </div>`;

  const recentProducts = products.length
    ? products
        .slice(0, 7)
        .map((product) => {
          const stats = productSelectionStats(product);
          return `
            <a class="recent-item recent-link" href="#/product/${esc(product.id)}">
              <div class="grow">
                <div class="title">${esc(product.name)} <code class="inline-chip">v${esc(product.baseVersion || '—')}</code></div>
                <div class="sub">${esc(product.customer || '未填写客户')} · ${esc(product.code || product.id)} · ${stats.totalInstances} 个配置实例</div>
              </div>
              ${statusBadge(product.status)}
              <div class="small muted nowrap" style="min-width:68px;text-align:right">${relTime(product.updatedAt)}</div>
            </a>`;
        })
        .join('')
    : `<div class="empty">还没有产品配置单，点击右上角「新建配置单」或导入 Excel 开始。</div>`;

  const versionCard = latest
    ? `<div class="baseline-box">
        <div class="baseline-top">
          <span class="vbadge">v${esc(latest.version)}</span>
          <span class="small muted">${fmtDate(latest.createdAt)} 发布 · ${latest.featureCount} 项定义</span>
        </div>
        <div class="baseline-note">${esc(latest.note || '无版本说明')}</div>
        <div class="baseline-actions">
          <a class="btn sm" href="/api/template/xlsx?versionId=${esc(latest.id)}">${icon('download')} 下载 Excel 模板</a>
          <a class="btn sm" href="/api/template/html?versionId=${esc(latest.id)}">${icon('fileText')} 下载离线填写包</a>
        </div>
      </div>`
    : `<div class="empty">尚未发布功能库版本</div>`;

  const featureRows = recentFeatures.length
    ? recentFeatures
        .map(
          (feature) => `
      <div class="recent-item">
        ${priBadge(feature.priority)}
        <div class="grow">
          <div class="title">${esc(feature.name)} <code class="inline-chip">${esc(feature.id)}</code></div>
          <div class="sub"><span class="mono">${esc(macros.get(feature.id) || feature.code)}</span></div>
        </div>
        ${typeBadge(feature)}
        <span class="small muted nowrap">${relTime(feature.updatedAt)}</span>
      </div>`,
        )
        .join('')
    : `<div class="empty">功能库为空</div>`;

  return {
    html: `
      <div class="page-head">
        <div>
          <h1>配置工作台</h1>
          <p class="sub">统一维护递归功能树与版本快照，在线或离线收集产品选型，一键生成 C 宏头文件、JSON 清单与差异报告。</p>
        </div>
        <div class="actions">
          <button class="btn" data-act="import-file">${icon('upload')} 导入 Excel / 离线包</button>
          <button class="btn primary" data-act="new-product">${icon('plus')} 新建配置单</button>
        </div>
      </div>

      ${statCards}

      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <h3>最近配置单</h3>
            <div class="actions"><a class="btn sm ghost" href="#/products">查看全部 ${icon('arrowRight')}</a></div>
          </div>
          <div class="recent-list">${recentProducts}</div>
        </div>

        <div class="stack-col">
          <div class="card">
            <div class="card-head">
              <h3>当前分发基线</h3>
              <div class="actions"><a class="btn sm ghost" href="#/versions">版本管理 ${icon('arrowRight')}</a></div>
            </div>
            ${versionCard}
          </div>

          <div class="card">
            <div class="card-head">
              <h3>最近更新功能项</h3>
              <div class="actions"><a class="btn sm ghost" href="#/features">打开功能树 ${icon('arrowRight')}</a></div>
            </div>
            <div class="recent-list">${featureRows}</div>
          </div>
        </div>
      </div>
    `,
    mount(root) {
      root.querySelector('[data-act="new-product"]')?.addEventListener('click', () => openNewProductDialog());
      root.querySelector('[data-act="import-file"]')?.addEventListener('click', () => openImportPicker());
      root.querySelector('[data-act="goto-submitted"]')?.addEventListener('click', () => {
        location.hash = '#/products?status=submitted';
      });
    },
  };
}

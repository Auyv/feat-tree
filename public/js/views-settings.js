import {
  state,
  api,
  icon,
  esc,
  fmtDateTime,
  toast,
  ensureAdmin,
  requestRefresh,
  loadState,
  promptDialog,
  confirmDialog,
  downloadWithAuth,
} from './core.js';

export function renderSettings() {
  const settings = state.db.settings;
  const pinEnabled = Boolean(state.meta?.pinRequired);
  const unlocked = pinEnabled && Boolean(state.pin);
  const lan = state.meta?.lanUrls || [];

  return {
    html: `
      <div class="page-head">
        <div>
          <h1>设置</h1>
          <p class="sub">组织信息、访问口令与数据备份。</p>
        </div>
      </div>

      <div class="settings-grid">
        <div class="card">
          <div class="card-head"><h3>基本信息</h3></div>
          <div class="card-body">
            <div class="field">
              <label>公司 / 团队名称</label>
              <input class="input" id="set-org" value="${esc(settings.orgName || '')}" maxlength="60" placeholder="默认 azToolXxxx，显示在标题与导出文件中" />
            </div>
            <div class="field">
              <label>备注</label>
              <textarea class="textarea" id="set-note" placeholder="例如：本工具由研发三部维护">${esc(settings.note || '')}</textarea>
            </div>
            <button class="btn primary" data-act="save-basic">保存设置</button>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>工程师模式</h3></div>
          <div class="card-body">
            ${
              pinEnabled
                ? `<div class="notice" style="margin-bottom:14px">${icon(unlocked ? 'unlock' : 'lock')}
                    <div>已启用口令保护，当前${unlocked ? '<b>已解锁</b>' : '为<b>只读</b>'}。产品经理填写配置单不需要口令。</div>
                  </div>`
                : `<div class="notice warn" style="margin-bottom:14px">${icon('alert')}
                    <div>未设置工程师口令：局域网内任何人都可以修改功能库与发布版本。建议设置一个口令。</div>
                  </div>`
            }
            <p class="small muted" style="margin-bottom:12px">口令用于保护功能库维护、版本发布、导入与删除操作。口令保存在本机数据文件中，请妥善保管。</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn primary" data-act="set-pin">${pinEnabled ? '修改口令' : '设置口令'}</button>
              ${pinEnabled ? `<button class="btn danger" data-act="clear-pin">取消口令保护</button>` : ''}
              ${unlocked ? `<button class="btn" data-act="lock-now">立即锁定</button>` : ''}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3>数据与备份</h3>
            <div class="actions"><button class="btn sm ghost" data-act="refresh-backups">${icon('refresh')} 刷新</button></div>
          </div>
          <div class="card-body">
            <div class="kv" style="margin-bottom:16px">
              <div class="k">数据文件</div><div class="v mono">${esc(state.meta?.dataFile || 'data/db.json')}</div>
              <div class="k">局域网地址</div><div class="v mono">${lan.length ? lan.map((url) => esc(url)).join('<br/>') : '仅本机'}</div>
              <div class="k">程序版本</div><div class="v">v${esc(state.meta?.appVersion || '1.0.0')} · Node ${esc(state.meta?.nodeVersion || '')}</div>
            </div>
            <div class="field-label" style="margin-bottom:6px">自动备份 <span class="ref-count">最近 60 份</span></div>
            <div id="backup-list" class="small muted">加载中…</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>使用流程</h3></div>
          <div class="card-body">
            <ol class="small" style="margin:0;padding-left:18px;line-height:2;color:#374151">
              <li>在<b>功能库</b>维护全量功能项，设置依赖、互斥与默认勾选。</li>
              <li>在<b>版本管理</b>发布版本，固化一份可交付的功能清单。</li>
              <li>把局域网地址发给产品经理，或下载 Excel 模板 / 离线填写包。</li>
              <li>产品经理勾选后提交（或回传 Excel），研发在配置单中评审。</li>
              <li>导出 JSON、C 头文件、裁剪配置表与差异报告，进入固件构建。</li>
            </ol>
            <div class="notice" style="margin-top:14px">${icon('info')}<div>Excel 模板与离线填写包都可以离线使用，回传后在「配置单 → 导入」中解析。</div></div>
          </div>
        </div>
      </div>
    `,
    mount(root) {
      root.querySelector('[data-act="save-basic"]').addEventListener('click', async () => {
        if (!(await ensureAdmin())) return;
        try {
          await api('/api/settings', {
            method: 'POST',
            body: {
              orgName: root.querySelector('#set-org').value.trim(),
              note: root.querySelector('#set-note').value.trim(),
            },
          });
          toast('设置已保存');
          await loadState();
          requestRefresh();
        } catch (error) {
          toast(error.message, 'error');
        }
      });

      root.querySelector('[data-act="set-pin"]').addEventListener('click', async () => {
        if (!(await ensureAdmin())) return;
        const pin = await promptDialog({
          title: pinEnabled ? '修改工程师口令' : '设置工程师口令',
          label: '新口令（至少 4 位）',
          type: 'password',
          confirmText: '保存',
          description: '设置后，功能库维护、版本发布、导入与删除都需要此口令。',
        });
        if (!pin) return;
        if (pin.length < 4) return toast('口令至少 4 位', 'warn');
        try {
          await api('/api/settings', { method: 'POST', body: { adminPin: pin } });
          state.pin = pin;
          sessionStorage.setItem('fcm_pin', pin);
          toast('工程师口令已更新');
          await loadState();
          requestRefresh();
        } catch (error) {
          toast(error.message, 'error');
        }
      });

      root.querySelector('[data-act="clear-pin"]')?.addEventListener('click', async () => {
        if (!(await ensureAdmin())) return;
        const ok = await confirmDialog({
          title: '取消口令保护',
          message: '取消后，局域网内任何人都可以修改功能库与发布版本。确定继续吗？',
          confirmText: '取消口令',
          danger: true,
        });
        if (!ok) return;
        try {
          await api('/api/settings', { method: 'POST', body: { adminPin: '' } });
          state.pin = '';
          sessionStorage.removeItem('fcm_pin');
          toast('已取消口令保护');
          await loadState();
          requestRefresh();
        } catch (error) {
          toast(error.message, 'error');
        }
      });

      root.querySelector('[data-act="lock-now"]')?.addEventListener('click', () => {
        state.pin = '';
        sessionStorage.removeItem('fcm_pin');
        toast('已锁定');
        requestRefresh();
      });

      const loadBackups = async () => {
        const container = root.querySelector('#backup-list');
        if (!container) return;
        try {
          const result = await api('/api/backup/list');
          if (!result.backups.length) {
            container.innerHTML = '<div class="muted small">暂无备份</div>';
            return;
          }
          container.innerHTML = result.backups
            .slice(0, 10)
            .map(
              (backup) => `<div class="backup-row">
                <span class="mono">${esc(backup.name)}</span>
                <span class="muted" style="margin-left:auto">${fmtDateTime(backup.at)}</span>
                <button class="btn sm" data-backup="${esc(backup.name)}">${icon('download')} 下载</button>
              </div>`,
            )
            .join('');
          container.querySelectorAll('[data-backup]').forEach((button) => {
            button.addEventListener('click', async () => {
              try {
                await downloadWithAuth(`/api/backup/${encodeURIComponent(button.dataset.backup)}`, button.dataset.backup);
              } catch (error) {
                toast(error.message, 'error');
              }
            });
          });
        } catch (error) {
          container.innerHTML = `<div class="notice warn" style="margin-top:6px">${icon('lock')}
            <div>读取备份需要工程师口令。<button class="btn sm" data-act="unlock-backup">输入口令</button></div></div>`;
          container.querySelector('[data-act="unlock-backup"]')?.addEventListener('click', async () => {
            if (await ensureAdmin()) loadBackups();
          });
        }
      };
      root.querySelector('[data-act="refresh-backups"]').addEventListener('click', loadBackups);
      loadBackups();
    },
  };
}

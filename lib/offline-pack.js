/**
 * lib/offline-pack.js —— 离线 HTML 填写包生成器（纯 ESM、零依赖）。
 * 契约见 docs/spec.md 5.3 与第 6 节：单文件、零外部资源、双击即可离线填写。
 *
 * 产物结构：
 *   - 顶部产品信息与填写说明
 *   - 工具栏（搜索 / 分类筛选 / 只看已选 / 统计）
 *   - 按分类分组、可折叠的配置项表（优先级、编号、类型、说明、子项值、备注；不展示 C 宏）
 *   - 底部固定条（已选数量 / 导出 JSON / 打印）
 *   - 内嵌 window.__PACK__ 数据，浏览器端依赖/互斥逻辑全部在页面内完成
 */

const PRIORITY_CLASS = { P0: 'p0', P1: 'p1', P2: 'p2', P3: 'p3' };
const TYPE_META = {
  bool: { label: '布尔', className: 'type-bool', kind: '' },
  int: { label: '整数', className: 'type-int', kind: '#' },
  string: { label: '文本', className: 'type-string', kind: 'T' },
};
const STATUS_BADGE = {
  planned: { label: '规划中', className: 'badge-planned' },
  deprecated: { label: '已废弃', className: 'badge-deprecated' },
};

const PAGE_CSS = `:root {
  --bg: #f5f6fa;
  --card: #ffffff;
  --line: #e5e7eb;
  --ink: #111827;
  --muted: #6b7280;
  --blue: #2563eb;
  --blue-dark: #1d4ed8;
  --blue-soft: #eff6ff;
  --green: #059669;
  --amber: #d97706;
  --red: #dc2626;
  --radius: 10px;
  --shadow: 0 1px 2px rgba(16, 24, 40, .06);
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  background: var(--bg);
  color: var(--ink);
  font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif;
  font-size: 13px;
  line-height: 1.6;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
button, input, select, textarea { font: inherit; color: inherit; }
button { cursor: pointer; }
.wrap { max-width: 1080px; margin: 0 auto; padding: 18px 16px 108px; }

/* ---------- 顶部信息 ---------- */
.hero {
  position: relative;
  overflow: hidden;
  padding: 20px 22px 18px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}
.hero::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 4px;
  background: linear-gradient(90deg, #2563eb, #60a5fa);
}
.brandline { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.org { color: var(--muted); font-size: 11px; letter-spacing: .18em; }
.tag {
  padding: 2px 10px;
  border: 1px solid #bfdbfe;
  border-radius: 999px;
  background: var(--blue-soft);
  color: var(--blue-dark);
  font-size: 11px;
  white-space: nowrap;
}
.hero h1 { margin: 8px 0 2px; font-size: 24px; line-height: 1.35; letter-spacing: .01em; word-break: break-word; }
.hero-meta { display: flex; flex-wrap: wrap; gap: 6px 22px; margin-top: 10px; }
.kv { display: inline-flex; align-items: baseline; gap: 7px; min-width: 0; }
.kv .k { color: var(--muted); font-size: 12px; white-space: nowrap; }
.kv .v { font-weight: 600; word-break: break-word; }
.hint {
  margin: 14px 0 0;
  padding: 10px 12px;
  border: 1px dashed #cbd5e1;
  border-radius: 8px;
  background: #f8fafc;
  color: #374151;
  font-size: 12.5px;
}
.hint b { color: var(--ink); }
.hint .hint-strong { color: var(--blue-dark); }
.noscript { margin-top: 14px; padding: 12px; border: 1px solid #fecaca; border-radius: 8px; background: #fef2f2; color: #b91c1c; }

/* ---------- 工具栏 ---------- */
.toolbar {
  position: sticky;
  top: 8px;
  z-index: 30;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 14px;
  padding: 10px 12px;
  background: rgba(255, 255, 255, .97);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  backdrop-filter: blur(6px);
}
.search { position: relative; flex: 1 1 260px; min-width: 200px; }
.search input {
  width: 100%;
  padding: 8px 12px 8px 34px;
  border: 1px solid #d1d5db;
  border-radius: 8px;
  background: #fff;
  outline: none;
}
.search input:focus { border-color: var(--blue); box-shadow: 0 0 0 3px rgba(37, 99, 235, .12); }
.search::before {
  content: "";
  position: absolute;
  left: 13px;
  top: 50%;
  width: 9px;
  height: 9px;
  margin-top: -6px;
  border: 2px solid #9ca3af;
  border-radius: 50%;
}
.search::after {
  content: "";
  position: absolute;
  left: 22px;
  top: 50%;
  width: 6px;
  height: 2px;
  margin-top: 2px;
  border-radius: 1px;
  background: #9ca3af;
  transform: rotate(45deg);
}
.field { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; }
.field select {
  padding: 7px 10px;
  border: 1px solid #d1d5db;
  border-radius: 8px;
  background: #fff;
  color: var(--ink);
  outline: none;
}
.field select:focus { border-color: var(--blue); box-shadow: 0 0 0 3px rgba(37, 99, 235, .12); }
.switch { display: inline-flex; align-items: center; gap: 8px; padding: 3px 2px; color: #374151; font-size: 12.5px; cursor: pointer; user-select: none; }
.switch input { position: absolute; width: 1px; height: 1px; opacity: 0; }
.switch-track { position: relative; width: 36px; height: 20px; border-radius: 999px; background: #d1d5db; transition: background .18s; }
.switch-track::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, .22);
  transition: transform .18s;
}
.switch input:checked + .switch-track { background: var(--blue); }
.switch input:checked + .switch-track::after { transform: translateX(16px); }
.switch input:focus-visible + .switch-track { box-shadow: 0 0 0 3px rgba(37, 99, 235, .2); }
.stats { display: flex; align-items: baseline; gap: 10px; margin-left: auto; color: var(--muted); font-size: 12.5px; white-space: nowrap; }
.stats b { color: var(--blue); font-size: 17px; font-variant-numeric: tabular-nums; }
.stats .stat-divider { color: #d1d5db; }
.stats .stat-sub { padding: 2px 9px; border-radius: 999px; background: #f3f4f6; font-size: 11.5px; }

/* ---------- 功能分组 ---------- */
.groups { margin-top: 14px; }
.feature-group {
  margin-top: 12px;
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}
.feature-group:first-of-type { margin-top: 0; }
.group-toggle {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 13px 16px;
  border: 0;
  border-bottom: 1px solid var(--line);
  background: #f8fafc;
  text-align: left;
}
.group-toggle:hover { background: #f1f5f9; }
.group-toggle:focus-visible { outline: none; box-shadow: inset 0 0 0 2px rgba(37, 99, 235, .35); }
.feature-group.collapsed .group-toggle { border-bottom-color: transparent; }
.chev {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  margin-top: -3px;
  border-right: 2px solid var(--muted);
  border-bottom: 2px solid var(--muted);
  transform: rotate(45deg);
  transition: transform .18s;
}
.feature-group.collapsed .chev { margin-top: 0; transform: rotate(-45deg); }
.group-name { flex: 0 0 auto; font-size: 14px; font-weight: 700; white-space: nowrap; }
.group-desc { flex: 1 1 auto; min-width: 0; overflow: hidden; color: var(--muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.group-count {
  flex: 0 0 auto;
  margin-left: auto;
  padding: 1px 9px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: #fff;
  color: var(--muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.feature-group.collapsed .feature-body { display: none; }

/* ---------- 功能行 ---------- */
.feature-row {
  display: grid;
  grid-template-columns: 30px 54px minmax(0, 1.1fr) minmax(0, 1fr) minmax(150px, 210px);
  gap: 4px 12px;
  align-items: start;
  padding: 12px 16px;
  border-bottom: 1px solid #f1f2f6;
  cursor: default;
}
.feature-row.is-bool { cursor: pointer; }
.feature-row:last-child { border-bottom: 0; }
.feature-row:hover { background: #fafbff; }
.feature-row.is-on { background: #f8fbff; }
.feature-row.is-on:hover { background: #f3f8ff; }
.feature-row.is-blocked { background: #fffdf7; }
.feature-row.is-blocked:hover { background: #fffaf0; }
.feature-row[hidden], .feature-group[hidden], .empty-state[hidden] { display: none !important; }
.pick { position: relative; display: inline-flex; width: 20px; height: 20px; margin-top: 2px; cursor: pointer; }
.pick input { position: absolute; inset: 0; width: 20px; height: 20px; margin: 0; opacity: 0; cursor: pointer; }
.pick .box {
  position: relative;
  width: 20px;
  height: 20px;
  border: 1.5px solid #cbd5e1;
  border-radius: 6px;
  background: #fff;
  transition: background .15s, border-color .15s;
}
.pick input:checked + .box { border-color: var(--blue); background: var(--blue); }
.pick input:checked + .box::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 6px;
  width: 5px;
  height: 10px;
  border-right: 2px solid #fff;
  border-bottom: 2px solid #fff;
  transform: rotate(42deg);
}
.pick input:focus-visible + .box { box-shadow: 0 0 0 3px rgba(37, 99, 235, .2); }
.pick input:disabled { cursor: not-allowed; }
.pick input:disabled + .box { border-color: #d1d5db; border-style: dashed; background: #f9fafb; }
.pick input:disabled:checked + .box { border-color: #93c5fd; background: #93c5fd; }
.kind-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-top: 2px;
  border: 1px solid transparent;
  border-radius: 6px;
  font-family: "Consolas", "Courier New", monospace;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1;
}
.kind-int { border-color: #bfdbfe; background: #eff6ff; color: #2563eb; }
.kind-string { border-color: #a7f3d0; background: #ecfdf5; color: #059669; }
.pri {
  justify-self: start;
  margin-top: 1px;
  padding: 2px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  font-family: "Consolas", "Courier New", monospace;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: .02em;
}
.pri.p0 { border-color: #fecaca; background: #fef2f2; color: #dc2626; }
.pri.p1 { border-color: #fde68a; background: #fffbeb; color: #d97706; }
.pri.p2 { border-color: #bfdbfe; background: #eff6ff; color: #2563eb; }
.pri.p3 { border-color: #e5e7eb; background: #f3f4f6; color: #6b7280; }
.ident { min-width: 0; }
.name { display: block; font-size: 13.5px; font-weight: 600; word-break: break-word; }
.badge-status {
  display: inline-block;
  margin-left: 5px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 400;
  vertical-align: 1px;
  white-space: nowrap;
}
.badge-planned { border-color: #fde68a; background: #fffbeb; color: #b45309; }
.badge-deprecated { border-color: #e5e7eb; background: #f3f4f6; color: #6b7280; }
.type-badge {
  display: inline-block;
  margin-left: 5px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 400;
  vertical-align: 1px;
  white-space: nowrap;
}
.type-bool { border-color: #e5e7eb; background: #f3f4f6; color: #6b7280; }
.type-int { border-color: #bfdbfe; background: #eff6ff; color: #2563eb; }
.type-string { border-color: #a7f3d0; background: #ecfdf5; color: #059669; }
.codes { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 4px; }
.code-id, .code-macro {
  padding: 1px 6px;
  border-radius: 4px;
  font-family: "Consolas", "Courier New", monospace;
  font-size: 11px;
  line-height: 1.6;
}
.code-id { border: 1px solid var(--line); background: #f3f4f6; color: var(--muted); }
.code-macro { border: 1px solid #dbeafe; background: var(--blue-soft); color: #1e40af; }
.brief { min-width: 0; color: #4b5563; font-size: 12.5px; }
.brief .desc { display: block; word-break: break-word; }
.rel {
  display: block;
  margin-top: 4px;
  overflow: hidden;
  color: #9ca3af;
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rel b { color: #6b7280; font-weight: 600; }
.rel-dot { margin: 0 6px; }
.requires-hint { display: block; margin-top: 4px; color: #b45309; font-size: 11.5px; line-height: 1.45; }
.requires-hint[hidden] { display: none !important; }
.value-cell { min-width: 0; }
.value-line { display: flex; align-items: center; gap: 6px; }
.value-input {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  padding: 6px 9px;
  border: 1px solid #d1d5db;
  border-radius: 7px;
  background: #fff;
  color: var(--ink);
  font-size: 12.5px;
  outline: none;
}
.value-input:focus { border-color: var(--blue); box-shadow: 0 0 0 3px rgba(37, 99, 235, .1); }
.value-input:disabled { border-color: #e5e7eb; background: #f3f4f6; color: #9ca3af; cursor: not-allowed; }
.value-input:invalid { border-color: #d97706; box-shadow: 0 0 0 3px rgba(217, 119, 6, .1); }
.unit { flex: 0 0 auto; color: var(--muted); font-size: 12px; white-space: nowrap; }
.value-hint { display: block; margin-top: 3px; color: #9ca3af; font-size: 11px; line-height: 1.4; }

/* ---------- 通道表 ---------- */
.channel-panel {
  margin: 0 16px 12px;
  padding: 10px 12px 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #fbfdff;
}
.channel-panel[hidden] { display: none !important; }
.channel-panel.is-blocked { background: #fffdf7; }
.channel-panel.is-empty { padding: 10px 12px; }
.channel-scroll { overflow-x: auto; }
.channel-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.channel-table[hidden] { display: none !important; }
.channel-table th, .channel-table td { padding: 6px 8px; border: 1px solid #e5e7eb; text-align: left; vertical-align: top; }
.channel-table thead th { background: #f3f6fb; }
.channel-table th.is-blocked { background: #fffaf0; }
.ch-corner { width: 64px; color: var(--muted); font-size: 11.5px; font-weight: 600; white-space: nowrap; }
.ch-row-label {
  width: 64px;
  background: #f8fafc;
  color: var(--blue);
  font-family: "Consolas", "Courier New", monospace;
  font-size: 11.5px;
  font-weight: 700;
  white-space: nowrap;
}
.ch-name { display: block; color: var(--ink); font-size: 12px; font-weight: 600; }
.ch-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 3px; color: var(--muted); font-size: 10.5px; }
.ch-meta .type-badge { margin-left: 0; }
.ch-unit { color: var(--muted); }
.ch-requires { display: block; margin-top: 3px; color: #b45309; font-size: 10.5px; line-height: 1.4; }
.ch-requires[hidden] { display: none !important; }
.channel-input {
  width: 100%;
  min-width: 88px;
  padding: 5px 7px;
  border: 1px solid #d1d5db;
  border-radius: 6px;
  background: #fff;
  color: var(--ink);
  font-size: 12px;
  outline: none;
}
.channel-input:focus { border-color: var(--blue); box-shadow: 0 0 0 3px rgba(37, 99, 235, .1); }
.channel-input:disabled { border-color: #e5e7eb; background: #f3f4f6; color: #9ca3af; cursor: not-allowed; }
.channel-input:invalid { border-color: #d97706; box-shadow: 0 0 0 3px rgba(217, 119, 6, .1); }
.channel-empty { margin: 0; padding: 8px 4px; color: var(--muted); font-size: 12.5px; }
.channel-empty[hidden] { display: none !important; }
.channel-notes {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 8px 14px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px dashed #e5e7eb;
}
.channel-panel.is-empty .channel-notes { display: none; }
.channel-note { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--muted); font-size: 11.5px; }
.channel-note > span { flex: 0 0 auto; white-space: nowrap; }
.channel-note-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 4px 8px;
  border: 1px solid #dbe3ef;
  border-radius: 6px;
  background: #fff;
  font-size: 12px;
  outline: none;
}
.channel-note-input:focus { border-color: var(--blue); box-shadow: 0 0 0 3px rgba(37, 99, 235, .1); }
.note-wrap { display: none; grid-column: 3 / -1; align-items: flex-start; gap: 8px; margin-top: 2px; }
.feature-row.is-on .note-wrap, .feature-row.is-param .note-wrap { display: flex; }
.note-label { flex: 0 0 auto; padding-top: 6px; color: var(--muted); font-size: 11.5px; white-space: nowrap; }
.note-input {
  flex: 1 1 auto;
  width: 100%;
  min-height: 30px;
  padding: 5px 10px;
  overflow: hidden;
  border: 1px solid #dbe3ef;
  border-radius: 7px;
  background: #fff;
  color: var(--ink);
  font-size: 12.5px;
  line-height: 1.55;
  resize: none;
}
.note-input:focus { outline: none; border-color: var(--blue); box-shadow: 0 0 0 3px rgba(37, 99, 235, .1); }
.note-input::placeholder { color: #9ca3af; }
.empty-state {
  margin: 14px 0 0;
  padding: 28px 16px;
  border: 1px dashed #d1d5db;
  border-radius: var(--radius);
  background: var(--card);
  color: var(--muted);
  text-align: center;
}

/* ---------- 底部固定条 ---------- */
.actionbar {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 40;
  border-top: 1px solid var(--line);
  background: rgba(255, 255, 255, .97);
  box-shadow: 0 -2px 10px rgba(16, 24, 40, .06);
  backdrop-filter: blur(6px);
}
.actionbar-inner { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; max-width: 1080px; margin: 0 auto; padding: 10px 16px; }
.action-info { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.action-info .count { font-size: 13px; font-weight: 600; }
.action-info .count b { color: var(--blue); font-size: 17px; font-variant-numeric: tabular-nums; }
.action-info .tip { color: var(--muted); font-size: 11.5px; }
.save-state {
  margin-left: 8px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: #f3f4f6;
  color: var(--muted);
  font-size: 11px;
  font-weight: 400;
  vertical-align: 1px;
}
.save-state.is-done { border-color: #a7f3d0; background: #ecfdf5; color: var(--green); }
.action-buttons { display: flex; gap: 10px; margin-left: auto; }
.btn {
  padding: 8px 16px;
  border: 1px solid #d1d5db;
  border-radius: 8px;
  background: #fff;
  color: #374151;
  font-size: 13px;
  transition: background .15s, border-color .15s;
}
.btn:hover { border-color: #9ca3af; background: #f9fafb; }
.btn:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(37, 99, 235, .25); }
.btn.primary {
  padding: 9px 20px;
  border-color: var(--blue);
  background: var(--blue);
  color: #fff;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(37, 99, 235, .3);
}
.btn.primary:hover { border-color: var(--blue-dark); background: var(--blue-dark); }

/* ---------- 轻提示 ---------- */
.toasts {
  position: fixed;
  bottom: 92px;
  left: 50%;
  z-index: 60;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: min(92vw, 560px);
  transform: translateX(-50%);
  pointer-events: none;
}
.toast {
  max-width: 100%;
  padding: 9px 14px;
  border-radius: 8px;
  background: #111827;
  color: #fff;
  font-size: 12.5px;
  line-height: 1.5;
  box-shadow: 0 8px 24px rgba(16, 24, 40, .18);
  pointer-events: auto;
  animation: toast-in .2s ease-out;
  word-break: break-word;
}
.toast-ok { background: var(--green); }
.toast-warn { background: #b45309; }
.toast-out { opacity: 0; transform: translateY(6px); transition: opacity .2s, transform .2s; }
@keyframes toast-in {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}

/* ---------- 导出失败兜底 ---------- */
.fallback {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(17, 24, 39, .55);
}
.fallback[hidden] { display: none !important; }
.fallback-card {
  width: min(680px, 100%);
  max-height: 90vh;
  overflow: auto;
  padding: 18px 20px;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 20px 50px rgba(16, 24, 40, .3);
}
.fallback-card h2 { margin: 0 0 6px; font-size: 16px; }
.fallback-card p { margin: 0 0 10px; color: var(--muted); font-size: 12.5px; }
.fallback textarea {
  width: 100%;
  height: 220px;
  padding: 10px;
  overflow: auto;
  border: 1px solid #d1d5db;
  border-radius: 8px;
  font-family: "Consolas", "Courier New", monospace;
  font-size: 11.5px;
  line-height: 1.5;
  resize: vertical;
}
.fallback-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 12px; }
.fallback-hint { margin-right: auto; color: var(--muted); font-size: 12px; word-break: break-all; }

/* ---------- 窄屏 ---------- */
@media (max-width: 760px) {
  .wrap { padding: 12px 10px 132px; }
  .hero { padding: 16px 14px 14px; }
  .hero h1 { font-size: 20px; }
  .toolbar { position: static; padding: 10px; }
  .search { flex: 1 1 100%; }
  .stats { width: 100%; margin-left: 0; flex-wrap: wrap; justify-content: flex-start; gap: 4px 10px; }
  .feature-row { grid-template-columns: 28px 48px minmax(0, 1fr); padding: 11px 12px; }
  .brief { grid-column: 2 / -1; }
  .value-cell { grid-column: 2 / -1; }
  .note-wrap { grid-column: 2 / -1; }
  .channel-panel { margin: 0 12px 10px; padding: 8px; }
  .channel-notes { grid-template-columns: 1fr; }
  .channel-note { flex-direction: column; align-items: stretch; gap: 3px; }
  .group-desc { display: none; }
  .group-toggle { padding: 11px 12px; }
  .actionbar-inner { padding: 8px 10px; }
  .action-info .tip { display: none; }
  .action-buttons { width: 100%; }
  .action-buttons .btn { flex: 1 1 0; }
  .toasts { bottom: 108px; }
}
@media (max-width: 460px) {
  .hero-meta { gap: 4px 16px; }
  .tag { display: none; }
  .code-id, .code-macro { font-size: 10.5px; }
}

/* ---------- 打印 ---------- */
@media print {
  @page { size: A4 portrait; margin: 12mm 10mm; }
  body { background: #fff; font-size: 11px; }
  .wrap { max-width: none; padding: 0; }
  .no-print, .toolbar, .actionbar, .toasts, .fallback { display: none !important; }
  .hero {
    padding: 0 0 8px;
    border: 0;
    border-bottom: 2px solid #2563eb;
    border-radius: 0;
    box-shadow: none;
  }
  .hero::before { display: none; }
  .hero h1 { font-size: 18px; }
  .hint { border: 1px solid #9ca3af; background: #fff; }
  .feature-group {
    margin-top: 10px;
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }
  .group-toggle {
    padding: 6px 0;
    border-bottom: 1.5px solid #111827;
    background: #fff;
    break-after: avoid;
    page-break-after: avoid;
  }
  .chev { display: none; }
  .feature-group.collapsed .feature-body { display: block !important; }
  .feature-group[hidden] { display: block !important; }
  .feature-body { display: block !important; }
  .feature-row {
    display: grid !important;
    padding: 5px 0;
    border-bottom: 1px solid #e5e7eb;
    background: #fff !important;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .feature-row[hidden] { display: grid !important; }
  .feature-row.is-on .note-wrap, .feature-row.is-param .note-wrap { display: flex !important; }
  .feature-row.is-blocked { background: #fff !important; }
  .requires-hint { margin-top: 2px; color: #b45309; font-size: 9.5px; }
  .value-input {
    min-height: 0;
    padding: 0 0 1px;
    border: 0;
    border-bottom: 1px solid #9ca3af;
    border-radius: 0;
    background: transparent;
    font-size: 10.5px;
  }
  .value-input:disabled { border-bottom: 1px solid #9ca3af; background: transparent; color: #111827; }
  .value-hint { font-size: 9px; }
  .unit { font-size: 9.5px; }
  .type-badge { padding: 0 4px; font-size: 9px; }
  .kind-mark { width: 13px; height: 13px; font-size: 8px; }
  .channel-panel {
    margin: 0 0 8px;
    padding: 6px 0;
    border: 0;
    border-bottom: 1px solid #e5e7eb;
    background: #fff;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .channel-scroll { overflow: visible; }
  .channel-table { font-size: 9.5px; }
  .channel-table th, .channel-table td { padding: 2px 4px; border-color: #d1d5db; }
  .channel-table thead { display: table-header-group; }
  .channel-table tr { break-inside: avoid; page-break-inside: avoid; }
  .channel-input {
    min-width: 0;
    padding: 0;
    border: 0;
    border-bottom: 1px solid #9ca3af;
    border-radius: 0;
    background: transparent;
    font-size: 9.5px;
  }
  .channel-input:disabled { border-bottom: 1px solid #9ca3af; background: transparent; color: #111827; }
  .channel-notes {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px 10px;
    margin-top: 4px;
    padding-top: 4px;
    border-top: 0;
  }
  .channel-panel.is-empty .channel-notes { display: none; }
  .channel-note { flex-direction: row; gap: 4px; font-size: 9px; }
  .channel-note-input { padding: 0; border: 0; border-bottom: 1px solid #9ca3af; border-radius: 0; font-size: 9.5px; }
  .channel-empty { font-size: 10px; }
  .ch-name { font-size: 10px; }
  .ch-meta { font-size: 8.5px; }
  .ch-requires { font-size: 9px; }
  .ch-row-label, .ch-corner { width: 42px; font-size: 9px; }
  .note-input {
    min-height: 0;
    height: auto !important;
    padding: 0 0 1px;
    overflow: visible;
    border: 0;
    border-bottom: 1px solid #9ca3af;
    border-radius: 0;
    background: transparent;
    font-size: 10.5px;
  }
  .note-label { padding-top: 0; }
  .pick { width: 12px; height: 12px; margin-top: 2px; }
  .pick .box { width: 12px; height: 12px; border-radius: 3px; }
  .pick input:checked + .box::after { top: 0; left: 3px; width: 3px; height: 6px; border-width: 0 1.5px 1.5px 0; }
  .pri { padding: 0 4px; font-size: 9.5px; }
  .name { font-size: 11.5px; }
  .brief, .rel { font-size: 10.5px; }
  .code-id, .code-macro { font-size: 9.5px; }
  .feature-row { grid-template-columns: 16px 34px minmax(0, 1.1fr) minmax(0, 1fr) 96px; gap: 2px 8px; }
  .note-wrap { grid-column: 3 / -1; }
}
`;

/* ---------------- 内部工具 ---------------- */

const asArray = (value) => (Array.isArray(value) ? value : []);
const asObject = (value) => (value && typeof value === 'object' ? value : {});
const text = (value) => (value === null || value === undefined ? '' : String(value));

function escapeHtml(value) {
  return text(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 行内说明：压成一行，避免多行文本破坏表格节奏 */
const oneLine = (value) => text(value).replace(/\s+/g, ' ').trim();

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
  if (!date) return text(value) || '—';
  try {
    return date.toLocaleString('zh-CN', { hour12: false });
  } catch {
    return date.toISOString();
  }
}

function isoOf(value) {
  const date = toDate(value);
  return date ? date.toISOString() : text(value) || new Date().toISOString();
}

/** JSON 内嵌到 <script> 时必须消除 </script>、HTML 注释与行分隔符风险 */
function serializeForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const isEnabled = (selection) => asObject(selection).enabled === true;
const noteOf = (selection) => text(asObject(selection).note);

function sortedCategories(categories) {
  return asArray(categories)
    .filter((category) => category && typeof category === 'object')
    .map((category, index) => ({ category, index }))
    .sort((a, b) => {
      const oa = Number.isFinite(Number(a.category.order)) ? Number(a.category.order) : Number.MAX_SAFE_INTEGER;
      const ob = Number.isFinite(Number(b.category.order)) ? Number(b.category.order) : Number.MAX_SAFE_INTEGER;
      return oa - ob || a.index - b.index;
    })
    .map((entry) => entry.category);
}

function normalizeFeature(feature) {
  const rawType = text(feature.type);
  const type = rawType === 'int' || rawType === 'string' ? rawType : 'bool';
  const numeric = (value) => (value === null || value === undefined || value === '' ? null : (Number.isFinite(Number(value)) ? Number(value) : null));
  const intDefault = numeric(feature.defaultValue);
  const isCount = type === 'int' && feature.channelCount === true;
  const channelMax = numeric(feature.channelMax);
  const defaultValue = type === 'int'
    ? (intDefault === null ? 0 : intDefault)
    : type === 'string' ? text(feature.defaultValue) : null;
  const maxLength = numeric(feature.maxLength);
  return {
    id: text(feature.id),
    type,
    channelCount: isCount,
    channelLabel: isCount ? (text(feature.channelLabel) || 'CH') : '',
    channelMax: isCount && channelMax !== null && channelMax >= 1 ? Math.floor(channelMax) : null,
    repeatOf: isCount || type === 'bool' ? '' : text(feature.repeatOf),
    name: text(feature.name),
    code: text(feature.code).trim(),
    categoryId: text(feature.categoryId),
    priority: text(feature.priority),
    summary: oneLine(feature.summary),
    description: text(feature.description),
    status: text(feature.status),
    defaultIncluded: feature.defaultIncluded === true,
    defaultValue,
    min: type === 'int' ? numeric(feature.min) : null,
    max: type === 'int' ? numeric(feature.max) : null,
    step: type === 'int' ? numeric(feature.step) : null,
    unit: type === 'int' ? text(feature.unit) : '',
    maxLength: type === 'string' && maxLength !== null && maxLength > 0 ? Math.floor(maxLength) : null,
    placeholder: type === 'string' ? text(feature.placeholder) : '',
    dependencies: asArray(feature.dependencies).map((id) => text(id)).filter(Boolean),
    conflicts: asArray(feature.conflicts).map((id) => text(id)).filter(Boolean),
    requires: asArray(feature.requires).map((id) => text(id)).filter(Boolean),
    tags: asArray(feature.tags).map((tag) => text(tag)).filter(Boolean),
  };
}

/** 参数当前值：优先 selection.value，缺失/非法时回落到 defaultValue */
function paramValueOf(feature, selection) {
  const raw = asObject(selection).value;
  if (feature.type === 'int') {
    const num = Number(raw);
    if (raw !== null && raw !== undefined && raw !== '' && Number.isFinite(num)) return num;
    return feature.defaultValue;
  }
  if (raw === null || raw === undefined) return feature.defaultValue;
  return String(raw);
}

const requiresMissing = (feature, enabledIds) => asArray(feature.requires).filter((id) => !enabledIds.has(id));
const isChannelCount = (feature) => feature.type === 'int' && feature.channelCount === true;
const isChannelField = (feature) => feature.type !== 'bool' && Boolean(feature.repeatOf);

function channelMaxOf(feature) {
  const raw = feature.channelMax !== null && feature.channelMax !== undefined ? feature.channelMax : feature.max;
  const num = Math.floor(Number(raw));
  return Number.isFinite(num) && num >= 1 ? num : 1;
}

function clampChannelCount(feature, value) {
  const num = Math.floor(Number(value));
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(num, channelMaxOf(feature));
}

function countValueOf(feature, selection) {
  return clampChannelCount(feature, paramValueOf(feature, selection));
}

function channelCellValue(field, raw) {
  if (field.type === 'int') {
    const num = Number(raw);
    if (raw !== null && raw !== undefined && raw !== '' && Number.isFinite(num)) return num;
    return field.defaultValue;
  }
  if (raw === null || raw === undefined) return field.defaultValue;
  return String(raw);
}

function channelValuesOf(field, selection, count) {
  const raw = asObject(selection).values;
  const list = [];
  for (let index = 0; index < count; index += 1) {
    list.push(channelCellValue(field, Array.isArray(raw) ? raw[index] : undefined));
  }
  return list;
}

function isEffective(feature, enabledIds, countValues, featureById) {
  if (feature.type === 'bool') return enabledIds.has(feature.id);
  if (isChannelField(feature)) {
    const parent = featureById.get(feature.repeatOf);
    if (!parent) return false;
    return requiresMissing(parent, enabledIds).length === 0
      && requiresMissing(feature, enabledIds).length === 0
      && (countValues.get(parent.id) || 0) > 0;
  }
  return requiresMissing(feature, enabledIds).length === 0;
}

/* ---------------- 页面片段 ---------------- */

function renderRelation(feature, nameById) {
  const parts = [];
  const dependencies = feature.dependencies.filter((id) => nameById.has(id));
  const conflicts = feature.conflicts.filter((id) => nameById.has(id));
  if (dependencies.length) {
    parts.push(`<span class="rel-item">依赖 <b>${dependencies.map((id) => escapeHtml(nameById.get(id))).join('、')}</b></span>`);
  }
  if (conflicts.length) {
    parts.push(`<span class="rel-item">互斥 <b>${conflicts.map((id) => escapeHtml(nameById.get(id))).join('、')}</b></span>`);
  }
  if (!parts.length) return '';
  return `<span class="rel">${parts.join('<span class="rel-dot" aria-hidden="true">·</span>')}</span>`;
}

function renderRequires(feature, nameById, enabledIds) {
  const missing = requiresMissing(feature, enabledIds);
  const names = missing.map((id) => nameById.get(id) || id);
  const blocked = missing.length > 0;
  const label = blocked ? `前置：${names.join('、')}（未启用）` : '';
  const title = blocked ? `需先启用：${names.join('、')}` : '';
  return `<span class="requires-hint" data-role="requires"${blocked ? '' : ' hidden'}${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(label)}</span>`;
}

function renderValueCell(feature, value, blocked) {
  const isCount = isChannelCount(feature);
  if (feature.type === 'int') {
    const maxAttr = isCount ? channelMaxOf(feature) : feature.max;
    const minAttr = feature.min !== null ? feature.min : (isCount ? 0 : null);
    const attrs = [
      'type="number"',
      'class="value-input value-int"',
      `data-value-id="${escapeHtml(feature.id)}"`,
      `value="${escapeHtml(String(value))}"`,
      'inputmode="numeric"',
      minAttr !== null ? `min="${minAttr}"` : '',
      maxAttr !== null ? `max="${maxAttr}"` : '',
      feature.step !== null ? `step="${feature.step}"` : '',
      isCount ? 'data-count-input="1"' : '',
      blocked ? 'disabled' : '',
      `aria-label="${isCount ? '通道数' : '参数值'} ${escapeHtml(feature.name)}"`,
    ].filter(Boolean).join(' ');
    const hints = [];
    if (isCount) {
      hints.push(`最大 ${channelMaxOf(feature)} 路`);
    } else {
      if (feature.min !== null && feature.max !== null) hints.push(`范围 ${feature.min} – ${feature.max}`);
      else if (feature.min !== null) hints.push(`≥ ${feature.min}`);
      else if (feature.max !== null) hints.push(`≤ ${feature.max}`);
      if (feature.step !== null) hints.push(`步长 ${feature.step}`);
    }
    const unit = feature.unit ? `<span class="unit">${escapeHtml(feature.unit)}</span>` : '';
    return `<div class="value-cell">
<div class="value-line"><input ${attrs}>${unit}</div>
${hints.length ? `<span class="value-hint">${escapeHtml(hints.join(' · '))}</span>` : ''}
</div>`;
  }
  const attrs = [
    'type="text"',
    'class="value-input value-string"',
    `data-value-id="${escapeHtml(feature.id)}"`,
    `value="${escapeHtml(String(value))}"`,
    feature.maxLength !== null ? `maxlength="${feature.maxLength}"` : '',
    feature.placeholder ? `placeholder="${escapeHtml(feature.placeholder)}"` : '',
    blocked ? 'disabled' : '',
    `aria-label="参数值 ${escapeHtml(feature.name)}"`,
  ].filter(Boolean).join(' ');
  return `<div class="value-cell">
<div class="value-line"><input ${attrs}></div>
${feature.maxLength !== null ? `<span class="value-hint">最多 ${feature.maxLength} 字符</span>` : ''}
</div>`;
}

function channelInputHtml(field, value, index, rowLabel, disabled) {
  const attrs = [
    field.type === 'int' ? 'type="number"' : 'type="text"',
    `class="channel-input ${field.type === 'int' ? 'value-int' : 'value-string'}"`,
    `data-channel-id="${escapeHtml(field.id)}"`,
    `data-index="${index}"`,
    `value="${escapeHtml(String(value))}"`,
  ];
  if (field.type === 'int') {
    attrs.push('inputmode="numeric"');
    if (field.min !== null) attrs.push(`min="${field.min}"`);
    if (field.max !== null) attrs.push(`max="${field.max}"`);
    if (field.step !== null) attrs.push(`step="${field.step}"`);
  } else {
    if (field.maxLength !== null) attrs.push(`maxlength="${field.maxLength}"`);
    if (field.placeholder) attrs.push(`placeholder="${escapeHtml(field.placeholder)}"`);
  }
  if (disabled) attrs.push('disabled');
  attrs.push(`aria-label="${escapeHtml(rowLabel + ' ' + field.name)}"`);
  return `<input ${attrs.join(' ')}>`;
}

/** 通道计数项下方的通道表（表头为通道字段，行为 CH1..CHn） */
function renderChannelPanel(countFeature, fields, selections, enabledIds, nameById, countValue, channelValues) {
  if (!fields.length) return '';
  const countBlocked = requiresMissing(countFeature, enabledIds).length > 0;
  const label = text(countFeature.channelLabel) || 'CH';
  const headers = fields.map((field) => {
    const meta = TYPE_META[field.type] || TYPE_META.string;
    const missing = requiresMissing(field, enabledIds);
    const blocked = missing.length > 0;
    const names = missing.map((id) => nameById.get(id) || id);
    const hint = blocked ? `前置：${names.join('、')}（未启用）` : '';
    const title = blocked ? `需先启用：${names.join('、')}` : '';
    const unit = field.unit ? `<span class="ch-unit">· ${escapeHtml(field.unit)}</span>` : '';
    return `<th scope="col" data-field-id="${escapeHtml(field.id)}"${blocked ? ' class="is-blocked"' : ''}>
<span class="ch-name">${escapeHtml(field.name)}</span>
<span class="ch-meta"><span class="type-badge ${meta.className}">${meta.label}</span>${unit}<code class="code-id">${escapeHtml(field.id)}</code></span>
<span class="ch-requires" data-role="channel-requires"${blocked ? '' : ' hidden'}${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(hint)}</span>
</th>`;
  }).join('');

  const rows = [];
  for (let index = 0; index < countValue; index += 1) {
    const rowLabel = `${label}${index + 1}`;
    const cells = fields.map((field) => {
      const fieldBlocked = countBlocked || requiresMissing(field, enabledIds).length > 0;
      const values = channelValues.get(field.id) || [];
      const value = values[index] !== undefined ? values[index] : field.defaultValue;
      return `<td>${channelInputHtml(field, value, index, rowLabel, fieldBlocked)}</td>`;
    }).join('');
    rows.push(`<tr><th scope="row" class="ch-row-label">${escapeHtml(rowLabel)}</th>${cells}</tr>`);
  }

  const notes = fields.map((field) => `<label class="channel-note"><span>${escapeHtml(field.name)}备注</span><input class="channel-note-input" data-channel-note-id="${escapeHtml(field.id)}" value="${escapeHtml(noteOf(selections[field.id]))}" placeholder="可选"></label>`).join('');

  return `<div class="channel-panel${countBlocked ? ' is-blocked' : ''}${countValue === 0 ? ' is-empty' : ''}" data-count-id="${escapeHtml(countFeature.id)}">
<div class="channel-scroll">
<table class="channel-table"${countValue === 0 ? ' hidden' : ''}>
<thead><tr><th scope="col" class="ch-corner">通道</th>${headers}</tr></thead>
<tbody>
${rows.join('\n')}
</tbody>
</table>
</div>
<p class="channel-empty"${countValue === 0 ? '' : ' hidden'}>通道数为 0，无通道配置</p>
<div class="channel-notes">
${notes}
</div>
</div>`;
}

function renderRow(feature, selections, nameById, enabledIds, channelFields) {
  const type = feature.type;
  const kindMeta = TYPE_META[type] || TYPE_META.bool;
  const badgeMeta = feature.channelCount ? { label: '通道数', className: 'type-int' } : kindMeta;
  const isParam = type !== 'bool';
  const selection = selections[feature.id];
  const on = !isParam && isEnabled(selection);
  const note = noteOf(selection);
  const priority = feature.priority || '—';
  const priorityClass = PRIORITY_CLASS[feature.priority] || 'p3';
  const badge = STATUS_BADGE[feature.status];
  const blocked = requiresMissing(feature, enabledIds).length > 0;
  const summary = feature.summary || oneLine(feature.description) || '—';
  const detail = oneLine(feature.description);
  const searchParts = [
    feature.name,
    feature.id,
    feature.code,
    badgeMeta.label,
    feature.summary,
    feature.description,
    feature.unit,
    feature.tags.join(' '),
  ];
  if (feature.channelCount) {
    searchParts.push('通道', feature.channelLabel);
    for (const field of channelFields) {
      searchParts.push(field.name, field.id, field.code, field.summary);
    }
  }
  const search = searchParts.join(' ').toLowerCase();
  const statusHtml = badge ? ` <span class="badge-status ${badge.className}">${badge.label}</span>` : '';
  const titleAttr = detail && detail !== summary ? ` title="${escapeHtml(detail)}"` : '';
  const control = isParam
    ? `<span class="kind-mark kind-${type}" aria-hidden="true">${kindMeta.kind}</span>`
    : `<label class="pick"><input type="checkbox" data-id="${escapeHtml(feature.id)}"${on ? ' checked' : ''}${blocked ? ' disabled' : ''} aria-label="选择 ${escapeHtml(feature.name)}"><span class="box" aria-hidden="true"></span></label>`;
  const value = isParam
    ? (feature.channelCount ? countValueOf(feature, selection) : paramValueOf(feature, selection))
    : null;
  const valueCell = isParam ? renderValueCell(feature, value, blocked) : '';
  return `<div class="feature-row is-${type}${isParam ? ' is-param' : ''}${feature.channelCount ? ' is-channel-count' : ''}${on ? ' is-on' : ''}${blocked ? ' is-blocked' : ''}" data-id="${escapeHtml(feature.id)}" data-type="${type}"${feature.channelCount ? ' data-channel-count="1"' : ''} data-category="${escapeHtml(feature.categoryId)}" data-search="${escapeHtml(search)}">
${control}
<span class="pri ${priorityClass}">${escapeHtml(priority)}</span>
<div class="ident">
<span class="name">${escapeHtml(feature.name)}<span class="type-badge ${badgeMeta.className}">${badgeMeta.label}</span>${statusHtml}</span>
<span class="codes"><code class="code-id">${escapeHtml(feature.id)}</code>${feature.code ? `<code class="code-macro">${escapeHtml(feature.code)}</code>` : ''}</span>
${renderRequires(feature, nameById, enabledIds)}
</div>
<div class="brief">
<span class="desc"${titleAttr}>${escapeHtml(summary)}</span>
${renderRelation(feature, nameById)}
</div>
${valueCell}
<div class="note-wrap">
<span class="note-label">备注</span>
<textarea class="note-input" data-note-id="${escapeHtml(feature.id)}" rows="1" placeholder="补充说明（可选），如客户特殊要求" aria-label="备注 ${escapeHtml(feature.name)}">${escapeHtml(note)}</textarea>
</div>
</div>`;
}

function renderGroup(group, selections, nameById, enabledIds, channelFieldsByCount, countValues, channelValues, featureById) {
  const picked = group.items.filter((feature) => isEffective(feature, enabledIds, countValues, featureById)).length;
  const rows = [];
  for (const feature of group.items) {
    const channelFields = channelFieldsByCount.get(feature.id) || [];
    rows.push(renderRow(feature, selections, nameById, enabledIds, channelFields));
    if (isChannelCount(feature) && channelFields.length) {
      rows.push(renderChannelPanel(
        feature,
        channelFields,
        selections,
        enabledIds,
        nameById,
        countValues.get(feature.id) || 0,
        channelValues,
      ));
    }
  }
  const description = group.description
    ? `<span class="group-desc">${escapeHtml(group.description)}</span>`
    : '<span class="group-desc"></span>';
  return `<section class="feature-group" data-category="${escapeHtml(group.id)}">
<button type="button" class="group-toggle" data-role="toggle" aria-expanded="true">
<span class="chev" aria-hidden="true"></span>
<span class="group-name">${escapeHtml(group.name)}</span>
${description}
<span class="group-count">${picked} / ${group.items.length}</span>
</button>
<div class="feature-body">
${rows.join('\n')}
</div>
</section>`;
}

/* ---------------- 浏览器端逻辑（序列化进页面） ---------------- */

function offlinePackClient() {
  'use strict';

  var pack = window.__PACK__ || {};
  var product = pack.product || {};
  var version = pack.version || {};
  var features = Array.isArray(pack.features) ? pack.features : [];

  var byId = Object.create(null);
  var order = [];
  var boolIds = [];
  var paramIds = [];
  var channelCountIds = [];
  var channelFieldsByCount = Object.create(null);
  var countByChannelField = Object.create(null);
  var channelFieldIds = Object.create(null);
  var rowsById = Object.create(null);
  var selected = Object.create(null);
  var values = Object.create(null);
  var channelValues = Object.create(null);
  var panels = Object.create(null);
  var notes = Object.create(null);
  var dirty = false;
  var exported = false;

  for (var i = 0; i < features.length; i += 1) {
    var item = features[i];
    if (!item || !item.id) continue;
    byId[item.id] = item;
    order.push(item.id);
    if (item.type === 'bool') boolIds.push(item.id);
    else paramIds.push(item.id);
  }

  for (var c = 0; c < order.length; c += 1) {
    if (byId[order[c]].channelCount) channelCountIds.push(order[c]);
  }
  for (var f = 0; f < order.length; f += 1) {
    var candidate = byId[order[f]];
    if (candidate.type === 'bool' || !candidate.repeatOf) continue;
    var parent = byId[candidate.repeatOf];
    if (!parent || !parent.channelCount) continue;
    channelFieldIds[candidate.id] = true;
    countByChannelField[candidate.id] = parent.id;
    if (!channelFieldsByCount[parent.id]) channelFieldsByCount[parent.id] = [];
    channelFieldsByCount[parent.id].push(candidate);
  }

  var defaults = pack.defaults && typeof pack.defaults === 'object' ? pack.defaults : {};
  var boolDefaults = Array.isArray(defaults.bools) ? defaults.bools : [];
  for (var b = 0; b < boolDefaults.length; b += 1) {
    var boolSeed = boolDefaults[b];
    if (!boolSeed || !byId[boolSeed.id]) continue;
    selected[boolSeed.id] = true;
    notes[boolSeed.id] = typeof boolSeed.note === 'string' ? boolSeed.note : '';
  }
  var paramDefaults = Array.isArray(defaults.params) ? defaults.params : [];
  var paramSeeds = Object.create(null);
  for (var p = 0; p < paramDefaults.length; p += 1) {
    var paramSeed = paramDefaults[p];
    if (paramSeed && byId[paramSeed.id]) paramSeeds[paramSeed.id] = paramSeed;
  }
  for (var q = 0; q < paramIds.length; q += 1) {
    var paramId = paramIds[q];
    if (channelFieldIds[paramId]) continue;
    var paramFeature = byId[paramId];
    var seedValue = paramSeeds[paramId] ? paramSeeds[paramId].value : undefined;
    values[paramId] = seedValue === undefined || seedValue === null ? paramFeature.defaultValue : seedValue;
    if (paramSeeds[paramId] && typeof paramSeeds[paramId].note === 'string') notes[paramId] = paramSeeds[paramId].note;
  }
  for (var cc = 0; cc < channelCountIds.length; cc += 1) {
    var countFeature = byId[channelCountIds[cc]];
    values[countFeature.id] = clampChannelCount(countFeature, values[countFeature.id]);
  }
  var channelDefaults = Array.isArray(defaults.channels) ? defaults.channels : [];
  var channelSeeds = Object.create(null);
  for (var cd = 0; cd < channelDefaults.length; cd += 1) {
    var channelSeed = channelDefaults[cd];
    if (channelSeed && byId[channelSeed.id] && channelFieldIds[channelSeed.id]) channelSeeds[channelSeed.id] = channelSeed;
  }
  for (var cf = 0; cf < order.length; cf += 1) {
    var field = byId[order[cf]];
    if (!channelFieldIds[field.id]) continue;
    var seed = channelSeeds[field.id];
    var countForField = channelCountValue(countByChannelField[field.id]);
    channelValues[field.id] = normalizeChannelArray(field, seed && Array.isArray(seed.values) ? seed.values : [], countForField);
    if (seed && typeof seed.note === 'string') notes[field.id] = seed.note;
  }

  var toastHost = document.getElementById('toasts');
  var searchInput = document.getElementById('search');
  var categorySelect = document.getElementById('category-filter');
  var onlySelected = document.getElementById('only-selected');
  var statBoolSelected = document.getElementById('stat-bool-selected');
  var statBoolTotal = document.getElementById('stat-bool-total');
  var statSubItemsActive = document.getElementById('stat-sub-items-active');
  var statSubItemsTotal = document.getElementById('stat-sub-items-total');
  var statSubItemsInactive = document.getElementById('stat-sub-items-inactive');
  var statVisible = document.getElementById('stat-visible');
  var footBoolSelected = document.getElementById('foot-bool-selected');
  var footSubItemsActive = document.getElementById('foot-sub-items-active');
  var footSubItemsTotal = document.getElementById('foot-sub-items-total');
  var footSubItemsInactive = document.getElementById('foot-sub-items-inactive');
  var emptyFilter = document.getElementById('empty-filter');
  var saveState = document.getElementById('save-state');
  var groups = [];

  function qa(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  qa('.feature-group').forEach(function (groupEl) {
    var rows = qa('.feature-row', groupEl);
    rows.forEach(function (rowEl) {
      var id = rowEl.getAttribute('data-id');
      if (id) rowsById[id] = rowEl;
    });
    groups.push({
      el: groupEl,
      rows: rows,
      countEl: groupEl.querySelector('.group-count'),
      toggle: groupEl.querySelector('.group-toggle')
    });
  });

  qa('.channel-panel').forEach(function (panel) {
    var countId = panel.getAttribute('data-count-id');
    if (countId) panels[countId] = panel;
  });

  function setText(el, value) {
    if (el) el.textContent = String(value);
  }

  function featureName(id) {
    return byId[id] && byId[id].name ? byId[id].name : id;
  }

  function requiresMissing(feature) {
    var required = feature.requires || [];
    var missing = [];
    for (var n = 0; n < required.length; n += 1) {
      if (!selected[required[n]]) missing.push(required[n]);
    }
    return missing;
  }

  function isEffectiveFeature(feature) {
    if (!feature) return false;
    if (feature.type === 'bool') return selected[feature.id] === true;
    if (feature.repeatOf) {
      var parent = byId[feature.repeatOf];
      if (!parent || !parent.channelCount) return false;
      return requiresMissing(parent).length === 0
        && requiresMissing(feature).length === 0
        && channelCountValue(parent.id) > 0;
    }
    return requiresMissing(feature).length === 0;
  }

  function channelMaxOf(feature) {
    var raw = feature.channelMax;
    if (raw === null || raw === undefined) raw = feature.max;
    var num = Math.floor(Number(raw));
    return Number.isFinite(num) && num >= 1 ? num : 1;
  }

  function clampChannelCount(feature, value) {
    var num = Math.floor(Number(value));
    if (!Number.isFinite(num) || num < 0) return 0;
    return Math.min(num, channelMaxOf(feature));
  }

  function channelCountValue(countId) {
    var feature = byId[countId];
    if (!feature) return 0;
    return clampChannelCount(feature, values[countId]);
  }

  function defaultChannelValue(field) {
    if (field.type === 'int') {
      return typeof field.defaultValue === 'number' && Number.isFinite(field.defaultValue) ? field.defaultValue : 0;
    }
    return typeof field.defaultValue === 'string' ? field.defaultValue : '';
  }

  function normalizeChannelArray(field, source, count) {
    var list = [];
    for (var n = 0; n < count; n += 1) {
      list.push(source && n < source.length && source[n] !== undefined ? source[n] : defaultChannelValue(field));
    }
    return list;
  }

  function boolSelectedCount() {
    var count = 0;
    for (var n = 0; n < boolIds.length; n += 1) {
      if (selected[boolIds[n]]) count += 1;
    }
    return count;
  }

  function subItemInactiveCount() {
    var count = 0;
    for (var n = 0; n < paramIds.length; n += 1) {
      if (!isEffectiveFeature(byId[paramIds[n]])) count += 1;
    }
    return count;
  }

  function dropToast(el) {
    if (!el || !el.parentNode) return;
    el.className += ' toast-out';
    window.setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 240);
  }

  function toast(message, tone) {
    if (!toastHost) return;
    var el = document.createElement('div');
    el.className = 'toast' + (tone ? ' toast-' + tone : '');
    el.textContent = message;
    el.addEventListener('click', function () { dropToast(el); });
    toastHost.appendChild(el);
    window.setTimeout(function () { dropToast(el); }, tone === 'warn' ? 5200 : 3600);
  }

  function markDirty() {
    dirty = true;
    if (saveState && exported) {
      exported = false;
      saveState.textContent = '尚未导出';
      saveState.className = 'save-state';
    }
  }

  function autoGrow(el) {
    if (!el) return;
    el.style.height = 'auto';
    var next = el.scrollHeight + 2;
    if (next < 30) next = 30;
    el.style.height = next + 'px';
  }

  function syncRow(id) {
    var row = rowsById[id];
    var feature = byId[id];
    if (!row || !feature) return;
    var isBool = feature.type === 'bool';
    var on = isBool && selected[id] === true;
    if (row.classList.contains('is-on') !== on) row.classList.toggle('is-on', on);
    var missing = requiresMissing(feature);
    var blocked = missing.length > 0;
    if (row.classList.contains('is-blocked') !== blocked) row.classList.toggle('is-blocked', blocked);
    var box = row.querySelector('input[type="checkbox"]');
    if (box) {
      if (box.checked !== on) box.checked = on;
      if (box.disabled !== blocked) box.disabled = blocked;
    }
    var valueInput = row.querySelector('.value-input');
    if (valueInput) {
      var nextValue = values[id] === undefined || values[id] === null ? '' : String(values[id]);
      if (valueInput.value !== nextValue) valueInput.value = nextValue;
      if (valueInput.disabled !== blocked) valueInput.disabled = blocked;
    }
    var hint = row.querySelector('.requires-hint');
    if (hint) {
      if (blocked) {
        var names = missing.map(featureName);
        hint.textContent = '前置：' + names.join('、') + '（未启用）';
        hint.setAttribute('title', '需先启用：' + names.join('、'));
        hint.hidden = false;
      } else {
        hint.textContent = '';
        hint.setAttribute('title', '');
        hint.hidden = true;
      }
    }
    var input = row.querySelector('.note-input');
    var value = notes[id] || '';
    if (input) {
      if (input.value !== value) input.value = value;
      autoGrow(input);
    }
  }

  function setCollapsed(group, collapsed) {
    group.el.classList.toggle('collapsed', collapsed);
    if (group.toggle) group.toggle.setAttribute('aria-expanded', String(!collapsed));
  }

  var previousFilter = '';
  function applyFilters() {
    var query = searchInput ? String(searchInput.value || '').trim().toLowerCase() : '';
    var needle = query ? query.replace(/[\s\-_/]+/g, '') : '';
    var category = categorySelect ? categorySelect.value : '*';
    var only = !!(onlySelected && onlySelected.checked);
    var filtering = needle.length > 0 || (category !== '' && category !== '*') || only;
    var filterKey = filtering ? JSON.stringify([needle, category, only]) : '';
    var visible = 0;

    for (var g = 0; g < groups.length; g += 1) {
      var group = groups[g];
      var groupVisible = 0;
      for (var r = 0; r < group.rows.length; r += 1) {
        var row = group.rows[r];
        var id = row.getAttribute('data-id');
        var haystack = row.getAttribute('data-search') || '';
        var ok = true;
        if (needle && haystack.replace(/[\s\-_/]+/g, '').indexOf(needle) === -1) ok = false;
        if (ok && category === '__none__') ok = (row.getAttribute('data-category') || '') === '';
        else if (ok && category !== '*' && category !== '') ok = (row.getAttribute('data-category') || '') === category;
        if (ok && only && !isEffectiveFeature(byId[id])) ok = false;
        row.hidden = !ok;
        if (row.getAttribute('data-channel-count') === '1') {
          var panel = panels[id];
          if (panel) panel.hidden = !ok;
        }
        if (ok) {
          groupVisible += 1;
          visible += 1;
        }
      }
      group.el.hidden = groupVisible === 0;
      if (filterKey !== previousFilter) {
        if (!previousFilter) group.beforeFilter = group.el.classList.contains('collapsed');
        setCollapsed(group, filtering ? false : group.beforeFilter);
      }
    }

    previousFilter = filterKey;
    if (emptyFilter) emptyFilter.hidden = visible !== 0 || order.length === 0;
    if (statVisible) statVisible.textContent = filtering ? '筛选出 ' + visible + ' 项' : '全部 ' + visible + ' 项';
  }

  function syncStats() {
    var pickedBools = boolSelectedCount();
    var total = paramIds.length;
    var inactive = subItemInactiveCount();
    var active = total - inactive;
    setText(statBoolSelected, pickedBools);
    setText(statBoolTotal, boolIds.length);
    setText(statSubItemsActive, active);
    setText(statSubItemsTotal, total);
    setText(statSubItemsInactive, inactive);
    setText(footBoolSelected, pickedBools);
    setText(footSubItemsActive, active);
    setText(footSubItemsTotal, total);
    setText(footSubItemsInactive, inactive);
  }

  function syncChannelPanel(countId) {
    var panel = panels[countId];
    var countFeature = byId[countId];
    if (!panel || !countFeature) return;
    var fields = channelFieldsByCount[countId] || [];
    if (!fields.length) return;
    var count = channelCountValue(countId);
    var countBlocked = requiresMissing(countFeature).length > 0;
    panel.classList.toggle('is-blocked', countBlocked);
    panel.classList.toggle('is-empty', count === 0);

    var table = panel.querySelector('.channel-table');
    var empty = panel.querySelector('.channel-empty');
    if (table) table.hidden = count === 0;
    if (empty) empty.hidden = count !== 0;

    var tbody = panel.querySelector('tbody');
    if (tbody) {
      tbody.textContent = '';
      for (var index = 0; index < count; index += 1) {
        var tr = document.createElement('tr');
        var rowLabel = document.createElement('th');
        rowLabel.className = 'ch-row-label';
        rowLabel.setAttribute('scope', 'row');
        rowLabel.textContent = (countFeature.channelLabel || 'CH') + (index + 1);
        tr.appendChild(rowLabel);
        for (var f = 0; f < fields.length; f += 1) {
          var field = fields[f];
          var td = document.createElement('td');
          var input = document.createElement('input');
          var fieldBlocked = countBlocked || requiresMissing(field).length > 0;
          var stored = channelValues[field.id] ? channelValues[field.id][index] : undefined;
          var cellValue = stored === undefined ? defaultChannelValue(field) : stored;
          input.className = 'channel-input ' + (field.type === 'int' ? 'value-int' : 'value-string');
          input.setAttribute('type', field.type === 'int' ? 'number' : 'text');
          input.setAttribute('data-channel-id', field.id);
          input.setAttribute('data-index', String(index));
          input.setAttribute('aria-label', rowLabel.textContent + ' ' + field.name);
          if (field.type === 'int') {
            input.setAttribute('inputmode', 'numeric');
            if (field.min !== null) input.setAttribute('min', String(field.min));
            if (field.max !== null) input.setAttribute('max', String(field.max));
            if (field.step !== null) input.setAttribute('step', String(field.step));
          } else {
            if (field.maxLength !== null) input.setAttribute('maxlength', String(field.maxLength));
            if (field.placeholder) input.setAttribute('placeholder', field.placeholder);
          }
          input.value = String(cellValue);
          input.disabled = fieldBlocked;
          input.addEventListener('input', (function (targetField, cellIndex, targetInput) {
            return function () {
              if (!channelValues[targetField.id]) channelValues[targetField.id] = [];
              channelValues[targetField.id][cellIndex] = targetInput.value;
              markDirty();
            };
          })(field, index, input));
          td.appendChild(input);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
    }

    var headerCells = Object.create(null);
    var headerNodes = panel.querySelectorAll('th[data-field-id]');
    for (var hn = 0; hn < headerNodes.length; hn += 1) {
      headerCells[headerNodes[hn].getAttribute('data-field-id')] = headerNodes[hn];
    }
    for (var h = 0; h < fields.length; h += 1) {
      var headerField = fields[h];
      var th = headerCells[headerField.id];
      if (!th) continue;
      var missing = requiresMissing(headerField);
      var fieldBlockedHeader = missing.length > 0;
      th.classList.toggle('is-blocked', fieldBlockedHeader);
      var hint = th.querySelector('.ch-requires');
      if (hint) {
        if (fieldBlockedHeader) {
          var names = missing.map(featureName);
          hint.textContent = '前置：' + names.join('、') + '（未启用）';
          hint.setAttribute('title', '需先启用：' + names.join('、'));
          hint.hidden = false;
        } else {
          hint.textContent = '';
          hint.setAttribute('title', '');
          hint.hidden = true;
        }
      }
    }
  }

  function refresh() {
    for (var n = 0; n < order.length; n += 1) syncRow(order[n]);
    for (var c = 0; c < channelCountIds.length; c += 1) syncChannelPanel(channelCountIds[c]);
    syncStats();
    for (var g = 0; g < groups.length; g += 1) {
      var group = groups[g];
      var picked = 0;
      for (var r = 0; r < group.rows.length; r += 1) {
        if (isEffectiveFeature(byId[group.rows[r].getAttribute('data-id')])) picked += 1;
      }
      setText(group.countEl, picked + ' / ' + group.rows.length);
    }
    applyFilters();
  }

  function activate(feature, added, seen) {
    if (!feature || !feature.id) return;
    if (!seen) seen = Object.create(null);
    if (seen[feature.id]) return;
    seen[feature.id] = true;
    if (!selected[feature.id]) {
      selected[feature.id] = true;
      if (notes[feature.id] === undefined) notes[feature.id] = '';
      added.push(feature.id);
    }
    var dependencies = feature.dependencies || [];
    for (var n = 0; n < dependencies.length; n += 1) {
      var dependency = byId[dependencies[n]];
      if (dependency) activate(dependency, added, seen);
    }
  }

  function collectDependents(id, seen, out) {
    if (seen[id]) return;
    seen[id] = true;
    for (var n = 0; n < order.length; n += 1) {
      var otherId = order[n];
      if (!selected[otherId] || otherId === id) continue;
      var dependencies = byId[otherId].dependencies || [];
      if (dependencies.indexOf(id) === -1) continue;
      if (!seen[otherId]) {
        out.push(otherId);
        collectDependents(otherId, seen, out);
      }
    }
  }

  function conflictsWith(id) {
    var feature = byId[id] || {};
    var names = [];
    var own = feature.conflicts || [];
    for (var n = 0; n < own.length; n += 1) {
      if (selected[own[n]] && byId[own[n]] && names.indexOf(byId[own[n]].name) === -1) {
        names.push(byId[own[n]].name);
      }
    }
    for (var m = 0; m < order.length; m += 1) {
      var otherId = order[m];
      if (!selected[otherId] || otherId === id) continue;
      var list = byId[otherId].conflicts || [];
      if (list.indexOf(id) !== -1 && names.indexOf(byId[otherId].name) === -1) {
        names.push(byId[otherId].name);
      }
    }
    return names;
  }

  function handleToggle(box) {
    var id = box.getAttribute('data-id');
    var feature = byId[id];
    if (!feature) {
      box.checked = false;
      return;
    }
    if (box.checked) {
      var clashes = conflictsWith(id);
      if (clashes.length) {
        box.checked = false;
        toast('「' + feature.name + '」与已选功能「' + clashes.join('、') + '」互斥，无法同时勾选', 'warn');
        return;
      }
      var added = [];
      activate(feature, added);
      var auto = added.filter(function (entry) { return entry !== id; });
      if (auto.length) {
        toast('已自动勾选依赖：' + auto.map(featureName).join('、'), 'ok');
      }
    } else {
      var cascade = [];
      collectDependents(id, Object.create(null), cascade);
      delete selected[id];
      for (var n = 0; n < cascade.length; n += 1) delete selected[cascade[n]];
      if (cascade.length) {
        toast('取消「' + feature.name + '」时，已一并取消依赖它的功能：' + cascade.map(featureName).join('、'), 'warn');
      }
    }
    markDirty();
    refresh();
  }

  function applyChannelCount(countId, next) {
    var feature = byId[countId];
    if (!feature) return;
    var raw = Math.floor(Number(next));
    var target = Number.isFinite(raw) ? Math.max(0, Math.min(raw, channelMaxOf(feature))) : 0;
    var prev = channelCountValue(countId);
    if (target === prev) return;
    var fields = channelFieldsByCount[countId] || [];
    for (var f = 0; f < fields.length; f += 1) {
      var field = fields[f];
      var list = channelValues[field.id] || [];
      if (target < list.length) list.length = target;
      while (list.length < target) list.push(defaultChannelValue(field));
      channelValues[field.id] = list;
    }
    values[countId] = target;
    markDirty();
    syncRow(countId);
    syncChannelPanel(countId);
    syncStats();
    if (target < prev) {
      var removed = [];
      for (var i = target; i < prev; i += 1) removed.push((feature.channelLabel || 'CH') + (i + 1));
      toast('通道数由 ' + prev + ' 调整为 ' + target + '，已移除 ' + removed.join('、') + ' 的配置', 'warn');
    }
  }

  function handleCountInput(countId, input) {
    var feature = byId[countId];
    if (!feature) return;
    var raw = String(input.value).trim();
    if (!/^\d+$/.test(raw)) return;
    var next = Math.min(Number(raw), channelMaxOf(feature));
    if (String(next) !== raw) input.value = String(next);
    applyChannelCount(countId, next);
  }

  function handleCountCommit(countId, input) {
    var feature = byId[countId];
    if (!feature) return;
    var raw = String(input.value).trim();
    var next = /^\d+$/.test(raw) ? Math.min(Number(raw), channelMaxOf(feature)) : channelCountValue(countId);
    input.value = String(next);
    applyChannelCount(countId, next);
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function todayStamp() {
    var now = new Date();
    return String(now.getFullYear()) + pad2(now.getMonth() + 1) + pad2(now.getDate());
  }

  function safeFileName(name) {
    var raw = String(name || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
    if (!raw) raw = '未命名产品';
    return raw.length > 40 ? raw.slice(0, 40) : raw;
  }

  function exportParamValue(feature) {
    var raw = values[feature.id];
    if (feature.type === 'int') {
      var num = Number(raw);
      if (raw !== '' && raw !== null && raw !== undefined && Number.isFinite(num)) return num;
      return typeof feature.defaultValue === 'number' && Number.isFinite(feature.defaultValue) ? feature.defaultValue : 0;
    }
    if (raw === null || raw === undefined) return typeof feature.defaultValue === 'string' ? feature.defaultValue : '';
    return String(raw);
  }

  function exportChannelCell(field, raw) {
    if (field.type === 'int') {
      var num = Number(raw);
      if (raw !== '' && raw !== null && raw !== undefined && Number.isFinite(num)) return num;
      return typeof field.defaultValue === 'number' && Number.isFinite(field.defaultValue) ? field.defaultValue : 0;
    }
    if (raw === null || raw === undefined) return typeof field.defaultValue === 'string' ? field.defaultValue : '';
    return String(raw);
  }

  function exportChannelValues(field) {
    var parentId = countByChannelField[field.id];
    var count = parentId ? channelCountValue(parentId) : 0;
    var source = channelValues[field.id] || [];
    var list = [];
    for (var n = 0; n < count; n += 1) list.push(exportChannelCell(field, source[n]));
    return list;
  }

  function buildAnswer() {
    var list = [];
    for (var n = 0; n < order.length; n += 1) {
      var id = order[n];
      var feature = byId[id];
      if (!feature) continue;
      var code = typeof feature.code === 'string' ? feature.code : '';
      if (feature.type === 'bool') {
        if (!selected[id]) continue;
        list.push({ id: id, code: code, enabled: true, note: notes[id] || '' });
      } else if (channelFieldIds[id]) {
        list.push({ id: id, code: code, values: exportChannelValues(feature), note: notes[id] || '' });
      } else {
        list.push({ id: id, code: code, value: exportParamValue(feature), note: notes[id] || '' });
      }
    }
    return {
      format: 'feature-config-answer/v1',
      productId: product.id || '',
      productName: product.name || '',
      baseVersionId: version.id || '',
      filledAt: new Date().toISOString(),
      selected: list
    };
  }

  function showFallback(content, fileName) {
    var overlay = document.getElementById('fallback');
    var area = document.getElementById('fallback-text');
    var label = document.getElementById('fallback-name');
    if (!overlay || !area) return;
    area.value = content;
    if (label) label.textContent = fileName;
    overlay.hidden = false;
    window.setTimeout(function () {
      area.focus();
      area.select();
    }, 0);
  }

  function hideFallback() {
    var overlay = document.getElementById('fallback');
    if (overlay) overlay.hidden = true;
  }

  function exportAnswer() {
    var content = JSON.stringify(buildAnswer(), null, 2);
    var fileName = '配置单_' + safeFileName(product.name) + '_' + todayStamp() + '.json';
    try {
      if (typeof window.Blob !== 'function' || !window.URL || !window.URL.createObjectURL) {
        throw new Error('blob-unsupported');
      }
      var blob = new window.Blob([content], { type: 'application/json;charset=utf-8' });
      var url = window.URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      window.setTimeout(function () {
        if (link.parentNode) link.parentNode.removeChild(link);
        window.URL.revokeObjectURL(url);
      }, 1500);
      exported = true;
      dirty = false;
      if (saveState) {
        saveState.textContent = '已导出';
        saveState.className = 'save-state is-done';
      }
      toast('已导出填写结果，请把 JSON 文件回传研发', 'ok');
    } catch (error) {
      showFallback(content, fileName);
    }
  }

  function copyFallback() {
    var area = document.getElementById('fallback-text');
    if (!area) return;
    area.focus();
    area.select();
    var copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (error) {
      copied = false;
    }
    if (copied) {
      toast('已复制到剪贴板', 'ok');
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(area.value).then(function () {
        toast('已复制到剪贴板', 'ok');
      }, function () {
        toast('复制失败，请手动全选复制文本框内容', 'warn');
      });
      return;
    }
    toast('复制失败，请手动全选复制文本框内容', 'warn');
  }

  qa('.feature-row input[type="checkbox"]').forEach(function (box) {
    box.addEventListener('change', function () { handleToggle(box); });
  });

  qa('.feature-row').forEach(function (row) {
    if (row.getAttribute('data-type') !== 'bool') return;
    row.addEventListener('click', function (event) {
      if (event.target.closest('input, textarea, button, a, label, select, .note-wrap')) return;
      var box = row.querySelector('input[type="checkbox"]');
      if (!box || box.disabled) return;
      box.checked = !box.checked;
      handleToggle(box);
    });
  });

  qa('.value-input').forEach(function (input) {
    var id = input.getAttribute('data-value-id');
    var feature = byId[id];
    if (feature && feature.channelCount) {
      input.addEventListener('input', function () { handleCountInput(id, input); });
      input.addEventListener('change', function () { handleCountCommit(id, input); });
      return;
    }
    input.addEventListener('input', function () {
      values[id] = input.value;
      markDirty();
    });
  });

  qa('.note-input').forEach(function (input) {
    input.addEventListener('input', function () {
      notes[input.getAttribute('data-note-id')] = input.value;
      markDirty();
      autoGrow(input);
    });
    autoGrow(input);
  });

  qa('.channel-note-input').forEach(function (input) {
    input.addEventListener('input', function () {
      notes[input.getAttribute('data-channel-note-id')] = input.value;
      markDirty();
    });
  });

  groups.forEach(function (group, index) {
    setCollapsed(group, index > 0);
    if (group.toggle) group.toggle.addEventListener('click', function () {
      setCollapsed(group, !group.el.classList.contains('collapsed'));
    });
  });
  ['expand-all', 'collapse-all'].forEach(function (id) {
    var button = document.getElementById(id);
    if (button) button.addEventListener('click', function () {
      groups.forEach(function (group) {
        if (!group.el.hidden) setCollapsed(group, id === 'collapse-all');
      });
    });
  });

  if (searchInput) searchInput.addEventListener('input', applyFilters);
  if (categorySelect) categorySelect.addEventListener('change', applyFilters);
  if (onlySelected) onlySelected.addEventListener('change', applyFilters);

  var exportButton = document.getElementById('btn-export');
  if (exportButton) exportButton.addEventListener('click', exportAnswer);
  var printButton = document.getElementById('btn-print');
  if (printButton) printButton.addEventListener('click', function () { window.print(); });

  var fallbackCopy = document.getElementById('fallback-copy');
  if (fallbackCopy) fallbackCopy.addEventListener('click', copyFallback);
  var fallbackClose = document.getElementById('fallback-close');
  if (fallbackClose) fallbackClose.addEventListener('click', hideFallback);
  var fallback = document.getElementById('fallback');
  if (fallback) {
    fallback.addEventListener('click', function (event) {
      if (event.target === fallback) hideFallback();
    });
  }
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') hideFallback();
  });

  window.addEventListener('beforeunload', function (event) {
    if (!dirty) return undefined;
    event.preventDefault();
    event.returnValue = '填写结果尚未导出，关闭后本次修改会丢失，确定离开吗？';
    return event.returnValue;
  });

  refresh();
}

/* ---------------- 主入口 ---------------- */

/**
 * 生成离线填写包 HTML。
 * @param {object} ctx 同 docs/spec.md 5.2：{ settings, generatedAt, version, product, categories, features, selections }
 * @returns {string} 完整 HTML 文档（UTF-8、无 BOM、无外部资源）
 */
export function buildOfflinePack(ctx) {
  const context = asObject(ctx);
  const settings = asObject(context.settings);
  const product = asObject(context.product);
  const version = asObject(context.version);
  const selections = asObject(context.selections);
  const categories = sortedCategories(context.categories);
  const features = asArray(context.features)
    .filter((feature) => feature && typeof feature === 'object' && text(feature.id))
    .map(normalizeFeature);

  // 依赖 / 互斥 / 前置只认 bool 功能；引用不存在或非 bool 的 id 展示时忽略
  const boolIdSet = new Set(features.filter((feature) => feature.type === 'bool').map((feature) => feature.id));
  for (const feature of features) {
    feature.dependencies = feature.dependencies.filter((id) => boolIdSet.has(id));
    feature.conflicts = feature.conflicts.filter((id) => boolIdSet.has(id));
    feature.requires = feature.requires.filter((id) => boolIdSet.has(id));
  }

  // 通道化：repeatOf 指向通道计数项的字段不单独成行，挂在计数项下展开
  const featureById = new Map(features.map((feature) => [feature.id, feature]));
  const countIdSet = new Set(features.filter(isChannelCount).map((feature) => feature.id));
  const channelFieldsByCount = new Map();
  const channelFieldIds = new Set();
  for (const feature of features) {
    if (feature.type === 'bool' || !feature.repeatOf || isChannelCount(feature)) continue;
    if (!countIdSet.has(feature.repeatOf)) {
      feature.repeatOf = '';
      continue;
    }
    channelFieldIds.add(feature.id);
    if (!channelFieldsByCount.has(feature.repeatOf)) channelFieldsByCount.set(feature.repeatOf, []);
    channelFieldsByCount.get(feature.repeatOf).push(feature);
  }
  const visibleFeatures = features.filter((feature) => !channelFieldIds.has(feature.id));

  const boolFeatures = features.filter((feature) => feature.type === 'bool');
  const paramFeatures = features.filter((feature) => feature.type !== 'bool');
  const enabledIds = new Set(
    boolFeatures.filter((feature) => isEnabled(selections[feature.id])).map((feature) => feature.id),
  );
  const countValues = new Map();
  for (const feature of features.filter(isChannelCount)) {
    countValues.set(feature.id, countValueOf(feature, selections[feature.id]));
  }
  const channelValues = new Map();
  for (const [countId, fields] of channelFieldsByCount) {
    const count = countValues.get(countId) || 0;
    for (const field of fields) {
      channelValues.set(field.id, channelValuesOf(field, selections[field.id], count));
    }
  }

  const nameById = new Map(features.map((feature) => [feature.id, feature.name || feature.id]));
  const knownCategories = new Set(categories.map((category) => text(category.id)));
  const groups = categories
    .map((category) => ({
      id: text(category.id),
      name: text(category.name) || '未分类',
      description: oneLine(category.description),
      items: visibleFeatures.filter((feature) => feature.categoryId === text(category.id)),
    }))
    .filter((group) => group.items.length > 0);
  const uncategorized = visibleFeatures.filter((feature) => !knownCategories.has(feature.categoryId));
  if (uncategorized.length) {
    groups.push({ id: '', name: '未分类', description: '功能库中未指定分类的功能项', items: uncategorized });
  }

  const productName = text(product.name) || '未命名产品';
  const productCode = text(product.code);
  const customer = text(product.customer);
  const orgName = text(settings.orgName) || 'FeatTree';
  const versionLabel = `${text(version.version) || '工作副本'}${version.id ? `（${text(version.id)}）` : ''}`;
  const generatedAt = isoOf(context.generatedAt);

  const boolDefaults = boolFeatures
    .filter((feature) => enabledIds.has(feature.id))
    .map((feature) => ({ id: feature.id, note: noteOf(selections[feature.id]) }));
  const paramDefaults = paramFeatures
    .filter((feature) => !channelFieldIds.has(feature.id))
    .map((feature) => ({
      id: feature.id,
      value: isChannelCount(feature) ? countValues.get(feature.id) : paramValueOf(feature, selections[feature.id]),
      note: noteOf(selections[feature.id]),
    }));
  const channelDefaults = features
    .filter((feature) => channelFieldIds.has(feature.id))
    .map((feature) => ({
      id: feature.id,
      values: channelValues.get(feature.id) || [],
      note: noteOf(selections[feature.id]),
    }));
  const selectedBoolCount = boolDefaults.length;
  const subItemActive = paramFeatures.filter((feature) => isEffective(feature, enabledIds, countValues, featureById)).length;
  const subItemInactive = paramFeatures.length - subItemActive;

  const pack = {
    format: 'feature-config-pack/v1',
    generatedAt,
    orgName,
    product: {
      id: text(product.id),
      name: productName,
      code: productCode,
      customer,
    },
    version: {
      id: version.id ? text(version.id) : '',
      version: text(version.version) || '工作副本',
      note: text(version.note),
    },
    categories: groups.map((group) => ({ id: group.id, name: group.name, description: group.description })),
    features,
    defaults: { bools: boolDefaults, params: paramDefaults, channels: channelDefaults },
    stats: {
      boolTotal: boolFeatures.length,
      boolSelected: selectedBoolCount,
      subItemTotal: paramFeatures.length,
      subItemActive,
      subItemInactive,
    },
  };

  const categoryOptions = groups
    .map((group) => {
      const value = group.id || '__none__';
      return `<option value="${escapeHtml(value)}">${escapeHtml(group.name)}（${group.items.length}）</option>`;
    })
    .join('');

  const hero = `<header class="hero">
<div class="brandline">
<span class="org">${escapeHtml(orgName)}</span>
<span class="tag">离线填写包 · 无需联网</span>
</div>
<h1>${escapeHtml(productName)}</h1>
<div class="hero-meta">
<span class="kv"><span class="k">客户</span><span class="v">${escapeHtml(customer) || '—'}</span></span>
<span class="kv"><span class="k">产品编号</span><span class="v">${escapeHtml(productCode) || '—'}</span></span>
<span class="kv"><span class="k">功能库版本</span><span class="v">${escapeHtml(versionLabel)}</span></span>
<span class="kv"><span class="k">生成时间</span><span class="v">${escapeHtml(fmtTime(generatedAt))}</span></span>
</div>
<p class="hint"><b>填写说明：</b>按产品需求勾选布尔功能，整数 / 文本参数按需填写；通道化配置可先调整通道数，再逐通道填写。勾选会自动补齐依赖，互斥功能无法同时启用。前置条件未满足时该项暂不可用，但参数值会保留并随导出回传。<span class="hint-strong">填写完成后请点击“导出填写结果”，并把导出的 JSON 文件回传研发。</span></p>
</header>`;

  const toolbar = `<div class="toolbar no-print" role="search">
<label class="search" for="search"><input id="search" type="search" placeholder="搜索名称 / 功能ID / 宏 / 说明" autocomplete="off" aria-label="搜索功能"></label>
<label class="field" for="category-filter"><span>分类</span><select id="category-filter" aria-label="按分类筛选"><option value="*">全部分类（${visibleFeatures.length}）</option>${categoryOptions}</select></label>
<label class="switch" for="only-selected" title="仅显示已勾选的功能与已生效的子项"><input type="checkbox" id="only-selected"><span class="switch-track" aria-hidden="true"></span><span>只看已选</span></label>
<button class="btn" type="button" id="expand-all">全部展开</button>
<button class="btn" type="button" id="collapse-all">全部收起</button>
<div class="stats" aria-live="polite">
<span>功能 <b id="stat-bool-selected">${selectedBoolCount}</b> / <b id="stat-bool-total">${boolFeatures.length}</b></span>
<span class="stat-divider" aria-hidden="true">·</span>
<span>子项 <b id="stat-sub-items-active">${subItemActive}</b> / <b id="stat-sub-items-total">${paramFeatures.length}</b>（未生效 <b id="stat-sub-items-inactive">${subItemInactive}</b>）</span>
<span class="stat-sub" id="stat-visible">全部 ${visibleFeatures.length} 项</span>
</div>
</div>`;

  const groupsHtml = groups.length
    ? `<main class="groups">
${groups.map((group) => renderGroup(group, selections, nameById, enabledIds, channelFieldsByCount, countValues, channelValues, featureById)).join('\n')}
<p class="empty-state" id="empty-filter" hidden>没有符合筛选条件的功能项，请调整搜索或分类。</p>
</main>`
    : `<main class="groups">
<p class="empty-state">当前功能库没有可填写的功能项，请联系研发确认功能库版本。</p>
</main>`;

  const actionbar = `<footer class="actionbar no-print">
<div class="actionbar-inner">
<div class="action-info">
<span class="count">已选 <b id="foot-bool-selected">${selectedBoolCount}</b> 项功能 · 子项 <b id="foot-sub-items-active">${subItemActive}</b> / <b id="foot-sub-items-total">${paramFeatures.length}</b>（未生效 <b id="foot-sub-items-inactive">${subItemInactive}</b>）<span class="save-state" id="save-state">尚未导出</span></span>
<span class="tip">导出后请把 JSON 文件回传研发；本页可离线使用，关闭前请先导出。</span>
</div>
<div class="action-buttons">
<button type="button" class="btn" id="btn-print">打印</button>
<button type="button" class="btn primary" id="btn-export">导出填写结果</button>
</div>
</div>
</footer>`;

  const fallback = `<div class="fallback" id="fallback" hidden>
<div class="fallback-card" role="dialog" aria-modal="true" aria-labelledby="fallback-title">
<h2 id="fallback-title">导出失败，请手动复制</h2>
<p>当前浏览器阻止了自动下载。请复制下面的 JSON 内容，另存为 <code>.json</code> 文件后回传研发。</p>
<textarea id="fallback-text" readonly spellcheck="false" aria-label="填写结果 JSON"></textarea>
<div class="fallback-actions">
<span class="fallback-hint">建议文件名：<code id="fallback-name"></code></span>
<button type="button" class="btn" id="fallback-copy">复制内容</button>
<button type="button" class="btn primary" id="fallback-close">关闭</button>
</div>
</div>
</div>`;

  const script = `window.__PACK__ = ${serializeForScript(pack)};
(${offlinePackClient.toString()})();`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`功能配置填写 · ${productName}`)}</title>
<style>
${PAGE_CSS}</style>
</head>
<body>
<div class="wrap">
${hero}
${toolbar}
<noscript><div class="noscript">本填写包需要浏览器启用 JavaScript 才能勾选与导出，请在浏览器设置中开启后重新打开。</div></noscript>
${groupsHtml}
</div>
${actionbar}
<div class="toasts" id="toasts" aria-live="polite" aria-atomic="false"></div>
${fallback}
<script>
${script}
</script>
</body>
</html>
`;
}

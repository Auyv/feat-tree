# FeatTree

**A local-first feature tree configuration manager for embedded products.**

FeatTree helps embedded teams maintain a recursive product feature tree, create customer-specific configuration sheets, and export consistent configuration artifacts such as JSON, C headers, Excel files, printable HTML and diff reports — all without installing npm dependencies.

[中文文档](#中文文档) · [Quick Start](#quick-start) · [License](#license)

![Dashboard](docs/screenshots/dashboard.png)

## Features

- **Recursive feature tree** — create arbitrarily nested features such as `F001`, `F001-001` and `F002-002-001`.
- **Boolean and count-driven branches** — a boolean feature is an explicit `0/1` switch and can expand one child group when enabled; an integer count item can generate N repeated child groups.
- **Versioned feature library** — publish immutable library snapshots and keep historical product configurations reproducible.
- **Product configuration sheets** — draft, submit, confirm and archive customer/product configurations.
- **Three collaboration modes** — LAN web UI, Excel round-trip and single-file offline HTML forms.
- **Embedded-friendly exports** — JSON, C header macros, printable HTML, CSV, Excel and HTML/Markdown diff reports.
- **Audit and selective restore** — track operational changes and restore individual mistakes.
- **Zero runtime dependencies** — Node.js 20+ only; no database server, package install or frontend build step.

## Quick Start

Requirements: **Node.js 20 or newer**.

```bash
node server.js
```

Or on Windows, double-click `start.bat`. Then open:

```text
http://localhost:60001
```

Useful options:

```bash
node server.js --port 9000     # use another port
node server.js --data D:\cfg   # use a custom data directory
```

The service listens on the LAN by default so product managers can fill in configuration sheets from another machine on the same trusted network.

## Customization

The organization name is server-side data, not project branding. Fresh installations default to `azToolXxxx`; change it in **Settings → Basic information** or through `POST /api/settings`. The name is shown in the sidebar and included in generated Excel, HTML and C-header artifacts.

## Feature Tree Model

Feature IDs are hierarchical and generated automatically:

```text
F001  基本信息
├─ F001-001  项目名
├─ F001-002  CPU1 型号
F003  CAN 功能
└─ F003-001  CAN 通道数
   ├─ F003-001-001  通道类型
   ├─ F003-001-002  采样点
   └─ F003-001-003  波特率
```

A boolean feature or an integer feature marked as a count item can have children:

- boolean `0` means disabled and boolean `1` means enabled; an enabled boolean expands exactly one child configuration group;
- count `0` means the branch is disabled;
- count `N >= 1` means N independent child configuration instances are generated;
- child instances can themselves contain further boolean or count branches, forming a recursive tree.

Child definitions normally store only local macro suffixes. FeatTree concatenates them with their parent prefixes automatically:

```text
CFG_CAN + CHANNELS → CFG_CAN_CHANNELS
CFG_CAN_CHANNELS + BAUDRATE → CFG_CAN_CHANNELS_BAUDRATE
```

Exported C macros are expanded by instance path. Numeric indexes contributed by boolean parents are structural only and are not appended to macro names. For example:

```c
#define CFG_BT 1
#define CFG_BT_CHANNELS 2
#define CFG_BT_CHANNELS_BAUDRATE_1 115200
#define CFG_BT_CHANNELS_BAUDRATE_2 115200
```

Legacy child definitions that already contain a complete `CFG_*` macro remain absolute for backward compatibility; newly entered local suffixes use automatic concatenation.

## License

MIT — see [LICENSE](LICENSE).

---

## 中文文档

FeatTree 是面向嵌入式产品线的本地化功能树配置管理工具。研发维护全量功能库并发布版本；产品经理通过局域网网页、Excel 或离线 HTML 填写产品配置单；研发确认后一键导出裁剪产物。

### 界面预览

| 功能库 | 配置单 |
| --- | --- |
| ![功能库](docs/screenshots/features.png) | ![配置单](docs/screenshots/product.png) |

### 核心能力

- **递归功能树**：功能编号自动按层级生成，例如 `F001`、`F001-001`、`F002-002-001`。
- **布尔 / 数量型父功能**：布尔项固定为 `0/1`，启用时展开 1 组子配置；整数数量项填 `N` 时生成 N 组子配置，填 `0` 关闭分支。
- **多级实例展开**：每组 CAN、APN、诊断报文等子配置都可以继续包含自己的数量型子项。
- **功能库版本**：发布后形成只读快照；配置单绑定基准版本，历史配置可复现。
- **配置单流转**：草稿 → 已提交 → 已确认 → 已归档，可退回草稿。
- **差异分析**：支持功能库版本对比，以及配置单与基线之间的差异报告。
- **操作审计**：记录功能库、版本、配置单和导入操作，可按单条记录还原。
- **本地优先**：数据保存在本地 JSON 文件中，原子写入、自动备份、损坏后自动恢复。

### 三种协同填写方式

1. **局域网网页**：研发启动服务后，把控制台输出的局域网地址发给产品经理。
2. **Excel 模板**：导出树形配置表，离线填写后回导；通过「实例路径」表达递归实例。
3. **离线 HTML 填写包**：生成单文件 HTML，双击即可填写并导出 JSON 回传。

研发维护功能库、发布版本、导入和删除操作可受工程师口令保护；产品经理填写配置单不需要口令。

### C 宏自动拼接

根功能填写完整宏前缀，子功能通常只填写局部后缀，FeatTree 会逐级拼接完整宏：

```text
CFG_CAN + CHANNELS → CFG_CAN_CHANNELS
CFG_CAN_CHANNELS + BAUDRATE → CFG_CAN_CHANNELS_BAUDRATE
```

实例导出时只追加数量型祖先的编号；布尔父项固定实例 `1` 用于实例路径，但不会追加到宏名。例如：

```c
#define CFG_BT 1
#define CFG_BT_CHANNELS 2
#define CFG_BT_CHANNELS_BAUDRATE_1 115200
#define CFG_BT_CHANNELS_BAUDRATE_2 115200
```

旧数据中已经写成完整 `CFG_*` 形式的子宏保持兼容，不会被隐式改名；新填写的后缀会启用自动拼接。

### 组织名称定制

组织名称是服务端运行数据，不是 FeatTree 的项目品牌。全新安装默认显示 `azToolXxxx`，可在 **系统设置 → 基本信息 → 公司 / 团队名称** 中修改，也可通过 `POST /api/settings` 更新。该名称会显示在侧边栏，并写入 Excel、HTML 和 C 头文件等导出产物。

### 导出产物

| 产物 | 用途 |
| --- | --- |
| JSON 配置 | 供构建脚本、上位机或其他工具消费 |
| C 头文件 | 生成按实例路径展开的 `CFG_*` 宏 |
| 裁剪配置表 | 可打印 HTML，适合评审、签字和归档 |
| Excel 配置表 | 便于线下评审和回填 |
| CSV 清单 | 供表格软件或脚本二次处理 |
| 差异报告 | 输出 HTML / Markdown，用于版本评审和变更追溯 |

### 数据与安全边界

- 默认数据文件为 `data/db.json`，该目录已在 `.gitignore` 中排除。
- 写入采用「临时文件 + fsync + 原子重命名」，并自动保留滚动备份。
- 本工具面向**可信局域网和小团队**：没有账号体系、权限模型或 HTTPS，请勿直接暴露到公网。
- 工程师口令只用于防止局域网误操作，不等同于完整身份认证系统。

### 测试

```bash
npm test              # 单元测试：xlsx / 导出 / 离线包 / 递归树
npm run test:e2e      # API 全链路、审计、权限、还原和持久化
npm run test:ui       # 真实浏览器冒烟测试（需要本机 Chrome 或 Edge）
```

### 目录结构

```text
feat-tree/
├─ server.js                 HTTP 服务、REST API 与路由编排
├─ start.bat                 Windows 一键启动
├─ lib/
│  ├─ store.js               JSON 存储、原子写入、备份与恢复
│  ├─ services.js            配置单、导入、差异等业务服务
│  ├─ tree-model.js          旧数据迁移与递归树建模
│  ├─ tree-xlsx.js           树形 Excel 模板生成与解析
│  ├─ tree-offline.js        递归离线填写包
│  ├─ exports.js             JSON / C / HTML / CSV / 差异导出
│  └─ audit.js               操作审计与选择性还原
├─ public/                   原生前端（ESM，无需构建）
│  └─ js/tree.js             浏览器、服务端和离线包共用的实例模型
├─ test/                     单元、端到端和浏览器冒烟测试
└─ docs/                     设计说明与界面截图
```

### 技术原则

- Node.js 20+，零 npm 运行时依赖；
- 原生 JavaScript ESM，无前端构建链；
- 单机 JSON 存储，适合几十份配置单、几十人以内的小团队；
- 浏览器、服务端和离线包复用同一套递归实例展开逻辑，避免三套行为不一致。

### License

MIT License © 2026 Auyv。详见 [LICENSE](LICENSE)。

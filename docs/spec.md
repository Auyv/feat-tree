# FeatTree 数据模型与架构约定

本文档描述 FeatTree 当前的核心数据模型、递归实例语义和模块边界，供二次开发、代码审查和兼容性维护使用。

实现环境：Node.js 20+，全部模块使用原生 ESM；浏览器端不经过构建。

## 1. 核心概念

- **功能树（feature tree）**：研发维护的递归功能定义集合。当前工作副本保存在 `db.features`。
- **数量型父功能**：`type === 'int'` 且 `channelCount === true` 的功能。它的值决定下一级子功能实例数量。
- **功能库版本（library version）**：某一时刻功能树的不可变快照。配置单必须绑定一个版本，保证历史可复现。
- **配置单（product configuration）**：面向产品/客户的一份实例化配置结果。
- **实例键（instance key）**：配置单中每个值项的稳定键，格式为 `definitionId` 或 `definitionId@path`。
- **裁剪导出**：根据配置单实例生成 JSON、C 头文件、HTML、CSV、Excel 和差异报告。

## 2. 存储结构

默认数据文件是 `data/db.json`。该目录属于用户运行数据，不进入 Git 仓库。

```jsonc
{
  "schemaVersion": 2,
  "settings": {
    "orgName": "azToolXxxx",
    "adminPin": "",        // 空字符串表示未启用工程师口令
    "note": ""
  },
  "categories": [
    {
      "id": "C-01",
      "name": "基本信息",
      "order": 10,
      "description": "项目与硬件基础信息"
    }
  ],
  "features": [
    {
      "id": "F001",
      "parentId": "",                 // 根功能没有 parentId
      "type": "int",                  // bool | int | string
      "channelCount": true,            // 只有 int + true 可作为父功能
      "channelLabel": "项",
      "channelMax": 32,
      "name": "基本信息",
      "code": "CFG_F001_COUNT",        // C 宏名，全局唯一
      "categoryId": "C-01",
      "summary": "一句话说明",
      "description": "详细说明",
      "priority": "P0",               // P0 | P1 | P2 | P3
      "status": "active",             // active | planned | deprecated
      "defaultIncluded": false,        // bool 默认选中
      "defaultValue": 1,
      "min": 0,
      "max": 32,
      "step": 1,
      "unit": "组",
      "maxLength": 64,                 // string 使用
      "placeholder": "示例输入",
      "dependencies": ["F002-001"],    // bool 自动补全依赖
      "conflicts": ["F002-002"],       // bool 互斥
      "requires": ["F001-003"],        // 前置 bool 功能
      "tags": ["内核"],
      "owner": "研发",
      "note": "内部备注",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "updatedAt": "2026-01-01T00:00:00.000Z"
    }
  ],
  "libraryVersions": [
    {
      "id": "LV-001",
      "version": "1.0",
      "note": "首个版本",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "createdBy": "研发",
      "featureCount": 42,
      "snapshot": {
        "categories": [],
        "features": []
      }
    }
  ],
  "products": [
    {
      "id": "P-20261216-001",
      "name": "智能网关 X1",
      "code": "GW-X1",
      "customer": "ACME",
      "note": "",
      "baseVersionId": "LV-001",
      "baseVersion": "1.0",
      "selections": {},
      "status": "draft",              // draft | submitted | confirmed | archived
      "revision": 1,
      "createdBy": "产品经理",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "updatedAt": "2026-01-01T00:00:00.000Z",
      "submittedAt": null,
      "history": []
    }
  ],
  "auditLog": []                       // 写盘时保存；API 公共状态不直接暴露内部结构
}
```

通用规则：

- 时间均使用 ISO 8601 字符串。
- `code` 必须匹配 `^[A-Z][A-Z0-9_]*$`，且在同一个功能库中全局唯一。
- 删除对象不重用其历史 ID，避免审计还原产生歧义。
- 数据写入采用临时文件、`fsync` 和原子重命名；保存前生成滚动备份。

## 3. 递归功能编号

功能 ID 必须满足：

```text
F\d{3}(?:-\d{3})*
```

示例：

```text
F001
F001-001
F002-002-001
```

约束：

- 根功能从 `F001` 开始递增；
- 子功能在父 ID 后追加三位编号；
- 同级编号只增不复用；
- 子功能的 `parentId` 必须与编号推导出的父级一致；
- 父级创建后不可修改；
- 有子功能的定义不能删除父功能。

## 4. 数量型父功能

只有满足以下条件的功能可以拥有子功能：

```js
feature.type === 'int' && feature.channelCount === true
```

其配置值含义：

- `0`：关闭该分支，不生成子实例；
- `N >= 1`：生成 N 组子实例；
- 上限由 `channelMax` 控制，服务端会限制实例总数，避免组合爆炸。

`channelLabel` 只是界面展示标签，不参与实例键计算。

## 5. 实例键与配置值

`materializeTree(features, selections)` 是递归实例模型的唯一权威实现，位于：

```text
public/js/tree.js
```

浏览器、服务端和离线 HTML 包都复用这份逻辑。

### 5.1 键格式

```js
instanceKey(definitionId, path)
```

- 根实例没有 `@` 后缀时直接使用定义 ID；
- 实例路径从 1 开始，用点分隔；
- 示例：`F003-001-001@1.2`。

实例路径表达的是从根到当前实例经过的数量型父项序号，而不是功能 ID 本身。

### 5.2 值形式

布尔项：

```json
{
  "enabled": true,
  "note": "客户要求启用"
}
```

整数和文本项：

```json
{
  "value": 500000,
  "note": ""
}
```

校验规则：

- `int` 必须是安全整数，并满足 `min` / `max`；数量型父功能最小为 `0`，最大为 `channelMax`；
- `string` 不能超过 `maxLength`；
- 减少父项数量时，超出范围的整棵子树不再存在；
- 实例总数超过内部安全上限时拒绝展开。

### 5.3 依赖、互斥与前置

布尔功能支持三类关系：

- `dependencies`：启用当前项时自动补齐依赖项；
- `conflicts`：两个项不能在同一实例作用域同时启用；
- `requires`：前置项未启用时，当前项不生效。

引用解析按当前实例作用域进行：深层实例优先引用同级实例，根级定义引用根实例。实现入口是 `referenceInstanceKey` 与 `analyzeTreeSelection`。

## 6. 版本与配置单

- 发布版本时，将当前 `categories` 和 `features` 深拷贝到 `snapshot`。
- 已发布快照不可修改。
- 配置单创建或升级基准版本时，通过 `materializeTree` 补齐默认值并裁剪不存在的实例。
- 配置单 `revision` 是乐观锁；客户端保存时必须携带当前 revision，冲突时拒绝覆盖。
- 状态流转：`draft → submitted → confirmed → archived`；需要修改时可退回 `draft`。
- 产品经理提交配置单不需要工程师口令；确认、归档、退回和删除属于研发操作。

## 7. Excel 与离线包

### 7.1 树形 Excel

树形 Excel 元数据格式：

```text
format = feature-config-xlsx/v1
treeFormat = instance-path/v1
```

配置表包含「实例路径」列：

- 根项为空；
- 第一级实例为 `@1`；
- 深层实例为 `@1.2.1`；
- 超出父项数量或无法解析的行在导入时忽略并提示。

### 7.2 离线 HTML

离线填写包是单文件 HTML，内嵌功能树快照、当前配置和同一套实例展开逻辑。用户导出 JSON 后，服务端通过 `/api/import/json` 解析，再经统一校验与实例物化。

### 7.3 旧版兼容

`lib/legacy-xlsx.js` 与旧版扁平模型编辑器仅用于兼容 schema v1 数据和历史版本快照。新功能应优先实现递归树路径，不应继续扩展旧扁平模型。

## 8. 导出语义

JSON 导出保留定义 ID、实例路径、实例标签、值和备注。

C 头文件按实例路径展开宏：

```c
#define CFG_CAN_CHANNELS_1 2
#define CFG_CAN_CH_TYPE_1_2 "CAN FD"
#define CFG_DIAG_FRAME_ID_1_2_1 2016
```

规则：

- bool 项输出 `1` 或 `0`；
- int/string 项在生效时输出实际值；
- 前置不满足或实例不存在时按未生效处理；
- 宏冲突必须显式注释或拒绝，不能静默覆盖。

## 9. HTTP API 边界

主要接口：

| 接口 | 作用 |
| --- | --- |
| `GET /api/health` | 健康检查 |
| `GET /api/state` | 页面初始状态、公共设置和元信息 |
| `POST /api/admin/verify` | 校验工程师口令 |
| `POST /api/settings` | 更新组织信息和口令 |
| `POST /api/feature` | 新建或更新功能定义 |
| `POST /api/feature/delete` | 删除功能定义；树形模式会递归删除全部下级，树外依赖/前置引用会阻止删除 |
| `POST /api/category` | 新建或更新分类 |
| `POST /api/category/delete` | 删除分类 |
| `POST /api/category/reorder` | 调整分类顺序 |
| `POST /api/library/publish` | 发布功能库版本 |
| `GET /api/library/diff` | 对比两个功能库版本 |
| `GET /api/library/export` | 导出功能库 JSON/CSV |
| `POST /api/product` | 创建或保存配置单 |
| `POST /api/product/delete` | 删除配置单 |
| `POST /api/product/duplicate` | 复制配置单 |
| `POST /api/product/upgrade` | 升级配置单基准版本 |
| `GET /api/template/xlsx` | 下载 Excel 模板 |
| `GET /api/template/html` | 下载离线 HTML 填写包 |
| `POST /api/import/xlsx` | 解析 Excel 回传文件 |
| `POST /api/import/json` | 解析离线包 JSON |
| `POST /api/import/apply` | 应用导入预览 |
| `GET /api/audit` | 查询审计记录 |
| `GET /api/backup/list` | 查询数据备份 |

接口约定：

- 修改类接口使用 JSON POST；
- 工程师操作通过请求头或请求体携带临时口令凭据；
- 公共状态中的 `settings.adminPin` 永不下发；
- 浏览、导出和失败请求不生成审计变更；
- 口令变更只在审计中标记发生，不记录口令内容。

## 10. 模块边界

| 模块 | 职责 |
| --- | --- |
| `server.js` | HTTP 路由、请求解析、响应和静态资源 |
| `lib/store.js` | JSON 存储、原子写入、备份、恢复和审计日志落盘 |
| `lib/services.js` | 功能定义、配置单、版本升级、导入应用和差异业务 |
| `lib/tree-model.js` | schema v1 到 v2 的递归树迁移 |
| `public/js/tree.js` | 递归实例物化、依赖闭包、互斥与前置分析 |
| `lib/tree-xlsx.js` | 树形 Excel 模板生成与解析 |
| `lib/tree-offline.js` | 树形离线 HTML 填写包 |
| `lib/exports.js` | JSON、C、HTML、CSV、Excel 和差异报告导出 |
| `lib/audit.js` | 审计差异、检索、还原预览和冲突检查 |
| `public/js/views-*.js` | 页面视图；不直接实现核心实例算法 |

修改递归实例行为时，必须先修改 `public/js/tree.js` 的单元的测试，再同步检查服务端、在线编辑器和离线包。

## 11. 兼容性

- `schemaVersion: 1` 的扁平分类/通道模型在首次启动时自动迁移为 `schemaVersion: 2`。
- 迁移前自动备份原数据库。
- 旧版本快照保持原样，不会重写历史。
- 如果当前工作副本与最后一个旧快照一致，迁移后会额外生成一个树形版本快照。
- 旧数据中的通道计数项会迁移为递归数量型父功能。

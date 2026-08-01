# node-device-inspection

设备巡检 API：把分散在聊天记录里的巡检安排，沉淀成一个**可查询、可追踪**的纯后端服务。

围绕 **设备台账、巡检清单、计划轮次、执行结果、异常复核** 五类数据展开，不涉及工单 / 库存 / OA / 权限后台，也不含任何前端页面。

- 运行时：Node.js（>= 20），Web 框架 Express 4
- 存储：SQLite，使用 Node.js 内置模块 `node:sqlite`，**无任何外部数据库依赖**
- 监听端口：**18102**

---

## 目录职责

```
node-device-inspection/
├── src/
│   ├── config.js              全局配置：端口、数据文件路径、状态机流转表、结果/风险枚举
│   ├── server.js              启动入口：连接 SQLite → 建表 → 启动 HTTP 服务
│   ├── app.js                 组装 Express 应用：挂载路由与中间件
│   ├── errors.js              领域错误 AppError 及 badRequest/notFound/conflict 工厂
│   ├── validators.js          基础输入校验工具（非空、正整数、枚举、数组、时间、时间先后）
│   ├── stateMachine.js        状态机：轮次与整改的受控流转规则，禁止跳跃
│   ├── db/
│   │   └── index.js           SQLite 连接与建表（schema、索引、JSON 字段、轻量迁移）
│   ├── repos/                 数据访问层（仅负责 SQL 读写）
│   │   ├── deviceRepo.js
│   │   ├── checklistRepo.js
│   │   ├── roundRepo.js
│   │   ├── resultRepo.js
│   │   ├── reviewRepo.js
│   │   ├── rectificationRepo.js  异常整改记录读写
│   │   └── alertRepo.js          超期预警提醒读写（幂等 upsert / 按来源删除）
│   ├── services/              业务逻辑层（校验 + 状态机 + 事务 + 编排）
│   │   ├── deviceService.js
│   │   ├── checklistService.js
│   │   ├── roundService.js
│   │   ├── reviewService.js
│   │   ├── rectificationService.js  整改闭环业务逻辑
│   │   ├── alertService.js          到期判定、提醒沉淀/消除、启动回填、状态流转
│   │   └── statsService.js
│   ├── routes/                路由层（解析请求、调用 service、返回 JSON）
│   │   ├── deviceRoutes.js
│   │   ├── checklistRoutes.js
│   │   ├── roundRoutes.js
│   │   ├── reviewRoutes.js
│   │   ├── rectificationRoutes.js
│   │   └── alertRoutes.js
│   └── middleware/
│       ├── handle.js          统一响应包装器（把 service 返回值包成 {ok,data}）
│       └── errorHandler.js    统一错误处理中间件 + 404 处理
├── test/
│   └── api.test.js            接口测试（node:test，覆盖主流程与关键校验分支）
├── data/                      SQLite 数据文件目录（首次启动自动生成，已 gitignore）
├── package.json
└── README.md
```

**分层原则**：`routes` 只做请求/响应，`services` 承载校验、状态机与事务，`repos` 只做数据访问，`middleware` 统一处理响应与错误。

---

## 启动入口

启动入口为 [`src/server.js`](src/server.js)。

```bash
# 安装依赖（仅 express）
npm install

# 启动服务（监听 18102）
npm start
# 等价于 node src/server.js

# 运行测试（内置 node:test，无需额外依赖）
npm test
```

启动成功后日志：

```
设备巡检 API 已启动，监听端口 18102，数据文件：.../data/inspection.db；提醒回填：轮次 N / 整改 M
```

健康检查：`GET http://localhost:18102/health`

---

## SQLite 数据文件生成逻辑

- 使用 Node.js 内置 `node:sqlite` 的 `DatabaseSync`，**不依赖任何外部数据库**。
- 默认数据文件路径为项目根目录下的 `data/inspection.db`（见 [`src/config.js`](src/config.js)）。
- 启动时 [`src/db/index.js`](src/db/index.js) 的 `connect()`：
  1. 若 `data/` 目录不存在，自动 `mkdir -p` 创建；
  2. `DatabaseSync` 打开不存在的 `.db` 文件时会**自动创建**该文件；
  3. 随后执行 `initSchema()`，用 `CREATE TABLE IF NOT EXISTS` **幂等建表**并建立索引；
  4. 开启 `WAL` 模式与外键约束。
- 可通过环境变量覆盖：
  - `DB_FILE=/absolute/path.db npm start` 指定数据文件；
  - `DB_FILE=':memory:'` 使用内存库（测试即采用此方式，不落盘）；
  - `PORT=xxxx` 覆盖端口（默认 18102）。

### 数据模型（五类核心数据 + 整改跟踪）

| 表 | 说明 | 关键字段 |
|----|------|---------|
| `devices` | 设备台账 | code(唯一)、name、area、device_type、risk_level、enabled、maintain_note |
| `checklists` | 巡检清单 | name、device_type、`check_items`(**JSON 数组**)、default_cycle、version |
| `rounds` | 计划轮次 | checklist_id、device_id、planned_start、planned_due、status、owner |
| `results` | 执行结果 | round_id、item_name、result(normal/attention/fault/skipped)、remark |
| `reviews` | 异常复核记录 | result_id、reviewer、conclusion、handle_note、**need_rectification**、reviewed_at |
| `rectifications` | 异常整改记录 | result_id、round_id、device_id、owner、requirement、planned_done_at、status、done_note、done_at |
| `alerts` | 超期预警提醒 | source_type(round/rectification)、source_id、device_id、area、owner、due_at、message、status |

> 检查项 `check_items` 以 **JSON 数组** 存入数据库（`JSON.stringify` 入库、`JSON.parse` 出库），**不使用逗号拼接字符串**。

> `reviews.need_rectification` 为本次扩展新增列；[`src/db/index.js`](src/db/index.js) 的 `migrate()` 会在启动时对旧数据库自动 `ALTER TABLE` 补齐，保证平滑升级。

### 轮次状态机（受控流转）

```
scheduled ──▶ in_progress ──▶ submitted ──▶ closed
```

- 只允许相邻流转，**禁止跳跃**（例如 `scheduled` 不能直接到 `closed`）。
- **关闭轮次前置校验**（任一不满足返回 409）：
  1. 所有 `fault` 结果都必须完成异常复核；
  2. 不存在未完成（`pending`/`processing`）的 `fault` 整改。

### 整改状态机（异常闭环）

```
pending ──▶ processing ──▶ completed
   └──────────┴──────────▶ cancelled
```

- `pending` 可流转到 `processing` / `completed` / `cancelled`；`processing` 可流转到 `completed` / `cancelled`。
- `completed` 与 `cancelled` 为终态，不可再流转。
- 流转到 `completed` 必须提供 `done_note`，并自动记录 `done_at`（可显式传入）。

### 整改创建前置条件

- 目标结果存在且为 `fault` 或 `attention`；
- 该结果已有**需要整改**的复核结论（复核时 `need_rectification = true`）；
- 结果所在轮次未 `closed`；
- 同一结果不能重复创建有效整改（`cancelled` 之外视为有效）。

### 超期预警与催办提醒（自动沉淀）

系统根据**轮次 `planned_due`** 与**整改 `planned_done_at`** 自动沉淀提醒项，无需手工创建：

- **到期判定（动态）**：来源单据仍未办结（轮次非 `closed` / 整改状态为 `pending`/`processing`）且 `due_at` 已过当前时间，即判为超期。
- **自动沉淀 / 消除**：生成/更新轮次或整改时联动同步——超期则 `upsert` 一条提醒；来源单据办结（轮次关闭、整改 `completed`/`cancelled`）后自动删除对应提醒，避免状态腐化。
- **幂等**：`alerts` 表以 `(source_type, source_id)` 唯一，同一来源单据只保留一条提醒。
- **启动回填**：服务启动时 [`alertService.backfill()`](src/services/alertService.js) 扫描存量轮次与整改重建提醒，保证平滑接入历史数据。
- **提醒状态机**：`unread → read → handled`（`unread` 可直接 `handled`，`handled` 为终态）。
- **联动展示**：
  - 轮次列表（`/api/rounds/open`、`/api/devices/:id/rounds`）与整改列表（`/api/rounds/:id/rectifications`、`/api/rectifications`）的每条记录附加 `overdue` 布尔标识；
  - 统计接口 `/api/stats/pending` 新增 `pending_alert_count`（区域未处理提醒数量）。

### 关键输入校验

- 设备编码 `code` 不能为空；
- 轮次 `planned_due` 不能早于 `planned_start`；
- 提交结果时，结果数量必须与清单检查项数量一致，且 `item_name` 必须属于清单、不可重复；
- `result` 取值只能是 `normal` / `attention` / `fault` / `skipped`；
- 整改 `status` 取值只能是 `pending` / `processing` / `completed` / `cancelled`；
- 提醒 `status` 取值只能是 `unread` / `read` / `handled`；
- 关闭轮次前所有 `fault` 结果必须已复核，且无未完成的 `fault` 整改。

---

## 接口一览

统一响应格式：成功 `{ "ok": true, "data": ... }`，失败 `{ "ok": false, "error": { "message", "details" } }`。

| # | 功能 | 方法 | 路径 |
|---|------|------|------|
| 1 | 创建设备 | POST | `/api/devices` |
| 2 | 停用设备 | POST | `/api/devices/:id/disable` |
| 3 | 查询某设备最近 N 次巡检轮次（默认 10） | GET | `/api/devices/:id/rounds?limit=10` |
| 4 | 创建巡检清单 | POST | `/api/checklists` |
| 5 | 复制清单版本（版本号自增） | POST | `/api/checklists/:id/copy` |
| 6 | 为设备生成计划轮次 | POST | `/api/rounds` |
| 7 | 开始巡检 | POST | `/api/rounds/:id/start` |
| 8 | 提交执行结果 | POST | `/api/rounds/:id/results` |
| 9 | 关闭轮次 | POST | `/api/rounds/:id/close` |
| 10 | 按区域查询未关闭轮次 | GET | `/api/rounds/open?area=A区` |
| 11 | 提交异常复核（可含 `need_rectification`） | POST | `/api/reviews` |
| 12 | 按风险等级筛选异常结果 | GET | `/api/results/faults?risk_level=high` |
| 13 | 统计某区域待处理异常 + 整改概览 + 待办提醒数 | GET | `/api/stats/pending?area=A区` |
| 14 | 创建整改记录 | POST | `/api/rectifications` |
| 15 | 更新整改状态 | PATCH | `/api/rectifications/:id/status` |
| 16 | 按区域/负责人/状态筛选整改 | GET | `/api/rectifications?area=&owner=&status=` |
| 17 | 查询某轮次整改列表 | GET | `/api/rounds/:id/rectifications` |
| 18 | 按区域/设备/负责人/状态查询提醒 | GET | `/api/alerts?area=&device_id=&owner=&status=` |
| 19 | 标记提醒为已读 | POST | `/api/alerts/:id/read` |
| 20 | 标记提醒为已处理 | POST | `/api/alerts/:id/handle` |
| — | 健康检查 | GET | `/health` |

> 接口 13 返回体：`rectification: { pending_count, overdue_count, by_risk_level }`（区域待整改数量、超期数量、按风险等级分组），以及 `pending_alert_count`（区域未处理提醒数量）。
>
> 轮次列表（10、3）与整改列表（16、17）的每条记录附带 `overdue` 布尔标识。

---

## 示例请求

以下一组请求覆盖 **创建巡检清单 → 生成轮次 → 提交异常结果 → 复核异常 → 查询未关闭轮次** 的完整闭环。

```bash
BASE=http://localhost:18102

# 0) 先创建一台设备（生成轮次需要）
curl -s -X POST $BASE/api/devices -H 'Content-Type: application/json' -d '{
  "code": "DEV-A-001",
  "name": "空压机A",
  "area": "A区",
  "device_type": "compressor",
  "risk_level": "high"
}'
# -> data.id = 1

# 1) 创建巡检清单（检查项以 JSON 数组提交）
curl -s -X POST $BASE/api/checklists -H 'Content-Type: application/json' -d '{
  "name": "空压机日常巡检",
  "device_type": "compressor",
  "check_items": [
    { "item_name": "油位检查" },
    { "item_name": "压力检查" }
  ],
  "default_cycle": 7
}'
# -> data.id = 1, version = 1

# 2) 为设备生成计划轮次
curl -s -X POST $BASE/api/rounds -H 'Content-Type: application/json' -d '{
  "device_id": 1,
  "checklist_id": 1,
  "planned_start": "2026-08-01T08:00:00Z",
  "planned_due": "2026-08-02T08:00:00Z",
  "owner": "张三"
}'
# -> data.id = 1, status = "scheduled"

# 3) 开始巡检（scheduled -> in_progress）
curl -s -X POST $BASE/api/rounds/1/start

# 4) 提交执行结果（数量必须与清单一致；含一个 fault 异常）
curl -s -X POST $BASE/api/rounds/1/results -H 'Content-Type: application/json' -d '{
  "results": [
    { "item_name": "油位检查", "result": "normal" },
    { "item_name": "压力检查", "result": "fault", "remark": "压力过低" }
  ]
}'
# -> round.status = "submitted"，返回 results 列表（记下 fault 结果的 id）

# 5) 复核异常（对上一步 fault 结果的 id，假设为 2）
#    need_rectification=true 表示复核结论要求后续整改
curl -s -X POST $BASE/api/reviews -H 'Content-Type: application/json' -d '{
  "result_id": 2,
  "reviewer": "李四",
  "conclusion": "需整改",
  "handle_note": "更换泄压阀",
  "need_rectification": true
}'

# 6) 按区域查询未关闭轮次
curl -s "$BASE/api/rounds/open?area=A区"

# 7) （可选）复核完成后关闭轮次（submitted -> closed）
#    注意：若已为该异常创建整改，需整改办结后才能关闭
curl -s -X POST $BASE/api/rounds/1/close
```

### 异常整改闭环示例

承接上面的“需整改”复核（fault 结果 id = 2，所在轮次 id = 1）：

```bash
# a) 创建整改记录
curl -s -X POST $BASE/api/rectifications -H 'Content-Type: application/json' -d '{
  "result_id": 2,
  "owner": "维修工王五",
  "requirement": "更换压力阀并复测",
  "planned_done_at": "2026-08-05T18:00:00Z"
}'
# -> data.id = 1, status = "pending"

# b) 查询某轮次整改列表
curl -s "$BASE/api/rounds/1/rectifications"

# c) 更新整改状态：pending -> processing
curl -s -X PATCH $BASE/api/rectifications/1/status -H 'Content-Type: application/json' -d '{
  "status": "processing"
}'

# d) 完成整改（必须提供 done_note）
curl -s -X PATCH $BASE/api/rectifications/1/status -H 'Content-Type: application/json' -d '{
  "status": "completed",
  "done_note": "已更换压力阀，复测正常"
}'

# e) 按区域/负责人/状态筛选整改记录
curl -s "$BASE/api/rectifications?area=A区&status=completed"
curl -s "$BASE/api/rectifications?owner=维修工王五"

# f) 整改办结后关闭轮次
curl -s -X POST $BASE/api/rounds/1/close
```

### 超期预警与催办提醒示例

提醒由系统自动沉淀（当轮次 `planned_due` 或整改 `planned_done_at` 已过且未办结）：

```bash
# 按区域 / 设备 / 负责人 / 状态查询提醒
curl -s "$BASE/api/alerts?area=A区"
curl -s "$BASE/api/alerts?device_id=1"
curl -s "$BASE/api/alerts?owner=维修工王五&status=unread"

# 标记提醒为已读（unread -> read）
curl -s -X POST $BASE/api/alerts/1/read

# 标记提醒为已处理（read/unread -> handled，终态）
curl -s -X POST $BASE/api/alerts/1/handle

# 待办提醒数量随统计接口一并返回（pending_alert_count 字段）
curl -s "$BASE/api/stats/pending?area=A区"

# 轮次/整改列表返回体中，每条记录含 overdue 标识
curl -s "$BASE/api/rounds/open?area=A区"        # -> data[].overdue
curl -s "$BASE/api/rounds/1/rectifications"     # -> data[].overdue
```

### 其他查询示例

```bash
# 某设备最近 10 次巡检轮次
curl -s "$BASE/api/devices/1/rounds?limit=10"

# 按风险等级筛选异常结果
curl -s "$BASE/api/results/faults?risk_level=high"

# 统计某区域待处理异常数量（fault 且未复核）
curl -s "$BASE/api/stats/pending?area=A区"

# 复制清单版本（生成 version+1 的新版本）
curl -s -X POST $BASE/api/checklists/1/copy -H 'Content-Type: application/json' -d '{}'

# 停用设备
curl -s -X POST $BASE/api/devices/1/disable
```

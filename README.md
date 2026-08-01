# node-device-inspection

设备巡检后端 API（Node.js + SQLite）。围绕设备台账、巡检清单、计划轮次、执行结果、异常复核五类数据，提供可查询、可追踪的巡检管理服务。纯后端，无前端页面。

## 技术栈

- Node.js（>= 22.5，使用内置 `node:sqlite`，无需外部数据库、无需原生编译驱动）
- Express 4
- 测试：Node.js 内置 `node:test`（接口级测试，内存 SQLite）

## 启动

```bash
npm install
npm start          # 监听 http://localhost:18102
npm test           # 运行接口测试
```

## 目录职责

```
src/
  server.js                 启动入口：打开数据库、组装应用、监听 18102
  app.js                    Express 应用组装（JSON 解析、/api 路由、404、错误中间件）
  db/connection.js          SQLite 连接与建表逻辑（schema 初始化）
  repositories/             数据访问层（devices / checklists / rounds / results / reviews / rectifications / alerts）
  services/                 业务逻辑层
    roundStateMachine.js      轮次状态机（scheduled→in_progress→submitted→closed）
    deviceService.js          设备台账
    checklistService.js       巡检清单与版本复制
    roundService.js           轮次生成、开始、提交结果、复核、关闭
    rectificationService.js   异常整改跟踪（创建、状态流转、筛选）
    alertService.js           超期预警与催办提醒（到期判定、已读/已处理）
    statsService.js           异常筛选与区域统计
    index.js                  依赖组装（含存量数据提醒回填）
  routes/index.js           路由层：请求方法与路径定义
  validators/validate.js    基础输入校验
  middleware/errorHandler.js 统一错误处理（AppError → HTTP 状态码）
tests/api.test.js           接口测试（内存库 + 真实 HTTP）
data/inspection.db          SQLite 数据文件（运行时自动生成）
```

## SQLite 数据文件生成逻辑

服务启动时调用 `createDb()`：

1. 默认数据文件为 `data/inspection.db`（可用环境变量 `DB_FILE` 覆盖，测试使用 `:memory:`）；
2. 若 `data/` 目录不存在则自动创建；
3. 打开数据库后执行 `PRAGMA journal_mode=WAL`、`PRAGMA foreign_keys=ON`；
4. 以 `CREATE TABLE IF NOT EXISTS` 幂等初始化七张表：`devices`、`checklists`、`rounds`、`results`、`reviews`、`rectifications`、`alerts`，并建立常用索引；
5. 内置轻量迁移：旧版本数据文件若缺少 `reviews.need_rectification` 列，启动时自动 `ALTER TABLE` 补齐；
6. 服务组装时对存量轮次与整改记录执行提醒回填（`INSERT OR IGNORE`，幂等），保证旧数据也能产生提醒项。

检查项数组以 **JSON 字符串**存入 `checklists.items` 字段（`JSON.stringify` 写入、读出时 `JSON.parse`），不使用逗号拼接。

## 数据模型要点

| 表 | 关键字段 |
| --- | --- |
| devices | code（唯一）、name、area、type、risk_level(low/medium/high)、status(active/disabled)、remark |
| checklists | name、device_type、items(JSON 数组)、default_period_days、version，(name, version) 唯一 |
| rounds | checklist_id、device_id、planned_start、planned_end、status、owner，含 started_at/submitted_at/closed_at |
| results | round_id、item_index、item_name、result(normal/attention/fault/skipped)、note |
| reviews | round_id、result_id、reviewer、conclusion、need_rectification、note、reviewed_at |
| rectifications | result_id、round_id、device_id、assignee（整改负责人）、requirement（整改要求）、planned_finish_at、status、finish_note、finished_at |
| alerts | type(round/rectification)、ref_id、device_id、owner、due_at、status(unread/read/handled)，(type, ref_id) 唯一 |

轮次状态机：`scheduled → in_progress → submitted → closed`，仅允许相邻流转（如 scheduled 不能直接 closed）。

提醒状态机：`unread（未读）→ read（已读）→ handled（已处理）`；unread 可直接标记 handled，handled 为终态。

提醒沉淀与到期判定：

- 创建轮次时按 `planned_end` 自动沉淀 `type=round` 的提醒项（负责人为轮次 owner）；创建整改时按 `planned_finish_at` 自动沉淀 `type=rectification` 的催办提醒（负责人为整改 assignee）；
- 超期判定为动态计算：`due_at` 已过且来源单据未办结（轮次未 closed / 整改未 completed、未 cancelled）即为超期，来源单据办结后超期标识自动消除；
- 轮次列表（`GET /api/rounds`）与整改列表（`GET /api/rectifications`）逐条附带 `overdue` 预警标识；统计接口附带 `pending_alert_count`（区域内未处理的待办提醒数量）。

整改状态机：`pending（待处理）→ processing（处理中）→ completed（已完成）`；pending / processing 可流转到 `cancelled（已取消）`。完成整改时必须填写完成说明 `finish_note`，系统自动写入 `finished_at`。

创建整改的前提：巡检结果为 `fault` 或 `attention`，且该结果已有 `need_rectification=true` 的复核结论；同一结果最多存在一条有效整改记录（已取消的整改允许重新创建）；轮次关闭后不能再创建整改。

关闭轮次的前置校验（全部满足才允许 `submitted → closed`）：

1. 所有 `fault` 结果必须已有复核记录；
2. 复核结论要求整改（`need_rectification=true`）的 `fault` 结果必须已创建整改记录；
3. 不存在未完成（pending / processing）的 `fault` 整改。

## 接口列表

基础路径 `/api`，统一响应：成功 `{ "data": ... }`，失败 `{ "error": { "message": "..." } }`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | /api/devices | 创建设备（编码非空、编码唯一、风险等级枚举校验） |
| PATCH | /api/devices/:id/disable | 停用设备 |
| GET | /api/devices/:id/rounds | 查询某设备最近巡检轮次（默认 10 条，`?limit=` 可调） |
| POST | /api/checklists | 创建巡检清单（items 必须为非空 JSON 数组） |
| POST | /api/checklists/:id/copy | 复制清单版本（版本号自动 +1，可在 body 覆盖字段） |
| GET | /api/checklists/:id | 查询清单详情 |
| POST | /api/devices/:id/rounds | 为设备生成计划轮次（校验截止时间 ≥ 开始时间、清单设备类型匹配、设备启用） |
| POST | /api/rounds/:id/start | 开始巡检（scheduled → in_progress） |
| POST | /api/rounds/:id/results | 提交执行结果（数量必须与清单一致 → submitted） |
| POST | /api/rounds/:id/reviews | 提交异常复核（仅 fault/attention 结果可复核，`need_rectification` 标记是否要求整改） |
| POST | /api/rounds/:id/close | 关闭轮次（fault 全部已复核、要求整改的 fault 已建整改且无未完成整改 → closed） |
| GET | /api/rounds?area= | 按区域查询未关闭轮次（逐条附带 `overdue` 预警标识） |
| GET | /api/rounds/:id/rectifications | 查询某轮次的整改列表（联表带出设备编码/名称/区域/风险等级） |
| POST | /api/rectifications | 创建整改（须 fault/attention 且有要求整改的复核结论；轮次已关闭或已有有效整改时拒绝） |
| PATCH | /api/rectifications/:id/status | 更新整改状态（pending→processing→completed / cancelled，完成须填 finish_note） |
| GET | /api/rectifications?area=&assignee=&status= | 按区域 / 负责人 / 状态筛选整改记录（逐条附带 `overdue` 预警标识） |
| GET | /api/alerts?area=&device_id=&owner=&status= | 查询提醒项（附超期标识，联表带出设备信息） |
| PATCH | /api/alerts/:id/read | 将提醒标记为已读 |
| PATCH | /api/alerts/:id/handle | 将提醒标记为已处理 |
| GET | /api/results/abnormal?risk_level= | 按风险等级筛选异常结果（attention/fault，含是否已复核） |
| GET | /api/stats/pending-faults?area= | 统计某区域待处理异常数量（fault 且未复核）+ 待办提醒数量 |
| GET | /api/stats/rectifications?area= | 区域整改概览：待整改数量、超期数量、按风险等级分组 + 待办提醒数量 |
| GET | /health | 健康检查 |

## 示例请求

覆盖“创建巡检清单 → 生成轮次 → 提交异常结果 → 复核异常 → 查询未关闭轮次”的完整流程（`$ID` 请替换为上一步返回的 id）：

```bash
# 0. 先创建设备（生成轮次的前提）
curl -X POST http://localhost:18102/api/devices \
  -H 'Content-Type: application/json' \
  -d '{"code":"PUMP-001","name":"1号循环泵","area":"A区","type":"pump","risk_level":"high","remark":"关键设备"}'

# 1. 创建巡检清单
curl -X POST http://localhost:18102/api/checklists \
  -H 'Content-Type: application/json' \
  -d '{"name":"泵月度巡检","device_type":"pump","items":["轴承温度","密封泄漏","振动值"],"default_period_days":30}'

# 2. 为设备生成计划轮次（假设设备 id=1，清单 id=1）
curl -X POST http://localhost:18102/api/devices/1/rounds \
  -H 'Content-Type: application/json' \
  -d '{"checklist_id":1,"planned_start":"2026-08-01T09:00:00Z","planned_end":"2026-08-03T18:00:00Z","owner":"张三"}'

# 开始巡检（scheduled -> in_progress）
curl -X POST http://localhost:18102/api/rounds/1/start

# 3. 提交异常执行结果（in_progress -> submitted，结果数须与检查项数一致）
curl -X POST http://localhost:18102/api/rounds/1/results \
  -H 'Content-Type: application/json' \
  -d '{"results":[{"result":"fault","note":"轴承温度 92℃ 超标"},{"result":"normal"},{"result":"attention","note":"轻微振动"}]}'

# 4. 复核异常（对返回的 fault 结果 id 提交复核，need_rectification 标记需要整改）
curl -X POST http://localhost:18102/api/rounds/1/reviews \
  -H 'Content-Type: application/json' \
  -d '{"result_id":1,"reviewer":"李四","conclusion":"属实，需要整改","need_rectification":true,"note":"已安排更换轴承"}'

# 4.1 创建整改记录（整改负责人跟踪闭环）
curl -X POST http://localhost:18102/api/rectifications \
  -H 'Content-Type: application/json' \
  -d '{"result_id":1,"assignee":"王五","requirement":"更换轴承并复测温度","planned_finish_at":"2026-08-10T18:00:00Z"}'

# 4.2 更新整改状态：pending -> processing -> completed（完成须填 finish_note）
curl -X PATCH http://localhost:18102/api/rectifications/1/status \
  -H 'Content-Type: application/json' -d '{"status":"processing"}'
curl -X PATCH http://localhost:18102/api/rectifications/1/status \
  -H 'Content-Type: application/json' -d '{"status":"completed","finish_note":"已更换轴承，复测温度正常"}'

# 关闭轮次（所有 fault 已复核且无未完成整改后）
curl -X POST http://localhost:18102/api/rounds/1/close

# 5. 按区域查询未关闭轮次
curl 'http://localhost:18102/api/rounds?area=A区'

# 其他查询示例
curl 'http://localhost:18102/api/devices/1/rounds'              # 设备最近 10 次轮次
curl 'http://localhost:18102/api/results/abnormal?risk_level=high'  # 高风险设备异常结果
curl 'http://localhost:18102/api/stats/pending-faults?area=A区'     # A区待处理异常数量
curl 'http://localhost:18102/api/rounds/1/rectifications'           # 轮次 1 的整改列表
curl 'http://localhost:18102/api/rectifications?area=A区&status=pending'  # A区待处理整改
curl 'http://localhost:18102/api/rectifications?assignee=王五'      # 王五负责的整改
curl 'http://localhost:18102/api/stats/rectifications?area=A区'     # A区整改概览（待整改/超期/按风险分组）

# 超期预警与催办提醒（创建轮次/整改时自动沉淀提醒项）
curl 'http://localhost:18102/api/alerts?area=A区'                   # A区全部提醒（附超期标识）
curl 'http://localhost:18102/api/alerts?owner=张三&status=unread'   # 张三的未读提醒
curl 'http://localhost:18102/api/alerts?device_id=1'                # 设备 1 的提醒
curl -X PATCH http://localhost:18102/api/alerts/1/read              # 标记已读
curl -X PATCH http://localhost:18102/api/alerts/1/handle            # 标记已处理
```

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| PORT | 18102 | 服务监听端口 |
| DB_FILE | data/inspection.db | SQLite 数据文件路径 |

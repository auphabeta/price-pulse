# 自动盯盘入库链路升级 · 实施规划（第 1–3 项）

> 适用仓库：`price-pulse`（main @ d9e8969）
> 目标读者：负责实施的开发者
> 范围：① 硬规则过滤修复 + 已见商品跳过 AI；② 入库 Webhook 异步化；③ 命中记录价格历史 + 上新/改价/下架事件
> 不在范围：定向卖家监控、唤端链接、账号/代理轮换、Docker 化、任何协议逆向或绕过平台风控的采集方式

---

## 0. 背景与现状（实施前必读）

| 位置 | 现状 | 问题 |
|---|---|---|
| `server/monitorEngine.ts` `checkHardRules`（L103-150） | 商品 `region` 为空时放行；`freeShipping !== false` 时放行 | Playwright 抓取恒为 `region: ''`、不设置 `freeShipping`（L470-503），导致任务的「区域」「仅包邮」条件**完全不生效** |
| `server/monitorEngine.ts` `ingestListingsForTask`（L152-384） | 每条非竞品库商品都走硬规则 → AI | 已见过的商品每轮都重复调用 AI，成本与延迟随巡检次数线性增长 |
| `src/db/monitorRepository.ts` `upsertMonitorHit`（L312-399） | 已存在记录时整行覆盖，包括 `status` | 用户「忽略」/「已导入」的记录在下轮巡检被重置为 `new`；价格被直接覆盖，无历史 |
| `monitor_hits` 表 | 无 `(user_uid, task_id, external_id)` 唯一约束；先查后插 | 并发入库时可能产生重复记录 |
| `server.ts` `/api/webhooks/monitor-ingest`（L856-941） | 同步处理；单次最多 20 条（`monitorEngine.ts` L170 截断，超出静默丢弃）；限流 60 次/5 分钟（L27-41，内存 Map） | 批量推送会丢数据、请求超时；无法承接高频上游 |
| 单条 payload 兼容分支（server.ts L901-915） | 未映射 `freeShipping` / `包邮` 字段 | 外部推送也无法触发包邮过滤 |
| 测试 | 仓库无任何测试与 `test` 脚本 | 需先补最小测试基建 |

数据库迁移方式：`npx drizzle-kit push --config=src/db/drizzle.config.ts`（见 `DEPLOY_CN.md`）。

---

## 1. 总体原则

1. **外科式修改**：只改动与本规划相关的代码，不顺手重构 UI 或其他模块。
2. **先测后改**：每个阶段先写能复现问题的测试，再实现。
3. **向后兼容**：Webhook 现有调用方（油猴脚本、本地采集脚本）在不改代码的情况下仍可工作。
4. **零新增运行时依赖**：队列用 PostgreSQL 表实现，测试用 Node 内置 `node:test` + 已有 `tsx`。

---

## 阶段 P0：测试基建（0.5 天）

- `package.json` 新增脚本：`"test": "tsx --test tests/**/*.test.ts"`。
- 新建 `tests/` 目录。纯函数测试不依赖数据库；需要数据库的集成测试在缺少 `SQL_HOST` 环境变量时 `skip`。
- 为便于测试，将以下逻辑抽为**导出的纯函数**（放在 `server/monitorRules.ts`，新文件）：
  - `checkHardRules(task, listing)`（从 monitorEngine.ts 迁出并 export）
  - `normalizeIngestPayload(body)`（从 server.ts L895-915 迁出）
  - `classifyHitChange(existing, incoming)`（阶段 3 新增）

**验收**：`npm test` 可运行，`npm run lint` 通过。

---

## 阶段 1：硬规则修复 + 已见商品跳过 AI（1–1.5 天）

### 1.1 区域 / 包邮过滤

**决策点（需产品确认，下文为推荐默认值）**：商品缺失地区或包邮信息时如何处理？

| 方案 | 行为 | 优缺点 |
|---|---|---|
| A 严格 | 任务设置了条件且商品字段未知 → 过滤 | 准确但 Playwright 来源会被全部过滤 |
| **B 宽松 + 标注（推荐）** | 字段未知 → 不过滤，但在 `aiReason` 前缀标注「地区未知/包邮未知，未校验」，并把该信息传给 AI 评审 | 不误杀，用户能看见规则没有生效的原因 |
| C 可配置 | 任务新增 `strictUnknownFields` 布尔项 | 最灵活，多一个字段与 UI |

实施要点：
1. `checkHardRules` 返回值扩展为 `{ passed, reason?, warnings: string[] }`，未知字段写入 `warnings`。
2. 区域匹配：做简单规范化（去掉「省/市/区/自治区」后缀、去空格）后判断商品地区是否包含任务地区，例如任务「浙江」可匹配「浙江杭州」，但商品只写「杭州」时无法判断归属，按不匹配处理（本期不引入省市映射表，需在测试中固定该预期）。
3. 补齐数据来源：
   - Playwright 卡片解析（monitorEngine.ts L486-499）：尝试从卡片文本中提取「包邮」关键词 → `freeShipping: true`；地区文本能稳定识别时再填，识别不到保持空（走方案 B）。
   - `normalizeIngestPayload`：映射 `freeShipping` / `free_shipping` / `postFree` / 文本含「包邮」；`region` / `area` / `location`。
4. `server/monitorAi.ts` `evaluateMonitorListing` 的输入中带上 `warnings`，提示词说明「以下字段未能校验」。

### 1.2 已见商品跳过 AI

在 `ingestListingsForTask` 中，**竞品库匹配之后、硬规则之前**新增分支：

```
existingHit = 按 (userUid, task.id, externalId) 查询
if existingHit:
    交给阶段 3 的 classifyHitChange 处理（价格相同 → 仅刷新 lastSeenAt；价格变化 → 记录改价事件）
    不调用 AI，沿用 existingHit 的 aiScore/aiVerdict/aiReason
    不改变用户已设置的 status（ignored / imported 保持不变）
    continue
```

- 任务的 `aiCriteria`、价格区间等条件被修改后，旧结论可能过期：在 `monitor_tasks` 增加 `criteria_version integer default 1`，`PATCH /api/monitor/tasks/:id` 修改 `minPrice/maxPrice/region/freeShippingOnly/excludeKeywords/aiCriteria` 任一字段时自增；`monitor_hits` 增加 `criteria_version`，版本不一致时才重新评审。
- 提供手动「重新研判」入口不在本期范围。

### 1.3 修复 upsert 覆盖用户状态

- `upsertMonitorHit` 更新分支：**不覆盖** `status`（除非从 `new` 变为 `imported`/`price_updated` 这类系统状态），不覆盖已有 `linkedItemId`。
- 增加唯一索引 `monitor_hits(user_uid, task_id, external_id)`，改用 `insert ... onConflictDoUpdate`。
  - 迁移前需先执行去重 SQL（保留 `captured_at` 最新的一条），脚本放 `scripts/dedupe-monitor-hits.sql`，在 `DEPLOY_CN.md` 增加一步说明。

### 阶段 1 测试用例（最少）

- 任务 region=「浙江」，商品 region=「江苏南京」→ 过滤；商品 region=「浙江杭州」→ 通过；商品 region 空 → 通过且 warnings 含地区未知。
- 任务 freeShippingOnly=true，商品 freeShipping=false → 过滤；undefined → 通过且有 warning。
- `normalizeIngestPayload` 能把 `{ title, price:'¥99', area:'杭州', desc:'包邮' }` 规范为 `region:'杭州', freeShipping:true, price:99`。
- 同一商品连续入库两次、价格不变：第二次 **不调用 AI**（通过注入的 evaluator mock 计数验证）。
- 用户将命中置为 `ignored` 后再次入库：状态仍为 `ignored`。

**验收**：上述测试通过；手动对同一任务执行两次 ingest-test，第二次响应耗时明显下降且 AI 调用次数为 0。

---

## 阶段 2：入库 Webhook 异步化（1.5–2 天）

### 2.1 数据结构

新表 `monitor_ingest_jobs`：

| 字段 | 类型 | 说明 |
|---|---|---|
| id | text PK | `mjob-xxxx` |
| user_uid | text FK users | |
| task_id | text FK monitor_tasks（cascade） | |
| payload | jsonb | 规范化后的 `MonitorIngestItemInput[]` |
| options | jsonb | `{ runAi, sendNotifications, snapshot }` |
| item_count | integer | |
| status | text | `queued` / `running` / `done` / `failed` |
| attempts | integer default 0 | |
| result | jsonb null | 汇总：processed / recommended / filtered / priceChanged / newCount / notificationsSent |
| error | text default '' | |
| created_at / started_at / finished_at | timestamp | |

索引：`(status, created_at)`、`(user_uid, created_at desc)`。

### 2.2 接口行为

`POST /api/webhooks/monitor-ingest`

1. 鉴权、任务解析逻辑保持不变。
2. 使用 `normalizeIngestPayload` 规范化；单请求上限 `INGEST_MAX_ITEMS_PER_REQUEST`（默认 200），超出返回 `413` 并说明上限，**不再静默截断**。
3. 默认：写入 job，返回 `202 { ok: true, jobId, taskId, taskName, queued: n }`。
4. **兼容模式**：`?mode=sync` 或 body `sync: true`，且条数 ≤ 20 时，保留当前同步行为与响应字段（现有油猴脚本若依赖返回统计，可加此参数）。
   - 需先确认 `MonitorView.tsx` 中展示给用户复制的脚本示例是否读取返回字段；若读取，示例脚本同步更新为带 `mode=sync` 或改为读取 `jobId`。
5. 限流改为环境变量可配：`INGEST_RATE_LIMIT_PER_5MIN`（默认 300），按「请求数」计；另加按条数的软上限 `INGEST_ITEMS_PER_5MIN`（默认 3000）。仍用内存实现即可（单实例部署），代码注释注明多实例需迁移到数据库/Redis。

新增 `GET /api/webhooks/monitor-ingest/jobs/:id`（同样用 Ingest Token 鉴权，仅能查自己的 job），返回 status/result/error。

前端（可选，本期最低要求）：`GET /api/monitor/overview` 返回最近 10 条 job 摘要，在 MonitorView 现有「凭据与采集接入」区域展示一行状态即可，不做新页面。

### 2.3 后台 Worker

新文件 `server/ingestWorker.ts`，在 `server.ts` 启动时调用 `startIngestWorker()`（与 `startMonitorScheduler` 同级，但**不受** `ENABLE_PLAYWRIGHT_MONITOR` 控制）。

- 轮询间隔 2 秒；入队后立即调用一次 `kick()` 减少等待。
- 领取任务使用 `UPDATE ... SET status='running', started_at=now(), attempts=attempts+1 WHERE id = (SELECT id FROM monitor_ingest_jobs WHERE status='queued' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`。
- **同一用户串行**处理（内存 Set 记录正在处理的 userUid，领取时跳过），避免同一商品并发 upsert；不同用户可并发，全局并发数 `INGEST_WORKER_CONCURRENCY`（默认 2）。
- 每个 job 内按 20 条一批调用 `ingestListingsForTask`，累加结果；`ingestListingsForTask` 内的 `slice(0, 20)` 截断移到调用方控制（同步路径仍限 20）。
- 失败：`attempts < 3` 回到 `queued`，否则 `failed` 并写 `error`。
- 启动恢复：将 `running` 且 `started_at` 早于 10 分钟的 job 重置为 `queued`。
- 清理：`done` 状态超过 7 天的 job 每日删除一次（payload 可能较大）。

### 阶段 2 测试用例

- 规范化：`items` 数组、`item` 单对象、平铺 `title+price` 三种格式均正确。
- 超过 200 条返回 413；无有效商品返回 400。
- 集成（需数据库）：推送 50 条 → 返回 202 → 轮询 job 变为 `done`，`processed=50`，数据库命中数与之一致。
- `mode=sync` 返回字段与旧版完全一致（快照对比）。
- Worker 处理中抛异常 → 重试 3 次后 `failed`。

**验收**：一次推送 200 条无丢失；接口响应时间 < 300ms（不含网络）；旧脚本不改代码仍能入库。

---

## 阶段 3：命中价格历史 + 上新/改价/下架事件（2 天）

### 3.1 数据结构

`monitor_hits` 新增列：

| 字段 | 类型 | 说明 |
|---|---|---|
| first_seen_at | timestamp | 首次出现时间（回填 = captured_at） |
| last_seen_at | timestamp | 最近一次出现（回填 = captured_at） |
| previous_price | double null | 上一次价格 |
| last_event | text default 'new' | `new` / `price_down` / `price_up` / `delisted` / `relisted` |
| last_event_at | timestamp | |
| miss_count | integer default 0 | 连续「完整快照」中未出现的次数 |
| criteria_version | integer default 1 | 见 1.2 |

新表 `monitor_hit_prices`：`id, hit_id (FK cascade), user_uid, price, recorded_at, source ('playwright'|'webhook'|'manual')`，索引 `(hit_id, recorded_at)`。迁移时为每条现有命中回填一条价格记录。

> 保持 `captured_at` 语义不变（列表排序仍用它），避免影响现有前端。

### 3.2 事件判定（纯函数 `classifyHitChange`）

输入：已有命中（可为空）、本次商品、本次入库是否为完整快照、商品是否带显式状态。

| 条件 | 事件 | 动作 |
|---|---|---|
| 无已有记录 | `new` | 走硬规则 + AI，写首条价格记录 |
| 价格差 ≥ max(0.01, 阈值) 且下降 | `price_down` | 写价格记录；不重跑 AI |
| 价格上升 | `price_up` | 写价格记录；默认不通知 |
| 价格不变 | 无事件 | 只更新 `last_seen_at`、`miss_count=0` |
| 商品带 `status: 'delisted'/'sold'`（外部显式信号） | `delisted` | 记录 `last_event` |
| 之前为 `delisted`，再次出现 | `relisted` | 记录事件 |

**下架判定的注意事项（务必遵守）**：
- 搜索页只抓第一页，结果排序会变，「没出现」≠「下架」。
- 只有满足以下条件之一才判定下架：
  1. 推送商品中带显式状态字段（`MonitorIngestItemInput` 新增可选 `status?: 'on_sale' | 'delisted' | 'sold'`，供油猴脚本在详情页识别「已下架/已卖出」后上报）；
  2. 推送声明 `snapshot: true`（表示这是该任务的完整结果集）且该命中连续 `MISS_THRESHOLD`（默认 3）次未出现 → 标记为 **疑似下架**（`last_event='delisted'` + `aiTip` 注明「疑似」），**不发送通知**。
- Playwright 巡检默认 `snapshot: false`（只有第一页，不完整）。

### 3.3 通知

- `dispatchUserNotifications` 事件类型新增 `hit_price_down`、`hit_delisted`。
- 本期**复用现有渠道开关**，不新增数据库列：
  - `hit_price_down` → 受 `notifyOnPriceDrop` 控制，且仅当该命中 `aiVerdict='recommended'` 且 `status!=='ignored'` 时发送；
  - `hit_delisted` → 受 `notifyOnMonitorHit` 控制，且仅显式下架信号时发送；
  - `price_up`、疑似下架：不通知。
- 同一命中同一事件 30 分钟内去重（基于 `last_event` + `last_event_at` 判断即可）。

### 3.4 API 与前端

- `MonitorHit` 类型新增：`firstSeenAt, lastSeenAt, previousPrice?, lastEvent, lastEventAt`。
- 新增 `GET /api/monitor/hits/:id/prices` → `{ points: [{ price, recordedAt, source }] }`（最多 200 条）。
- `MonitorView.tsx` 收件箱（L1640-1810 一带）最小改动：
  - 每条命中显示事件徽标：上新 / 降价（旧价 → 新价）/ 涨价 / 下架 / 疑似下架 / 重新上架；
  - 筛选器增加「事件类型」；
  - 展开详情时按需加载价格历史，复用 `ItemTrendSparkline.tsx` 绘制迷你曲线（如组件入参不匹配，写一个适配层，不修改原组件）。

### 阶段 3 测试用例

- `classifyHitChange` 表格中每一行至少 1 个用例。
- 非快照推送中缺失商品：`miss_count` 不变。
- 快照推送连续 3 次缺失：标记疑似下架且不通知；第 4 次出现：`relisted`。
- 降价事件仅对推荐且未忽略的命中发送通知（用 notifier mock 计数）。
- 迁移回填后：每条历史命中有且仅有 1 条价格记录。

**验收**：同一商品价格 100 → 90 → 90 → 95，价格表有 3 条记录，事件依次为 new / price_down / 无 / price_up，且只发 1 次降价通知。

---

## 4. 迁移与发布顺序

1. 运行 `scripts/dedupe-monitor-hits.sql`（先在备份库验证）。
2. `npx drizzle-kit push --config=src/db/drizzle.config.ts`（新增列均带默认值，可在线执行）。
3. 运行回填脚本 `scripts/backfill-monitor-hit-history.ts`（first/last_seen_at、首条价格记录）。
4. 部署新代码；Worker 随服务启动。
5. 更新 `README.md` 接口表与 `DEPLOY_CN.md`（新环境变量、迁移步骤）、`.env.example`。

新增环境变量（均有默认值）：
`INGEST_MAX_ITEMS_PER_REQUEST=200`、`INGEST_RATE_LIMIT_PER_5MIN=300`、`INGEST_ITEMS_PER_5MIN=3000`、`INGEST_WORKER_CONCURRENCY=2`、`MONITOR_MISS_THRESHOLD=3`。

回滚：新代码不删除任何旧列；回滚到旧版本时新表/新列被忽略即可，唯一索引保留不影响旧代码。

---

## 5. 涉及文件清单

| 文件 | 改动 |
|---|---|
| `package.json` | 新增 `test` 脚本 |
| `tests/*.test.ts` | 新增 |
| `server/monitorRules.ts` | 新增：checkHardRules / normalizeIngestPayload / classifyHitChange |
| `server/monitorEngine.ts` | 已见跳过、事件处理、Playwright 包邮解析、移除内部截断 |
| `server/monitorAi.ts` | 评审输入带 warnings |
| `server/ingestWorker.ts` | 新增 |
| `server/notifier.ts` | 新事件类型 |
| `server.ts` | Webhook 异步化、job 查询接口、价格历史接口、启动 worker、任务 PATCH 自增 criteria_version |
| `src/db/schema.ts` | 新表、新列、唯一索引 |
| `src/db/monitorRepository.ts` | upsert 改造、job 仓储、价格历史仓储 |
| `src/types.ts` | 类型扩展 |
| `src/components/MonitorView.tsx` | 事件徽标、筛选、价格迷你图、job 状态一行 |
| `scripts/*.sql|ts` | 去重、回填 |
| `README.md` / `DEPLOY_CN.md` / `.env.example` | 文档 |

---

## 6. 工作量与里程碑

| 阶段 | 预估 | 可独立合并 |
|---|---|---|
| P0 测试基建 | 0.5 天 | 是 |
| 阶段 1 | 1–1.5 天 | 是 |
| 阶段 2 | 1.5–2 天 | 是（依赖 P0） |
| 阶段 3 | 2 天 | 依赖阶段 1 的「已见跳过」分支 |
| 合计 | 5–6 天 | 建议每阶段一个 PR |

## 7. 待确认事项

1. 1.1 未知字段处理采用方案 B（推荐）还是 A / C？
2. 现有油猴脚本 / 外部调用方是否读取 Webhook 同步返回字段？（决定是否需要 `mode=sync` 长期保留）
3. 涨价是否需要通知？（本规划默认不通知）
4. 价格变化阈值：是否忽略 1 元以内或 1% 以内的波动？（本规划默认 ≥ 0.01 即记录、通知仅针对降价）

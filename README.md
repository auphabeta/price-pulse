# 价脉雷达 / PricePulse Radar

> 小红书与闲鱼竞品价格波动监控、降价自动提醒、商品文案拆解与「远程环境部署排错」一体化上架工作台。  
> A full-stack competitor price tracker, automated price-drop alert center, copywriting dissection & comparison library, and service listing workbench for Xiaohongshu & Xianyu sellers.

[中文说明](#中文说明) | [English](#english)

---

## 中文说明

### 1. 项目简介

**价脉雷达**面向小红书与闲鱼技术服务类卖家（特别是 FastGPT、Dify、Ollama 本地大模型、Docker 排错、AI 编程环境等「远程环境部署排错」细分赛道），提供从**竞品收录 → 价格追踪与降价预警 → 智能决策建议 → 文案拆解与雷达图定价分析 → 差异化文案上架**的完整工作流。

由于小红书与闲鱼存在严格的反爬限制，本项目采用**粘贴图文 / 上传截图 + Gemini AI 多模态自动解析入库**的合规采集模式，确保数据准确可控并长期沉淀在云端 PostgreSQL 数据库中。

---

### 2. 核心功能

- **价格雷达总览（Price Radar）**
  - 按平台（小红书 / 闲鱼）、服务类目与关键词快速检索监控商品。
  - 内置 **Recharts 历史价格曲线面板**，支持单品面积走势图与多品折线同屏对比，直观感知竞品调价节奏与目标预警线。
  - 支持随时补录最新报价快照、配置目标提醒价/单次跌幅阈值，以及一键清空示例数据（保留真实录入数据）。

- **图文 / 截图 AI 采集入库（AI Listing Capture）**
  - 支持直接粘贴商品详情文本、商品链接或拖拽/粘贴页面截图。
  - 由服务端代理调用 Gemini 多模态模型，自动提取平台、类目、卖家、当前标价、多档 SKU 套餐与核心文案拆解，一键入库。

- **降价提醒中心与 Gemini 辅助决策（Alerts & AI Decision Advice）**
  - 当竞品最新报价跌破「目标提醒价」或单次降幅达到设定阈值时，自动生成应用内提醒并支持浏览器桌面弹窗通知。
  - 内置 **Gemini「辅助决策建议」**：综合目标竞品的历史价格轨迹、历史高低点、近期涨跌幅以及全库市场平均波动率，给出**「立即入手」**、**「观望」**或**「等待反弹」**的操作结论、核心依据与下一步执行建议。

- **竞品文案拆解、多商品对比与五维竞争力雷达图（Copy Library & Radar Analytics）**
  - 结构化拆解竞品的开头痛点钩子、交付保障承诺、防扯皮边界条款、促单锚点与差异化反超空位。
  - **多商品对比模式**：支持勾选最多 3 款竞品，同屏叠加历史价格曲线，并排对照 SKU 阶梯与文案差异。
  - **五维竞争力雷达图与定价策略模拟**：基于库内真实报价分位、套餐阶梯与文案承诺词，从「响应速度」、「排错复杂程度」、「价格竞争力」、「交付保障力」、「套餐阶梯深度」五个维度生成 Recharts 雷达图，并支持叠加「我的目标定价模拟」（引流排查 / 主力部署 / 复杂加急 / 自定义报价），实时输出三档漏斗定价建议。

- **我的上架工坊（Listing Workbench）**
  - 针对「最后一公里远程部署排错」卖法，一键带入参考竞品，由 Gemini 生成适配小红书或闲鱼的多备选标题、完整详情页正文、拍前须知、自动回复话术与标签。
  - 支持草稿云端持久化保存与复用，并支持全库数据 JSON 备份导入/导出。

---

### 3. 技术栈

- **前端**：React 19、TypeScript、Vite、Tailwind CSS v4、Recharts、Lucide React
- **后端**：Express、Node.js 22（原生 TypeScript ESM 启动）、`@google/genai`
- **数据库与 ORM**：PostgreSQL（Cloud SQL）+ Drizzle ORM（`users`、`competitor_items`、`price_points`、`price_alerts`、`listing_drafts`）
- **身份认证**：Firebase Authentication（Google 登录）+ 服务端 `firebase-admin` Bearer Token 校验

---

### 4. 目录结构

```text
.
├── server.ts                        # Express 服务端入口（API 路由 + Vite 开发中间件 / 生产静态托管）
├── server/
│   ├── gemini.ts                    # 服务端 Gemini API 封装（图文解析、文案拆解、上架生成、决策建议）
│   └── seedData.ts                  # 首次登录示例初始化数据
├── src/
│   ├── App.tsx                      # 主工作台布局与全局状态编排
│   ├── types.ts                     # 前后端共享 TypeScript 类型定义
│   ├── components/
│   │   ├── AuthGate.tsx             # Google 登录门禁界面
│   │   ├── RadarView.tsx            # 价格雷达总览
│   │   ├── PriceTrendPanel.tsx      # 历史价格趋势图（Recharts）
│   │   ├── ItemDetailDrawer.tsx     # 竞品详情与报价更新抽屉
│   │   ├── CaptureModal.tsx         # 图文 / 截图 AI 解析入库弹窗
│   │   ├── AlertsView.tsx           # 降价提醒中心 + Gemini 辅助决策面板
│   │   ├── CopyLibraryView.tsx      # 竞品文案拆解与多商品对比视图
│   │   ├── CompetitorRadarPanel.tsx # 五维竞争力对比雷达图与定价策略模拟
│   │   └── WorkbenchView.tsx        # 远程部署排错上架工坊
│   ├── db/
│   │   ├── index.ts                 # PostgreSQL 连接池与 Drizzle 实例
│   │   ├── schema.ts                # 数据库表结构定义
│   │   ├── repository.ts            # 业务持久化仓储层
│   │   └── drizzle.config.ts        # Drizzle Kit 配置
│   ├── lib/
│   │   ├── api.ts                   # 前端 API 请求封装（自动携带 Firebase ID Token）
│   │   ├── competitorScoring.ts     # 竞品五维评分与定价策略推算引擎
│   │   ├── firebase.ts              # Firebase 客户端初始化
│   │   └── firebase-admin.ts        # Firebase Admin 服务端校验初始化
│   └── middleware/
│       └── auth.ts                  # Express 鉴权中间件
├── firebase-applet-config.json      # Firebase 公开客户端配置
├── .env.example                     # 环境变量模板
└── package.json
```

---

### 5. 环境变量与本地运行

#### 环境变量

参考 `.env.example` 配置以下环境变量（在 AI Studio 中通过 **Settings → Secrets** 注入，切勿提交真实密钥）：

```bash
# Gemini API 密钥（仅服务端读取，不会暴露至前端）
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"

# PostgreSQL / Cloud SQL 连接配置
SQL_HOST="127.0.0.1"
SQL_USER="postgres"
SQL_PASSWORD="YOUR_DB_PASSWORD"
SQL_DB_NAME="YOUR_DB_NAME"

# 可选：服务监听端口（默认 3000）
PORT=3000
```

#### 安装与启动

```bash
# 1. 安装依赖
npm install

# 2. 启动开发环境（Express + Vite 中间件，默认端口 3000）
npm run dev

# 3. 类型检查与生产构建
npm run lint
npm run build

# 4. 生产模式启动（需确保 dist 已构建，使用 Node.js 22+）
NODE_ENV=production npm start
```

---

### 6. 主要服务端接口

所有 `/api/*` 接口均需通过 `Authorization: Bearer <Firebase ID Token>` 鉴权：

| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/api/store` | 获取当前用户的监控商品、降价提醒与上架草稿 |
| `POST` | `/api/store/import` | 导入 JSON 备份数据 |
| `POST` | `/api/store/clear-seed` | 一键清空示例数据（保留用户真实录入数据） |
| `POST` | `/api/items` | 新增监控竞品 |
| `PATCH` / `DELETE` | `/api/items/:id` | 更新或删除监控竞品 |
| `POST` | `/api/items/:id/prices` | 追加报价快照并自动检测触发降价提醒 |
| `PATCH` / `DELETE` | `/api/alerts/:id(/read)` | 标记提醒已读或删除提醒 |
| `POST` / `DELETE` | `/api/drafts(/:id)` | 保存或删除上架文案草稿 |
| `POST` | `/api/ai/parse-listing` | Gemini 多模态解析商品图文/截图 |
| `POST` | `/api/ai/analyze-copy` | Gemini 深度拆解竞品文案 |
| `POST` | `/api/ai/generate-listing` | Gemini 生成差异化上架文案与套餐 |
| `POST` | `/api/ai/decision-advice` | Gemini 基于历史价格与市场波动率生成操作建议 |

---

## English

### 1. Overview

**PricePulse Radar (价脉雷达)** is a full-stack competitive intelligence and listing workbench built for technical service sellers on Xiaohongshu and Xianyu (focused on remote environment deployment and troubleshooting such as FastGPT, Dify, Ollama, Docker, and AI coding setups).

Instead of fragile scrapers that break against platform anti-bot protections, it combines **multimodal Gemini AI capture (paste text or upload screenshots)**, **automated price-drop alerting**, **AI-assisted pricing decision advice**, **multi-dimensional radar chart analytics**, and a **differentiated listing copy workbench**, backed by PostgreSQL (Cloud SQL) and Firebase Authentication.

---

### 2. Key Features

- **Price Radar Overview**
  - Filter tracked competitor listings by platform (Xiaohongshu / Xianyu), service category, or keyword.
  - Interactive **Recharts historical price curves** supporting both single-item area trends and multi-item overlaid line comparison.
  - Quick price snapshot logging, configurable target price & drop-percentage rules, and one-click removal of pre-seeded demo data without touching user-created records.

- **Multimodal AI Listing Capture**
  - Paste listing descriptions, URLs, or screenshots directly in the capture modal.
  - Server-side Gemini proxy extracts structured metadata, pricing, SKU tiers, and initial copywriting breakdowns in one click.

- **Price-Drop Alert Center & Gemini Decision Advice**
  - Automatically triggers in-app alert records and optional browser desktop notifications whenever an updated price hits the target price or exceeds the single-drop threshold.
  - **Gemini Decision Advice**: Evaluates historical price ranges, recent price changes, and overall market volatility to recommend **`立即入手` (Buy / Act Now)**, **`观望` (Watch & Hold)**, or **`等待反弹` (Wait for Rebound)** with clear supporting metrics and next steps.

- **Copywriting Dissection, Multi-Item Comparison & 5-Dimension Radar Chart**
  - Structured breakdown of pain hooks, delivery guarantees, anti-dispute clauses, conversion triggers, and differentiation gaps.
  - **Multi-Product Comparison Mode**: Select up to 3 competitors to compare overlaid price trends, SKU ladders, and structured copy side-by-side.
  - **5-Dimension Competitor Radar Chart & Pricing Simulator**: Automatically scores tracked competitors across **Response Speed**, **Troubleshooting Complexity**, **Price Competitiveness**, **Delivery Assurance**, and **SKU Tier Depth** using Recharts `RadarChart`. Overlay your own simulated pricing tier (Entry / Balanced / Premium / Custom) to identify competitor weak spots and generate a 3-tier pricing funnel.

- **Listing Workbench**
  - Reference selected competitors to generate platform-tailored titles, full descriptions, pre-order notices, auto-reply scripts, and tags with Gemini.
  - Cloud-persisted listing drafts plus full JSON backup import/export.

---

### 3. Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Recharts, Lucide React
- **Backend**: Express, Node.js 22 (native TypeScript ESM runtime), `@google/genai`
- **Database & ORM**: PostgreSQL (Cloud SQL) with Drizzle ORM (`users`, `competitor_items`, `price_points`, `price_alerts`, `listing_drafts`)
- **Authentication**: Firebase Authentication (Google Sign-In) with server-side `firebase-admin` Bearer token verification

---

### 4. Project Structure

```text
.
├── server.ts                        # Express server entry (API routes + Vite dev middleware / prod static files)
├── server/
│   ├── gemini.ts                    # Server-side Gemini AI handlers (parse, dissect, generate, decision advice)
│   └── seedData.ts                  # Initial demo dataset for first-time sign-in
├── src/
│   ├── App.tsx                      # Main workbench shell & state orchestration
│   ├── types.ts                     # Shared TypeScript interfaces
│   ├── components/
│   │   ├── AuthGate.tsx             # Google Sign-In gate
│   │   ├── RadarView.tsx            # Price radar overview
│   │   ├── PriceTrendPanel.tsx      # Historical price trend charts (Recharts)
│   │   ├── ItemDetailDrawer.tsx     # Competitor detail & price snapshot drawer
│   │   ├── CaptureModal.tsx         # Text / screenshot AI capture modal
│   │   ├── AlertsView.tsx           # Price-drop alerts & Gemini decision advice
│   │   ├── CopyLibraryView.tsx      # Copywriting library & side-by-side comparison
│   │   ├── CompetitorRadarPanel.tsx # 5-dimension radar chart & pricing simulator
│   │   └── WorkbenchView.tsx        # Listing generator & draft manager
│   ├── db/
│   │   ├── index.ts                 # pg.Pool & Drizzle client
│   │   ├── schema.ts                # PostgreSQL schema definitions
│   │   ├── repository.ts            # Data access repository
│   │   └── drizzle.config.ts        # Drizzle Kit config
│   ├── lib/
│   │   ├── api.ts                   # Authenticated frontend API client
│   │   ├── competitorScoring.ts     # 5-dimension scoring & pricing strategy engine
│   │   ├── firebase.ts              # Firebase client SDK setup
│   │   └── firebase-admin.ts        # Firebase Admin SDK token verification
│   └── middleware/
│       └── auth.ts                  # Express authentication middleware
├── firebase-applet-config.json      # Public Firebase web config
├── .env.example                     # Environment variable template
└── package.json
```

---

### 5. Environment Variables & Getting Started

#### Environment Variables

Configure the following variables (see `.env.example`; in AI Studio, configure secrets under **Settings → Secrets** and never commit real credentials):

```bash
# Server-side Gemini API key (never exposed to the browser)
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"

# PostgreSQL / Cloud SQL connection parameters
SQL_HOST="127.0.0.1"
SQL_USER="postgres"
SQL_PASSWORD="YOUR_DB_PASSWORD"
SQL_DB_NAME="YOUR_DB_NAME"

# Optional server port (defaults to 3000)
PORT=3000
```

#### Local Development & Production Run

```bash
# 1. Install dependencies
npm install

# 2. Start development server (Express + Vite middleware on port 3000)
npm run dev

# 3. Type-check and build frontend assets
npm run lint
npm run build

# 4. Run in production mode (Node.js 22+)
NODE_ENV=production npm start
```

---

### 6. Server API Overview

All `/api/*` endpoints require a valid `Authorization: Bearer <Firebase ID Token>` header:

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/store` | Fetch tracked items, alerts, and listing drafts for the signed-in user |
| `POST` | `/api/store/import` | Import a JSON store backup |
| `POST` | `/api/store/clear-seed` | Clear pre-seeded demo items while preserving real user records |
| `POST` | `/api/items` | Create a tracked competitor item |
| `PATCH` / `DELETE` | `/api/items/:id` | Update or delete a tracked item |
| `POST` | `/api/items/:id/prices` | Record a new price snapshot and evaluate alert rules |
| `PATCH` / `DELETE` | `/api/alerts/:id(/read)` | Mark an alert as read or delete it |
| `POST` / `DELETE` | `/api/drafts(/:id)` | Save or delete a listing draft |
| `POST` | `/api/ai/parse-listing` | Parse pasted text or screenshots with Gemini |
| `POST` | `/api/ai/analyze-copy` | Dissect competitor copywriting with Gemini |
| `POST` | `/api/ai/generate-listing` | Generate differentiated listing copy and tiers with Gemini |
| `POST` | `/api/ai/decision-advice` | Generate buy/watch/wait-for-rebound advice with Gemini |

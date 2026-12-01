# 价脉雷达（PricePulse Radar）国内云服务器部署与维护手册

本文档适用于将「价脉雷达」完整部署到**国内云服务器**（阿里云 ECS、腾讯云 CVM、华为云等 Ubuntu 22.04 / 24.04 或 Debian 12），搭配**标准 PostgreSQL 数据库**运行，全程**无需访问 Google / Firebase 服务**。

---

## 1. 部署架构与环境要求

### 运行架构
```text
用户浏览器 (HTTPS 443)
   │
   ▼
Nginx 反向代理（HTTPS + 30MB 截图上传 + 180s 超时）
   │
   ▼
Node.js 22 服务（Express + 静态前端 dist/，监听 127.0.0.1:3000）
   ├── 本地账号密码鉴权（scrypt 加盐哈希 + HMAC 签名会话，无需 Google）
   ├── 标准 PostgreSQL 15/16（业务数据 + 盯盘异步入库队列，本机或云 RDS 内网连接）
   └── 第三方国内 AI 接口 + 盯盘凭据/推送通道（均使用 AES-256-GCM 加密存库）
```

### 最低服务器配置建议
- **CPU / 内存**：2 核 2 GB 起步（推荐 2 核 4 GB，构建前端时更充裕）
- **系统**：Ubuntu 22.04 LTS / 24.04 LTS 或 Debian 12
- **软件版本**：
  - **Node.js `>= 22.14`（必须 v22+，因为服务端使用 Node 22 原生 TypeScript 运行 `node server.ts`）**
  - **PostgreSQL `15` 或 `16`**（自建或云 RDS）
  - **Nginx**（用于域名反代与 HTTPS）

---

## 2. 宿主机标准部署（推荐：Node.js 22 + PostgreSQL + systemd + Nginx）

### 2.1 安装基础环境（Node.js 22、PostgreSQL、Nginx）

```bash
sudo apt update && sudo apt install -y curl git build-essential nginx postgresql postgresql-contrib

# 安装 Node.js 22 LTS（使用 NodeSource）
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# 验证版本（确认 Node 为 v22.x）
node -v
npm -v
psql --version
```

### 2.2 初始化 PostgreSQL 数据库与专用账号

> 如果你使用的是阿里云 / 腾讯云 PostgreSQL RDS，直接在控制台创建数据库 `pricepulse` 和账号，并把本机 ECS 内网 IP 加入 RDS 白名单即可，跳过此步。

```bash
sudo -u postgres psql <<'SQL'
CREATE USER pricepulse WITH PASSWORD '请替换为高强度随机密码';
CREATE DATABASE pricepulse OWNER pricepulse ENCODING 'UTF8';
GRANT ALL PRIVILEGES ON DATABASE pricepulse TO pricepulse;
SQL
```

确认 PostgreSQL 本地 TCP 连接可用（默认监听 `127.0.0.1:5432`）：
```bash
PGPASSWORD='请替换为高强度随机密码' psql -h 127.0.0.1 -U pricepulse -d pricepulse -c "SELECT 1;"
```

### 2.3 拉取代码并安装依赖

```bash
sudo mkdir -p /opt/price-pulse
sudo chown -R $USER:$USER /opt/price-pulse
git clone https://github.com/auphabeta/price-pulse-.git /opt/price-pulse
cd /opt/price-pulse

# 国内服务器建议先配置 npm 淘宝镜像加速
npm config set registry https://registry.npmmirror.com

npm ci
```

### 2.4 生成并配置环境变量 `.env`

生成两段高强度随机密钥（分别用于加密第三方 AI API Key 和签发本地登录会话）：
```bash
openssl rand -hex 32   # 复制作为 AI_KEY_ENCRYPTION_SECRET
openssl rand -hex 32   # 复制作为 SESSION_SIGNING_SECRET
```

在 `/opt/price-pulse/.env` 中写入配置（权限务必设为 `600`）：
```bash
cat > /opt/price-pulse/.env <<'EOF'
NODE_ENV=production
PORT=3000
APP_URL="https://你的域名"

# ===== PostgreSQL 数据库连接 =====
SQL_HOST="127.0.0.1"
SQL_PORT="5432"
SQL_USER="pricepulse"
SQL_PASSWORD="请替换为高强度随机密码"
SQL_DB_NAME="pricepulse"
# 如连接云 RDS 且强制 SSL，请改为 true
SQL_SSL="false"

# ===== 安全密钥（极其重要，请妥善备份，切勿随意更换）=====
# 用于 AES-256-GCM 加密保存第三方 AI Key、闲鱼账号 Cookie/代理及外部推送通道凭据
AI_KEY_ENCRYPTION_SECRET="替换为上面生成的第一串 64 位十六进制密钥"
# 用于签发本地账号密码登录的会话 Token（不配置则每次重启服务后需重新登录）
SESSION_SIGNING_SECRET="替换为上面生成的第二串 64 位十六进制密钥"

# ===== 自动盯盘与异步入库队列（均带默认值，可按需调整）=====
# 服务端 Playwright 无人值守巡检开关（默认 false，使用油猴/本地代理/Webhook 模式无需开启）
ENABLE_PLAYWRIGHT_MONITOR="false"
INGEST_MAX_ITEMS_PER_REQUEST="200"
INGEST_RATE_LIMIT_PER_5MIN="300"
INGEST_ITEMS_PER_5MIN="3000"
INGEST_WORKER_CONCURRENCY="2"
MONITOR_MISS_THRESHOLD="3"

# ===== 可选项（国内纯本地部署全部留空即可）=====
# 如国内服务器无法访问 Google，留空即可，登录页会自动隐藏 Google 登录并默认使用账号密码登录
GEMINI_API_KEY=""
VITE_FIREBASE_API_KEY=""
VITE_FIREBASE_AUTH_DOMAIN=""
VITE_FIREBASE_PROJECT_ID=""
VITE_FIREBASE_STORAGE_BUCKET=""
VITE_FIREBASE_MESSAGING_SENDER_ID=""
VITE_FIREBASE_APP_ID=""
FIREBASE_PROJECT_ID=""
EOF

chmod 600 /opt/price-pulse/.env
```

> **重要提醒**：
> 1. 切勿删除或随意修改 `AI_KEY_ENCRYPTION_SECRET`，否则数据库中已加密保存的第三方 AI Key、闲鱼账号 Cookie/代理以及推送通道配置将无法解密，需要用户在页面重新填写。
> 2. 国内纯本地部署**不要**放 `firebase-applet-config.json`，留空 `VITE_FIREBASE_*` 即可让前端自动隐藏不可用的 Google 登录入口，只展示国内直连的「账号登录 / 快速注册」。

### 2.5 推送数据库表结构并构建前端

```bash
cd /opt/price-pulse

# 自动创建全部 14 张业务表：
# 核心雷达：users, local_accounts, competitor_items, price_points, price_alerts, listing_drafts, ai_provider_configs
# 自动盯盘：monitor_tasks, monitor_hits, monitor_hit_prices, monitor_ingest_jobs, monitor_accounts, notification_channels, webhook_ingest_tokens
npx drizzle-kit push --config=src/db/drizzle.config.ts

# 构建生产前端静态文件到 dist/
npm run build

# 试运行检查（启动后按 Ctrl+C 退出，下一步交给 systemd 托管）
NODE_ENV=production node server.ts
```

另开终端验证健康探针：
```bash
curl -s http://127.0.0.1:3000/api/health
# 正常应返回：{"ok":true}
```

### 2.6 配置 systemd 常驻守护进程

```bash
sudo tee /etc/systemd/system/price-pulse.service > /dev/null <<'EOF'
[Unit]
Description=PricePulse Radar Web & API Service
After=network.target postgresql.service

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=/opt/price-pulse
Environment=NODE_ENV=production
EnvironmentFile=/opt/price-pulse/.env
ExecStart=/usr/bin/node /opt/price-pulse/server.ts
Restart=always
RestartSec=3
StandardOutput=journal
StandardError=journal

# 基础安全加固
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

# 将目录属主授予运行用户并启动服务
sudo chown -R www-data:www-data /opt/price-pulse
sudo chmod 600 /opt/price-pulse/.env
sudo systemctl daemon-reload
sudo systemctl enable --now price-pulse
sudo systemctl status price-pulse
```

### 2.7 配置 Nginx 反向代理与 HTTPS 证书

> 关键点：务必配置 `client_max_body_size 30m;`（支持批量截图上传）和 `proxy_read_timeout 180s;`（支持较慢的视觉/推理模型，防止 Nginx 默认 60 秒断连报 504）。

```bash
sudo tee /etc/nginx/sites-available/price-pulse > /dev/null <<'EOF'
server {
    listen 80;
    server_name your-domain.com;

    # 允许上传大体积截图/批量解析请求
    client_max_body_size 30m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # 放宽 AI 解析接口的读写超时（服务端第三方 AI 上限 120s）
        proxy_connect_timeout 15s;
        proxy_send_timeout 180s;
        proxy_read_timeout 180s;
    }
}
EOF

sudo ln -sf /etc/nginx/sites-available/price-pulse /etc/nginx/sites-enabled/price-pulse
sudo nginx -t && sudo systemctl reload nginx
```

使用 Certbot 自动签发免费 Let's Encrypt HTTPS 证书（需提前把域名 A 记录解析到本机公网 IP，且云安全组开放 80 / 443 端口）：
```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d your-domain.com
```

---

## 3. 可选方案：Docker Compose 一键部署

如果你习惯容器化管理，可在服务器项目目录下创建以下两个文件（建议不提交含真实密码的 `.env`）。

### `Dockerfile`
```dockerfile
FROM node:22-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm config set registry https://registry.npmmirror.com && npm ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm config set registry https://registry.npmmirror.com && npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY server.ts ./
COPY server ./server
COPY src ./src
COPY scripts ./scripts
EXPOSE 3000
CMD ["node", "server.ts"]
```

### `docker-compose.yml`
```yaml
services:
  postgres:
    image: postgres:16-alpine
    restart: always
    environment:
      POSTGRES_USER: pricepulse
      POSTGRES_PASSWORD: ${SQL_PASSWORD}
      POSTGRES_DB: pricepulse
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U pricepulse -d pricepulse"]
      interval: 5s
      timeout: 5s
      retries: 10

  app:
    build: .
    restart: always
    depends_on:
      postgres:
        condition: service_healthy
    env_file:
      - .env
    environment:
      SQL_HOST: postgres
      SQL_PORT: "5432"
      PORT: "3000"
    ports:
      - "127.0.0.1:3000:3000"

volumes:
  pgdata:
```

首次启动并初始化表结构：
```bash
docker compose up -d --build
# 使用临时命令执行表结构同步
docker compose run --rm app npx drizzle-kit push --config=src/db/drizzle.config.ts
```

---

## 4. 首次登录与国内 AI 模型配置指南

1. 访问 `https://your-domain.com`，切换到 **「快速注册」** 创建第一个账号（用户名或常用邮箱 + 6 位以上密码）。
2. 进入左侧 **「AI 接入配置」**，开启「启用第三方 AI」，按需选择国内直连的多模态视觉模型（因为纯国内部署未配置 `GEMINI_API_KEY`，建议直接选支持识图的模型，这样单图/批量截图识别都能 100% 脱离 Google 运行）：
   - **通义千问 DashScope（推荐）**：地址 `https://dashscope.aliyuncs.com/compatible-mode/v1`，模型 `qwen-vl-max` 或 `qwen-vl-plus`
   - **硅基流动 SiliconFlow**：地址 `https://api.siliconflow.cn/v1`，模型 `Qwen/Qwen2.5-VL-72B-Instruct`
   - **Moonshot Kimi**：地址 `https://api.moonshot.cn/v1`，模型填接口支持的视觉/快速模型
   - **DeepSeek**：地址 `https://api.deepseek.com/v1`，模型 `deepseek-chat`（纯文本解析、文案拆解、上架文案生成极快；若无 Gemini 兜底，纯文本模式粘贴商品描述即可）
3. 点击 **「测试连接」** 确认返回 `HTTP 200`，再点 **「加密并保存配置」**。

---

## 5. 日常维护手册

### 5.1 版本更新与发布流程
```bash
cd /opt/price-pulse
sudo -u www-data git pull origin main
sudo -u www-data npm ci
# 如果涉及表结构或唯一索引变更，若是从旧版本升级请先参考下方 5.7 节执行去重，再同步 schema
sudo -u www-data npx drizzle-kit push --config=src/db/drizzle.config.ts
sudo -u www-data npm run build
sudo systemctl restart price-pulse

# 验证服务状态与探活
sudo systemctl status price-pulse --no-pager
curl -s http://127.0.0.1:3000/api/health
```

### 5.2 PostgreSQL 每日自动备份与数据恢复

创建备份脚本 `/usr/local/bin/backup-price-pulse.sh`：
```bash
sudo tee /usr/local/bin/backup-price-pulse.sh > /dev/null <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="/var/backups/price-pulse"
mkdir -p "$BACKUP_DIR"

# 从 .env 读取数据库连接信息
set -a
source /opt/price-pulse/.env
set +a

STAMP=$(date +"%Y%m%d_%H%M%S")
OUT_FILE="${BACKUP_DIR}/pricepulse_${STAMP}.sql.gz"

PGPASSWORD="$SQL_PASSWORD" pg_dump \
  -h "$SQL_HOST" \
  -p "${SQL_PORT:-5432}" \
  -U "$SQL_USER" \
  "$SQL_DB_NAME" | gzip > "$OUT_FILE"

# 自动清理 14 天前的旧备份
find "$BACKUP_DIR" -name "pricepulse_*.sql.gz" -mtime +14 -delete
echo "[$(date)] Backup completed: $OUT_FILE"
EOF

sudo chmod +x /usr/local/bin/backup-price-pulse.sh
```

配置 `crontab` 每天凌晨 03:30 自动备份：
```bash
(sudo crontab -l 2>/dev/null; echo "30 3 * * * /usr/local/bin/backup-price-pulse.sh >> /var/log/price-pulse-backup.log 2>&1") | sudo crontab -
```

**从备份恢复数据**（谨慎操作，会覆盖当前表数据）：
```bash
set -a && source /opt/price-pulse/.env && set +a
gunzip -c /var/backups/price-pulse/pricepulse_20261128_033000.sql.gz | \
  PGPASSWORD="$SQL_PASSWORD" psql -h "$SQL_HOST" -p "${SQL_PORT:-5432}" -U "$SQL_USER" -d "$SQL_DB_NAME"
```

### 5.3 日志查看与常用运维命令

```bash
# 实时查看应用运行日志（含 AI 调用错误、鉴权异常）
sudo journalctl -u price-pulse -f -n 100

# 查看 Nginx 访问与报错日志
sudo tail -f /var/log/nginx/error.log

# 查看磁盘与内存占用
df -h && free -h

# 查看数据库各表行数与异步入库队列健康度
set -a && source /opt/price-pulse/.env && set +a
PGPASSWORD="$SQL_PASSWORD" psql -h "$SQL_HOST" -p "${SQL_PORT:-5432}" -U "$SQL_USER" -d "$SQL_DB_NAME" -c "
SELECT 'users' AS tbl, count(*) FROM users
UNION ALL SELECT 'local_accounts', count(*) FROM local_accounts
UNION ALL SELECT 'competitor_items', count(*) FROM competitor_items
UNION ALL SELECT 'price_points', count(*) FROM price_points
UNION ALL SELECT 'price_alerts', count(*) FROM price_alerts
UNION ALL SELECT 'ai_provider_configs', count(*) FROM ai_provider_configs
UNION ALL SELECT 'monitor_tasks', count(*) FROM monitor_tasks
UNION ALL SELECT 'monitor_hits', count(*) FROM monitor_hits
UNION ALL SELECT 'monitor_hit_prices', count(*) FROM monitor_hit_prices
UNION ALL SELECT 'monitor_ingest_jobs', count(*) FROM monitor_ingest_jobs
UNION ALL SELECT 'notification_channels', count(*) FROM notification_channels;
"
```

### 5.4 常见故障排查表

| 现象 | 常见原因 | 解决方法 |
|---|---|---|
| 上传截图时报错 `413 Request Entity Too Large` | Nginx 默认上传上限仅 `1m` | 检查 Nginx 配置中 `client_max_body_size 30m;` 并执行 `sudo nginx -t && sudo systemctl reload nginx` |
| AI 解析 60 秒后报 `504 Gateway Time-out` | Nginx 默认 `proxy_read_timeout` 为 60s，低于服务端 120s 上限 | 确认 Nginx `proxy_read_timeout 180s;` 已生效，或切换更快的视觉模型 |
| 重启服务后之前登录的本地账号掉了 | `.env` 未设置固定的 `SESSION_SIGNING_SECRET` | 在 `.env` 中填入固定 64 位随机串并重启 `price-pulse` |
| 提示「无法解密已保存的第三方 API Key」 | 迁移服务器后 `.env` 的 `AI_KEY_ENCRYPTION_SECRET` 与旧机不一致 | 恢复旧机的 `AI_KEY_ENCRYPTION_SECRET`，或在页面「AI 接入配置」中重新输入 API Key 并保存 |
| 截图解析提示「当前模型不支持识图」且无内置兜底 | 纯国内环境未配置 `GEMINI_API_KEY`，且第三方配置了纯文本模型 | 在「AI 接入配置」中改用多模态视觉模型（如 `qwen-vl-max`），或改为直接粘贴商品文本解析 |
| 忘记本地账号密码需要管理员重置 | 密码以加盐 `scrypt` 哈希存储，无法反推明文 | 在服务器执行下方一键重置脚本 |

**管理员命令行重置本地账号密码**：
```bash
cd /opt/price-pulse
set -a && source .env && set +a
node -e "
const crypto = require('crypto');
const { Pool } = require('pg');
const username = process.argv[1].trim().toLowerCase();
const newPwd = process.argv[2];
const salt = crypto.randomBytes(16).toString('hex');
const hash = 'scrypt:' + salt + ':' + crypto.scryptSync(newPwd, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
const pool = new Pool({ host: process.env.SQL_HOST, port: Number(process.env.SQL_PORT) || 5432, user: process.env.SQL_USER, password: process.env.SQL_PASSWORD, database: process.env.SQL_DB_NAME });
pool.query('UPDATE local_accounts SET password_hash = \$1, updated_at = NOW() WHERE username = \$2', [hash, username])
  .then((r) => { console.log('Updated rows:', r.rowCount); pool.end(); });
" "要重置的用户名" "新密码(至少6位)"
```

### 5.5 上线安全自检清单
- [ ] 云服务器安全组仅对外开放 `80`、`443`（和限 IP 的 `22`），**禁止**对外开放 `3000` 和 `5432` 端口。
- [ ] `/opt/price-pulse/.env` 权限为 `600`，且不在 Git 仓库中。
- [ ] 已异地备份 `.env` 中的 `AI_KEY_ENCRYPTION_SECRET` 与 `SQL_PASSWORD`。
- [ ] HTTPS 证书已开启自动续期（`sudo certbot renew --dry-run` 验证通过）。
- [ ] 已手动运行一次 `/usr/local/bin/backup-price-pulse.sh` 确认 `/var/backups/price-pulse/` 正常生成 `.sql.gz` 文件。

### 5.6 可选：开启服务端 Playwright 定时自动巡检（自动盯盘模块）

「自动盯盘监控」默认采用 **Webhook + 浏览器油猴脚本 / 本地 Node 代理** 混合采集模式，无需服务器安装浏览器即可运行。若你希望在国内云服务器上直接定时抓取闲鱼网页版，可按以下 3 步开启可选的 Playwright 引擎：

```bash
cd /opt/price-pulse
# 1. 安装 Playwright 及无头 Chromium 与系统依赖
sudo -u www-data npm install playwright
sudo npx playwright install chromium
sudo npx playwright install-deps chromium

# 2. 在 .env 中开启开关
echo 'ENABLE_PLAYWRIGHT_MONITOR="true"' | sudo tee -a /opt/price-pulse/.env

# 3. 重启服务
sudo systemctl restart price-pulse
```

随后在前端 **「自动盯盘监控 → 凭据与采集接入」** 中录入加密的闲鱼网页版 Cookie，并在 **「降价提醒中心 → 外部消息推送通道」** 配置企业微信、钉钉、飞书或 Bark 即可实现 24 小时无人值守巡检与推送。

### 5.7 升级迁移：盯盘去重索引与价格历史回填

如果从旧版本升级到包含「异步入库队列与价格历史」的新版本，建议按顺序执行以下 3 步：

```bash
cd /opt/price-pulse
set -a && source .env && set +a

# 1. 唯一索引生效前先清理历史重复的 monitor_hits（幂等安全）
PGPASSWORD="$SQL_PASSWORD" psql -h "$SQL_HOST" -p "${SQL_PORT:-5432}" -U "$SQL_USER" -d "$SQL_DB_NAME" -f scripts/dedupe-monitor-hits.sql

# 2. 推送最新 Drizzle 表结构（新增 monitor_hit_prices、monitor_ingest_jobs 与唯一索引）
sudo -u www-data npx drizzle-kit push --config=src/db/drizzle.config.ts

# 3. 为历史命中记录回填首条价格历史与首次/最近出现时间（Node 22 原生支持运行 .ts，无需额外安装 tsx）
sudo -u www-data node scripts/backfill-monitor-hit-history.ts
```

可选异步入库队列环境变量（均带默认值）：
- `INGEST_MAX_ITEMS_PER_REQUEST=200`：单次 Webhook 最大接收条数（超出返回 `413`）
- `INGEST_RATE_LIMIT_PER_5MIN=300` / `INGEST_ITEMS_PER_5MIN=3000`：5 分钟窗口限流
- `INGEST_WORKER_CONCURRENCY=2`：后台异步 Worker 并发度（同用户严格串行）
- `MONITOR_MISS_THRESHOLD=3`：完整快照模式（`snapshot: true`）下连续未出现判定疑似下架的次数



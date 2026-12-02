# SPEC.md — 校园磨合地图（全国高校通用开源版）完整规格书

本规格书完整定义了「校园磨合地图」的数据模型、配置契约、核心 API、前端交互以及 0 元云端长期运行方案。任何高校同学都可以直接将本文件与 `AGENTS.md`、`campuses.example.json` 交给任意 AI / Coding Agent，从零构建或定制本校版本。

---

## 1. 产品能力与锁定决策

| 维度 | 锁定方案 |
| :--- | :--- |
| **学校与校区适配** | 100% 由 `shared/campuses.json` 驱动，支持 **1 个或多个校区**（含异地分校区），零代码硬编码 |
| **访问权限** | 浏览、搜索、分类筛选、投票、排行榜、本机屏蔽均**免登录**；发点与申请修改需轻账号 |
| **账号机制** | 免邮箱、免验证码，仅“唯一昵称（2~20 字）+ 密码（≥6 位）”，bcrypt（`rounds=10`）+ JWT（Bearer + HttpOnly Cookie） |
| **核心交互** | 移动端优先，打开即看地图与底部“离我最近”卡片流；支持新旧楼名别名搜索、分享直达 `/?pin=<id>` |
| **底图与国内直连** | Leaflet + OSM 原生 WGS-84 瓦片，经后端 `/api/tiles/{z}/{x}/{y}.png` 同域缓存转发（按校区围栏外扩动态白名单）；可选校园 AR 全景外链（未配则隐藏） |
| **发点与图片隐私** | 拖图十字准星 + 蓝虚线围栏校验；**拍照选填**；前端 Canvas 转 WebP（缩略图 ≤400px/≤80KB、原图 ≤1280px/≤300KB）并去 EXIF |
| **双版本众包修改** | 任意登录用户可对已有标点提交修改版；详情页**同时展示原版与最新修改版**对照；同一标点修改后 **7 天内不可再改** |
| **时效与众包风控** | 默认长期有效，仅 `is_temporary=true` 14 天后提示“可能过期”；≥3 次“已失效”自动标灰；≥2 次举报（同 IP 防重）自动临时隐藏 |
| **公众监督与屏蔽** | 贡献与监督排行榜（按获赞数 / 标点数双排序，透明展示失效与隐藏数）；支持本机 `localStorage` 手动屏蔽单点或作者并随时恢复 |
| **管理后台** | `/admin` 图片瀑布流审核页，单管理员密码（`X-Admin-Token`）或管理员 JWT 进入，支持按“被举报 / 已失效 / 最新发布”处理与彻底删图 |
| **0 元长期运行** | 单容器 `Dockerfile` + `render.yaml`（Render Free 新加坡）+ Supabase Storage（图床 + 私有桶 SQLite 实时与每日快照 + 低频保活）+ UptimeRobot |

---

## 2. 推荐项目目录结构

```text
campus-mohe-map/
├── AGENTS.md                        # AI / Coding Agent 开发规则
├── SPEC.md                          # 本完整规格书
├── Dockerfile                       # 前后端合体单容器生产镜像
├── render.yaml                      # Render Free 一键 Blueprint 配置
├── shared/
│   └── campuses.json                # 唯一需要改动的学校配置文件（校区、围栏、别名、文案）
├── backend/
│   ├── app/
│   │   ├── main.py                  # FastAPI 入口、CORS、生命周期、单容器前端 SPA 托管
│   │   ├── config.py                # 环境变量配置（含纯标准库 .env 读取）
│   │   ├── db.py                    # SQLite WAL 初始化与 5 张表 DDL
│   │   ├── db_sync.py               # 可选私有 S3 桶 SQLite 快照恢复/防抖同步/每日归档/保活心跳
│   │   ├── auth.py                  # bcrypt(rounds=10) + JWT + X-Admin-Token 鉴权
│   │   ├── rate_limit.py            # 纯内存滑动窗口限流器（防刷号/防爆破/防连点举报）
│   │   ├── storage.py               # StorageProvider 抽象（Local / S3 兼容）
│   │   ├── seed.py                  # 可选演示数据生成与 --clear 一键清理脚本
│   │   └── routers/
│   │       ├── system.py            # /api/health, /api/config
│   │       ├── auth.py              # /api/auth/register, login, me, logout
│   │       ├── pins.py              # /api/pins, revisions, vote, report, /api/leaderboard
│   │       ├── admin.py             # /api/admin/pins (GET / PATCH / DELETE)
│   │       ├── tiles.py             # /api/tiles/{z}/{x}/{y}.png 同域 OSM 瓦片缓存转发
│   │       └── media.py             # /api/media/{key:path} 同域 S3 图片代理与磁盘缓存
│   ├── scripts/
│   │   └── import_real_pins.py      # 可选实拍批量导入脚本（支持 --dry-run）
│   ├── .env.example
│   └── requirements.txt
├── deploy/
│   ├── Caddyfile                    # 可选：迁往自有云主机时的自动 HTTPS 配置
│   └── backup_sqlite.py             # 可选：SQLite WAL 在线热备脚本
└── frontend/
    ├── index.html                   # 支持 Vite 构建期从 shared/campuses.json 自动注入标题与 OG 描述
    ├── vite.config.ts               # 开发代理 + 构建期标题注入插件
    ├── package.json
    └── src/
        ├── main.tsx                 # 轻量路径路由（/ 与 /admin）
        ├── data/campuses.ts         # 动态校区类型、默认排序与边界计算工具
        ├── services/                # api.ts, geo.ts, imageCompress.ts, blocked.ts
        ├── pages/                   # HomePage.tsx, AdminPage.tsx
        └── components/              # MapView, CampusSwitcher, SearchFilterBar, NearbySheet,
                                     # PinDetailSheet, CreatePinModal, EditPinModal, AuthModal,
                                     # ReportModal, LeaderboardModal, BlockedPinsModal,
                                     # AboutModal, MapFabs, ImageLightbox, Toast, ErrorBoundary
```

---

## 3. 通用配置契约（`shared/campuses.json`）

后端 `/api/config` 按文件修改时间缓存读取此文件；前端静态打包一份作为离线兜底，并在启动时从 `/api/config` 刷新。完整字段示例见 `campuses.example.json`：

- **必填字段**：
  - `project_name`：站点全称（如 `"示例大学磨合地图"`）
  - `campuses`：校区对象字典，键名为自定义短 ID（1~32 字符，如 `main`、`east`），每项含 `id`、`name`、`short_name`、`address`、`center: [lat, lng]`、`default_zoom`、`bounds: { south, west, north, east }`（**全部使用 WGS-84 坐标**）
  - `categories`：分类数组，每项含 `id`、`label`、`color`
- **推荐可选字段（未填均有优雅兜底）**：
  - `school_name`：学校名称（如 `"示例大学"`）
  - `short_title`：移动端顶栏短标题（默认 `"磨合地图"`）
  - `site_subtitle`：关于弹窗副标题（未填自动按校区名拼接）
  - `site_description`：网页 `<meta description>` 与分享摘要
  - `about_text`：社区公约与免责声明正文（未填自动按 `project_name` 生成通用公约）
  - `search_placeholder`：搜索框提示语（未填自动从当前校区 `building_aliases` 抽取示例）
  - `nickname_placeholder`：注册昵称输入框提示（默认 `"例如：校园指路人"`）
  - `campus_order`：校区切换显示顺序数组（默认按 `campuses` 键序）
  - `default_campus`：默认打开的校区 ID（默认第一个校区）
  - `ar_panorama_url`：可选校园 AR/全景外链，**留空字符串则前端自动隐藏入口按钮**
  - `ar_panorama_label`：全景按钮文案（默认 `"AR 全景"`）
  - `tile_padding_deg`：瓦片代理允许外扩度数（默认 `0.04`，约 4.4km）
  - `building_aliases`：按校区 ID 分组的新旧楼名/俗称词典 `{ "<campus_id>": [{ "canonical": "...", "aliases": ["..."] }] }`

---

## 4. SQLite 数据库 Schema（5 张表）

初始化时必须执行 `PRAGMA journal_mode = WAL;`、`PRAGMA foreign_keys = ON;` 与 `PRAGMA busy_timeout = 5000;`。

```sql
CREATE TABLE IF NOT EXISTS users (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    username       TEXT    NOT NULL UNIQUE CHECK (length(username) BETWEEN 2 AND 20),
    password_hash  TEXT    NOT NULL,
    role           TEXT    NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at     TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS pins (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    campus            TEXT    NOT NULL CHECK (length(trim(campus)) BETWEEN 1 AND 32),
    lat               REAL    NOT NULL,
    lng               REAL    NOT NULL,
    category          TEXT    NOT NULL,
    floor_hint        TEXT,
    guide_text        TEXT    NOT NULL,
    thumb_url         TEXT    NOT NULL DEFAULT '',
    image_url         TEXT    NOT NULL DEFAULT '',
    is_temporary      INTEGER NOT NULL DEFAULT 0 CHECK (is_temporary IN (0, 1)),
    status            TEXT    NOT NULL DEFAULT 'published'
                      CHECK (status IN ('published', 'outdated', 'hidden')),
    helpful_count     INTEGER NOT NULL DEFAULT 0,
    outdated_count    INTEGER NOT NULL DEFAULT 0,
    author_id         INTEGER NOT NULL REFERENCES users(id),
    created_at        TEXT    NOT NULL,
    last_verified_at  TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pins_campus_status ON pins (campus, status);
CREATE INDEX IF NOT EXISTS idx_pins_category      ON pins (category);
CREATE INDEX IF NOT EXISTS idx_pins_author        ON pins (author_id);

CREATE TABLE IF NOT EXISTS pin_votes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    pin_id      INTEGER NOT NULL REFERENCES pins(id) ON DELETE CASCADE,
    voter_key   TEXT    NOT NULL,
    vote_type   TEXT    NOT NULL CHECK (vote_type IN ('helpful', 'outdated')),
    created_at  TEXT    NOT NULL,
    UNIQUE (pin_id, voter_key, vote_type)
);

CREATE TABLE IF NOT EXISTS reports (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    pin_id      INTEGER NOT NULL REFERENCES pins(id) ON DELETE CASCADE,
    reason      TEXT    NOT NULL CHECK (reason IN ('privacy', 'inaccurate', 'spam', 'duplicate')),
    detail      TEXT,
    status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    created_at  TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_pin_status ON reports (pin_id, status);

CREATE TABLE IF NOT EXISTS pin_revisions (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    pin_id         INTEGER NOT NULL REFERENCES pins(id) ON DELETE CASCADE,
    category       TEXT    NOT NULL,
    floor_hint     TEXT,
    guide_text     TEXT    NOT NULL,
    thumb_url      TEXT    NOT NULL DEFAULT '',
    image_url      TEXT    NOT NULL DEFAULT '',
    is_temporary   INTEGER NOT NULL DEFAULT 0 CHECK (is_temporary IN (0, 1)),
    editor_id      INTEGER NOT NULL REFERENCES users(id),
    edit_note      TEXT,
    created_at     TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pin_revisions_pin_created
    ON pin_revisions (pin_id, created_at DESC, id DESC);
```

---

## 5. 核心 API 契约

### 5.1 系统与静态代理接口
- `GET /api/health`：返回服务状态、`storage_mode`、`db_sync_enabled`、SQLite WAL 与 5 张表完整性，并触发 12 小时低频云端存储保活心跳。
- `GET /api/config`：返回 `shared/campuses.json`。
- `GET /api/tiles/{z}/{x}/{y}.png`：
  - 限制 `z ∈ [12, 19]`；将 `(z, x, y)` 反算为 WGS-84 瓦片边界，仅当与 `shared/campuses.json` 中**任意一个校区外扩 `tile_padding_deg` 后的矩形**相交时放行，越界返回 404；
  - 命中本地磁盘缓存（7 天 TTL）直接返回并下发 `Cache-Control`；未命中时带自定义 User-Agent 拉取上游 OSM（可设主备源），上游失败若存在过期旧缓存则降级返回。
- `GET /api/media/{key:path}`：仅允许 `pins/` 与 `revisions/` 前缀；命中本地 `media_cache` 直接返回 `max-age=31536000, immutable`；未命中则通过 `S3StorageProvider` 拉取并落盘缓存。

### 5.2 轻用户认证接口
- `POST /api/auth/register`（同 IP 每小时限 10 次）：`{ username, password }` → 校验昵称唯一（忽略大小写）→ bcrypt `rounds=10` → 返回 JWT 并种 HttpOnly Cookie。
- `POST /api/auth/login`（同 IP 每 10 分钟限 20 次）：`{ username, password }` → 校验并返回 JWT + Cookie。
- `GET /api/auth/me`：解析 Bearer Token 或 Cookie 返回当前用户。
- `POST /api/auth/logout`：清除 Cookie。

### 5.3 标点、修改、众包与排行榜接口
- `GET /api/pins`：查询参数 `campus`（动态校验是否在配置中）、`category`、`q`（结合 `building_aliases` 展开，同时匹配 `pins` 与 `pin_revisions` 文案及 `floor_hint`）、`lat`、`lng`（传入时计算 Haversine 球面距离 `distance_m` 并升序排序）。默认过滤 `status != 'hidden'`，附带每条标点的 `latest_revision`、`revision_count` 与 `edit_locked_until`。
- `GET /api/pins/{id}`：获取单个非隐藏标点详情（支持 `/?pin=<id>` 分享直达）。
- `POST /api/pins`（需登录，按北京时间自然日单用户默认限 10 条）：`multipart/form-data` 提交 `campus`, `lat`, `lng`, `category`, `guide_text`（5~100 字）, `floor_hint`（≤20 字，可选）, `is_temporary`, `thumb_file`（可选，≤80KB）, `image_file`（可选，≤300KB）。服务端动态校验校区围栏与图片魔数（WebP/JPEG/PNG）。
- `POST /api/pins/{id}/revisions`（需登录）：提交标点修改版（含可选 `edit_note` ≤60 字及可选新图）。**同一标点 7 天内禁止重复修改（返回 409 并提示解锁时间）**；需相对当前最新版本有实质修改或补图；入库后更新 `pins.last_verified_at`。
- `POST /api/pins/{id}/vote`（免登录）：`{ voter_key, vote_type }`（`voter_key` 匹配 `^(u:\d+|g:[A-Za-z0-9_-]{4,64})$`）。重复投票幂等拦截；`outdated_count >= 3` 时自动将 `published` 置为 `outdated`。
- `POST /api/pins/{id}/report`（免登录，同 IP 对同点 24h 限 1 次、全局 10 分钟限 10 次）：`{ reason, detail }`。`open` 举报数 `>= 2` 时自动将标点置为 `hidden`。
- `GET /api/leaderboard?sort=helpful|pins&limit=50`：返回各贡献者的有效标点数、获赞数、失效数、被隐藏数与补改次数，既鼓励贡献又便于公众监督。

### 5.4 管理员审核接口（Header `X-Admin-Token` 或管理员 JWT；密码错误同 IP 10 分钟错 10 次锁定）
- `GET /api/admin/pins?filter=reported|outdated|recent`：返回瀑布流所需数据、举报原因列表与三分组计数 `counts`。
- `PATCH /api/admin/pins/{id}`：支持修改 `status`（`published`/`hidden`）、`reset_outdated`（清零失效计数、删除旧 `outdated` 票并刷新 `last_verified_at`）、`resolve_reports`。
- `DELETE /api/admin/pins/{id}`：彻底删除标点（级联删除投票、举报与修改记录）并清理原图、缩略图及所有修改版图片文件和服务端媒体缓存。

---

## 6. 环境变量清单

| 变量名 | 说明 | 0 元云端推荐值 |
| :--- | :--- | :--- |
| `MOHE_JWT_SECRET` | JWT 签名密钥（≥32 位随机串） | Render 自动生成 |
| `MOHE_ADMIN_PASSWORD` | `/admin` 审核后台密码（≥16 位强密码） | 手动设置 |
| `MOHE_COOKIE_SECURE` | HTTPS 下设为 `true`，本地 HTTP 设 `false` | `true` |
| `MOHE_COOKIE_SAMESITE` | Cookie SameSite 策略 | `lax` |
| `MOHE_ENABLE_DOCS` | 是否暴露 `/docs` 与 OpenAPI | `false` |
| `MOHE_DAILY_PIN_LIMIT` | 单用户每日发点上限（冷启动采点期可临时设 `50`） | `10` |
| `MOHE_CORS_ORIGINS` | 允许跨域来源（单容器同域填线上域名即可） | `https://<你的域名>` |
| `MOHE_FRONTEND_DIST` | 单容器静态前端目录（Dockerfile 已预设） | `/app/frontend_dist` |
| `MOHE_STORAGE_MODE` | `local`（本地开发）或 `s3`（云端） | `s3` |
| `MOHE_S3_ENDPOINT` | S3 兼容端点 | `https://<ref>.supabase.co/storage/v1/s3` |
| `MOHE_S3_REGION` | 存储区域 | `ap-southeast-1` |
| `MOHE_S3_BUCKET` | 图床存储桶名 | `mohe-images` |
| `MOHE_S3_ACCESS_KEY` / `MOHE_S3_SECRET_KEY` | S3 访问密钥 | Supabase 生成 |
| `MOHE_S3_PUBLIC_BASE_URL` | 图片访问前缀（强烈建议走同域缓存代理） | `/api/media` |
| `MOHE_S3_FORCE_PATH_STYLE` | 兼容 Supabase / MinIO 路径风格 | `true` |
| `MOHE_DB_BACKUP_BUCKET` | **私有（Private）** SQLite 快照桶名 | `mohe-backups` |
| `MOHE_DB_BACKUP_S3_KEY` | 快照对象键名（同时自动每日存 `daily/` 归档） | `sqlite/mohe.db` |
| `MOHE_DB_BACKUP_DEBOUNCE_SECONDS` | 写操作后防抖上传秒数 | `8` |
| `MOHE_TILE_USER_AGENT` | 可选：覆盖发往 OSM 的 User-Agent | `CampusMoheMap/1.0` |

---

## 7. 推荐 5 轮构建路线图（从 0 自建时使用）

1. **Round 1（骨架 + 地图 + 瓦片代理）**：搭建 monorepo 目录、FastAPI + SQLite WAL 5 张表初始化、读取 `shared/campuses.json`、实现 `/api/tiles/{z}/{x}/{y}.png` 动态围栏缓存代理，以及移动端优先的 React + Leaflet 地图页（动态单/多校区切换、定位降级、可选 AR 外链、空态抽屉）。
2. **Round 2（标点浏览 + 聚合 + 别名搜索）**：实现 `GET /api/pins`、`GET /api/pins/{id}`、`seed.py` 通用演示数据、MarkerCluster 聚合、底部“离我最近”卡片流、分类筛选、楼名别名搜索与详情抽屉（含全屏缩放与分享链接直达）。
3. **Round 3（轻注册 + 选点发点 + 图床抽象）**：实现免邮箱注册/登录（bcrypt `rounds=10`）、拖图十字准星 + 蓝虚线围栏校验、前端 Canvas 转 WebP 去 EXIF（拍照选填）、`POST /api/pins` 与 `StorageProvider`（Local + S3）。
4. **Round 4（众包自洁 + 双版本修改 + 排行榜 + 本地屏蔽 + `/admin`）**：实现投票防刷与失效标灰、同 IP 限流举报自动隐藏、双版本修改与 7 天冷却、贡献监督排行榜、本机屏蔽单点/作者与「已屏蔽」管理弹窗、关于/公约弹窗、瀑布流式 `/admin` 审核后台。
5. **Round 5（0 元长期运行打包与验收）**：补齐 `Dockerfile`、单容器 SPA fallback、`/api/media` 同域缓存代理、`db_sync.py` 私有桶快照与每日归档、限流防刷、`render.yaml` 与全链路冒烟测试。

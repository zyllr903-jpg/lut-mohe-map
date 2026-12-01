# SPEC.md — 兰理磨合地图 MVP 需求与架构规格书

## 1. 项目概览与锁定决策

| 维度 | 锁定方案 |
| :--- | :--- |
| **覆盖范围** | 兰州理工大学两校区：兰工坪校区（`lgp`）、彭家坪校区（`pjp`） |
| **访问权限** | 暂不限校内；浏览/搜索/投票免登录，标点需轻注册登录 |
| **账号机制** | 无需邮箱，仅“自定义昵称（唯一）+ 密码”快速注册登录 |
| **核心交互** | 偏向“到了地方再看”——移动端优先，自动定位校区 + 底部“离我最近”卡片流 |
| **底图方案** | Leaflet + OSM 主底图，角落提供 720yun AR 全景外链入口 |
| **信息时效** | 校车点、卫生间、楼门入口等默认长期固定（不自动衰减）；仅勾选“临时通知”的点位 14 天后标灰提示 |
| **图片存储** | 前端转 WebP（缩略图 ≤ 80KB / 原图 ≤ 300KB）并清除 EXIF；后端抽象 `StorageProvider` 适配本地开发与免费 S3/R2 |
| **后台与风控** | 单管理员密码访问 `/admin`；同一标点 ≥3 次“已失效”自动标灰，≥2 次举报自动临时隐藏 |

## 2. 推荐项目目录结构

```text
lut-mohe-map/
├── AGENTS.md                 # Antigravity 项目常驻规则
├── SPEC.md                   # 本规格书
├── shared/
│   └── campuses.json         # 两校区配置、分类枚举、新旧楼名别名词典
├── backend/
│   ├── app/
│   │   ├── main.py           # FastAPI 入口、CORS、静态文件挂载
│   │   ├── config.py         # 环境变量配置（JWT密钥、管理员密码、存储模式）
│   │   ├── db.py             # SQLite 连接与建表初始化（开启 WAL）
│   │   ├── auth.py           # 密码哈希（bcrypt）与 JWT 工具
│   │   ├── storage.py        # StorageProvider 抽象（Local / S3-R2）
│   │   └── routers/          # auth.py, pins.py, admin.py
│   ├── data/                 # SQLite 数据库文件与本地开发上传图片（gitignore）
│   └── requirements.txt
└── frontend/
    ├── src/
    │   ├── components/       # MapView, NearbySheet, PinDetailSheet, CreatePinModal
    │   ├── pages/            # HomePage, AdminPage
    │   ├── services/         # api.ts, imageCompress.ts, geo.ts
    │   └── data/             # 引用 shared/campuses.json
    └── package.json
```

## 3. SQLite 数据库 Schema

初始化时执行 `PRAGMA journal_mode=WAL;` 与 `PRAGMA foreign_keys=ON;`。

### 3.1 `users`（轻用户表）

| 字段 | 类型 | 约束与说明 |
| :--- | :--- | :--- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `username` | TEXT | NOT NULL UNIQUE（自定义昵称，2~20 字符） |
| `password_hash` | TEXT | NOT NULL（bcrypt 哈希） |
| `role` | TEXT | NOT NULL DEFAULT `'user'`（`user` / `admin`） |
| `created_at` | TEXT | NOT NULL（ISO-8601 UTC 时间） |

### 3.2 `pins`（微观指引标点表）

| 字段 | 类型 | 约束与说明 |
| :--- | :--- | :--- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `campus` | TEXT | NOT NULL（`lgp` 或 `pjp`） |
| `lat` | REAL | NOT NULL（WGS-84 纬度） |
| `lng` | REAL | NOT NULL（WGS-84 经度） |
| `category` | TEXT | NOT NULL（见 `campuses.json` 分类键名） |
| `floor_hint` | TEXT | NULLABLE（如 `B1`、`1F`、`2F`、`侧门`） |
| `guide_text` | TEXT | NOT NULL（5~100 字一句话指引） |
| `thumb_url` | TEXT | NOT NULL（缩略图 URL） |
| `image_url` | TEXT | NOT NULL（原图 URL） |
| `is_temporary` | INTEGER | NOT NULL DEFAULT `0`（`0` 常驻 / `1` 临时通知） |
| `status` | TEXT | NOT NULL DEFAULT `'published'`（`published` / `outdated` / `hidden`） |
| `helpful_count` | INTEGER | NOT NULL DEFAULT `0` |
| `outdated_count` | INTEGER | NOT NULL DEFAULT `0` |
| `author_id` | INTEGER | NOT NULL REFERENCES `users(id)` |
| `created_at` | TEXT | NOT NULL |
| `last_verified_at` | TEXT | NOT NULL |

### 3.3 `pin_votes`（众包反馈与防刷票表）

| 字段 | 类型 | 约束与说明 |
| :--- | :--- | :--- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `pin_id` | INTEGER | NOT NULL REFERENCES `pins(id)` ON DELETE CASCADE |
| `voter_key` | TEXT | NOT NULL（登录为 `u:<user_id>`，游客为 `g:<local_uuid>`） |
| `vote_type` | TEXT | NOT NULL（`helpful` / `outdated`） |
| `created_at` | TEXT | NOT NULL |

- 唯一索引：`UNIQUE(pin_id, voter_key, vote_type)`

### 3.4 `reports`（举报表）

| 字段 | 类型 | 约束与说明 |
| :--- | :--- | :--- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `pin_id` | INTEGER | NOT NULL REFERENCES `pins(id)` ON DELETE CASCADE |
| `reason` | TEXT | NOT NULL（`privacy` / `inaccurate` / `spam` / `duplicate`） |
| `detail` | TEXT | NULLABLE |
| `status` | TEXT | NOT NULL DEFAULT `'open'`（`open` / `resolved`） |
| `created_at` | TEXT | NOT NULL |

## 4. 核心 API 契约

### 4.1 认证接口
- `POST /api/auth/register`：`{ username, password }` → 创建用户并返回 JWT。
- `POST /api/auth/login`：`{ username, password }` → 校验并返回 JWT。
- `GET /api/auth/me`：返回当前登录用户信息。

### 4.2 标点与浏览接口
- `GET /api/pins`：支持查询参数 `campus`、`category`、`q`（关键词，前端结合别名词典展开匹配）、`lat`、`lng`（传入时返回 `distance_m` 并支持按距离升序排序）。默认不返回 `status='hidden'` 的点位。
- `GET /api/pins/{id}`：获取单个标点详情（支持分享链接直达）。
- `POST /api/pins`（需登录，单用户每日限 10 条）：`multipart/form-data` 提交 `campus`, `lat`, `lng`, `category`, `floor_hint`, `guide_text`, `is_temporary`, `thumb_file`, `image_file`。服务端校验地理围栏、图片大小与格式后入库。

### 4.3 众包纠错与举报接口
- `POST /api/pins/{id}/vote`：`{ voter_key, vote_type }`。当 `outdated_count >= 3` 时自动将标点状态置为 `outdated`。
- `POST /api/pins/{id}/report`：`{ reason, detail }`。当同一标点 `open` 状态举报数 `>= 2` 时，自动将标点置为 `hidden`（先隐后审）。

### 4.4 管理员接口（Header 传 `X-Admin-Token` 或管理员 JWT）
- `GET /api/admin/pins?filter=reported|outdated|recent`：按图片瀑布流所需字段返回待审/最新标点。
- `PATCH /api/admin/pins/{id}`：支持修改 `status`（恢复 `published` / 隐藏 `hidden`）或重置 `outdated_count` 与 `last_verified_at`。
- `DELETE /api/admin/pins/{id}`：彻底删除标点及对应图片文件。

## 5. 四轮开发路线图

- **Round 1（首轮）**：搭建 monorepo 项目骨架、FastAPI + SQLite 初始化、核验两校区 OSM 坐标与围栏、完成移动端优先的 React + Leaflet 基础地图页（含双校区一键切换、定位按钮、AR 全景外链与空态附近抽屉）。
- **Round 2**：打通 `GET /api/pins` 与种子测试数据、接入 MarkerCluster 聚合、实现底部“离我最近”卡片流、分类筛选、新旧楼名别名搜索与点击标点详情抽屉（含图片全屏缩放）。
- **Round 3**：实现免邮箱注册登录、拖图十字准星选点 + 围栏校验、前端 WebP 压缩去 EXIF、`POST /api/pins` 上传闭环与 `StorageProvider`（先跑通本地存储，预留 R2 配置）。
- **Round 4**：接入“有用/已失效”防刷票、举报自动隐藏逻辑、瀑布流式 `/admin` 管理页与移动端真机/微信兼容性微调。

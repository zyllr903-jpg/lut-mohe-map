# 兰理磨合地图（LUT Mohe Map）

兰州理工大学兰工坪 / 彭家坪校区的轻量级众包微观指路地图。规则见 [AGENTS.md](AGENTS.md)，规格见 [SPEC.md](SPEC.md)。

当前进度：**Round 4 完成 + 0 元云端试验版部署收尾就绪**（免登录“有用/已失效”防刷票与自动标灰、举报累计自动隐藏、轻量关于/社区公约弹窗、瀑布流式 `/admin` 审核后台、单容器托管、可选 SQLite 云端快照防丢与实拍冷启动脚本）。

## 目录

```text
shared/campuses.json   两校区配置（已按 OSM 核验 WGS-84 中心点与围栏）
backend/               FastAPI + SQLite（WAL）
frontend/              React + Vite + TypeScript + Leaflet
```

## 本地运行

后端（需 Python 3.11+）：

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m app.db                 # 可选：手动初始化数据库（启动时也会自动执行）
.\.venv\Scripts\python.exe -m app.seed               # 可选：写入 Round 2 两校区种子测试数据与本地示例图
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

前端（需 Node 20+）：

```powershell
cd frontend
npm install
npm run dev        # http://localhost:5173 ，/api 自动代理到 127.0.0.1:8000
```

## 已有接口

| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| GET | `/api/health` | 服务与数据库状态（journal_mode、四张表是否齐全） |
| GET | `/api/config` | 返回 `shared/campuses.json`（按文件修改时间缓存，改文件无需重启） |
| GET | `/api/pins` | 查询标点列表（支持 `campus`、`category`、`q` 别名展开、`lat`、`lng` 距离排序） |
| GET | `/api/pins/{id}` | 获取单个标点详情（前端通过 `/?pin=<id>` 分享直达） |
| POST | `/api/auth/register` | 免邮箱注册（昵称 + 密码，返回 JWT） |
| POST | `/api/auth/login` | 昵称 + 密码登录（返回 JWT） |
| GET | `/api/auth/me` | 获取当前登录用户信息 |
| POST | `/api/pins` | 发布新标点（需登录，每日限 10 条，校验围栏与 WebP/图片大小格式） |
| POST | `/api/pins/{id}/vote` | 免登录/登录防刷票“有用/已失效”投票（累计 ≥ 3 次已失效自动标灰） |
| POST | `/api/pins/{id}/report` | 众包举报（`privacy`/`inaccurate`/`spam`/`duplicate`，累计 ≥ 2 条 open 举报自动隐藏） |
| GET | `/api/admin/pins` | 管理员瀑布流审核列表（`filter=reported\|outdated\|recent`，需 `X-Admin-Token` 或管理员 JWT） |
| PATCH | `/api/admin/pins/{id}` | 管理员恢复正常（重置失效/解决举报）或临时隐藏 |
| DELETE | `/api/admin/pins/{id}` | 管理员彻底删除标点及对应缩略图与原图文件 |

可选环境变量参见 [backend/.env.example](backend/.env.example) 与 [frontend/.env.example](frontend/.env.example)（支持自动读取 `backend/.env`）。

## 0 元云端试验版与运维脚本

- **0 元试验版部署手册**：见 [docs/deploy-checklist.md](docs/deploy-checklist.md)（Render Free 单容器 + Supabase 免信用卡 S3 图床 & 私有桶 SQLite 快照防丢 + UptimeRobot 保活，附微信真机验收与校园冷启动推广建议）。
- **单容器部署模板**：根目录 [Dockerfile](Dockerfile)、[render.yaml](render.yaml)，未来迁往云主机可用 [deploy/Caddyfile](deploy/Caddyfile) 自动 HTTPS。
- **一键清空 Round 2 占位测试数据**：`python -m app.seed --clear`（支持 `--dry-run` 预检，不动真实用户数据）。
- **SQLite WAL 安全热备**：`python deploy/backup_sqlite.py`（使用 SQLite Online Backup API + 完整性校验）。
- **可选实拍批量导入**：`python backend/scripts/import_real_pins.py --input <json> --dry-run`（与 [docs/pin-collection-templates.json](docs/pin-collection-templates.json) 字段对齐）。

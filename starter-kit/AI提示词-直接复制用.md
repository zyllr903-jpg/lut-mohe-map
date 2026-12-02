# 校园磨合地图 · AI / Agent 可直接复制提示词大全

> **使用说明**：下面提供了 **3 种场景**的现成提示词，全部兼容 **Antigravity、Cursor、Claude Code、Codex、Windsurf、Trae** 等任意编程 Agent，以及 **ChatGPT、DeepSeek、Kimi** 等网页 AI。
> 复制时只需把 `【...】` 里的内容替换成你自己的学校信息即可。

---

## 场景一：你已经拿到了现成代码仓库（Fork / 下载源码），5 分钟让 AI 一键换成你的学校（最推荐）

适用情况：你已经把开源仓库克隆到本地，用任意 Coding Agent 打开了整个项目文件夹。把下面整段提示词发给 AI：

```markdown
请先阅读项目根目录的 `AGENTS.md`、`SPEC.md`、`shared/campuses.json`、`render.yaml` 和 `docs/deploy-checklist.md`（如果有），了解这套「校园磨合地图」的完整代码架构。

现在请你帮我把这套项目改造成属于我们学校的专属版本，并**彻底解除原仓库里残留的所有旧学校硬编码**。

## 我的学校信息
- 学校全称：【例如：某某大学】
- 地图站点名称：【例如：某大磨合地图】
- 校区清单（1 个或多个均可）：
  1. 【校区中文名，如：主校区】 / 简写ID：【如：main】 / 大致地址：【如：XX省XX市XX区XX路X号】
  2. 【如无第二校区请删掉这一行；如有多个请继续往下写】
- 可选校园 AR 全景链接：【如没有请写“无”，有则填网址】
- 常见楼栋新旧名称或同学俗称（可选，没有可写“你帮我留好示例结构，我后续再补充”）：
  - 【例如：第一教学楼 = 一教 / 老一教；主图书馆 = 老图】
- 希望在 Render 上使用的英文服务名：【例如：xxu-mohe-map】

## 请你按以下 4 步执行
1. **核验 OSM WGS-84 坐标并生成新的 `shared/campuses.json`**：
   - 请务必使用 **OpenStreetMap 原生 WGS-84** 坐标系（严禁使用高德/百度 GCJ-02 坐标）；如果当前环境能联网，请查询 OSM 核验本校各校区边界并外扩约 40m 容差写入 `bounds` 与 `center`；若无法联网，请先生成结构完整的文件并把需要我用 `openstreetmap.org` 手动校准的坐标用醒目清单标出来告诉我。
   - 同步填好站点名、副标题、社区公约、搜索示例，以及 `ar_panorama_url`（若无则留空 `""`）。
2. **彻底解耦所有旧学校硬编码（支持任意 1~N 个校区）**：
   - 数据库 `backend/app/db.py`：把 `pins.campus` 的固定枚举约束改为 `CHECK (length(trim(campus)) BETWEEN 1 AND 32)`；
   - 后端 `backend/app/routers/pins.py` 与导入脚本：去掉校区正则与固定 ID 写死，全部动态校验 `campus in load_campuses()["campuses"]`；
   - 后端 `backend/app/routers/tiles.py`：把瓦片白名单边界改为根据 `shared/campuses.json` 中每个校区的 `bounds` 各自外扩 `tile_padding_deg`（默认 `0.04`）动态放行，同时把 `UPSTREAM_USER_AGENT` 改为通用本校标识（不含原仓库个人链接）；
   - 前端 `frontend/src/data/campuses.ts`、`HomePage.tsx`、`CampusSwitcher.tsx`、`MapView.tsx`：解除 `CampusId` 固定联合类型与固定城市 `maxBounds`，支持单校区自动精简顶栏、多校区（含异地分校区）动态切换与 `maxBounds` 动态更新；
   - 前端 `AboutModal.tsx`、`SearchFilterBar.tsx`、`AuthModal.tsx`、`MapFabs.tsx`、`AdminPage.tsx`、`index.html`：全部改为从 `shared/campuses.json` 动态读取（`ar_panorama_url` 为空时隐藏 AR 按钮）；
   - `render.yaml`：将 `name` 改为我上面提供的英文服务名。
3. **清理与适配测试数据**：
   - 如有 `backend/app/seed.py`，适配为按新校区中心点生成通用演示点（或确认默认生产库为空），确保 `python -m app.seed` 不会报围栏错误。
4. **本地构建与端到端冒烟验收**：
   - 执行前端 `npm run build` 检查 TypeScript 与打包无报错；
   - 在临时数据库上启动后端服务，实测 `/api/health`、`/api/config`、`/api/tiles`（验证本校瓦片放行与越界坐标 404）、免邮箱注册、无图发点、双版本修改、排行榜、`/admin` 审核后台均正常；
   - 验收完成后清理临时测试数据库，输出改动清单与下一步 0 元部署到 Render + Supabase + UptimeRobot 的参数对照表。

请先检查代码并给我一个简短的改造计划，我确认后你再动手改。
```

---

## 场景二：零代码起步，仅用本文件夹文档让任意 Coding Agent 从 0 完整重建

### 前置准备（1 分钟）
1. 在电脑上新建一个空文件夹（例如 `my-campus-mohe-map/`）；
2. 把本自建包里的文件按下面放好：
   - `AGENTS.md` → 放到项目根目录（如果用 **Claude Code**，同时复制一份命名为 `CLAUDE.md`；如果用 **Cursor**，同时放进 `.cursor/rules/` 或在对话里 `@AGENTS.md`）
   - `SPEC.md` → 放到项目根目录
   - `campuses.example.json` → 复制到 `shared/campuses.json`
3. 用你的 Coding Agent 打开这个文件夹，按下面 **Round 0 → Round 5** 的顺序，每次复制一轮提示词发给 AI（每轮验收完记得 `git commit`，建议开启新会话进入下一轮，避免上下文太长导致 AI 遗忘细节）。

---

### Round 0：核验自己学校的坐标并完成 `shared/campuses.json`

```markdown
请先阅读根目录的 `AGENTS.md`、`SPEC.md` 和 `shared/campuses.json`。

现在是 **Round 0（仅准备学校配置文件，暂不写前后端业务代码）**。
我要为我的学校搭建「校园磨合地图」，信息如下：
- 学校全称：【例如：某某大学】
- 站点名称：【例如：某大磨合地图】
- 校区清单：
  1. 【校区名，如：主校区】 / ID：【如：main】 / 地址：【如：XX省XX市XX区XX路X号】
  2. 【如只有 1 个校区请删掉此行】
- 可选 AR 全景外链：【没有就写“无”】
- 我想预置的楼栋新旧名称/俗称（可先写几个）：【例如：第一教学楼=一教；南区图书馆=南图】

请你帮我完善 `shared/campuses.json`：
1. 必须使用 **OpenStreetMap 原生 WGS-84** 坐标系（严禁混用高德/百度 GCJ-02）；如果你能联网查询 OSM，请帮我核验校区准确边界并外扩约 40m 容差；如果当前环境无法联网，请先按模板补全所有非坐标字段，并用清晰表格列出我需要去 `openstreetmap.org` 导出框选的 4 个边界值（`south`/`west`/`north`/`east`），等我填好再进入 Round 1。
2. 校验生成后的 JSON 语法完全合法。
```

---

### Round 1：项目骨架 + FastAPI + SQLite WAL + 同域 OSM 瓦片代理 + 移动端基础地图

```markdown
请阅读根目录的 `AGENTS.md`、`SPEC.md` 和已配置好的 `shared/campuses.json`，严格遵守 `AGENTS.md` 的技术栈约束与 MVP 边界（不提前做后续轮次功能）。

现在开始执行 **Round 1**：
1. 搭建 monorepo 目录结构：`backend/`（FastAPI + SQLite WAL）与 `frontend/`（React + Vite + TypeScript + Leaflet + `leaflet.markercluster`），补充根目录 `.gitignore` 与前后端 `.env.example`。
2. 后端实现：
   - `backend/app/config.py`：纯标准库读取 `.env` 与环境变量；
   - `backend/app/db.py`：开启 `PRAGMA journal_mode=WAL` 与 `foreign_keys=ON`，按 `SPEC.md` 建齐 5 张表（`users`、`pins`、`pin_votes`、`reports`、`pin_revisions`），`pins.campus` 不写死具体校区枚举；
   - `backend/app/routers/system.py`：`GET /api/health` 与 `GET /api/config`（按文件修改时间缓存读取 `shared/campuses.json`）；
   - `backend/app/routers/tiles.py`：`GET /api/tiles/{z}/{x}/{y}.png` 同域 OSM 瓦片缓存转发（`z=12..19`，按 `shared/campuses.json` 各校区 `bounds` 动态外扩 `tile_padding_deg` 做白名单校验、本地磁盘缓存 7 天、合法自定义 User-Agent）。
3. 前端实现：
   - `frontend/src/data/campuses.ts`：完全动态读取 `shared/campuses.json`（支持任意 1~N 个校区与动态地图 `maxBounds`）；
   - `vite.config.ts`：配置 `/api`、`/uploads` 代理，并用轻量 `transformIndexHtml` 插件在构建时自动把 `shared/campuses.json` 的 `project_name` 与 `site_description` 注入 `index.html`；
   - 移动端优先基础地图首页：Leaflet 底图走 `/api/tiles/{z}/{x}/{y}.png`、绘制当前校区淡蓝虚线围栏、单校区自动精简/多校区一键切换、右下角定位按钮（含拒绝定位与非 HTTPS 友好降级提示）与可选 AR 全景外链（`ar_panorama_url` 为空时自动隐藏）、底部可展开空态抽屉。
4. 本地验证：启动后端与前端构建，验证 `/api/health`、`journal_mode=wal`、`/api/config`、`/api/tiles`（本校瓦片正常返回且越界瓦片返回 404）以及前端 `npm run build` 通过后汇报结果并停止（不要自动进入 Round 2）。
```

---

### Round 2：标点列表 + MarkerCluster 聚合 + 离我最近卡片流 + 别名搜索 + 详情抽屉

```markdown
请阅读根目录 `AGENTS.md`、`SPEC.md`、`shared/campuses.json` 以及 Round 1 已完成的 `backend/` 和 `frontend/` 代码。

现在开始执行 **Round 2**：
1. 后端实现：
   - `backend/app/routers/pins.py`：`GET /api/pins`（支持动态校验 `campus`、`category`、`q` 结合 `building_aliases` 展开搜索、`lat`/`lng` Haversine 球面距离计算与升序排序，过滤 `hidden`，附带临时通知 14 天过期判断 `is_maybe_expired`）与 `GET /api/pins/{id}`；
   - `backend/app/seed.py`：基于当前 `shared/campuses.json` 各校区 `center` 动态生成通用演示标点与本地占位 SVG 图，并支持 `--reset`、`--clear`、`--clear --dry-run`（仅清理演示账号名下点位，不动真实用户数据）。
2. 前端实现：
   - 在 `MapView` 中接入 `leaflet.markercluster` 标点聚合、按分类配色图标、失效/可能过期标灰样式；
   - 实现顶部搜索栏（实时展示命中的楼名别名提示）与分类筛选芯片；
   - 实现底部“离我最近的指引点”折叠卡片流抽屉（支持带图与纯文字无图卡片样式）；
   - 实现标点详情抽屉 `PinDetailSheet`：展示原图点击全屏缩放 `ImageLightbox`、在地图上居中、复制分享链接 `/?pin=<id>`（含微信 WebView 兼容降级），并支持打开 `/?pin=<id>` 直达对应校区与标点。
3. 本地验证：运行 `python -m app.seed`，验证 `/api/pins` 别名展开、距离排序、单点详情接口与前端 `npm run build` 通过后汇报结果并停止。
```

---

### Round 3：免邮箱注册登录 + 十字准星选点围栏 + 前端 WebP 去 EXIF（拍照选填）+ StorageProvider

```markdown
请阅读根目录 `AGENTS.md`、`SPEC.md` 及前两轮已完成代码。

现在开始执行 **Round 3**：
1. 后端实现：
   - `backend/app/auth.py` & `backend/app/routers/auth.py`：免邮箱“昵称 + 密码”注册/登录/登出/获取当前用户（bcrypt `rounds=10` + JWT Bearer & HttpOnly Cookie，Cookie Secure/SameSite 由环境变量控制）；
   - `backend/app/storage.py`：抽象 `StorageProvider`，实现 `LocalStorageProvider`（`/uploads/...`）与 `S3StorageProvider`（兼容 Supabase Storage / Cloudflare R2，按需延迟导入 `boto3`，支持 `force_path_style`）；
   - `POST /api/pins`（需登录，按北京时间自然日限每日 10 条可配置）：动态校验校区围栏、分类与文案长度（5~100 字）、支持**拍照选填**（全空允许纯文字发点；上传图片时通过文件魔数校验真实格式 WebP/JPEG/PNG，缩略图 ≤80KB、原图 ≤300KB）。
2. 前端实现：
   - `AuthModal`：5 秒极简注册/登录弹窗（昵称示例读自配置）；
   - 拖图十字准星选点模式：实时校验是否落在当前校区蓝虚线围栏内，超界提示并支持一键回到校区中心；
   - `imageCompress.ts`：前端 Canvas 重绘转 WebP（不兼容降级 JPEG），生成缩略图（长边 ≤400px，≤80KB）与原图（长边 ≤1280px，≤300KB）并彻底剥离 EXIF；
   - `CreatePinModal`：支持跳过拍照直接发纯文字点位，也可拍照/选图预览体积与尺寸后发布，发布成功立即回显。
3. 本地验证：实测注册、登录、围栏外拦截（400）、围栏内无图发点（201）、带 WebP 图发点（201）及前端 `npm run build` 后汇报并停止。
```

---

### Round 4：众包纠错与举报 + 双版本修改 + 排行榜 + 本地屏蔽 + `/admin` 审核后台

```markdown
请阅读根目录 `AGENTS.md`、`SPEC.md` 及前三轮已完成代码。

现在开始执行 **Round 4**：
1. 后端实现：
   - `backend/app/rate_limit.py`：轻量纯内存滑动窗口限流器，保护注册、登录、管理员密码验证（防爆破）与举报接口（同 IP 对同一标点 24h 限 1 次）；
   - `POST /api/pins/{id}/vote`（免登录）：`u:<uid>` / `g:<local_uuid>` 唯一防刷票，累计 ≥3 次 `outdated` 自动将标点置为 `outdated`；
   - `POST /api/pins/{id}/report`（免登录）：累计 ≥2 条 `open` 举报自动将标点置为 `hidden`；
   - `POST /api/pins/{id}/revisions`（需登录）：对已有标点提交修改版（支持修改分类/楼层/指引/修改说明/可选补图），同标点修改后 **7 天内返回 409 禁止再改**；`GET /api/pins` 与 `GET /api/pins/{id}` 附带 `latest_revision`、`revision_count`、`edit_locked_until`，搜索同时覆盖修改版文案；
   - `GET /api/leaderboard`：按获赞数 / 标点数双维度统计用户贡献与失效/隐藏监督数据；
   - `backend/app/routers/admin.py`：`/api/admin/pins`（GET/PATCH/DELETE，支持 `X-Admin-Token` 或管理员 JWT），彻底删除时级联清理标点与所有修改版关联图片。
2. 前端实现：
   - `PinDetailSheet` 集成“有用/已失效”免登录防重投票、举报弹窗 `ReportModal`、双版本对照卡片（同时展示原版与最新修改版）、“申请修改”弹窗 `EditPinModal`（7 天冷却倒计时锁定）、单点/作者屏蔽按钮；
   - 左下角增加「🏆 排行」`LeaderboardModal` 与「🚫 已屏蔽」`BlockedPinsModal`（基于 `localStorage` 本地屏蔽管理，支持随时查看与恢复）；
   - 顶栏点击品牌名打开 `AboutModal`（动态展示配置中的学校社区公约，底部保留 `/admin` 入口）；
   - 实现瀑布流式 `/admin` 管理页 `AdminPage`（按被举报/已失效/最新发布三分组，支持恢复正常重置失效、临时隐藏、二次确认彻底删图）。
3. 本地验证：跑通投票标灰、同 IP 重复举报拦截、2 人举报自动隐藏、申请修改与 7 天冷却拦截、排行榜接口、`/admin` 鉴权与恢复/删点闭环，及前端 `npm run build` 后汇报并停止。
```

---

### Round 5：0 元长期运行单容器打包 + 同域图片代理 + SQLite 私有桶快照与全链路验收

```markdown
请阅读根目录 `AGENTS.md`、`SPEC.md` 及前四轮已完成代码。

现在开始执行 **Round 5（0 元云端长期运行收尾）**：
1. 后端云端能力补齐：
   - `backend/app/routers/media.py`：`GET /api/media/{key:path}` 同域 S3 图片代理与磁盘缓存（仅放行 `pins/` 与 `revisions/`，响应头 `max-age=31536000, immutable`），并在 `S3StorageProvider.delete()` 时同步清理服务端缓存；
   - `backend/app/db_sync.py`：当配置 `MOHE_DB_BACKUP_BUCKET` + `MOHE_DB_BACKUP_S3_KEY` 时，启动前自动从私有 S3 桶拉取恢复并做 `PRAGMA quick_check`、写操作后防抖 8 秒用 `sqlite3.backup()` 上传最新快照、每天首次同步留存 `daily/` 按日归档、`/api/health` 触发 12 小时低频保活心跳、优雅退出时 flush；
   - `backend/app/main.py`：当设置 `MOHE_FRONTEND_DIST` 时由 FastAPI 单容器托管静态资源并处理 `/admin` 等 SPA history fallback。
2. 部署与运维文件：
   - 根目录 `Dockerfile`（两阶段构建：Node 20 编译前端 + Python 3.11-slim 运行后端，强制 `uvicorn --workers 1 --proxy-headers`）与 `.dockerignore`；
   - 根目录 `render.yaml`（Render Free 新加坡节点 Docker 单容器 Blueprint，敏感变量设 `sync: false`）；
   - `deploy/Caddyfile` 与 `deploy/backup_sqlite.py`（SQLite WAL 在线热备工具）；
   - `backend/scripts/import_real_pins.py`（可选实拍批量导入工具，支持 `--dry-run` 围栏校验与 Pillow 去 EXIF 转 WebP）。
3. 端到端回归验证：
   - 构建前端产物并以 `MOHE_FRONTEND_DIST=../frontend/dist` 单容器模式启动后端，验证 `/`、`/admin` 刷新不 404、`/api/health`、`/api/tiles`、`/api/media`（本地兜底）、发点与后台全链路；
   - 清理本地测试数据，输出最终验收报告与部署核对清单。
```

---

### 进阶选项：全自动长任务版提示词（适合 Antigravity `/goal`、Claude Code 自动模式、Codex）

如果你的 Coding Agent 支持长周期自主规划执行，也可以在完成 Round 0 确认 `shared/campuses.json` 后，直接发这一条：

```markdown
请完整阅读项目根目录的 `AGENTS.md`、`SPEC.md` 与 `shared/campuses.json`。

请你严格遵循 `AGENTS.md` 中的技术栈约束、MVP 边界与工程规范，按 `SPEC.md` 第 7 节的 5 轮路线图（Round 1 → Round 5）依次完成「校园磨合地图」的全部前后端开发、单容器部署模板（`Dockerfile` + `render.yaml`）与运维脚本。

执行要求：
1. 每完成一轮必须先在本地完成后端接口测试与前端 `npm run build` 检查，确认零报错再推进下一轮；
2. 绝不硬编码任何学校名、校区 ID 或固定城市坐标，全部动态读取 `shared/campuses.json`；
3. 全部完成后以单容器模式（`MOHE_FRONTEND_DIST`）启动服务做一次端到端冒烟验证（含动态瓦片放行与越界 404、免邮箱注册、无图发点、双版本修改 7 天冷却、投票标灰、同 IP 举报限流、排行榜、`/admin` 后台），清理测试临时库后给我一份完整的验收报告。
```

---

## 场景三：只用网页版 AI（ChatGPT / DeepSeek / Kimi）时的辅助提示词

### 1. 让网页 AI 帮你整理本校的 `building_aliases` 与文案
```markdown
我正在为一个开源校园指路网页「校园磨合地图」准备 `shared/campuses.json` 配置文件。
我的学校是：【学校全称】，校区有：【主校区/东校区等】。

请你帮我按下面 JSON 结构，生成一份贴合本校学生日常习惯的：
1. `site_subtitle`、`site_description`、`about_text`、`search_placeholder`、`nickname_placeholder`；
2. `building_aliases`（按校区列出学生最常搞混的 10~20 栋楼的新旧名称、数字简称、俗称，如教学楼、图书馆、食堂、大活、快递点、澡堂等）。

注意：经纬度坐标请保留占位并提醒我自己去 openstreetmap.org 导出 WGS-84 坐标，切勿编造或给我高德/百度坐标！
```

### 2. 部署到 Render / Supabase 遇到报错时的排错提示词
```markdown
我正在把「校园磨合地图」（FastAPI + SQLite WAL + React/Leaflet 单容器 Docker）部署到 Render Free（新加坡）+ Supabase Storage（新加坡）。
目前遇到的问题是：【把报错日志或现象贴在这里，例如：构建失败 / 地图空白 / 图片裂图 / 重启后数据丢失】。

我的 `/api/health` 返回内容如下（已脱敏）：
【粘贴 /api/health 返回的 JSON】

我填写的环境变量名列表如下（已隐去密钥值）：
【列出你填了哪些 MOHE_* 变量】

请帮我定位最可能的原因，并给出最少步骤的排查与修复方法。
```

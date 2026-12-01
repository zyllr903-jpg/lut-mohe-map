# 兰理磨合地图 · 0 元云端试验版上线与实拍冷启动 CheckList

本手册专为**普通大学生零预算先行试跑试验版**编写：全程 **0 元、无需外币信用卡、无需个人电脑 24 小时开机、无需域名备案**，利用现有 `Dockerfile` + `render.yaml` 即可在 15~20 分钟内上线可由手机微信直接打开的 HTTPS 试验版。待后续决定推出正式版时，同一份代码也可无缝迁往学生云主机。

---

## 一、0 元试验版架构一览

| 组件 | 选型（0 元免信用卡） | 作用与免费额度 |
| :--- | :--- | :--- |
| **Web 前后端合体** | **Render Free**（Docker 单容器） | 每月 750 小时免费额度（够 1 个服务 24×7 运行），自带 `https://*.onrender.com` 证书，同域托管前端 SPA（含 `/admin`）与 FastAPI，零跨域 |
| **图片对象存储** | **Supabase Storage**（Public 桶 `mohe-images`） | 免费 1GB 存储 + 5GB/月出站流量，兼容 S3 协议；按每点 ≤350KB 估算可存约 2500+ 个标点 |
| **SQLite 防丢同步** | **Supabase Storage**（Private 桶 `mohe-backups`） | 解决 Render Free 重启清盘问题：启动自动拉取、写操作后防抖 8 秒自动用 `sqlite3.backup()` 上传快照 |
| **防休眠保活** | **UptimeRobot**（免费监控） | 每 14 分钟 ping 一次 `/api/health`，防止 Render 15 分钟休眠，同时避免 Supabase 7 天无活动自动暂停 |

---

## 二、试验版 4 步部署清单

### 第 1 步：初始化并推送 GitHub 仓库
- [ ] 检查根目录确认无敏感 `.env` 文件（`.gitignore` 已默认忽略 `.env`、`backend/data/*` 与 `deploy/backups/`）。
- [ ] 确认根目录的临时文件（如 `gemini-code-*.json`）不需要提交，可直接移走或删掉后再推仓库。
- [ ] 在项目根目录执行：
  ```powershell
  git init
  git add .
  git commit -m "chore: ready for trial cloud deploy"
  # 关联你的 GitHub 仓库（公开或私有均可）并推送
  git push -u origin main
  ```

### 第 2 步：配置 Supabase 免费存储（免信用卡）
- [ ] 用 GitHub 登录 [Supabase](https://supabase.com/)，点击 **New project**，Region 优先选择 **Southeast Asia (Singapore)**（`ap-southeast-1`，离国内相对较近）。
- [ ] 左侧进入 **Storage**，创建 **两个独立的 Bucket（务必区分公私权限！）**：
  1. `mohe-images`：勾选 **Public bucket**（公开读，用于展示用户实拍 WebP 图）。
  2. `mohe-backups`：**不要勾选 Public**（保持 Private 私有，专门存 `sqlite/mohe.db` 快照，防止外部下载数据库）。
- [ ] 进入 **Project Settings -> Storage -> S3 Access Keys**，点击 **New access key**，记下这 5 项：
  - `MOHE_S3_ENDPOINT`：`https://<你的project_ref>.supabase.co/storage/v1/s3`
  - `MOHE_S3_REGION`：与项目所在区域一致（如 `ap-southeast-1`）
  - `MOHE_S3_ACCESS_KEY`：刚生成的 Access Key ID
  - `MOHE_S3_SECRET_KEY`：刚生成的 Secret Access Key
  - `MOHE_S3_PUBLIC_BASE_URL`：`https://<你的project_ref>.supabase.co/storage/v1/object/public/mohe-images`

### 第 3 步：在 Render 一键部署单容器试验版
- [ ] 用 GitHub 登录 [Render](https://render.com/)，点击 **New -> Blueprint**，选中你的仓库，Render 会自动识别根目录的 `render.yaml`。
- [ ] 在环境变量表单中填写标记为手动输入的几项（其余已在 `render.yaml` 预填好）：
  - `MOHE_ADMIN_PASSWORD`：设置 ≥16 位高强度管理员密码（勿用默认的 `mohe-admin-2026`）。
  - `MOHE_CORS_ORIGINS`：填 Render 分配给你的线上域名，如 `https://lut-mohe-map.onrender.com`（创建后如实际域名多了随机后缀，记得回来改一致）。
  - `MOHE_S3_ENDPOINT`、`MOHE_S3_ACCESS_KEY`、`MOHE_S3_SECRET_KEY`、`MOHE_S3_PUBLIC_BASE_URL`（以及若不是新加坡区则修改 `MOHE_S3_REGION`）。
  - *(冷启动当天自己批量拍点时，可顺手把 `MOHE_DAILY_PIN_LIMIT` 临时改为 `50`，拍完再改回 `10`。)*
- [ ] 等待 Docker 镜像首次构建完成（约 3~5 分钟）。浏览器访问：
  - `https://<你的域名>/api/health`
  - 核对返回 JSON 中满足：
    - `"status": "ok"`
    - `"storage_mode": "s3"`
    - `"db_sync_enabled": true`
    - `"db.journal_mode": "wal"`

### 第 4 步：配置 UptimeRobot 防休眠（0 元）
- [ ] 注册 [UptimeRobot](https://uptimerobot.com/)（免费版无需绑卡），新增一个 **HTTP(s) Monitor**：
  - URL：`https://<你的域名>/api/health`
  - Monitoring Interval：`10` 或 `14` 分钟（Render 15 分钟无请求会休眠，设 10~14 分钟刚好保活且不超每月 750 小时免费额度）。

> **试验版现实预期提醒**：
> 1. `*.onrender.com` 在国内移动网络或校园网下偶尔首屏加载稍慢（0.5~1.5 秒），用于小范围实测与冷启动足够，后续做正式版再切国内服务器。
> 2. Supabase 免费版如果连续 7 天没有任何读写，可能会自动暂停；只要平时有人打开看地图或传一次快照即可保活，暂停后进后台点一下 **Restore** 也能无损恢复。

---

## 三、微信真机与核心链路验收 CheckList

上线后，务必用**自己手机的微信内置浏览器**逐项跑通以下 8 项再发给同学试用：

- [ ] **首页与底图加载**：微信里打开 `https://<你的域名>`，确认兰工坪/彭家坪顶部切换顺滑、OSM 地图瓦片能正常显示。
- [ ] **HTTPS 定位与降级**：点右下角定位按钮，确认能弹出定位授权；故意拒绝定位一次，确认能正常提示并可手动切换校区、拖动十字准星选点。
- [ ] **注册登录与 Cookie**：注册一个测试账号（免邮箱，仅昵称+密码），刷新页面确认登录态保留；检查无跨域/Cookie 报错。
- [ ] **实拍拍照压缩上传**：在校园里真机拍 1 张照片发布，确认前端自动转 WebP（缩略图 ≤80KB / 原图 ≤300KB）并上传成功，且在 Supabase `mohe-images` 桶里能看到新图。
- [ ] **云端快照持久化验货**：发布完 1 条测试点，等待约 10 秒后去 Supabase `mohe-backups` 私有桶查看是否已生成 `sqlite/mohe.db`；然后在 Render 控制台点一次 **Manual Restart**，重启完成后刷新首页，确认刚才发的标点和账号**完整保留未丢失**！
- [ ] **分享链接直达**：点开标点详情复制链接 `/?pin=<id>`，发到微信“文件传输助手”再点开，确认自动切到对应校区并弹出该点详情（注：未接认证服务号 JS-SDK 时微信转发默认为普通链接形态，属正常限制）。
- [ ] **众包反馈与举报**：试一次免登录点“有用/已失效”（确认重复点会被拦截），试一次举报流程。
- [ ] **审核后台 `/admin` 直达**：直接访问 `https://<你的域名>/admin` 并刷新页面（验证 SPA fallback 不报 404），用 `MOHE_ADMIN_PASSWORD` 登录后测试恢复/隐藏/彻底删图（确认删点后 Supabase 桶里对应图片也被同步清理）。

---

## 四、实拍冷启动与占位清理指南

### 1. 清空 Round 2 占位测试数据（仅在本地曾灌过种子数据时需要）
云端首次部署默认是**空数据库**（不含占位点），无需清理。如果你在本地运行过 `python -m app.seed`，可用以下命令一键清空 `磨合小助手` 占位点与示例 SVG（不会影响任何真实用户数据）：

```powershell
cd backend
.\.venv\Scripts\python.exe -m app.seed --clear --dry-run   # 先预览将被清理的数量
.\.venv\Scripts\python.exe -m app.seed --clear             # 确认执行清理
```

### 2. 第一批实拍冷启动策略（强烈推荐现场手机直发）
参考 [docs/pin-collection-templates.json](./pin-collection-templates.json) 中的 30 个高频点位清单：
1. **首选方式（最准最省事）**：把 Render 环境变量 `MOHE_DAILY_PIN_LIMIT` 临时调到 `50`，散步/上下课路过时直接用手机打开线上试验版，现场拍照 + 十字准星对齐楼门/站牌 + 写一句 20~50 字的实用指引即可入库。这样天然绕开 iPhone HEIC 转码和手抄 WGS-84 坐标偏移坑。
2. **备选方式（电脑集中整理批量导入）**：如果手头已经有一批整理好的 JPG/PNG 照片和核验过的 **WGS-84** 坐标（切勿直接抄高德/百度 GCJ-02 坐标，会偏 300~500 米），可复制 `docs/pin-collection-templates.json` 补齐 `lat`、`lng`、`photo_path` 并去掉所有 `【待核实】`，先预检再导入：
   ```powershell
   cd backend
   .\.venv\Scripts\python.exe scripts/import_real_pins.py --input ./my_real_pins.json --dry-run
   # 预检通过且已安装 Pillow（pip install Pillow）后正式导入：
   .\.venv\Scripts\python.exe scripts/import_real_pins.py --input ./my_real_pins.json
   ```

---

## 五、结合校园文案的首波试验推广建议

建议分两步走，不要在空地图阶段直接大面积发校内墙：

1. **阶段 1：小圈子内测（目标：两校区各攒够 8~12 个最刚需实拍点）**
   - 优先补齐最高频 4 类点位：**两校区通勤车候车点与时刻表**、**常走错的教学楼入口（如琢玉楼/励德楼/舒卷楼分区/观成楼/问鼎堂）**、**快递打印点（北村地下等）**、**图书馆/教学楼卫生间**。
   - 先发给 5~10 位跨校区上课或熟悉的同班/社团同学，请他们顺手拍 2~3 个自己宿舍/学院附近的门，同时收集校园网加载速度反馈。
2. **阶段 2：校园小范围首波投放**
   - 直接复用根目录 [提示语和线上推广.txt](../提示语和线上推广.txt) 的现成文案（把 `[填入网址]` 换成你的试验版 HTTPS 链接），先投放到**年级群 / 专业群 / 社团群 / 兰理校园墙或表白墙**。
   - 建议配 **2 张真实手机截图**（一张地图聚合页 + 一张带清晰实拍图的“校车点/楼门指引”详情抽屉），比纯文字链接点击率高很多；并在文案末尾说明“目前处于试验版，欢迎发现位置不准直接点「已失效」或反馈”。
   - 推广后前 3 天每天睡前花 1 分钟打开 `/admin` 瀑布流扫一眼「被举报」与「最新发布」，及时清理含路人正脸或乱标的测试点。

---

## 六、以后准备做正式版时，怎么平滑升级？

等试验版验证校内确实有需求、准备转正式版时，**零代码重写**，按需选装即可：

1. **换更快的国内/近港云主机（解决海外线路延迟）**
   - 阿里云学生机（可用学信网每年 300 元“云工开物”券，或利用手里剩余额度体验）/ Azure for Students（免信用卡 \$100/年，香港机免备案）。
   - 直接用根目录同一份 `Dockerfile` 启动容器，挂载宿主机 `-v $(pwd)/backend/data:/app/backend/data`，删掉 `MOHE_DB_BACKUP_*` 变量回归原生硬盘持久化，前面配 5 行 [deploy/Caddyfile](../deploy/Caddyfile) 自动申请 Let's Encrypt HTTPS 证书。
   - 用 Linux `crontab` 每天凌晨 4 点执行一次 WAL 安全热备：
     ```cron
     0 4 * * * /usr/bin/python3 /opt/lut-mohe-map/deploy/backup_sqlite.py --db /opt/lut-mohe-map/backend/data/mohe.db --out-dir /opt/lut-mohe-map/deploy/backups --keep-days 14
     ```
2. **图床扩容切换至 Cloudflare R2（可选，10GB 免费且免出站费）**
   - 开通 R2（需绑定支持外币的卡/PayPal）→ 创建存储桶并**务必绑定自己的自定义域名**（如 `img.your-domain.com`，不要用限速极慢的 `*.r2.dev`）→ 在 R2 API Tokens 创建对象读写密钥 → 按 [backend/.env.example](../backend/.env.example) 中的 R2 段落替换 `MOHE_S3_*` 变量即可（新传图片自动进 R2）。

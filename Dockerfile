# ==============================================================================
# 兰理磨合地图 · 单容器合体生产镜像（Frontend SPA + FastAPI + SQLite WAL + S3/R2）
# 构建命令（务必在项目根目录执行，以便读取 shared/campuses.json）：
#   docker build -t lut-mohe-map .
# ==============================================================================

# ---------- 阶段 1：构建 React + Vite 静态产物 ----------
FROM node:20-alpine AS frontend-builder
WORKDIR /build

COPY shared ./shared
COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN cd frontend && npm ci

COPY frontend ./frontend
ARG VITE_API_BASE_URL=
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN cd frontend && npm run build

# ---------- 阶段 2：Python 3.11 精简运行环境 ----------
FROM python:3.11-slim AS runtime
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MOHE_CAMPUSES_PATH=/app/shared/campuses.json \
    MOHE_FRONTEND_DIST=/app/frontend_dist \
    MOHE_DB_PATH=/app/backend/data/mohe.db \
    MOHE_UPLOADS_DIR=/app/backend/data/uploads \
    MOHE_ENABLE_DOCS=false \
    PORT=8000

COPY backend/requirements.txt ./backend/requirements.txt
# 额外安装 boto3 以支持 Supabase Storage / Cloudflare R2 / S3 兼容对象存储
RUN pip install --no-cache-dir -r backend/requirements.txt "boto3>=1.35,<2.0"

COPY shared ./shared
COPY backend/app ./backend/app
COPY --from=frontend-builder /build/frontend/dist ./frontend_dist

RUN mkdir -p /app/backend/data/uploads

WORKDIR /app/backend
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.getenv(\"PORT\", \"8000\")}/api/health', timeout=4)" || exit 1

# SQLite WAL 务必保持 --workers 1，避免多进程写锁竞争；支持 Render 自动注入 PORT
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1 --proxy-headers --forwarded-allow-ips='*'"]

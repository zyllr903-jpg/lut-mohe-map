"""FastAPI 入口：CORS、路由注册、启动时初始化数据库、可选单容器前端托管。"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .config import DEFAULT_ADMIN_PASSWORD, DEFAULT_JWT_SECRET, settings
from .db import init_db
from .db_sync import flush_db_backup, restore_db_if_needed
from .routers import admin, auth, media, pins, system, tiles

logger = logging.getLogger("mohe.app")


def _warn_insecure_defaults() -> None:
    if settings.jwt_secret == DEFAULT_JWT_SECRET:
        logger.warning(
            "安全提示：当前使用默认 MOHE_JWT_SECRET，部署到公网前务必替换为随机强密钥。"
        )
    if settings.admin_password == DEFAULT_ADMIN_PASSWORD:
        logger.warning(
            "安全提示：当前使用默认 MOHE_ADMIN_PASSWORD，部署到公网前务必修改管理员密码。"
        )


@asynccontextmanager
async def lifespan(_: FastAPI):
    restore_db_if_needed()
    init_db()
    settings.uploads_dir.mkdir(parents=True, exist_ok=True)
    if settings.auto_seed:
        from .seed import seed_database

        seed_res = seed_database(reset=False)
        if seed_res["inserted"] > 0:
            logger.info("MOHE_AUTO_SEED 已自动填充 %d 条两校区演示标点。", seed_res["inserted"])
    _warn_insecure_defaults()
    try:
        yield
    finally:
        flush_db_backup()


app = FastAPI(
    title="兰理磨合地图 API",
    version="0.5.0",
    lifespan=lifespan,
    docs_url="/docs" if settings.enable_docs else None,
    redoc_url="/redoc" if settings.enable_docs else None,
    openapi_url="/openapi.json" if settings.enable_docs else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

settings.uploads_dir.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(settings.uploads_dir)), name="uploads")

app.include_router(system.router)
app.include_router(auth.router)
app.include_router(pins.router)
app.include_router(admin.router)
app.include_router(tiles.router)
app.include_router(media.router)


def _mount_frontend_spa(dist_dir: Path) -> None:
    """单容器模式：托管打包后的前端产物并处理 /admin 等 SPA history fallback。"""
    dist_root = dist_dir.resolve()
    index_file = dist_root / "index.html"
    if not index_file.is_file():
        logger.warning("MOHE_FRONTEND_DIST=%s 下未找到 index.html，跳过静态前端托管。", dist_root)
        return

    @app.get("/", include_in_schema=False)
    def serve_spa_root():
        return FileResponse(index_file, headers={"Cache-Control": "no-cache"})

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa_fallback(full_path: str):
        clean = full_path.lstrip("/")
        if (
            clean == "api"
            or clean.startswith("api/")
            or clean == "uploads"
            or clean.startswith("uploads/")
            or (not settings.enable_docs and clean in ("docs", "redoc", "openapi.json"))
        ):
            raise HTTPException(status_code=404, detail="Not Found")
        if clean:
            candidate = (dist_root / clean).resolve()
            if candidate.is_file() and candidate.is_relative_to(dist_root):
                cache_hdr = (
                    "public, max-age=31536000, immutable"
                    if clean.startswith("assets/")
                    else "public, max-age=3600"
                )
                return FileResponse(candidate, headers={"Cache-Control": cache_hdr})
        return FileResponse(index_file, headers={"Cache-Control": "no-cache"})


if settings.frontend_dist is not None:
    _mount_frontend_spa(settings.frontend_dist)

"""系统级接口：健康检查与校区配置。"""
from __future__ import annotations

import json
import threading
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException

from ..config import settings
from ..db import db_status
from ..db_sync import is_db_sync_enabled, touch_cloud_keepalive

router = APIRouter(prefix="/api", tags=["system"])

_cache_lock = threading.Lock()
_cache: dict = {"mtime": None, "data": None}


def load_campuses() -> dict:
    """读取 shared/campuses.json，按文件修改时间缓存（改文件无需重启）。"""
    path = settings.campuses_path
    try:
        mtime = path.stat().st_mtime
    except FileNotFoundError as exc:
        raise HTTPException(status_code=500, detail=f"校区配置文件不存在：{path.name}") from exc

    with _cache_lock:
        if _cache["mtime"] != mtime:
            try:
                _cache["data"] = json.loads(path.read_text(encoding="utf-8"))
            except json.JSONDecodeError as exc:
                raise HTTPException(status_code=500, detail="校区配置文件 JSON 格式错误") from exc
            _cache["mtime"] = mtime
        return _cache["data"]


@router.get("/health")
def health() -> dict:
    db = db_status()
    touch_cloud_keepalive()
    return {
        "status": "ok" if db["ok"] else "degraded",
        "time": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "storage_mode": settings.storage_mode,
        "db_sync_enabled": is_db_sync_enabled(),
        "db": db,
    }


@router.get("/config")
def get_config() -> dict:
    return load_campuses()

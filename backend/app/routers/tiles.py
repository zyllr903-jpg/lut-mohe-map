"""OSM 地图瓦片同域缓存转发接口（解决中国大陆手机不翻墙直连 tile.openstreetmap.org 超时问题）。

合规与安全边界：
1. 严格限制缩放层级（z=12..19）与地理范围（仅限兰州两校区及周边约 5km），拒绝作为通用开放代理；
2. 遵守 OpenStreetMap Tile Usage Policy：携带明确的自定义 User-Agent，并将已拉取瓦片在本地磁盘缓存 7 天，
   同时下发 Cache-Control 让手机浏览器复用缓存，尽量减少对 OSM 上游的重复请求；
3. 保持 100% 原生 WGS-84 OSM 瓦片，与两校区围栏及所有标点坐标零偏移。
"""
from __future__ import annotations

import logging
import math
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from fastapi import APIRouter, HTTPException, Response

from ..config import settings

logger = logging.getLogger("mohe.tiles")

router = APIRouter(prefix="/api", tags=["tiles"])

MIN_ZOOM = 12
MAX_ZOOM = 19

# 兰州理工大学两校区及周边合法瓦片范围（WGS-84）
ALLOWED_SOUTH = 35.98
ALLOWED_NORTH = 36.12
ALLOWED_WEST = 103.65
ALLOWED_EAST = 103.88

TILE_CACHE_TTL_SECONDS = 7 * 24 * 3600
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
UPSTREAM_USER_AGENT = (
    "LutMoheMap/0.5 (+https://github.com/zyllr903-jpg/lut-mohe-map; "
    "Lanzhou University of Technology campus micro-guide)"
)
UPSTREAM_TEMPLATES = (
    "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    "https://a.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png",
)

_locks_guard = threading.Lock()
_tile_locks: dict[tuple[int, int, int], threading.Lock] = {}


def _get_tile_lock(key: tuple[int, int, int]) -> threading.Lock:
    with _locks_guard:
        if len(_tile_locks) > 2048:
            _tile_locks.clear()
        lock = _tile_locks.get(key)
        if lock is None:
            lock = threading.Lock()
            _tile_locks[key] = lock
        return lock


def _tile_bounds_wgs84(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    """将 Web Mercator 瓦片坐标 (z, x, y) 反算为 (south, west, north, east)。"""
    n = float(1 << z)
    west = x / n * 360.0 - 180.0
    east = (x + 1) / n * 360.0 - 180.0

    def y_to_lat(ty: float) -> float:
        rad = math.atan(math.sinh(math.pi * (1.0 - 2.0 * ty / n)))
        return math.degrees(rad)

    north = y_to_lat(y)
    south = y_to_lat(y + 1)
    return south, west, north, east


def _is_tile_in_allowed_area(z: int, x: int, y: int) -> bool:
    if z < MIN_ZOOM or z > MAX_ZOOM:
        return False
    max_idx = (1 << z) - 1
    if x < 0 or y < 0 or x > max_idx or y > max_idx:
        return False
    south, west, north, east = _tile_bounds_wgs84(z, x, y)
    return not (
        east < ALLOWED_WEST
        or west > ALLOWED_EAST
        or north < ALLOWED_SOUTH
        or south > ALLOWED_NORTH
    )


def _tile_cache_file(z: int, x: int, y: int) -> Path:
    cache_root = settings.uploads_dir.parent / "tile_cache"
    return cache_root / str(z) / str(x) / f"{y}.png"


def _fetch_from_upstream(z: int, x: int, y: int) -> bytes | None:
    for tpl in UPSTREAM_TEMPLATES:
        url = tpl.format(z=z, x=x, y=y)
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": UPSTREAM_USER_AGENT,
                "Accept": "image/png,image/*;q=0.8",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                if resp.status != 200:
                    continue
                data = resp.read(512 * 1024)
                if data.startswith(PNG_SIGNATURE):
                    return data
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            logger.debug("上游瓦片拉取失败 (%s): %s", url, exc)
            continue
    return None


@router.get("/tiles/{z}/{x}/{y}.png", include_in_schema=False)
def get_osm_tile(z: int, x: int, y: int) -> Response:
    if not _is_tile_in_allowed_area(z, x, y):
        raise HTTPException(status_code=404, detail="Tile out of allowed campus area")

    cache_file = _tile_cache_file(z, x, y)
    now = time.time()

    # 快速路径：命中有效本地磁盘缓存
    if cache_file.is_file():
        try:
            age = now - cache_file.stat().st_mtime
            if age < TILE_CACHE_TTL_SECONDS:
                return Response(
                    content=cache_file.read_bytes(),
                    media_type="image/png",
                    headers={
                        "Cache-Control": f"public, max-age={TILE_CACHE_TTL_SECONDS}",
                        "X-Tile-Cache": "HIT",
                    },
                )
        except OSError:
            pass

    lock = _get_tile_lock((z, x, y))
    with lock:
        # 二次检查，避免并发请求重复击穿上游
        if cache_file.is_file():
            try:
                if time.time() - cache_file.stat().st_mtime < TILE_CACHE_TTL_SECONDS:
                    return Response(
                        content=cache_file.read_bytes(),
                        media_type="image/png",
                        headers={
                            "Cache-Control": f"public, max-age={TILE_CACHE_TTL_SECONDS}",
                            "X-Tile-Cache": "HIT",
                        },
                    )
            except OSError:
                pass

        data = _fetch_from_upstream(z, x, y)
        if data is not None:
            try:
                cache_file.parent.mkdir(parents=True, exist_ok=True)
                tmp = cache_file.with_suffix(".tmp")
                tmp.write_bytes(data)
                tmp.replace(cache_file)
            except OSError:
                pass
            return Response(
                content=data,
                media_type="image/png",
                headers={
                    "Cache-Control": f"public, max-age={TILE_CACHE_TTL_SECONDS}",
                    "X-Tile-Cache": "MISS",
                },
            )

        # 若上游临时波动但磁盘还有过期旧缓存，降级返回旧瓦片确保地图不断图
        if cache_file.is_file():
            try:
                return Response(
                    content=cache_file.read_bytes(),
                    media_type="image/png",
                    headers={
                        "Cache-Control": "public, max-age=3600",
                        "X-Tile-Cache": "STALE",
                    },
                )
            except OSError:
                pass

    raise HTTPException(status_code=502, detail="Map tile temporarily unavailable")

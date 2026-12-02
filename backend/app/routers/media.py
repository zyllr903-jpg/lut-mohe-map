"""S3 / Supabase / R2 同域图片代理与磁盘缓存接口（GET /api/media/{key:path}）。

为什么需要它？
- 当 MOHE_S3_PUBLIC_BASE_URL=/api/media 时，前端加载用户实拍图直接走同域主站（例如 Render 新加坡节点），
  无需中国大陆手机直连可能不稳定或被干扰的 *.supabase.co / *.r2.dev 域名；
- 图片文件名含随机 UUID 不可变，服务端本地缓存 + 浏览器 1 年 immutable 缓存可极大节省云端出站流量。
"""
from __future__ import annotations

import mimetypes
from pathlib import Path

from fastapi import APIRouter, HTTPException, Response

from ..config import settings
from ..storage import S3StorageProvider, _normalize_key, get_storage_provider

router = APIRouter(prefix="/api", tags=["media"])

ALLOWED_PREFIXES = ("pins/", "revisions/")
MEDIA_CACHE_MAX_AGE = 31536000


def _media_cache_path(clean_key: str) -> Path:
    root = (settings.uploads_dir.parent / "media_cache").resolve()
    target = (root / clean_key).resolve()
    if root not in target.parents:
        raise HTTPException(status_code=400, detail="非法媒体路径")
    return target


def invalidate_media_cache(clean_key: str) -> None:
    try:
        target = _media_cache_path(clean_key)
    except HTTPException:
        return
    if target.is_file():
        target.unlink(missing_ok=True)


def _guess_content_type(key: str, fallback: str = "application/octet-stream") -> str:
    lower = key.lower()
    if lower.endswith(".webp"):
        return "image/webp"
    if lower.endswith(".jpg") or lower.endswith(".jpeg"):
        return "image/jpeg"
    if lower.endswith(".png"):
        return "image/png"
    guessed, _ = mimetypes.guess_type(key)
    return guessed or fallback


@router.get("/media/{key:path}", include_in_schema=False)
def get_proxied_media(key: str) -> Response:
    try:
        clean_key = _normalize_key(key)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Not Found") from exc

    if not clean_key.startswith(ALLOWED_PREFIXES):
        raise HTTPException(status_code=404, detail="Not Found")

    cache_file = _media_cache_path(clean_key)
    if cache_file.is_file():
        try:
            return Response(
                content=cache_file.read_bytes(),
                media_type=_guess_content_type(clean_key),
                headers={
                    "Cache-Control": f"public, max-age={MEDIA_CACHE_MAX_AGE}, immutable",
                    "X-Media-Cache": "HIT",
                },
            )
        except OSError:
            pass

    storage = get_storage_provider()
    if isinstance(storage, S3StorageProvider):
        try:
            obj = storage.client.get_object(Bucket=storage.bucket, Key=clean_key)
            data = obj["Body"].read()
            content_type = obj.get("ContentType") or _guess_content_type(clean_key)
        except Exception as exc:
            err_code = getattr(getattr(exc, "response", None), "get", lambda *_: {})("Error", {}).get("Code")
            if str(err_code) in ("404", "NoSuchKey", "NotFound"):
                raise HTTPException(status_code=404, detail="图片不存在") from exc
            raise HTTPException(status_code=502, detail="读取云端图片失败，请稍后重试") from exc

        try:
            cache_file.parent.mkdir(parents=True, exist_ok=True)
            tmp = cache_file.with_suffix(".tmp")
            tmp.write_bytes(data)
            tmp.replace(cache_file)
        except OSError:
            pass

        return Response(
            content=data,
            media_type=content_type,
            headers={
                "Cache-Control": f"public, max-age={MEDIA_CACHE_MAX_AGE}, immutable",
                "X-Media-Cache": "MISS",
            },
        )

    # 本地存储模式兜底（便于本地直接测试 /api/media 路径）
    local_candidate = (settings.uploads_dir / clean_key).resolve()
    uploads_root = settings.uploads_dir.resolve()
    if local_candidate.is_file() and uploads_root in local_candidate.parents:
        return Response(
            content=local_candidate.read_bytes(),
            media_type=_guess_content_type(clean_key),
            headers={"Cache-Control": f"public, max-age={MEDIA_CACHE_MAX_AGE}, immutable"},
        )
    raise HTTPException(status_code=404, detail="图片不存在")

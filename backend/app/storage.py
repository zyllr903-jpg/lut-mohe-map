"""图片对象存储抽象层（StorageProvider）。

- LocalStorageProvider：本地开发默认方案，写入 backend/data/uploads/ 并返回 /uploads/<key>。
- S3StorageProvider：生产方案，兼容 Cloudflare R2 / AWS S3 / MinIO（按需延迟导入 boto3）。
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from functools import lru_cache
from pathlib import Path
from typing import Any

from .config import settings


def _normalize_key(key: str) -> str:
    clean = key.strip().replace("\\", "/").lstrip("/")
    parts = [p for p in clean.split("/") if p and p not in (".", "..")]
    if not parts:
        raise ValueError("存储对象 key 不能为空")
    return "/".join(parts)


class StorageProvider(ABC):
    """图片存储统一接口。"""

    @abstractmethod
    def save_bytes(self, key: str, data: bytes, content_type: str) -> str:
        """保存二进制文件并返回可公开访问的 URL。"""

    @abstractmethod
    def delete(self, url_or_key: str) -> None:
        """按 URL 或 key 删除对象（不存在时静默忽略）。"""


class LocalStorageProvider(StorageProvider):
    """本地静态目录存储实现。"""

    def __init__(self, base_dir: Path, public_prefix: str = "/uploads") -> None:
        self.base_dir = base_dir.resolve()
        self.public_prefix = public_prefix.rstrip("/")
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _resolve_target(self, key: str) -> Path:
        clean = _normalize_key(key)
        target = (self.base_dir / clean).resolve()
        if self.base_dir not in target.parents:
            raise ValueError("非法存储路径")
        return target

    def save_bytes(self, key: str, data: bytes, content_type: str) -> str:  # noqa: ARG002
        clean = _normalize_key(key)
        target = self._resolve_target(clean)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return f"{self.public_prefix}/{clean}"

    def delete(self, url_or_key: str) -> None:
        raw = url_or_key.strip()
        if not raw:
            return
        prefix = f"{self.public_prefix}/"
        key = raw[len(prefix) :] if raw.startswith(prefix) else raw
        try:
            target = self._resolve_target(key)
        except ValueError:
            return
        if target.is_file():
            target.unlink(missing_ok=True)


class S3StorageProvider(StorageProvider):
    """S3 / Supabase Storage / Cloudflare R2 兼容存储实现。

    生产环境需设置环境变量：
      MOHE_STORAGE_MODE=s3
      MOHE_S3_ENDPOINT=https://<endpoint>
      MOHE_S3_BUCKET=<bucket_name>
      MOHE_S3_ACCESS_KEY=<access_key_id>
      MOHE_S3_SECRET_KEY=<secret_access_key>
      MOHE_S3_PUBLIC_BASE_URL=https://<public-bucket-url>
      MOHE_S3_REGION=auto
    """

    def __init__(
        self,
        *,
        endpoint_url: str,
        bucket: str,
        access_key: str,
        secret_key: str,
        public_base_url: str,
        region: str = "auto",
        force_path_style: bool = True,
    ) -> None:
        if not all([bucket, access_key, secret_key, public_base_url]):
            raise RuntimeError(
                "S3/R2 存储配置不完整，请设置 MOHE_S3_BUCKET、MOHE_S3_ACCESS_KEY、"
                "MOHE_S3_SECRET_KEY 与 MOHE_S3_PUBLIC_BASE_URL"
            )
        try:
            import boto3
            from botocore.config import Config
        except ImportError as exc:
            raise RuntimeError(
                "使用 S3/R2/Supabase 存储前请先安装 boto3：pip install boto3"
            ) from exc

        self.bucket = bucket
        self.public_base_url = public_base_url.rstrip("/")
        client_kwargs: dict[str, Any] = {
            "service_name": "s3",
            "region_name": region,
            "aws_access_key_id": access_key,
            "aws_secret_access_key": secret_key,
            "config": Config(
                s3={"addressing_style": "path" if force_path_style else "auto"},
                signature_version="s3v4",
            ),
        }
        if endpoint_url:
            client_kwargs["endpoint_url"] = endpoint_url
        self.client = boto3.client(**client_kwargs)

    def save_bytes(self, key: str, data: bytes, content_type: str) -> str:
        clean = _normalize_key(key)
        self.client.put_object(
            Bucket=self.bucket,
            Key=clean,
            Body=data,
            ContentType=content_type,
            CacheControl="public, max-age=31536000, immutable",
        )
        return f"{self.public_base_url}/{clean}"

    def delete(self, url_or_key: str) -> None:
        raw = url_or_key.strip()
        if not raw:
            return
        prefix = f"{self.public_base_url}/"
        if raw.startswith(prefix):
            key = raw[len(prefix) :]
        elif raw.startswith("/api/media/"):
            key = raw[len("/api/media/") :]
        else:
            key = raw
        clean = _normalize_key(key)
        self.client.delete_object(Bucket=self.bucket, Key=clean)
        # 同步清理服务端同域图片代理缓存
        cache_root = (settings.uploads_dir.parent / "media_cache").resolve()
        cache_file = (cache_root / clean).resolve()
        if cache_root in cache_file.parents and cache_file.is_file():
            cache_file.unlink(missing_ok=True)


@lru_cache(maxsize=1)
def get_storage_provider() -> StorageProvider:
    if settings.storage_mode == "s3":
        return S3StorageProvider(
            endpoint_url=settings.s3_endpoint,
            bucket=settings.s3_bucket,
            access_key=settings.s3_access_key,
            secret_key=settings.s3_secret_key,
            public_base_url=settings.s3_public_base_url,
            region=settings.s3_region,
            force_path_style=settings.s3_force_path_style,
        )
    if settings.storage_mode == "local":
        return LocalStorageProvider(settings.uploads_dir)
    raise RuntimeError(f"不支持的存储模式：{settings.storage_mode}（仅支持 local 或 s3）")

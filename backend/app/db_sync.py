"""面向无持久化硬盘免费 PaaS（如 Render Free）的 SQLite 云端快照同步器。

工作方式（仅在显式配置 MOHE_DB_BACKUP_BUCKET + MOHE_DB_BACKUP_S3_KEY 时启用）：
1. 启动时（init_db 之前）：若本地数据库不存在，自动从私有 S3 兼容桶（如 Supabase Storage 私有桶 / R2）拉取最新 mohe.db 恢复；
2. 写操作后：后台防抖（默认 8 秒）使用 sqlite3.Connection.backup() 生成 WAL 一致性快照并上传到私有桶；
3. 进程优雅关闭时：若存在未上传的改动，立即刷出一次快照。

安全要求：
- MOHE_DB_BACKUP_BUCKET 必须是**私有（Private）存储桶**，严禁与公开访问的图床桶混用，
  以防数据库文件（含用户 bcrypt 密码哈希）被外部直接下载。
"""
from __future__ import annotations

import logging
import sqlite3
import tempfile
import threading
from pathlib import Path
from typing import Any

from .config import settings

logger = logging.getLogger("mohe.db_sync")

_lock = threading.Lock()
_timer: threading.Timer | None = None
_dirty = False
_client_cache: Any = None


def is_db_sync_enabled() -> bool:
    return bool(
        settings.db_backup_bucket
        and settings.db_backup_s3_key
        and settings.s3_access_key
        and settings.s3_secret_key
    )


def _get_s3_client() -> Any:
    global _client_cache
    if _client_cache is not None:
        return _client_cache
    import boto3
    from botocore.config import Config

    client_kwargs: dict[str, Any] = {
        "service_name": "s3",
        "region_name": settings.s3_region,
        "aws_access_key_id": settings.s3_access_key,
        "aws_secret_access_key": settings.s3_secret_key,
        "config": Config(
            s3={"addressing_style": "path" if settings.s3_force_path_style else "auto"},
            signature_version="s3v4",
        ),
    }
    if settings.s3_endpoint:
        client_kwargs["endpoint_url"] = settings.s3_endpoint
    _client_cache = boto3.client(**client_kwargs)
    return _client_cache


def restore_db_if_needed() -> bool:
    """启动时若本地数据库缺失，尝试从私有 S3 桶拉取快照恢复。返回是否成功恢复。"""
    if not is_db_sync_enabled():
        return False

    if settings.s3_bucket and settings.db_backup_bucket == settings.s3_bucket:
        logger.warning(
            "安全警告：MOHE_DB_BACKUP_BUCKET 与公开图床桶 MOHE_S3_BUCKET 相同！"
            "强烈建议单独创建私有桶存放数据库备份，避免外部下载 mohe.db。"
        )

    db_path = settings.db_path
    if db_path.is_file() and db_path.stat().st_size > 0:
        return False

    db_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = db_path.with_suffix(".restore.tmp")
    try:
        client = _get_s3_client()
        client.download_file(settings.db_backup_bucket, settings.db_backup_s3_key, str(tmp_path))
        # 校验下载下来的文件是否为合法 SQLite 数据库
        check_conn = sqlite3.connect(tmp_path)
        try:
            integrity = check_conn.execute("PRAGMA quick_check;").fetchone()[0]
        finally:
            check_conn.close()
        if str(integrity).lower() != "ok":
            raise RuntimeError(f"云端快照完整性校验失败：{integrity}")
        tmp_path.replace(db_path)
        logger.info(
            "已从 S3 私有桶恢复 SQLite 快照：s3://%s/%s -> %s",
            settings.db_backup_bucket,
            settings.db_backup_s3_key,
            db_path,
        )
        return True
    except Exception as exc:
        tmp_path.unlink(missing_ok=True)
        # 首次部署时桶内尚未有备份属于正常情况
        err_code = getattr(getattr(exc, "response", None), "get", lambda *_: {})("Error", {}).get("Code")
        if str(err_code) in ("404", "NoSuchKey", "NotFound"):
            logger.info("云端尚无 SQLite 快照，将初始化全新数据库。")
            return False
        logger.warning("拉取云端 SQLite 快照未成功（将回退到本地初始化）：%s", exc)
        return False


def backup_db_now() -> bool:
    """使用 SQLite Online Backup API 生成 WAL 一致性快照并上传到私有桶。"""
    if not is_db_sync_enabled():
        return False
    db_path = settings.db_path
    if not db_path.is_file():
        return False

    tmp_file: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            prefix="mohe_snap_", suffix=".db", delete=False
        ) as fp:
            tmp_file = Path(fp.name)

        src = sqlite3.connect(db_path, timeout=10)
        dst = sqlite3.connect(tmp_file)
        try:
            src.backup(dst)
        finally:
            dst.close()
            src.close()

        client = _get_s3_client()
        client.upload_file(
            str(tmp_file),
            settings.db_backup_bucket,
            settings.db_backup_s3_key,
            ExtraArgs={"ContentType": "application/x-sqlite3"},
        )
        logger.info(
            "已同步 SQLite 快照至 s3://%s/%s（%d 字节）",
            settings.db_backup_bucket,
            settings.db_backup_s3_key,
            tmp_file.stat().st_size,
        )
        return True
    except Exception as exc:
        logger.warning("上传 SQLite 云端快照失败：%s", exc)
        return False
    finally:
        if tmp_file is not None:
            tmp_file.unlink(missing_ok=True)


def _debounced_runner() -> None:
    global _timer, _dirty
    with _lock:
        _timer = None
        if not _dirty:
            return
        _dirty = False
    ok = backup_db_now()
    if not ok:
        with _lock:
            _dirty = True


def schedule_db_backup() -> None:
    """在数据库写操作完成后调用：防抖触发后台快照同步。"""
    global _timer, _dirty
    if not is_db_sync_enabled():
        return
    with _lock:
        _dirty = True
        if _timer is not None:
            _timer.cancel()
        _timer = threading.Timer(settings.db_backup_debounce_seconds, _debounced_runner)
        _timer.daemon = True
        _timer.start()


def flush_db_backup() -> None:
    """应用优雅关闭时刷出未同步的 SQLite 快照。"""
    global _timer, _dirty
    if not is_db_sync_enabled():
        return
    with _lock:
        if _timer is not None:
            _timer.cancel()
            _timer = None
        should_sync = _dirty
        _dirty = False
    if should_sync:
        backup_db_now()

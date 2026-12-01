"""环境变量配置。

包含数据库路径、校区配置路径、CORS、JWT 认证、Cookie 安全开关、
限流、单容器静态前端托管、StorageProvider（Local / S3-R2 / Supabase）
以及可选的 SQLite S3 云端快照备份配置。
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent

DEFAULT_JWT_SECRET = "lut-mohe-map-local-dev-jwt-secret-change-in-prod"
DEFAULT_ADMIN_PASSWORD = "mohe-admin-2026"


def _load_dotenv_file(path: Path) -> None:
    """用纯标准库加载本地 .env 文件，不覆盖已设置的系统环境变量。"""
    if not path.is_file():
        return
    try:
        content = path.read_text(encoding="utf-8")
    except OSError:
        return

    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if not key or key in os.environ:
            continue
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        os.environ[key] = value


# 按优先级加载：不覆盖外部注入的环境变量（Docker / Render / systemd 优先）
_load_dotenv_file(BACKEND_DIR / ".env")
_load_dotenv_file(PROJECT_ROOT / ".env")


def _split_csv(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


def _parse_bool(value: str | None, default: bool = False) -> bool:
    if value is None or not value.strip():
        return default
    return value.strip().lower() in ("1", "true", "yes", "on")


def _parse_samesite(value: str | None) -> str:
    raw = (value or "lax").strip().lower()
    return raw if raw in ("lax", "strict", "none") else "lax"


def _parse_optional_path(value: str | None) -> Path | None:
    raw = (value or "").strip()
    if not raw:
        return None
    p = Path(raw)
    return p if p.is_absolute() else (BACKEND_DIR / p).resolve()


@dataclass(frozen=True)
class Settings:
    db_path: Path = field(
        default_factory=lambda: Path(
            os.getenv("MOHE_DB_PATH", str(BACKEND_DIR / "data" / "mohe.db"))
        )
    )
    uploads_dir: Path = field(
        default_factory=lambda: Path(
            os.getenv("MOHE_UPLOADS_DIR", str(BACKEND_DIR / "data" / "uploads"))
        )
    )
    campuses_path: Path = field(
        default_factory=lambda: Path(
            os.getenv("MOHE_CAMPUSES_PATH", str(PROJECT_ROOT / "shared" / "campuses.json"))
        )
    )
    cors_origins: list[str] = field(
        default_factory=lambda: _split_csv(
            os.getenv(
                "MOHE_CORS_ORIGINS",
                "http://localhost:5173,http://127.0.0.1:5173",
            )
        )
    )

    # JWT 认证配置（生产环境务必通过 MOHE_JWT_SECRET 覆盖为随机强密钥）
    jwt_secret: str = field(
        default_factory=lambda: os.getenv("MOHE_JWT_SECRET", DEFAULT_JWT_SECRET)
    )
    jwt_algorithm: str = "HS256"
    jwt_expire_hours: int = field(
        default_factory=lambda: int(os.getenv("MOHE_JWT_EXPIRE_HOURS", "720"))
    )

    # Cookie 安全属性（HTTPS 生产环境设置 MOHE_COOKIE_SECURE=true）
    cookie_secure: bool = field(
        default_factory=lambda: _parse_bool(os.getenv("MOHE_COOKIE_SECURE"), default=False)
    )
    cookie_samesite: str = field(
        default_factory=lambda: _parse_samesite(os.getenv("MOHE_COOKIE_SAMESITE"))
    )

    # 是否暴露 FastAPI /docs 与 /openapi.json（生产建议设为 false）
    enable_docs: bool = field(
        default_factory=lambda: _parse_bool(os.getenv("MOHE_ENABLE_DOCS"), default=True)
    )

    # 极速试玩模式：为 true 且数据库无任何标点时，启动自动填充两校区 16 条演示标点
    auto_seed: bool = field(
        default_factory=lambda: _parse_bool(os.getenv("MOHE_AUTO_SEED"), default=False)
    )

    # 单容器模式：指向编译好的 frontend/dist 目录时，由 FastAPI 托管前端 SPA 与 /admin fallback
    frontend_dist: Path | None = field(
        default_factory=lambda: _parse_optional_path(os.getenv("MOHE_FRONTEND_DIST"))
    )

    # 发布限流：单用户每日最多 10 条（冷启动自采实拍期间可临时调大）
    daily_pin_limit: int = field(
        default_factory=lambda: int(os.getenv("MOHE_DAILY_PIN_LIMIT", "10"))
    )

    # 管理员后台密码（生产环境务必通过 MOHE_ADMIN_PASSWORD 覆盖为强密码）
    admin_password: str = field(
        default_factory=lambda: os.getenv("MOHE_ADMIN_PASSWORD", DEFAULT_ADMIN_PASSWORD)
    )

    # 图片存储模式：local（默认本地静态目录）或 s3（兼容 Supabase Storage / Cloudflare R2 / AWS S3）
    storage_mode: str = field(
        default_factory=lambda: os.getenv("MOHE_STORAGE_MODE", "local").strip().lower()
    )
    s3_endpoint: str = field(default_factory=lambda: os.getenv("MOHE_S3_ENDPOINT", "").strip())
    s3_bucket: str = field(default_factory=lambda: os.getenv("MOHE_S3_BUCKET", "").strip())
    s3_access_key: str = field(default_factory=lambda: os.getenv("MOHE_S3_ACCESS_KEY", "").strip())
    s3_secret_key: str = field(default_factory=lambda: os.getenv("MOHE_S3_SECRET_KEY", "").strip())
    s3_region: str = field(
        default_factory=lambda: os.getenv("MOHE_S3_REGION", "auto").strip() or "auto"
    )
    s3_public_base_url: str = field(
        default_factory=lambda: os.getenv("MOHE_S3_PUBLIC_BASE_URL", "").strip().rstrip("/")
    )
    s3_force_path_style: bool = field(
        default_factory=lambda: _parse_bool(os.getenv("MOHE_S3_FORCE_PATH_STYLE"), default=True)
    )

    # 可选：免费无持久化硬盘 PaaS（如 Render Free）的 SQLite S3 私有桶快照自动同步
    # 务必将 MOHE_DB_BACKUP_BUCKET 指向私有（Private）存储桶，切勿放进公开图床桶！
    db_backup_bucket: str = field(
        default_factory=lambda: os.getenv("MOHE_DB_BACKUP_BUCKET", "").strip()
    )
    db_backup_s3_key: str = field(
        default_factory=lambda: os.getenv("MOHE_DB_BACKUP_S3_KEY", "").strip().lstrip("/")
    )
    db_backup_debounce_seconds: float = field(
        default_factory=lambda: max(1.0, float(os.getenv("MOHE_DB_BACKUP_DEBOUNCE_SECONDS", "8")))
    )


settings = Settings()

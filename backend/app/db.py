"""SQLite 连接与建表初始化（开启 WAL）。

用法：
    python -m app.db          # 在 backend/ 目录下执行，初始化/升级数据库
"""
from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from .config import settings

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    username       TEXT    NOT NULL UNIQUE
                   CHECK (length(username) BETWEEN 2 AND 20),
    password_hash  TEXT    NOT NULL,
    role           TEXT    NOT NULL DEFAULT 'user'
                   CHECK (role IN ('user', 'admin')),
    created_at     TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS pins (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    campus            TEXT    NOT NULL CHECK (campus IN ('lgp', 'pjp')),
    lat               REAL    NOT NULL,
    lng               REAL    NOT NULL,
    category          TEXT    NOT NULL,
    floor_hint        TEXT,
    guide_text        TEXT    NOT NULL,
    thumb_url         TEXT    NOT NULL,
    image_url         TEXT    NOT NULL,
    is_temporary      INTEGER NOT NULL DEFAULT 0 CHECK (is_temporary IN (0, 1)),
    status            TEXT    NOT NULL DEFAULT 'published'
                      CHECK (status IN ('published', 'outdated', 'hidden')),
    helpful_count     INTEGER NOT NULL DEFAULT 0,
    outdated_count    INTEGER NOT NULL DEFAULT 0,
    author_id         INTEGER NOT NULL REFERENCES users(id),
    created_at        TEXT    NOT NULL,
    last_verified_at  TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pins_campus_status ON pins (campus, status);
CREATE INDEX IF NOT EXISTS idx_pins_category      ON pins (category);
CREATE INDEX IF NOT EXISTS idx_pins_author        ON pins (author_id);

CREATE TABLE IF NOT EXISTS pin_votes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    pin_id      INTEGER NOT NULL REFERENCES pins(id) ON DELETE CASCADE,
    voter_key   TEXT    NOT NULL,
    vote_type   TEXT    NOT NULL CHECK (vote_type IN ('helpful', 'outdated')),
    created_at  TEXT    NOT NULL,
    UNIQUE (pin_id, voter_key, vote_type)
);

CREATE TABLE IF NOT EXISTS reports (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    pin_id      INTEGER NOT NULL REFERENCES pins(id) ON DELETE CASCADE,
    reason      TEXT    NOT NULL
                CHECK (reason IN ('privacy', 'inaccurate', 'spam', 'duplicate')),
    detail      TEXT,
    status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    created_at  TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_pin_status ON reports (pin_id, status);

CREATE TABLE IF NOT EXISTS pin_revisions (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    pin_id         INTEGER NOT NULL REFERENCES pins(id) ON DELETE CASCADE,
    category       TEXT    NOT NULL,
    floor_hint     TEXT,
    guide_text     TEXT    NOT NULL,
    thumb_url      TEXT    NOT NULL DEFAULT '',
    image_url      TEXT    NOT NULL DEFAULT '',
    is_temporary   INTEGER NOT NULL DEFAULT 0 CHECK (is_temporary IN (0, 1)),
    editor_id      INTEGER NOT NULL REFERENCES users(id),
    edit_note      TEXT,
    created_at     TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pin_revisions_pin_created ON pin_revisions (pin_id, created_at DESC, id DESC);
"""

EXPECTED_TABLES = ("users", "pins", "pin_votes", "reports", "pin_revisions")


def connect(db_path: Path | None = None) -> sqlite3.Connection:
    """打开连接并设置每连接级 PRAGMA。"""
    path = Path(db_path or settings.db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=10, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    return conn


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db(db_path: Path | None = None) -> dict:
    """建表（幂等）并开启 WAL，返回数据库状态摘要。"""
    conn = connect(db_path)
    try:
        journal_mode = conn.execute("PRAGMA journal_mode = WAL;").fetchone()[0]
        conn.executescript(SCHEMA_SQL)
        conn.commit()
        return {"journal_mode": journal_mode, "tables": list_tables(conn)}
    finally:
        conn.close()


def list_tables(conn: sqlite3.Connection) -> list[str]:
    rows = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).fetchall()
    return [r[0] for r in rows]


def db_status() -> dict:
    with get_conn() as conn:
        journal_mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        foreign_keys = bool(conn.execute("PRAGMA foreign_keys;").fetchone()[0])
        tables = list_tables(conn)
    missing = [t for t in EXPECTED_TABLES if t not in tables]
    return {
        "journal_mode": journal_mode,
        "foreign_keys": foreign_keys,
        "tables": tables,
        "missing_tables": missing,
        "ok": journal_mode.lower() == "wal" and not missing,
    }


if __name__ == "__main__":
    summary = init_db()
    print(f"数据库已初始化：{settings.db_path}")
    print(f"journal_mode = {summary['journal_mode']}")
    print(f"tables = {', '.join(summary['tables'])}")

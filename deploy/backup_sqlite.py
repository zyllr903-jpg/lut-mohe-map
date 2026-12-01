"""SQLite WAL 安全在线热备脚本（纯标准库，支持 Windows / Linux crontab）。

为什么不能直接 cp mohe.db？
  SQLite 开启 WAL 后，最新写入可能仍在 mohe.db-wal 中，直接复制文件可能丢数据或损坏。
  本脚本使用 sqlite3.Connection.backup() 生成完整一致性单文件备份，并做 integrity_check。

用法示例：
  python deploy/backup_sqlite.py
  python deploy/backup_sqlite.py --db backend/data/mohe.db --out-dir deploy/backups --keep-days 14
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DB = PROJECT_ROOT / "backend" / "data" / "mohe.db"
DEFAULT_OUT_DIR = PROJECT_ROOT / "deploy" / "backups"


def backup_sqlite(db_path: Path, out_dir: Path, keep_days: int) -> Path:
    if not db_path.is_file():
        raise FileNotFoundError(f"未找到数据库文件：{db_path}")

    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    target = out_dir / f"mohe_{stamp}.db"
    tmp_target = out_dir / f".mohe_{stamp}.db.tmp"

    src = sqlite3.connect(db_path, timeout=15)
    dst = sqlite3.connect(tmp_target)
    try:
        src.backup(dst)
        dst.commit()
    finally:
        dst.close()
        src.close()

    # 完整性校验
    chk = sqlite3.connect(tmp_target)
    try:
        res = chk.execute("PRAGMA integrity_check;").fetchone()[0]
    finally:
        chk.close()
    if str(res).lower() != "ok":
        tmp_target.unlink(missing_ok=True)
        raise RuntimeError(f"备份文件完整性校验失败：{res}")

    tmp_target.replace(target)

    # 清理过期旧备份
    if keep_days > 0:
        cutoff = time.time() - keep_days * 86400
        for old in out_dir.glob("mohe_*.db"):
            if old != target and old.is_file() and old.stat().st_mtime < cutoff:
                old.unlink(missing_ok=True)

    return target


def main() -> int:
    parser = argparse.ArgumentParser(description="兰理磨合地图 SQLite WAL 安全在线热备工具")
    parser.add_argument("--db", type=Path, default=DEFAULT_DB, help="源 SQLite 数据库路径")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR, help="备份输出目录")
    parser.add_argument("--keep-days", type=int, default=14, help="保留最近多少天的备份（<=0 不清理）")
    args = parser.parse_args()

    try:
        backup_file = backup_sqlite(args.db.resolve(), args.out_dir.resolve(), args.keep_days)
    except Exception as exc:
        print(f"[失败] 备份中止：{exc}", file=sys.stderr)
        return 1

    size_kb = max(1, round(backup_file.stat().st_size / 1024))
    print(f"[成功] 已生成校验通过的 SQLite 热备：{backup_file}（{size_kb} KB）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

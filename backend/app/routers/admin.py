"""管理员审核后台接口（支持 X-Admin-Token 或管理员角色 JWT）。"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from ..auth import require_admin
from ..db import get_conn
from ..db_sync import schedule_db_backup
from ..storage import get_storage_provider
from .pins import _serialize_pin

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])

REPORT_REASON_LABELS: dict[str, str] = {
    "privacy": "含隐私/正脸",
    "inaccurate": "位置或指引有误",
    "spam": "广告/灌水",
    "duplicate": "重复标点",
}


class AdminPatchPinPayload(BaseModel):
    status: Literal["published", "hidden"] | None = None
    reset_outdated: bool = False
    resolve_reports: bool | None = None


def _attach_report_summary(conn: Any, rows: list[Any], now: datetime) -> list[dict[str, Any]]:
    if not rows:
        return []

    pin_ids = [int(r["id"]) for r in rows]
    placeholders = ",".join("?" for _ in pin_ids)
    report_rows = conn.execute(
        f"""
        SELECT id, pin_id, reason, detail, status, created_at
        FROM reports
        WHERE pin_id IN ({placeholders})
        ORDER BY created_at DESC, id DESC
        """,
        pin_ids,
    ).fetchall()

    reports_by_pin: dict[int, list[Any]] = {pid: [] for pid in pin_ids}
    for rep in report_rows:
        reports_by_pin[int(rep["pin_id"])].append(rep)

    items: list[dict[str, Any]] = []
    for row in rows:
        base = _serialize_pin(row, now)
        reps = reports_by_pin.get(int(row["id"]), [])
        open_reps = [r for r in reps if r["status"] == "open"]

        reason_order: list[str] = []
        seen_reasons: set[str] = set()
        for r in open_reps or reps:
            reason = str(r["reason"])
            if reason not in seen_reasons:
                seen_reasons.add(reason)
                reason_order.append(reason)

        base.update(
            {
                "open_report_count": len(open_reps),
                "total_report_count": len(reps),
                "report_reasons": reason_order,
                "report_reason_labels": [
                    REPORT_REASON_LABELS.get(r, r) for r in reason_order
                ],
                "open_reports": [
                    {
                        "id": r["id"],
                        "reason": r["reason"],
                        "reason_label": REPORT_REASON_LABELS.get(r["reason"], r["reason"]),
                        "detail": r["detail"],
                        "created_at": r["created_at"],
                    }
                    for r in open_reps[:5]
                ],
            }
        )
        items.append(base)
    return items


def _query_counts(conn: Any) -> dict[str, int]:
    reported = int(
        conn.execute(
            """
            SELECT COUNT(*) FROM pins p
            WHERE p.status = 'hidden'
               OR EXISTS (
                   SELECT 1 FROM reports r
                   WHERE r.pin_id = p.id AND r.status = 'open'
               )
            """
        ).fetchone()[0]
    )
    outdated = int(
        conn.execute(
            "SELECT COUNT(*) FROM pins WHERE status = 'outdated' OR outdated_count > 0"
        ).fetchone()[0]
    )
    recent = int(conn.execute("SELECT COUNT(*) FROM pins").fetchone()[0])
    return {"reported": reported, "outdated": outdated, "recent": recent}


@router.get("/pins")
def list_admin_pins(
    filter_by: Literal["reported", "outdated", "recent"] = Query(
        default="reported", alias="filter"
    ),
) -> dict[str, Any]:
    now = datetime.now(timezone.utc)

    with get_conn() as conn:
        if filter_by == "reported":
            sql = """
                SELECT
                    p.*,
                    u.username AS author_name,
                    (SELECT COUNT(*) FROM reports r WHERE r.pin_id = p.id AND r.status = 'open') AS open_cnt,
                    (SELECT MAX(r.created_at) FROM reports r WHERE r.pin_id = p.id AND r.status = 'open') AS latest_rep
                FROM pins p
                JOIN users u ON u.id = p.author_id
                WHERE p.status = 'hidden'
                   OR EXISTS (SELECT 1 FROM reports r WHERE r.pin_id = p.id AND r.status = 'open')
                ORDER BY open_cnt DESC, (p.status = 'hidden') DESC, COALESCE(latest_rep, p.created_at) DESC, p.id DESC
            """
        elif filter_by == "outdated":
            sql = """
                SELECT p.*, u.username AS author_name
                FROM pins p
                JOIN users u ON u.id = p.author_id
                WHERE p.status = 'outdated' OR p.outdated_count > 0
                ORDER BY (p.status = 'outdated') DESC, p.outdated_count DESC, p.created_at DESC, p.id DESC
            """
        else:
            sql = """
                SELECT p.*, u.username AS author_name
                FROM pins p
                JOIN users u ON u.id = p.author_id
                ORDER BY p.created_at DESC, p.id DESC
            """

        rows = conn.execute(sql).fetchall()
        items = _attach_report_summary(conn, rows, now)
        counts = _query_counts(conn)

    return {
        "filter": filter_by,
        "items": items,
        "total": len(items),
        "counts": counts,
    }


@router.patch("/pins/{pin_id}")
def patch_admin_pin(pin_id: int, payload: AdminPatchPinPayload) -> dict[str, Any]:
    if payload.status is None and not payload.reset_outdated and not payload.resolve_reports:
        raise HTTPException(status_code=400, detail="请至少指定一项修改操作")

    now = datetime.now(timezone.utc)
    now_iso = now.isoformat(timespec="seconds")

    with get_conn() as conn:
        existing = conn.execute("SELECT * FROM pins WHERE id = ?", (pin_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="未找到该指引点")

        next_status = payload.status or existing["status"]
        updates: list[str] = []
        params: list[Any] = []

        if payload.reset_outdated:
            next_status = payload.status or "published"
            updates.extend(["outdated_count = 0", "last_verified_at = ?"])
            params.append(now_iso)
            conn.execute(
                "DELETE FROM pin_votes WHERE pin_id = ? AND vote_type = 'outdated'",
                (pin_id,),
            )

        if next_status != existing["status"] or payload.status is not None or payload.reset_outdated:
            updates.append("status = ?")
            params.append(next_status)

        if updates:
            params.append(pin_id)
            conn.execute(f"UPDATE pins SET {', '.join(updates)} WHERE id = ?", params)

        should_resolve = (
            payload.resolve_reports
            if payload.resolve_reports is not None
            else (payload.reset_outdated or next_status == "published")
        )
        if should_resolve:
            conn.execute(
                "UPDATE reports SET status = 'resolved' WHERE pin_id = ? AND status = 'open'",
                (pin_id,),
            )

        row = conn.execute(
            """
            SELECT p.*, u.username AS author_name
            FROM pins p
            JOIN users u ON u.id = p.author_id
            WHERE p.id = ?
            """,
            (pin_id,),
        ).fetchone()
        pin_item = _attach_report_summary(conn, [row], now)[0]
        counts = _query_counts(conn)

    schedule_db_backup()
    return {"ok": True, "pin": pin_item, "counts": counts}


@router.delete("/pins/{pin_id}")
def delete_admin_pin(pin_id: int) -> dict[str, Any]:
    with get_conn() as conn:
        existing = conn.execute(
            "SELECT id, thumb_url, image_url FROM pins WHERE id = ?",
            (pin_id,),
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="未找到该指引点")

        thumb_url = str(existing["thumb_url"] or "")
        image_url = str(existing["image_url"] or "")
        rev_rows = conn.execute(
            "SELECT thumb_url, image_url FROM pin_revisions WHERE pin_id = ?",
            (pin_id,),
        ).fetchall()
        candidate_urls: list[str] = []
        for raw_u in [thumb_url, image_url] + [
            str(r[col] or "") for r in rev_rows for col in ("thumb_url", "image_url")
        ]:
            if raw_u and raw_u not in candidate_urls:
                candidate_urls.append(raw_u)

        conn.execute("DELETE FROM pins WHERE id = ?", (pin_id,))

        unused_urls: list[str] = []
        for url in candidate_urls:
            in_pins = bool(
                conn.execute(
                    "SELECT 1 FROM pins WHERE thumb_url = ? OR image_url = ? LIMIT 1",
                    (url, url),
                ).fetchone()
            )
            in_revs = bool(
                conn.execute(
                    "SELECT 1 FROM pin_revisions WHERE thumb_url = ? OR image_url = ? LIMIT 1",
                    (url, url),
                ).fetchone()
            )
            if not in_pins and not in_revs:
                unused_urls.append(url)
        counts = _query_counts(conn)

    storage = get_storage_provider()
    deleted_files: list[str] = []
    for url in unused_urls:
        try:
            storage.delete(url)
            deleted_files.append(url)
        except Exception:
            # 数据库已删除，文件删除失败不阻断接口响应
            pass

    schedule_db_backup()
    return {
        "ok": True,
        "deleted_id": pin_id,
        "deleted_files": deleted_files,
        "counts": counts,
    }

"""标点查询、发布、众包投票与举报接口（Round 2~4）。"""
from __future__ import annotations

import math
import re
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from pydantic import BaseModel, Field

from ..auth import get_current_user
from ..config import settings
from ..db import get_conn
from ..db_sync import schedule_db_backup
from ..rate_limit import check_rate_limit, get_client_ip
from ..storage import get_storage_provider
from .system import load_campuses

router = APIRouter(prefix="/api", tags=["pins"])

TEMP_EXPIRE_DAYS = 14
REVISION_COOLDOWN_DAYS = 7
OUTDATED_AUTO_THRESHOLD = 3
REPORT_AUTO_HIDE_THRESHOLD = 2
EARTH_RADIUS_M = 6371000.0
MAX_THUMB_BYTES = 80 * 1024
MAX_IMAGE_BYTES = 300 * 1024
CST_TZ = timezone(timedelta(hours=8))
VOTER_KEY_RE = re.compile(r"^(?:u:\d+|g:[A-Za-z0-9_-]{4,64})$")


class VotePayload(BaseModel):
    voter_key: str = Field(..., min_length=3, max_length=80)
    vote_type: Literal["helpful", "outdated"]


class ReportPayload(BaseModel):
    reason: Literal["privacy", "inaccurate", "spam", "duplicate"]
    detail: str | None = Field(default=None, max_length=200)


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> int:
    """计算两个 WGS-84 坐标间的球面距离（米，四舍五入取整）。"""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(EARTH_RADIUS_M * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)))


def detect_image_format(data: bytes) -> tuple[str, str] | None:
    """通过文件魔数校验图片真实格式，防止伪造扩展名或非图片上传。"""
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp", "image/webp"
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return "jpg", "image/jpeg"
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png", "image/png"
    return None


def is_in_campus_bounds(bounds: dict[str, float], lat: float, lng: float) -> bool:
    return (
        bounds["south"] <= lat <= bounds["north"]
        and bounds["west"] <= lng <= bounds["east"]
    )


def expand_search_terms(raw_q: str, campus: str | None) -> tuple[list[str], list[dict[str, str]]]:
    """结合 shared/campuses.json 的新旧楼名别名词典展开检索词。"""
    q = raw_q.strip()
    if not q:
        return [], []

    cfg = load_campuses()
    alias_map: dict[str, list[dict[str, Any]]] = cfg.get("building_aliases", {})
    groups: list[dict[str, Any]] = []
    if campus and campus in alias_map:
        groups = alias_map[campus]
    else:
        for items in alias_map.values():
            groups.extend(items)

    q_lower = q.lower()
    terms: list[str] = [q]
    seen = {q_lower}
    matched_aliases: list[dict[str, str]] = []

    def add_term(term: str) -> None:
        key = term.lower()
        if term and key not in seen:
            seen.add(key)
            terms.append(term)

    for entry in groups:
        canonical = str(entry.get("canonical", "")).strip()
        aliases = [str(a).strip() for a in entry.get("aliases", []) if str(a).strip()]
        if not canonical:
            continue
        names = [canonical, *aliases]
        hit_name: str | None = None
        for name in names:
            nl = name.lower()
            if q_lower == nl or q_lower in nl or (len(nl) >= 2 and nl in q_lower):
                hit_name = name
                break
        if hit_name is not None:
            for name in names:
                add_term(name)
            if hit_name.lower() != canonical.lower():
                matched_aliases.append({"matched": hit_name, "canonical": canonical})

    return terms, matched_aliases


def _parse_iso_utc(raw: str) -> datetime | None:
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _is_maybe_expired(is_temporary: int, last_verified_at: str, now: datetime) -> bool:
    if not is_temporary:
        return False
    dt = _parse_iso_utc(last_verified_at)
    if dt is None:
        return False
    return (now - dt) > timedelta(days=TEMP_EXPIRE_DAYS)


def _serialize_revision(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "pin_id": row["pin_id"],
        "category": row["category"],
        "floor_hint": row["floor_hint"],
        "guide_text": row["guide_text"],
        "thumb_url": row["thumb_url"] or "",
        "image_url": row["image_url"] or "",
        "is_temporary": bool(row["is_temporary"]),
        "editor_id": row["editor_id"],
        "editor_name": row["editor_name"],
        "edit_note": row["edit_note"],
        "created_at": row["created_at"],
    }


def _fetch_revision_summary(
    conn: Any, pin_ids: list[int], now: datetime
) -> dict[int, dict[str, Any]]:
    if not pin_ids:
        return {}
    placeholders = ",".join("?" for _ in pin_ids)
    rows = conn.execute(
        f"""
        SELECT r.*, u.username AS editor_name
        FROM pin_revisions r
        JOIN users u ON u.id = r.editor_id
        WHERE r.pin_id IN ({placeholders})
        ORDER BY r.created_at DESC, r.id DESC
        """,
        pin_ids,
    ).fetchall()

    summary: dict[int, dict[str, Any]] = {}
    for row in rows:
        pid = int(row["pin_id"])
        if pid not in summary:
            locked_until: str | None = None
            created_dt = _parse_iso_utc(str(row["created_at"]))
            if created_dt is not None:
                unlock_dt = created_dt + timedelta(days=REVISION_COOLDOWN_DAYS)
                if unlock_dt > now:
                    locked_until = unlock_dt.isoformat(timespec="seconds")
            summary[pid] = {
                "latest_revision": _serialize_revision(row),
                "revision_count": 1,
                "edit_locked_until": locked_until,
            }
        else:
            summary[pid]["revision_count"] += 1
    return summary


def _serialize_pin(
    row: Any,
    now: datetime,
    user_lat: float | None = None,
    user_lng: float | None = None,
    revision_info: dict[str, Any] | None = None,
) -> dict[str, Any]:
    distance_m = (
        haversine_m(user_lat, user_lng, row["lat"], row["lng"])
        if user_lat is not None and user_lng is not None
        else None
    )
    rev_info = revision_info or {}
    return {
        "id": row["id"],
        "campus": row["campus"],
        "lat": row["lat"],
        "lng": row["lng"],
        "category": row["category"],
        "floor_hint": row["floor_hint"],
        "guide_text": row["guide_text"],
        "thumb_url": row["thumb_url"] or "",
        "image_url": row["image_url"] or "",
        "is_temporary": bool(row["is_temporary"]),
        "is_maybe_expired": _is_maybe_expired(row["is_temporary"], row["last_verified_at"], now),
        "status": row["status"],
        "helpful_count": row["helpful_count"],
        "outdated_count": row["outdated_count"],
        "author_id": row["author_id"],
        "author_name": row["author_name"],
        "created_at": row["created_at"],
        "last_verified_at": row["last_verified_at"],
        "distance_m": distance_m,
        "latest_revision": rev_info.get("latest_revision"),
        "revision_count": int(rev_info.get("revision_count", 0)),
        "edit_locked_until": rev_info.get("edit_locked_until"),
    }


async def _validate_optional_images(
    thumb_file: UploadFile | None,
    image_file: UploadFile | None,
) -> tuple[tuple[bytes, str, str] | None, tuple[bytes, str, str] | None]:
    """校验可选上传图片：全空时允许无图；若提供图片则严格校验大小与真实魔数格式。"""
    thumb_bytes = await thumb_file.read(MAX_THUMB_BYTES + 1) if thumb_file is not None else b""
    image_bytes = await image_file.read(MAX_IMAGE_BYTES + 1) if image_file is not None else b""

    if not thumb_bytes and not image_bytes:
        return None, None
    if not image_bytes:
        raise HTTPException(status_code=400, detail="上传图片时原图不能为空")
    if not thumb_bytes:
        # 兼容只传了单张小图的情况（若不超过缩略图上限直接复用）
        if len(image_bytes) <= MAX_THUMB_BYTES:
            thumb_bytes = image_bytes
        else:
            raise HTTPException(status_code=400, detail="上传图片时缩略图不能为空")

    if len(thumb_bytes) > MAX_THUMB_BYTES:
        raise HTTPException(status_code=400, detail="缩略图体积超过 80KB 限制，请重新选择图片")
    thumb_fmt = detect_image_format(thumb_bytes)
    if thumb_fmt is None:
        raise HTTPException(status_code=400, detail="缩略图格式无效，仅支持 WebP / JPEG / PNG")

    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="压缩后原图体积超过 300KB 限制，请重新压缩后上传")
    image_fmt = detect_image_format(image_bytes)
    if image_fmt is None:
        raise HTTPException(status_code=400, detail="原图格式无效，仅支持 WebP / JPEG / PNG")

    return (thumb_bytes, thumb_fmt[0], thumb_fmt[1]), (image_bytes, image_fmt[0], image_fmt[1])


@router.get("/pins")
def list_pins(
    campus: str | None = Query(default=None, pattern="^(lgp|pjp)$"),
    category: str | None = Query(default=None),
    q: str | None = Query(default=None, max_length=80),
    lat: float | None = Query(default=None, ge=-90, le=90),
    lng: float | None = Query(default=None, ge=-180, le=180),
) -> dict[str, Any]:
    conditions = ["p.status != 'hidden'"]
    params: list[Any] = []

    if campus:
        conditions.append("p.campus = ?")
        params.append(campus)

    if category:
        conditions.append("p.category = ?")
        params.append(category)

    matched_aliases: list[dict[str, str]] = []
    if q and q.strip():
        terms, matched_aliases = expand_search_terms(q, campus)
        if terms:
            or_clauses = []
            for term in terms:
                like = f"%{term}%"
                or_clauses.append(
                    "("
                    "lower(p.guide_text) LIKE lower(?) "
                    "OR lower(COALESCE(p.floor_hint, '')) LIKE lower(?) "
                    "OR EXISTS ("
                    "SELECT 1 FROM pin_revisions r WHERE r.pin_id = p.id "
                    "AND (lower(r.guide_text) LIKE lower(?) OR lower(COALESCE(r.floor_hint, '')) LIKE lower(?))"
                    ")"
                    ")"
                )
                params.extend([like, like, like, like])
            conditions.append("(" + " OR ".join(or_clauses) + ")")

    sql = f"""
        SELECT p.*, u.username AS author_name
        FROM pins p
        JOIN users u ON u.id = p.author_id
        WHERE {' AND '.join(conditions)}
        ORDER BY p.created_at DESC, p.id DESC
    """
    now = datetime.now(timezone.utc)
    with get_conn() as conn:
        rows = conn.execute(sql, params).fetchall()
        rev_map = _fetch_revision_summary(conn, [int(r["id"]) for r in rows], now)

    has_geo = lat is not None and lng is not None
    items = [
        _serialize_pin(
            r,
            now,
            lat if has_geo else None,
            lng if has_geo else None,
            rev_map.get(int(r["id"])),
        )
        for r in rows
    ]
    if has_geo:
        items.sort(key=lambda item: (item["distance_m"], -item["id"]))

    return {
        "items": items,
        "total": len(items),
        "sorted_by": "distance" if has_geo else "recent",
        "matched_aliases": matched_aliases,
    }


@router.get("/pins/{pin_id}")
def get_pin(
    pin_id: int,
    lat: float | None = Query(default=None, ge=-90, le=90),
    lng: float | None = Query(default=None, ge=-180, le=180),
) -> dict[str, Any]:
    sql = """
        SELECT p.*, u.username AS author_name
        FROM pins p
        JOIN users u ON u.id = p.author_id
        WHERE p.id = ? AND p.status != 'hidden'
    """
    now = datetime.now(timezone.utc)
    with get_conn() as conn:
        row = conn.execute(sql, (pin_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="未找到该指引点或已被隐藏")
        rev_map = _fetch_revision_summary(conn, [int(row["id"])], now)

    has_geo = lat is not None and lng is not None
    return _serialize_pin(
        row,
        now,
        lat if has_geo else None,
        lng if has_geo else None,
        rev_map.get(int(row["id"])),
    )


@router.post("/pins", status_code=status.HTTP_201_CREATED)
async def create_pin(
    campus: str = Form(...),
    lat: float = Form(...),
    lng: float = Form(...),
    category: str = Form(...),
    guide_text: str = Form(...),
    floor_hint: str | None = Form(default=None),
    is_temporary: bool = Form(default=False),
    thumb_file: UploadFile | None = File(default=None),
    image_file: UploadFile | None = File(default=None),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    cfg = load_campuses()
    campuses_cfg = cfg.get("campuses", {})
    if campus not in campuses_cfg:
        raise HTTPException(status_code=400, detail="无效的校区参数，仅支持 lgp 或 pjp")

    campus_info = campuses_cfg[campus]
    if not is_in_campus_bounds(campus_info["bounds"], lat, lng):
        raise HTTPException(
            status_code=400,
            detail=f"所选位置超出{campus_info['name']}地理围栏范围，请拖动地图回到蓝色虚线框内",
        )

    valid_categories = {c["id"] for c in cfg.get("categories", [])}
    if category not in valid_categories:
        raise HTTPException(status_code=400, detail="无效的标点分类")

    clean_guide = guide_text.strip()
    if len(clean_guide) < 5 or len(clean_guide) > 100:
        raise HTTPException(status_code=400, detail="一句话指引长度需在 5~100 字之间")

    clean_floor: str | None = None
    if floor_hint is not None and floor_hint.strip():
        clean_floor = floor_hint.strip()
        if len(clean_floor) > 20:
            raise HTTPException(status_code=400, detail="楼层/位置标签最多 20 字")

    # 拍照选填：若传图则校验体积与魔数格式
    thumb_checked, image_checked = await _validate_optional_images(thumb_file, image_file)

    now_utc = datetime.now(timezone.utc)
    # 按中国标准时间（UTC+8）自然日统计单用户每日限流（默认 10 条）
    day_start_cst = now_utc.astimezone(CST_TZ).replace(hour=0, minute=0, second=0, microsecond=0)
    day_start_utc_iso = day_start_cst.astimezone(timezone.utc).isoformat(timespec="seconds")

    with get_conn() as conn:
        today_count = conn.execute(
            "SELECT COUNT(*) FROM pins WHERE author_id = ? AND created_at >= ?",
            (current_user["id"], day_start_utc_iso),
        ).fetchone()[0]
        if today_count >= settings.daily_pin_limit:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"今天已发布 {settings.daily_pin_limit} 条标点，已达每日上限，明天再来分享吧",
            )

    storage = get_storage_provider()
    ym = now_utc.strftime("%Y%m")
    uid = uuid.uuid4().hex

    thumb_url = ""
    image_url = ""
    try:
        if thumb_checked is not None and image_checked is not None:
            thumb_bytes, thumb_ext, thumb_mime = thumb_checked
            image_bytes, image_ext, image_mime = image_checked
            thumb_url = storage.save_bytes(f"pins/{ym}/{uid}_thumb.{thumb_ext}", thumb_bytes, thumb_mime)
            image_url = storage.save_bytes(f"pins/{ym}/{uid}_full.{image_ext}", image_bytes, image_mime)

        now_iso = now_utc.isoformat(timespec="seconds")
        with get_conn() as conn:
            cur = conn.execute(
                """
                INSERT INTO pins (
                    campus, lat, lng, category, floor_hint, guide_text,
                    thumb_url, image_url, is_temporary, status,
                    helpful_count, outdated_count, author_id,
                    created_at, last_verified_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 0, 0, ?, ?, ?)
                """,
                (
                    campus,
                    round(lat, 6),
                    round(lng, 6),
                    category,
                    clean_floor,
                    clean_guide,
                    thumb_url,
                    image_url,
                    1 if is_temporary else 0,
                    current_user["id"],
                    now_iso,
                    now_iso,
                ),
            )
            pin_id = int(cur.lastrowid)
            row = conn.execute(
                """
                SELECT p.*, u.username AS author_name
                FROM pins p
                JOIN users u ON u.id = p.author_id
                WHERE p.id = ?
                """,
                (pin_id,),
            ).fetchone()
    except Exception:
        if thumb_url:
            storage.delete(thumb_url)
        if image_url:
            storage.delete(image_url)
        raise

    schedule_db_backup()
    return _serialize_pin(row, now_utc)


@router.post("/pins/{pin_id}/revisions", status_code=status.HTTP_201_CREATED)
async def create_pin_revision(
    pin_id: int,
    category: str = Form(...),
    guide_text: str = Form(...),
    floor_hint: str | None = Form(default=None),
    is_temporary: bool = Form(default=False),
    edit_note: str | None = Form(default=None),
    thumb_file: UploadFile | None = File(default=None),
    image_file: UploadFile | None = File(default=None),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """申请并发布标点修改版：与原版同时展示；同一标点修改后 7 天内禁止再次修改。"""
    cfg = load_campuses()
    valid_categories = {c["id"] for c in cfg.get("categories", [])}
    if category not in valid_categories:
        raise HTTPException(status_code=400, detail="无效的标点分类")

    clean_guide = guide_text.strip()
    if len(clean_guide) < 5 or len(clean_guide) > 100:
        raise HTTPException(status_code=400, detail="修改后的一句话指引长度需在 5~100 字之间")

    clean_floor: str | None = None
    if floor_hint is not None and floor_hint.strip():
        clean_floor = floor_hint.strip()
        if len(clean_floor) > 20:
            raise HTTPException(status_code=400, detail="楼层/位置标签最多 20 字")

    clean_note: str | None = None
    if edit_note is not None and edit_note.strip():
        clean_note = edit_note.strip()
        if len(clean_note) > 60:
            raise HTTPException(status_code=400, detail="修改说明最多 60 字")

    thumb_checked, image_checked = await _validate_optional_images(thumb_file, image_file)

    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.isoformat(timespec="seconds")

    with get_conn() as conn:
        pin_row = conn.execute(
            "SELECT * FROM pins WHERE id = ? AND status != 'hidden'",
            (pin_id,),
        ).fetchone()
        if pin_row is None:
            raise HTTPException(status_code=404, detail="未找到该指引点或已被隐藏")

        last_rev = conn.execute(
            """
            SELECT * FROM pin_revisions
            WHERE pin_id = ?
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            """,
            (pin_id,),
        ).fetchone()

        if last_rev is not None:
            last_dt = _parse_iso_utc(str(last_rev["created_at"]))
            if last_dt is not None:
                unlock_dt = last_dt + timedelta(days=REVISION_COOLDOWN_DAYS)
                if unlock_dt > now_utc:
                    unlock_cst = unlock_dt.astimezone(CST_TZ).strftime("%Y-%m-%d %H:%M")
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"该标点 7 天内已修改过，下次可修改时间：{unlock_cst}",
                    )

        # 检查是否相对于当前最新展示版有实质修改（或补传了图片）
        baseline = last_rev if last_rev is not None else pin_row
        same_content = (
            str(baseline["category"]) == category
            and (baseline["floor_hint"] or None) == clean_floor
            and str(baseline["guide_text"]).strip() == clean_guide
            and bool(baseline["is_temporary"]) == bool(is_temporary)
        )
        if same_content and image_checked is None:
            raise HTTPException(
                status_code=400,
                detail="请至少修改一项文字/标签/分类，或补充上传一张实拍图后再提交",
            )

    storage = get_storage_provider()
    ym = now_utc.strftime("%Y%m")
    uid = uuid.uuid4().hex
    thumb_url = ""
    image_url = ""

    try:
        if thumb_checked is not None and image_checked is not None:
            thumb_bytes, thumb_ext, thumb_mime = thumb_checked
            image_bytes, image_ext, image_mime = image_checked
            thumb_url = storage.save_bytes(f"revisions/{ym}/{uid}_thumb.{thumb_ext}", thumb_bytes, thumb_mime)
            image_url = storage.save_bytes(f"revisions/{ym}/{uid}_full.{image_ext}", image_bytes, image_mime)

        with get_conn() as conn:
            conn.execute(
                """
                INSERT INTO pin_revisions (
                    pin_id, category, floor_hint, guide_text,
                    thumb_url, image_url, is_temporary,
                    editor_id, edit_note, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    pin_id,
                    category,
                    clean_floor,
                    clean_guide,
                    thumb_url,
                    image_url,
                    1 if is_temporary else 0,
                    current_user["id"],
                    clean_note,
                    now_iso,
                ),
            )
            conn.execute(
                "UPDATE pins SET last_verified_at = ? WHERE id = ?",
                (now_iso, pin_id),
            )
            updated_row = conn.execute(
                """
                SELECT p.*, u.username AS author_name
                FROM pins p
                JOIN users u ON u.id = p.author_id
                WHERE p.id = ?
                """,
                (pin_id,),
            ).fetchone()
            rev_map = _fetch_revision_summary(conn, [pin_id], now_utc)
    except Exception:
        if thumb_url:
            storage.delete(thumb_url)
        if image_url:
            storage.delete(image_url)
        raise

    schedule_db_backup()
    return _serialize_pin(updated_row, now_utc, revision_info=rev_map.get(pin_id))


@router.post("/pins/{pin_id}/vote")
def vote_pin(pin_id: int, payload: VotePayload) -> dict[str, Any]:
    voter_key = payload.voter_key.strip()
    if not VOTER_KEY_RE.match(voter_key):
        raise HTTPException(
            status_code=400,
            detail="无效的投票标识，需为 u:<user_id> 或 g:<local_uuid>",
        )

    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.isoformat(timespec="seconds")
    already_voted = False

    with get_conn() as conn:
        existing = conn.execute(
            """
            SELECT p.*, u.username AS author_name
            FROM pins p
            JOIN users u ON u.id = p.author_id
            WHERE p.id = ? AND p.status != 'hidden'
            """,
            (pin_id,),
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="未找到该指引点或已被隐藏")

        try:
            conn.execute(
                """
                INSERT INTO pin_votes (pin_id, voter_key, vote_type, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (pin_id, voter_key, payload.vote_type, now_iso),
            )
        except sqlite3.IntegrityError:
            already_voted = True

        if not already_voted:
            if payload.vote_type == "helpful":
                conn.execute(
                    "UPDATE pins SET helpful_count = helpful_count + 1 WHERE id = ?",
                    (pin_id,),
                )
            else:
                conn.execute(
                    """
                    UPDATE pins
                    SET outdated_count = outdated_count + 1,
                        status = CASE
                            WHEN status = 'published' AND outdated_count + 1 >= ?
                            THEN 'outdated'
                            ELSE status
                        END
                    WHERE id = ?
                    """,
                    (OUTDATED_AUTO_THRESHOLD, pin_id),
                )

        updated = conn.execute(
            """
            SELECT p.*, u.username AS author_name
            FROM pins p
            JOIN users u ON u.id = p.author_id
            WHERE p.id = ?
            """,
            (pin_id,),
        ).fetchone()
        rev_map = _fetch_revision_summary(conn, [pin_id], now_utc)

    pin_data = _serialize_pin(updated, now_utc, revision_info=rev_map.get(pin_id))
    if already_voted:
        label = "有用" if payload.vote_type == "helpful" else "已失效"
        message = f"你已经反馈过「{label}」了"
    elif payload.vote_type == "helpful":
        message = "感谢反馈，已标记为有用"
    elif pin_data["status"] == "outdated" and existing["status"] != "outdated":
        message = f"已收到失效反馈，累计达到 {OUTDATED_AUTO_THRESHOLD} 次，该指引点已自动标灰提醒"
    else:
        message = "已收到失效反馈，感谢帮助大家避坑"

    if not already_voted:
        schedule_db_backup()

    return {
        "ok": True,
        "already_voted": already_voted,
        "vote_type": payload.vote_type,
        "message": message,
        "pin": pin_data,
    }


@router.post("/pins/{pin_id}/report", status_code=status.HTTP_201_CREATED)
def report_pin(pin_id: int, payload: ReportPayload, request: Request) -> dict[str, Any]:
    client_ip = get_client_ip(request)
    check_rate_limit(
        f"report_pin:{client_ip}:{pin_id}",
        limit=1,
        window_seconds=86400,
        detail="你已经举报过该指引点，感谢反馈，无需重复提交",
    )
    check_rate_limit(
        f"report_all:{client_ip}",
        limit=10,
        window_seconds=600,
        detail="举报操作过于频繁，请稍后再试",
    )
    clean_detail: str | None = None
    if payload.detail is not None and payload.detail.strip():
        clean_detail = payload.detail.strip()[:200]

    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")

    with get_conn() as conn:
        existing = conn.execute(
            "SELECT id, status FROM pins WHERE id = ? AND status != 'hidden'",
            (pin_id,),
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="未找到该指引点或已被隐藏")

        cur = conn.execute(
            """
            INSERT INTO reports (pin_id, reason, detail, status, created_at)
            VALUES (?, ?, ?, 'open', ?)
            """,
            (pin_id, payload.reason, clean_detail, now_iso),
        )
        report_id = int(cur.lastrowid)

        open_report_count = int(
            conn.execute(
                "SELECT COUNT(*) FROM reports WHERE pin_id = ? AND status = 'open'",
                (pin_id,),
            ).fetchone()[0]
        )

        auto_hidden = False
        pin_status = existing["status"]
        if open_report_count >= REPORT_AUTO_HIDE_THRESHOLD:
            conn.execute("UPDATE pins SET status = 'hidden' WHERE id = ?", (pin_id,))
            auto_hidden = True
            pin_status = "hidden"

    message = (
        "举报已提交。该指引点累计收到多条举报，已自动临时隐藏等待核查。"
        if auto_hidden
        else "举报已提交，感谢你维护地图内容质量。"
    )
    schedule_db_backup()
    return {
        "ok": True,
        "report_id": report_id,
        "pin_id": pin_id,
        "open_report_count": open_report_count,
        "auto_hidden": auto_hidden,
        "pin_status": pin_status,
        "message": message,
    }


@router.get("/leaderboard")
def get_leaderboard(
    sort: Literal["helpful", "pins"] = Query(default="helpful"),
    limit: int = Query(default=50, ge=1, le=100),
) -> dict[str, Any]:
    """用户贡献与公众监督排行榜：支持按获赞数或标点数排行。"""
    order_sql = (
        "helpful_count DESC, pin_count DESC, u.id ASC"
        if sort == "helpful"
        else "pin_count DESC, helpful_count DESC, u.id ASC"
    )
    sql = f"""
        SELECT
            u.id AS user_id,
            u.username AS username,
            COALESCE(ps.pin_count, 0) AS pin_count,
            COALESCE(ps.total_pin_count, 0) AS total_pin_count,
            COALESCE(ps.helpful_count, 0) AS helpful_count,
            COALESCE(ps.outdated_count, 0) AS outdated_count,
            COALESCE(ps.hidden_count, 0) AS hidden_count,
            COALESCE(rs.revision_count, 0) AS revision_count
        FROM users u
        LEFT JOIN (
            SELECT
                author_id,
                SUM(CASE WHEN status != 'hidden' THEN 1 ELSE 0 END) AS pin_count,
                COUNT(*) AS total_pin_count,
                SUM(CASE WHEN status != 'hidden' THEN helpful_count ELSE 0 END) AS helpful_count,
                SUM(CASE WHEN status != 'hidden' THEN outdated_count ELSE 0 END) AS outdated_count,
                SUM(CASE WHEN status = 'hidden' THEN 1 ELSE 0 END) AS hidden_count
            FROM pins
            GROUP BY author_id
        ) ps ON ps.author_id = u.id
        LEFT JOIN (
            SELECT editor_id, COUNT(*) AS revision_count
            FROM pin_revisions
            GROUP BY editor_id
        ) rs ON rs.editor_id = u.id
        WHERE COALESCE(ps.total_pin_count, 0) > 0 OR COALESCE(rs.revision_count, 0) > 0
        ORDER BY {order_sql}
        LIMIT ?
    """
    with get_conn() as conn:
        rows = conn.execute(sql, (limit,)).fetchall()

    items = [
        {
            "rank": idx,
            "user_id": int(r["user_id"]),
            "username": str(r["username"]),
            "pin_count": int(r["pin_count"]),
            "total_pin_count": int(r["total_pin_count"]),
            "helpful_count": int(r["helpful_count"]),
            "outdated_count": int(r["outdated_count"]),
            "hidden_count": int(r["hidden_count"]),
            "revision_count": int(r["revision_count"]),
        }
        for idx, r in enumerate(rows, start=1)
    ]
    return {"sort": sort, "total": len(items), "items": items}

"""实拍冷启动批量导入脚本（可选工具，与 docs/pin-collection-templates.json 字段对齐）。

提示：
- 冷启动最推荐的方式仍是上线后直接用手机在现场打开网页拍照发点（十字准星定位更准、自动兼容 iPhone HEIC）。
- 当你在电脑端已整理好一批实拍图（JPG / PNG / WebP）与核验过的 WGS-84 经纬度时，可用本脚本批量压缩去 EXIF 并入库。

JSON 输入格式示例（在 docs/pin-collection-templates.json 基础上补齐 lat、lng、photo_path 并去掉【待核实】）：
  [
    {
      "campus": "lgp",
      "category": "shuttle",
      "lat": 36.05935,
      "lng": 103.77745,
      "floor_hint": "北门内侧",
      "guide_text": "兰工坪北门进门左手边 30 米即发往彭家坪校区的校园班车候车点。",
      "photo_path": "photos/lgp_shuttle.jpg",
      "is_temporary": false
    }
  ]

用法（在 backend/ 目录下运行）：
  python scripts/import_real_pins.py --input ../docs/pin-collection-templates.json --dry-run
  python scripts/import_real_pins.py --input ./real_pins.json --author 兰理小助手
"""
from __future__ import annotations

import argparse
import io
import json
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.db import get_conn, init_db
from app.db_sync import backup_db_now, is_db_sync_enabled
from app.routers.pins import MAX_IMAGE_BYTES, MAX_THUMB_BYTES, is_in_campus_bounds
from app.routers.system import load_campuses
from app.storage import get_storage_provider

THUMB_MAX_SIDE = 400
IMAGE_MAX_SIDE = 1280


def _compress_to_webp_strip_exif(photo_path: Path, max_side: int, max_bytes: int) -> bytes:
    """用 Pillow 重绘去 EXIF 并压缩为不超过 max_bytes 的 WebP。"""
    try:
        from PIL import Image, ImageOps
    except ImportError as exc:
        raise RuntimeError(
            "正式导入实拍图需要 Pillow 库，请先安装：pip install Pillow"
        ) from exc

    with Image.open(photo_path) as raw_img:
        transposed = ImageOps.exif_transpose(raw_img)
        rgb_img = transposed.convert("RGB")
        # 新建纯像素画布确保彻底剥离所有 EXIF / ICC 隐私元数据
        clean_base = Image.new("RGB", rgb_img.size)
        clean_base.putdata(list(rgb_img.getdata()))

    current_side = max_side
    qualities = (84, 74, 64, 54, 44, 34)
    best: bytes | None = None

    for _ in range(4):
        resized = clean_base.copy()
        resized.thumbnail((current_side, current_side), Image.Resampling.LANCZOS)
        for q in qualities:
            buf = io.BytesIO()
            resized.save(buf, format="WEBP", quality=q, method=4)
            data = buf.getvalue()
            if best is None or len(data) < len(best):
                best = data
            if len(data) <= max_bytes:
                return data
        current_side = max(160, int(current_side * 0.82))

    if best is not None and len(best) <= max_bytes:
        return best
    raise ValueError(f"图片压缩后仍超过 {max_bytes // 1024}KB：{photo_path.name}")


def _validate_item(
    idx: int,
    item: dict[str, Any],
    base_dir: Path,
    campuses_cfg: dict[str, Any],
    valid_categories: set[str],
) -> tuple[dict[str, Any] | None, list[str]]:
    errors: list[str] = []
    campus = str(item.get("campus", "")).strip()
    category = str(item.get("category", "")).strip()
    guide_text = str(item.get("guide_text", "")).strip()
    floor_hint_raw = item.get("floor_hint")
    floor_hint = str(floor_hint_raw).strip() if floor_hint_raw is not None else ""
    photo_raw = str(item.get("photo_path", "")).strip()
    is_temporary = bool(item.get("is_temporary", False))

    if campus not in campuses_cfg:
        errors.append(f"campus 无效（{campus!r}，仅支持 lgp/pjp）")
    if category not in valid_categories:
        errors.append(f"category 无效（{category!r}）")

    if "【待核实】" in guide_text or "【待核实】" in floor_hint:
        errors.append("文案或楼层标签仍包含【待核实】占位符")
    if len(guide_text) < 5 or len(guide_text) > 100:
        errors.append(f"guide_text 长度须在 5~100 字之间（当前 {len(guide_text)} 字）")
    if len(floor_hint) > 20:
        errors.append(f"floor_hint 最多 20 字（当前 {len(floor_hint)} 字）")

    lat_val = item.get("lat")
    lng_val = item.get("lng")
    lat: float | None = None
    lng: float | None = None
    if lat_val is None or lng_val is None:
        errors.append("缺少 WGS-84 经纬度字段 lat / lng")
    else:
        try:
            lat = float(lat_val)
            lng = float(lng_val)
        except (TypeError, ValueError):
            errors.append("lat / lng 必须为数字")
        else:
            if campus in campuses_cfg and not is_in_campus_bounds(campuses_cfg[campus]["bounds"], lat, lng):
                errors.append(f"坐标 ({lat}, {lng}) 超出 {campuses_cfg[campus]['name']} WGS-84 地理围栏")

    photo_path: Path | None = None
    if not photo_raw:
        errors.append("缺少实拍图路径 photo_path")
    else:
        p = Path(photo_raw)
        photo_path = p if p.is_absolute() else (base_dir / p).resolve()
        if not photo_path.is_file():
            errors.append(f"找不到图片文件：{photo_path}")

    if errors:
        return None, [f"第 {idx} 条（{item.get('place_name') or guide_text[:12]}）：" + "；".join(errors)]

    assert lat is not None and lng is not None and photo_path is not None
    return (
        {
            "campus": campus,
            "lat": round(lat, 6),
            "lng": round(lng, 6),
            "category": category,
            "floor_hint": floor_hint or None,
            "guide_text": guide_text,
            "is_temporary": 1 if is_temporary else 0,
            "photo_path": photo_path,
        },
        [],
    )


def run_import(input_path: Path, author_name: str, dry_run: bool) -> int:
    if not input_path.is_file():
        print(f"[错误] 找不到输入 JSON：{input_path}", file=sys.stderr)
        return 1

    raw = json.loads(input_path.read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        print("[错误] JSON 顶层必须为数组。", file=sys.stderr)
        return 1

    cfg = load_campuses()
    campuses_cfg = cfg.get("campuses", {})
    valid_categories = {c["id"] for c in cfg.get("categories", [])}

    valid_items: list[dict[str, Any]] = []
    all_errors: list[str] = []
    for idx, item in enumerate(raw, start=1):
        if not isinstance(item, dict):
            all_errors.append(f"第 {idx} 条不是合法对象")
            continue
        parsed, errs = _validate_item(idx, item, input_path.parent, campuses_cfg, valid_categories)
        if errs:
            all_errors.extend(errs)
        elif parsed is not None:
            valid_items.append(parsed)

    print(f"预检完成：共 {len(raw)} 条，通过校验 {len(valid_items)} 条，未通过 {len(all_errors)} 条。")
    for err in all_errors[:20]:
        print(f"  - {err}")
    if len(all_errors) > 20:
        print(f"  ... 其余 {len(all_errors) - 20} 条错误已省略")

    if dry_run:
        return 0 if not all_errors else 2

    if not valid_items:
        print("[中止] 没有通过校验的可导入记录。", file=sys.stderr)
        return 2

    init_db()
    storage = get_storage_provider()
    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.isoformat(timespec="seconds")
    ym = now_utc.strftime("%Y%m")

    with get_conn() as conn:
        user_row = conn.execute(
            "SELECT id FROM users WHERE username = ?", (author_name,)
        ).fetchone()
        if user_row is None:
            cur = conn.execute(
                "INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, 'admin', ?)",
                (author_name, "!batch_import_account_login_disabled!", now_iso),
            )
            author_id = int(cur.lastrowid)
        else:
            author_id = int(user_row["id"])

    inserted = 0
    skipped = 0
    for item in valid_items:
        with get_conn() as conn:
            dup = conn.execute(
                "SELECT id FROM pins WHERE campus = ? AND guide_text = ? LIMIT 1",
                (item["campus"], item["guide_text"]),
            ).fetchone()
        if dup is not None:
            skipped += 1
            continue

        thumb_bytes = _compress_to_webp_strip_exif(item["photo_path"], THUMB_MAX_SIDE, MAX_THUMB_BYTES)
        image_bytes = _compress_to_webp_strip_exif(item["photo_path"], IMAGE_MAX_SIDE, MAX_IMAGE_BYTES)

        uid = uuid.uuid4().hex
        thumb_url = ""
        image_url = ""
        try:
            thumb_url = storage.save_bytes(f"pins/{ym}/{uid}_thumb.webp", thumb_bytes, "image/webp")
            image_url = storage.save_bytes(f"pins/{ym}/{uid}_full.webp", image_bytes, "image/webp")
            with get_conn() as conn:
                conn.execute(
                    """
                    INSERT INTO pins (
                        campus, lat, lng, category, floor_hint, guide_text,
                        thumb_url, image_url, is_temporary, status,
                        helpful_count, outdated_count, author_id,
                        created_at, last_verified_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 0, 0, ?, ?, ?)
                    """,
                    (
                        item["campus"],
                        item["lat"],
                        item["lng"],
                        item["category"],
                        item["floor_hint"],
                        item["guide_text"],
                        thumb_url,
                        image_url,
                        item["is_temporary"],
                        author_id,
                        now_iso,
                        now_iso,
                    ),
                )
            inserted += 1
        except Exception:
            if thumb_url:
                storage.delete(thumb_url)
            if image_url:
                storage.delete(image_url)
            raise

    if inserted > 0 and is_db_sync_enabled():
        backup_db_now()

    print(f"[完成] 成功入库 {inserted} 条，按文案去重跳过 {skipped} 条（归属作者：{author_name}）。")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="兰理磨合地图实拍标点批量导入工具")
    parser.add_argument("--input", type=Path, required=True, help="实拍标点 JSON 文件路径")
    parser.add_argument("--author", type=str, default="校园采点员", help="入库归属昵称（默认：校园采点员）")
    parser.add_argument("--dry-run", action="store_true", help="仅做字段、坐标围栏与图片路径预检，不写库不传图")
    args = parser.parse_args()
    return run_import(args.input.resolve(), args.author.strip() or "校园采点员", args.dry_run)


if __name__ == "__main__":
    raise SystemExit(main())

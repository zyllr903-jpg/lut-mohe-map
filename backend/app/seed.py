"""Round 2 种子测试数据与本地示例图管理脚本。

用法（在 backend/ 目录下）：
    python -m app.seed                   # 幂等写入（若已有数据则仅补齐缺失示例图）
    python -m app.seed --reset           # 清空种子标点后重新写入
    python -m app.seed --clear           # 一键清空 Round 2 占位测试点与示例 SVG（不动真实用户数据）
    python -m app.seed --clear --dry-run # 仅预览将被清理的占位点与示例文件数量
"""
from __future__ import annotations

import html
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .config import settings
from .db import get_conn, init_db
from .routers.system import load_campuses

SEED_USERNAME = "磨合小助手"

CATEGORY_META = {
    "shuttle": ("校车/公交", "#2563EB", "#DBEAFE"),
    "entrance": ("入口/通道", "#059669", "#D1FAE5"),
    "restroom": ("卫生间", "#0891B2", "#CFFAFE"),
    "indoor": ("室内/楼层", "#7C3AED", "#EDE9FE"),
    "life": ("食堂/生活", "#D97706", "#FEF3C7"),
    "temp_alert": ("临时避坑", "#DC2626", "#FEE2E2"),
}

# 坐标均基于 Round 1 核验后的两校区 OSM WGS-84 真实位置
SEED_PINS = [
    # ---------- 兰工坪校区（8 条） ----------
    {
        "slug": "lgp-north-shuttle",
        "campus": "lgp",
        "lat": 36.05935,
        "lng": 103.77745,
        "category": "shuttle",
        "floor_hint": "北门内侧",
        "title": "北门校车候车点",
        "guide_text": "兰工坪北门进门左手边 30 米即发往彭家坪校区的校园班车上车点，整点前 10 分钟排队较长。",
        "is_temporary": 0,
        "helpful_count": 28,
        "days_ago": 5,
    },
    {
        "slug": "lgp-zhuoyu-side",
        "campus": "lgp",
        "lat": 36.05542,
        "lng": 103.77371,
        "category": "entrance",
        "floor_hint": "1F 北侧门",
        "title": "琢玉楼（设计院楼）侧门",
        "guide_text": "琢玉楼（老称设计院楼）北侧有平缓入口可直通一楼电梯厅，推行李或雨天走这里比正门台阶省力。",
        "is_temporary": 0,
        "helpful_count": 19,
        "days_ago": 9,
    },
    {
        "slug": "lgp-yibei-stairs",
        "campus": "lgp",
        "lat": 36.05790,
        "lng": 103.77535,
        "category": "indoor",
        "floor_hint": "2F 东侧楼梯",
        "title": "一号北楼 2F 阶梯教室",
        "guide_text": "去一号北楼二楼大阶梯教室，从东侧门进大厅右转上楼梯直达，中间门廊课间人多易堵。",
        "is_temporary": 0,
        "helpful_count": 15,
        "days_ago": 7,
    },
    {
        "slug": "lgp-hongwen-wc",
        "campus": "lgp",
        "lat": 36.05815,
        "lng": 103.77585,
        "category": "restroom",
        "floor_hint": "1F 东走廊",
        "title": "弘文楼一楼东侧卫生间",
        "guide_text": "弘文楼（弘文苑北侧）一楼大厅进门右拐走到走廊尽头即卫生间，课间排队比二楼少。",
        "is_temporary": 0,
        "helpful_count": 22,
        "days_ago": 4,
    },
    {
        "slug": "lgp-canteen3",
        "campus": "lgp",
        "lat": 36.05440,
        "lng": 103.77202,
        "category": "life",
        "floor_hint": "1F",
        "title": "第三餐厅与民族餐厅入口",
        "guide_text": "13 号学生公寓往南走 50 米即第三餐厅，民族餐厅紧挨其西侧小门，午饭 12:15 后窗口排队明显减少。",
        "is_temporary": 0,
        "helpful_count": 31,
        "days_ago": 6,
    },
    {
        "slug": "lgp-hospital",
        "campus": "lgp",
        "lat": 36.05428,
        "lng": 103.77445,
        "category": "entrance",
        "floor_hint": "1F 东侧门",
        "title": "兰工坪校医院挂号入口",
        "guide_text": "操场东南角沿兰工坪街向南约 40 米即可见校医院门牌，挂号窗口在进门右手边一楼。",
        "is_temporary": 0,
        "helpful_count": 17,
        "days_ago": 11,
    },
    {
        "slug": "lgp-gym-south",
        "campus": "lgp",
        "lat": 36.04960,
        "lng": 103.77420,
        "category": "entrance",
        "floor_hint": "正门",
        "title": "家属院南侧体育馆入口",
        "guide_text": "穿过兰工坪家属院一路向南即可到达体育馆，室内球场入口在北侧台阶上方，进馆需换无痕运动鞋。",
        "is_temporary": 0,
        "helpful_count": 24,
        "days_ago": 3,
    },
    {
        "slug": "lgp-east-gate-temp",
        "campus": "lgp",
        "lat": 36.05505,
        "lng": 103.77492,
        "category": "temp_alert",
        "floor_hint": "东门",
        "title": "东门外侧临时施工绕行",
        "guide_text": "东门（东南一门）外侧人行道近期有管网围挡，晚间通行较窄，骑电动车建议改走北门或南门。",
        "is_temporary": 1,
        "helpful_count": 12,
        "days_ago": 17,  # 超过 14 天，用于演示“可能过期”标灰提示
    },
    # ---------- 彭家坪校区（8 条） ----------
    {
        "slug": "pjp-west-shuttle",
        "campus": "pjp",
        "lat": 36.05855,
        "lng": 103.72865,
        "category": "shuttle",
        "floor_hint": "西门内侧",
        "title": "彭家坪西门校车上车点",
        "guide_text": "红柳广场西侧靠西门内侧道路停靠发往兰工坪的校园班车，周五下午返程高峰建议提前 15 分钟候车。",
        "is_temporary": 0,
        "helpful_count": 35,
        "days_ago": 4,
    },
    {
        "slug": "pjp-wending-hall",
        "campus": "pjp",
        "lat": 36.05770,
        "lng": 103.73152,
        "category": "indoor",
        "floor_hint": "1F/2F",
        "title": "问鼎堂（图书馆/南塔）入口",
        "guide_text": "问鼎堂即图书馆与大报告厅所在建筑，去报告厅可走南侧台阶直上 2F 门厅，刷校园卡进馆走正门闸机。",
        "is_temporary": 0,
        "helpful_count": 41,
        "days_ago": 8,
    },
    {
        "slug": "pjp-dunya-east",
        "campus": "pjp",
        "lat": 36.05736,
        "lng": 103.73890,
        "category": "entrance",
        "floor_hint": "1F 东门",
        "title": "敦雅楼（原励志楼）进楼口",
        "guide_text": "敦雅楼（原励志楼）东门离 1、2 号学生公寓最近，进楼左手边有直达高层的步行梯与饮水机。",
        "is_temporary": 0,
        "helpful_count": 16,
        "days_ago": 6,
    },
    {
        "slug": "pjp-guancheng-corridor",
        "campus": "pjp",
        "lat": 36.05675,
        "lng": 103.72830,
        "category": "indoor",
        "floor_hint": "2F 连廊",
        "title": "观成楼（西教1）连廊指引",
        "guide_text": "观成楼（西教1）二楼连廊可直接通往相邻教学楼，找教室时先看门牌百位数对应楼层，避免走错侧翼。",
        "is_temporary": 0,
        "helpful_count": 29,
        "days_ago": 10,
    },
    {
        "slug": "pjp-yuhe-b1",
        "campus": "pjp",
        "lat": 36.05905,
        "lng": 103.73405,
        "category": "life",
        "floor_hint": "B1",
        "title": "裕禾楼（北村食堂）地下快递与超市",
        "guide_text": "裕禾楼（北村食堂）外侧下沉台阶可直达北村地下超市、打印店与快递站，取大件快递走北侧坡道更省力。",
        "is_temporary": 0,
        "helpful_count": 38,
        "days_ago": 3,
    },
    {
        "slug": "pjp-yuxiang-bath",
        "campus": "pjp",
        "lat": 36.05456,
        "lng": 103.73228,
        "category": "life",
        "floor_hint": "1F",
        "title": "裕香楼（南村食堂）与南村澡堂",
        "guide_text": "南村洗浴中心位于南村宿舍区南侧、裕香楼（南村食堂）附近，晚间 20:30~21:30 为洗浴高峰。",
        "is_temporary": 0,
        "helpful_count": 25,
        "days_ago": 7,
    },
    {
        "slug": "pjp-yinghua-wc",
        "campus": "pjp",
        "lat": 36.05682,
        "lng": 103.73446,
        "category": "restroom",
        "floor_hint": "1F 西侧",
        "title": "樱花苑（大活）一楼卫生间",
        "guide_text": "樱花苑（大学生活动中心）正门进入后向左转，沿着演播厅外墙走约 15 米即是卫生间。",
        "is_temporary": 0,
        "helpful_count": 14,
        "days_ago": 5,
    },
    {
        "slug": "pjp-east-gate-temp",
        "campus": "pjp",
        "lat": 36.05671,
        "lng": 103.73965,
        "category": "temp_alert",
        "floor_hint": "东门",
        "title": "彭家坪东门晚高峰临时分流",
        "guide_text": "东门早晚高峰外卖与步行通道临时分流，取外卖请在栅栏外侧指定取餐架核对尾号，勿堵闸机口。",
        "is_temporary": 1,
        "helpful_count": 9,
        "days_ago": 2,  # 未超过 14 天，正常显示“临时通知”
    },
]


def _render_svg(
    *,
    width: int,
    height: int,
    campus_label: str,
    cat_label: str,
    color: str,
    soft: str,
    floor_hint: str,
    title: str,
    guide_text: str,
    is_thumb: bool,
) -> str:
    esc = html.escape
    if is_thumb:
        return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="{soft}"/>
      <stop offset="100%" stop-color="#F8FAFC"/>
    </linearGradient>
  </defs>
  <rect width="{width}" height="{height}" rx="20" fill="url(#bg)"/>
  <circle cx="305" cy="55" r="78" fill="{color}" opacity="0.10"/>
  <circle cx="52" cy="235" r="64" fill="{color}" opacity="0.08"/>
  <rect x="20" y="20" width="128" height="34" rx="17" fill="{color}"/>
  <text x="84" y="42" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">{esc(cat_label)}</text>
  <rect x="158" y="20" width="110" height="34" rx="17" fill="#FFFFFF" stroke="{color}" stroke-opacity="0.35"/>
  <text x="213" y="42" text-anchor="middle" font-family="sans-serif" font-size="15" font-weight="600" fill="{color}">{esc(floor_hint)}</text>
  <text x="22" y="128" font-family="sans-serif" font-size="26" font-weight="700" fill="#0F172A">{esc(title[:11])}</text>
  <text x="22" y="164" font-family="sans-serif" font-size="22" font-weight="600" fill="#334155">{esc(title[11:22])}</text>
  <text x="22" y="242" font-family="sans-serif" font-size="14" fill="#64748B">{esc(campus_label)} · 示例图待实拍</text>
</svg>
"""

    # Full-size schematic illustration for detail view & fullscreen zoom
    line1 = guide_text[:28]
    line2 = guide_text[28:56]
    line3 = guide_text[56:84]
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="{soft}"/>
      <stop offset="60%" stop-color="#FFFFFF"/>
      <stop offset="100%" stop-color="#F1F5F9"/>
    </linearGradient>
    <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse">
      <path d="M 48 0 L 0 0 0 48" fill="none" stroke="{color}" stroke-opacity="0.07" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="{width}" height="{height}" fill="url(#bg)"/>
  <rect width="{width}" height="{height}" fill="url(#grid)"/>
  <circle cx="1040" cy="140" r="180" fill="{color}" opacity="0.10"/>
  <circle cx="140" cy="690" r="150" fill="{color}" opacity="0.08"/>

  <rect x="64" y="60" width="1072" height="680" rx="32" fill="#FFFFFF" fill-opacity="0.92" stroke="{color}" stroke-opacity="0.22" stroke-width="3"/>

  <rect x="112" y="112" width="190" height="52" rx="26" fill="{color}"/>
  <text x="207" y="146" text-anchor="middle" font-family="sans-serif" font-size="24" font-weight="700" fill="#FFFFFF">{esc(cat_label)}</text>

  <rect x="320" y="112" width="190" height="52" rx="26" fill="{soft}"/>
  <text x="415" y="146" text-anchor="middle" font-family="sans-serif" font-size="23" font-weight="700" fill="{color}">{esc(floor_hint)}</text>

  <text x="1088" y="146" text-anchor="end" font-family="sans-serif" font-size="22" font-weight="600" fill="#64748B">{esc(campus_label)}</text>

  <!-- 简化方位路标示意 -->
  <g transform="translate(880, 230)">
    <rect x="0" y="0" width="208" height="208" rx="28" fill="{soft}" stroke="{color}" stroke-opacity="0.25" stroke-width="2"/>
    <circle cx="104" cy="96" r="46" fill="{color}" fill-opacity="0.14"/>
    <path d="M104 42 C78 42 58 62 58 88 C58 122 104 166 104 166 C104 166 150 122 150 88 C150 62 130 42 104 42 Z" fill="{color}"/>
    <circle cx="104" cy="86" r="17" fill="#FFFFFF"/>
  </g>

  <text x="112" y="285" font-family="sans-serif" font-size="48" font-weight="800" fill="#0F172A">{esc(title)}</text>
  <line x1="112" y1="322" x2="820" y2="322" stroke="#E2E8F0" stroke-width="2"/>

  <text x="112" y="388" font-family="sans-serif" font-size="28" fill="#334155">{esc(line1)}</text>
  <text x="112" y="438" font-family="sans-serif" font-size="28" fill="#334155">{esc(line2)}</text>
  <text x="112" y="488" font-family="sans-serif" font-size="28" fill="#334155">{esc(line3)}</text>

  <rect x="112" y="596" width="976" height="84" rx="18" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="2"/>
  <text x="148" y="647" font-family="sans-serif" font-size="22" fill="#64748B">兰理磨合地图 · Round 2 种子测试示例图（支持双指/滚轮放大预览，后续将替换为实拍 WebP）</text>
</svg>
"""


def ensure_seed_assets(seed_dir: Path) -> None:
    seed_dir.mkdir(parents=True, exist_ok=True)
    cfg = load_campuses()
    campuses = cfg.get("campuses", {})
    for pin in SEED_PINS:
        cat_label, color, soft = CATEGORY_META[pin["category"]]
        campus_label = campuses.get(pin["campus"], {}).get("name", pin["campus"])
        thumb_svg = _render_svg(
            width=360,
            height=270,
            campus_label=campus_label,
            cat_label=cat_label,
            color=color,
            soft=soft,
            floor_hint=pin["floor_hint"] or "室外",
            title=pin["title"],
            guide_text=pin["guide_text"],
            is_thumb=True,
        )
        full_svg = _render_svg(
            width=1200,
            height=800,
            campus_label=campus_label,
            cat_label=cat_label,
            color=color,
            soft=soft,
            floor_hint=pin["floor_hint"] or "室外",
            title=pin["title"],
            guide_text=pin["guide_text"],
            is_thumb=False,
        )
        (seed_dir / f"{pin['slug']}_thumb.svg").write_text(thumb_svg, encoding="utf-8")
        (seed_dir / f"{pin['slug']}_full.svg").write_text(full_svg, encoding="utf-8")


def seed_database(reset: bool = False) -> dict:
    init_db()
    seed_dir = settings.uploads_dir / "seed"
    ensure_seed_assets(seed_dir)

    now = datetime.now(timezone.utc)
    with get_conn() as conn:
        user_row = conn.execute(
            "SELECT id FROM users WHERE username = ?", (SEED_USERNAME,)
        ).fetchone()
        if user_row is None:
            cur = conn.execute(
                "INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, 'admin', ?)",
                (SEED_USERNAME, "!seed_account_login_disabled!", now.isoformat(timespec="seconds")),
            )
            author_id = cur.lastrowid
        else:
            author_id = user_row["id"]

        if reset:
            conn.execute("DELETE FROM pins WHERE author_id = ?", (author_id,))

        existing = conn.execute("SELECT COUNT(*) FROM pins").fetchone()[0]
        inserted = 0
        if existing == 0 or reset:
            for pin in SEED_PINS:
                ts = (now - timedelta(days=pin["days_ago"])).isoformat(timespec="seconds")
                conn.execute(
                    """
                    INSERT INTO pins (
                        campus, lat, lng, category, floor_hint, guide_text,
                        thumb_url, image_url, is_temporary, status,
                        helpful_count, outdated_count, author_id,
                        created_at, last_verified_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, 0, ?, ?, ?)
                    """,
                    (
                        pin["campus"],
                        pin["lat"],
                        pin["lng"],
                        pin["category"],
                        pin["floor_hint"],
                        pin["guide_text"],
                        f"/uploads/seed/{pin['slug']}_thumb.svg",
                        f"/uploads/seed/{pin['slug']}_full.svg",
                        pin["is_temporary"],
                        pin["helpful_count"],
                        author_id,
                        ts,
                        ts,
                    ),
                )
                inserted += 1
        total = conn.execute("SELECT COUNT(*) FROM pins").fetchone()[0]
    return {"inserted": inserted, "total": total, "assets_dir": str(seed_dir)}


def clear_seed_database(dry_run: bool = False) -> dict:
    """清空 Round 2 占位测试点（磨合小助手名下）及 uploads/seed/*.svg，不动其他真实用户数据。"""
    init_db()
    seed_dir = settings.uploads_dir / "seed"
    svg_files = sorted(seed_dir.glob("*.svg")) if seed_dir.is_dir() else []

    with get_conn() as conn:
        user_row = conn.execute(
            "SELECT id FROM users WHERE username = ?", (SEED_USERNAME,)
        ).fetchone()
        if user_row is None:
            seed_pin_count = 0
        else:
            author_id = int(user_row["id"])
            seed_pin_count = int(
                conn.execute(
                    "SELECT COUNT(*) FROM pins WHERE author_id = ?", (author_id,)
                ).fetchone()[0]
            )
            if not dry_run and seed_pin_count > 0:
                conn.execute("DELETE FROM pins WHERE author_id = ?", (author_id,))
        remaining_pins = int(conn.execute("SELECT COUNT(*) FROM pins").fetchone()[0])

    removed_files = 0
    if not dry_run:
        for fp in svg_files:
            if fp.is_file():
                fp.unlink(missing_ok=True)
                removed_files += 1
        if seed_dir.is_dir() and not any(seed_dir.iterdir()):
            try:
                seed_dir.rmdir()
            except OSError:
                pass
    else:
        removed_files = len(svg_files)

    return {
        "dry_run": dry_run,
        "cleared_pins": seed_pin_count,
        "cleared_files": removed_files,
        "remaining_pins": remaining_pins if not dry_run else remaining_pins - seed_pin_count,
        "assets_dir": str(seed_dir),
    }


if __name__ == "__main__":
    clear_flag = "--clear" in sys.argv
    dry_run_flag = "--dry-run" in sys.argv
    reset_flag = "--reset" in sys.argv

    if clear_flag:
        result = clear_seed_database(dry_run=dry_run_flag)
        prefix = "[演练预览] " if result["dry_run"] else ""
        print(
            f"{prefix}占位数据清理完成：清理占位标点 {result['cleared_pins']} 条、"
            f"示例图 {result['cleared_files']} 个，剩余真实标点 {result['remaining_pins']} 条。"
        )
    else:
        result = seed_database(reset=reset_flag)
        print(
            f"种子数据完成：新增 {result['inserted']} 条，当前总计 {result['total']} 条；"
            f"示例图目录：{result['assets_dir']}"
        )

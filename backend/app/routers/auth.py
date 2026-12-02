"""免邮箱轻用户认证接口（昵称 + 密码，bcrypt + JWT）。"""
from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from ..auth import (
    AUTH_COOKIE_NAME,
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from ..config import settings
from ..db import get_conn
from ..db_sync import schedule_db_backup
from ..rate_limit import check_rate_limit, get_client_ip

router = APIRouter(prefix="/api/auth", tags=["auth"])


class RegisterPayload(BaseModel):
    username: str = Field(..., min_length=2, max_length=20)
    password: str = Field(..., min_length=6, max_length=72)


class LoginPayload(BaseModel):
    username: str = Field(..., min_length=1, max_length=20)
    password: str = Field(..., min_length=1, max_length=72)


def _clean_username(raw: str) -> str:
    name = raw.strip()
    if len(name) < 2 or len(name) > 20:
        raise HTTPException(status_code=400, detail="昵称长度需在 2~20 个字符之间")
    if any(ch.isspace() for ch in name):
        raise HTTPException(status_code=400, detail="昵称不能包含空格")
    return name


def _set_auth_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=AUTH_COOKIE_NAME,
        value=token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        max_age=settings.jwt_expire_hours * 3600,
        path="/",
    )


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(payload: RegisterPayload, request: Request, response: Response) -> dict[str, Any]:
    check_rate_limit(
        f"register:{get_client_ip(request)}",
        limit=10,
        window_seconds=3600,
        detail="当前网络注册过于频繁，请稍后再试",
    )
    username = _clean_username(payload.username)
    pw_hash = hash_password(payload.password)
    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")

    with get_conn() as conn:
        exists = conn.execute(
            "SELECT id FROM users WHERE lower(username) = lower(?)",
            (username,),
        ).fetchone()
        if exists is not None:
            raise HTTPException(status_code=409, detail="该昵称已被使用，换一个试试吧")
        try:
            cur = conn.execute(
                "INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, 'user', ?)",
                (username, pw_hash, now_iso),
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="该昵称已被使用，换一个试试吧") from exc
        user_id = int(cur.lastrowid)

    user = {
        "id": user_id,
        "username": username,
        "role": "user",
        "created_at": now_iso,
    }
    token = create_access_token(user_id, username, "user")
    _set_auth_cookie(response, token)
    schedule_db_backup()
    return {"token": token, "token_type": "bearer", "user": user}


@router.post("/login")
def login(payload: LoginPayload, request: Request, response: Response) -> dict[str, Any]:
    check_rate_limit(
        f"login:{get_client_ip(request)}",
        limit=20,
        window_seconds=600,
        detail="登录尝试过于频繁，请稍后再试",
    )
    username = payload.username.strip()
    with get_conn() as conn:
        row = conn.execute(
            "SELECT id, username, password_hash, role, created_at FROM users WHERE username = ?",
            (username,),
        ).fetchone()

    if row is None or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="昵称或密码不正确")

    user = {
        "id": row["id"],
        "username": row["username"],
        "role": row["role"],
        "created_at": row["created_at"],
    }
    token = create_access_token(row["id"], row["username"], row["role"])
    _set_auth_cookie(response, token)
    return {"token": token, "token_type": "bearer", "user": user}


@router.get("/me")
def me(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": current_user}


@router.post("/logout")
def logout(response: Response) -> dict[str, bool]:
    response.delete_cookie(
        key=AUTH_COOKIE_NAME,
        path="/",
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )
    return {"ok": True}

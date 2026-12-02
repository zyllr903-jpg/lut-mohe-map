"""轻量纯内存滑动窗口限流器（零外部依赖，适合单 worker 长期运行防刷与防爆破）。

保护范围：
- 注册、登录接口防批量刷号
- 管理员密码防暴力破解
- 举报接口防单人连点两次直接刷隐藏正常标点
"""
from __future__ import annotations

import threading
import time
from collections import deque

from fastapi import HTTPException, Request, status

_lock = threading.Lock()
_buckets: dict[str, deque[float]] = {}


def get_client_ip(request: Request) -> str:
    """提取真实客户端 IP（兼容 Render / Caddy / Nginx 的 X-Forwarded-For）。"""
    xff = request.headers.get("x-forwarded-for", "").strip()
    if xff:
        first = xff.split(",")[0].strip()
        if first:
            return first
    real_ip = request.headers.get("x-real-ip", "").strip()
    if real_ip:
        return real_ip
    return request.client.host if request.client else "unknown"


def check_rate_limit(
    key: str,
    *,
    limit: int,
    window_seconds: int,
    detail: str = "操作过于频繁，请稍后再试",
) -> None:
    """若 key 在过去 window_seconds 内已达到 limit 次，则抛出 HTTP 429。"""
    now = time.monotonic()
    cutoff = now - window_seconds
    with _lock:
        if len(_buckets) > 10000:
            # 简单防内存增长：清理全部过期窗口
            stale = [k for k, dq in _buckets.items() if not dq or dq[-1] < now - 3600]
            for k in stale:
                _buckets.pop(k, None)

        dq = _buckets.get(key)
        if dq is None:
            dq = deque()
            _buckets[key] = dq
        while dq and dq[0] <= cutoff:
            dq.popleft()
        if len(dq) >= limit:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=detail,
            )
        dq.append(now)


def record_failure_and_check(
    key: str,
    *,
    limit: int,
    window_seconds: int,
    detail: str = "尝试次数过多，请稍后再试",
) -> None:
    """仅在失败时记录一次（用于管理员密码防爆破）。"""
    check_rate_limit(key, limit=limit, window_seconds=window_seconds, detail=detail)


def assert_not_locked(
    key: str,
    *,
    limit: int,
    window_seconds: int,
    detail: str = "尝试次数过多，请稍后再试",
) -> None:
    """检查是否已触发锁定期（不增加计数）。"""
    now = time.monotonic()
    cutoff = now - window_seconds
    with _lock:
        dq = _buckets.get(key)
        if not dq:
            return
        while dq and dq[0] <= cutoff:
            dq.popleft()
        if len(dq) >= limit:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=detail,
            )


def reset_bucket(key: str) -> None:
    with _lock:
        _buckets.pop(key, None)

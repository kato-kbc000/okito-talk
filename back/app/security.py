"""セキュリティまわり（ヘッダー・アクセス回数の制限）。

フロントの HTML に入れている CSP（<meta>）と、サーバーが返す CSP ヘッダーは
同じ内容にしてあります（ヘッダー側だけ frame-ancestors が付きます）。
内容を変えるときは CSP_DIRECTIVES を直し、tests/test_security.py が
HTML 側との食い違いを教えてくれます。
"""
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

# <meta> の CSP と同じ。frame-ancestors は <meta> では使えないので、ヘッダーでだけ足す。
CSP_DIRECTIVES = (
    "default-src 'self'",
    "script-src 'self' https://maps.googleapis.com https://*.gstatic.com https://www.googletagmanager.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: blob: https://*.supabase.co https://*.googleapis.com https://*.gstatic.com https://*.ggpht.com https://*.googleusercontent.com https://*.google-analytics.com https://*.googletagmanager.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://nominatim.openstreetmap.org "
    "https://www.jma.go.jp https://api.p2pquake.net "
    "https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
    "worker-src blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
)
CSP_HEADER = "; ".join(CSP_DIRECTIVES + ("frame-ancestors 'none'",))

SECURITY_HEADERS = {
    "Content-Security-Policy": CSP_HEADER,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    # 位置情報は自分のページでだけ使う。カメラ・マイクは使わない。
    "Permissions-Policy": "geolocation=(self), camera=(), microphone=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
}


class SecurityHeadersMiddleware:
    """すべての応答にセキュリティヘッダーを付ける。HTTPS のときは HSTS も付ける。"""

    def __init__(self, app: ASGIApp, trust_proxy: bool = False) -> None:
        self.app = app
        self.trust_proxy = trust_proxy

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = dict(scope.get("headers") or [])
        proto = scope.get("scheme", "http")
        if self.trust_proxy and b"x-forwarded-proto" in headers:
            proto = headers[b"x-forwarded-proto"].decode().split(",")[0].strip()
        is_api = scope.get("path", "").startswith("/api/")

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                out = list(message.get("headers") or [])
                present = {k.lower() for k, _ in out}
                for name, value in SECURITY_HEADERS.items():
                    if name.lower().encode() not in present:
                        out.append((name.lower().encode(), value.encode()))
                if proto == "https":
                    out.append((b"strict-transport-security", b"max-age=31536000; includeSubDomains"))
                if is_api and b"cache-control" not in present:
                    out.append((b"cache-control", b"no-store"))
                message = {**message, "headers": out}
            await send(message)

        await self.app(scope, receive, send_with_headers)


class RateLimiter:
    """メモリ上の簡易レート制限（スライディングウィンドウ）。サーバー 1 台での利用向け。

    複数台に分ける場合は、Redis などを使う実装か、手前のプロキシ（Nginx 等）の制限に置き換えてください。
    """

    def __init__(self, limit: int, window_seconds: float, clock=time.monotonic) -> None:
        self.limit = limit
        self.window = window_seconds
        self.clock = clock
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str) -> float:
        """許可なら 0、制限中なら「あと何秒待てばよいか」を返す。"""
        now = self.clock()
        hits = self._hits[key]
        while hits and now - hits[0] >= self.window:
            hits.popleft()
        if len(hits) >= self.limit:
            return max(self.window - (now - hits[0]), 0.001)
        hits.append(now)
        if len(self._hits) > 10_000:  # 記録が増えすぎないよう、古いものを整理
            for stale in [k for k, v in self._hits.items() if not v or now - v[-1] >= self.window]:
                self._hits.pop(stale, None)
        return 0.0


def client_ip(scope_or_request, trust_proxy: bool) -> str:
    """アクセス元の IP。リバースプロキシの内側のときだけ X-Forwarded-For を信じる。"""
    headers = scope_or_request.headers
    if trust_proxy:
        forwarded = headers.get("x-forwarded-for", "")
        if forwarded:
            return forwarded.split(",")[0].strip()
    client = scope_or_request.client
    return client.host if client else "unknown"


class IpRateLimitMiddleware:
    """/api/ へのアクセスを IP ごとに制限する（認証前の連打から Supabase への問い合わせを守る）。"""

    def __init__(self, app: ASGIApp, limiter: RateLimiter, trust_proxy: bool = False) -> None:
        self.app = app
        self.limiter = limiter
        self.trust_proxy = trust_proxy

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("path", "").startswith("/api/"):
            from starlette.requests import Request as StarletteRequest

            ip = client_ip(StarletteRequest(scope), self.trust_proxy)
            wait = self.limiter.check(f"ip:{ip}")
            if wait:
                response = JSONResponse(
                    {"detail": "アクセスが多すぎます。少し待ってからやり直してください。"},
                    status_code=429,
                    headers={"Retry-After": str(int(wait) + 1)},
                )
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)


def enforce_user_limit(limiter: RateLimiter, user_id: str) -> None:
    """ログイン中ユーザーごとの制限（住所検索など外部 API を呼ぶ処理用）。"""
    wait = limiter.check(f"user:{user_id}")
    if wait:
        raise HTTPException(
            429,
            "検索が多すぎます。少し待ってからやり直してください。",
            headers={"Retry-After": str(int(wait) + 1)},
        )

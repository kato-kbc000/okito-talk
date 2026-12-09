import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from back.app import main
from back.app.auth import CurrentUser, get_current_user
from back.app.config import ROOT_DIR, Settings, get_settings
from back.app.main import app
from back.app.security import CSP_DIRECTIVES, CSP_HEADER, RateLimiter, client_ip

SETTINGS = Settings("https://example.supabase.co", "pub-key", "", ())
HTML_FILES = sorted((ROOT_DIR / "front" / "html").rglob("*.html"))


@pytest.fixture()
def client():
    app.dependency_overrides[get_settings] = lambda: SETTINGS
    main.ip_limiter._hits.clear()
    main.geocode_limiter._hits.clear()
    yield TestClient(app)
    app.dependency_overrides.clear()
    main.ip_limiter.limit, main.geocode_limiter.limit = 120, 20
    main.ip_limiter._hits.clear()
    main.geocode_limiter._hits.clear()


# ---------- セキュリティヘッダー ----------
def test_security_headers_on_api_and_static(client):
    for path in ("/api/health", "/front/html/login.html"):
        r = client.get(path)
        assert r.status_code == 200, path
        assert r.headers["x-content-type-options"] == "nosniff"
        assert r.headers["x-frame-options"] == "DENY"
        assert r.headers["referrer-policy"] == "strict-origin-when-cross-origin"
        assert "geolocation=(self)" in r.headers["permissions-policy"]
        assert "frame-ancestors 'none'" in r.headers["content-security-policy"]
    assert client.get("/api/health").headers["cache-control"] == "no-store"


def test_hsts_only_over_https(client):
    assert "strict-transport-security" not in client.get("/api/health").headers
    secure = TestClient(app, base_url="https://testserver")
    assert "max-age=" in secure.get("/api/health").headers["strict-transport-security"]


def test_docs_are_hidden_by_default(client):
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404


# ---------- 配信してはいけないファイル ----------
@pytest.mark.parametrize("path", [
    "/back/.env", "/back/app/config.py", "/supabase/setup.sql", "/.env", "/README.md",
    "/front/../back/.env", "/front/%2e%2e/back/.env", "/front/..%2fback/.env", "/images/../back/.env",
])
def test_private_files_are_not_served(client, path):
    assert client.get(path).status_code in (404, 400)


def test_write_methods_are_rejected(client):
    for method in ("post", "put", "delete", "patch"):
        assert getattr(client, method)("/front/html/login.html").status_code == 405


# ---------- レート制限 ----------
def test_ip_rate_limit_returns_429_with_retry_after(client):
    main.ip_limiter.limit = 3
    codes = [client.get("/api/health").status_code for _ in range(5)]
    assert codes == [200, 200, 200, 429, 429]
    blocked = client.get("/api/health")
    assert blocked.headers["retry-after"].isdigit()
    assert "content-security-policy" in blocked.headers  # 429 にもヘッダーが付く
    assert client.get("/front/html/login.html").status_code == 200  # 画面（静的ファイル）は対象外


def test_geocode_is_limited_per_user(client, monkeypatch):
    async def fake_search(query, key):
        return [{"latitude": 26.2, "longitude": 127.7, "name": "x", "address": "沖縄県", "approximate": False}]

    monkeypatch.setattr(main, "search_places", fake_search)
    users = {"a": CurrentUser("user-a", None, "t"), "b": CurrentUser("user-b", None, "t")}
    current = {"u": users["a"]}
    app.dependency_overrides[get_current_user] = lambda: current["u"]
    main.geocode_limiter.limit = 2
    assert [client.get("/api/geocode", params={"q": "那覇"}).status_code for _ in range(3)] == [200, 200, 429]
    current["u"] = users["b"]  # 別のユーザーには影響しない
    assert client.get("/api/geocode", params={"q": "那覇"}).status_code == 200


def test_rate_limiter_window_expires():
    now = [0.0]
    limiter = RateLimiter(2, 60, clock=lambda: now[0])
    assert limiter.check("k") == 0 and limiter.check("k") == 0
    wait = limiter.check("k")
    assert 0 < wait <= 60
    now[0] = 61
    assert limiter.check("k") == 0


def test_client_ip_trusts_forwarded_header_only_behind_proxy():
    class Req:
        headers = {"x-forwarded-for": "203.0.113.9, 10.0.0.1"}

        class client:  # noqa: N801
            host = "10.0.0.1"

    assert client_ip(Req, trust_proxy=False) == "10.0.0.1"
    assert client_ip(Req, trust_proxy=True) == "203.0.113.9"


def test_settings_parse_environment(monkeypatch):
    monkeypatch.setenv("ALLOWED_HOSTS", "example.com, www.example.com")
    monkeypatch.setenv("ENABLE_DOCS", "yes")
    monkeypatch.setenv("TRUST_PROXY", "0")
    monkeypatch.setenv("IP_RATE_LIMIT", "abc")  # 不正な値は既定値にもどす
    s = get_settings()
    assert s.allowed_hosts == ("example.com", "www.example.com")
    assert s.enable_docs is True and s.trust_proxy is False and s.ip_rate_limit == 120


# ---------- フロント（HTML）の約束ごと ----------
def test_html_csp_matches_server_csp():
    expected = "; ".join(CSP_DIRECTIVES)
    assert HTML_FILES
    for path in HTML_FILES:
        text = path.read_text(encoding="utf-8")
        m = re.search(r'http-equiv="Content-Security-Policy"\s+content="([^"]*)"', text)
        assert m, f"{path.name}: CSP がありません"
        assert m.group(1) == expected, f"{path.name}: サーバーの CSP と違います"
    assert "frame-ancestors" in CSP_HEADER


def test_html_has_no_inline_script_or_handlers_or_cdn():
    for path in HTML_FILES:
        text = path.read_text(encoding="utf-8")
        for tag in re.finditer(r"<script\b([^>]*)>", text, flags=re.I):
            assert "src=" in tag.group(1), f"{path.name}: インラインの <script> があります"
        assert not re.search(r"\son[a-z]+\s*=\s*[\"']", text), f"{path.name}: onclick などの属性があります"
        assert "cdn.jsdelivr.net" not in text, f"{path.name}: CDN から読み込んでいます"
        assert "javascript:" not in text.lower(), f"{path.name}: javascript: URL があります"


def test_supabase_library_is_vendored_and_pinned():
    vendor = list((ROOT_DIR / "front" / "vendor").glob("supabase-*.umd.js"))
    assert len(vendor) == 1 and re.search(r"supabase-\d+\.\d+\.\d+\.umd\.js$", vendor[0].name)
    for path in HTML_FILES:
        if path.name == "loading.html":  # 演出だけのページ（Supabase を使わない）
            continue
        assert vendor[0].name in path.read_text(encoding="utf-8"), f"{path.name}: 同梱版のライブラリを読んでいません"

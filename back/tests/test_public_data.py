import json

import httpx
import pytest
from fastapi.testclient import TestClient

from back.app import main, public_data
from back.app.config import Settings, get_settings
from back.app.main import app

SETTINGS = Settings("https://example.supabase.co", "pub-key", "", ())


def fake_transport(handler, calls):
    real = httpx.AsyncClient

    def factory(*args, **kwargs):
        def wrapped(request):
            calls.append(str(request.url))
            return handler(request)

        kwargs["transport"] = httpx.MockTransport(wrapped)
        return real(*args, **kwargs)

    return factory


@pytest.fixture()
def client():
    app.dependency_overrides[get_settings] = lambda: SETTINGS
    public_data._cache.clear()
    main.ip_limiter._hits.clear()
    yield TestClient(app)
    app.dependency_overrides.clear()
    public_data._cache.clear()


def test_unknown_source_is_rejected_and_never_fetched(client, monkeypatch):
    calls = []
    monkeypatch.setattr(public_data.httpx, "AsyncClient", fake_transport(lambda r: httpx.Response(200, json={}), calls))
    for bad in ("x", "..%2f..%2fetc%2fpasswd", "http:%2f%2fevil.example", "QUAKE"):
        assert client.get(f"/api/public/{bad}").status_code == 404
    assert calls == []


def test_fetches_fixed_upstream_url_and_caches(client, monkeypatch):
    calls = []
    body = [{"earthquake": {"time": "2026/11/17 09:00:00"}}]
    monkeypatch.setattr(public_data.httpx, "AsyncClient", fake_transport(lambda r: httpx.Response(200, json=body), calls))
    first = client.get("/api/public/quake")
    second = client.get("/api/public/quake")
    assert first.status_code == 200 and first.json() == body and second.json() == body
    assert first.headers["content-type"].startswith("application/json")
    assert calls == ["https://api.p2pquake.net/v2/jma/quake?limit=10"]  # 2 回目はキャッシュ
    assert "content-security-policy" in first.headers


def test_each_source_maps_to_its_own_upstream(client, monkeypatch):
    calls = []
    monkeypatch.setattr(public_data.httpx, "AsyncClient", fake_transport(lambda r: httpx.Response(200, json={}), calls))
    for name in ("jma-warning", "tsunami"):
        assert client.get(f"/api/public/{name}").status_code == 200
    assert calls == [
        "https://www.jma.go.jp/bosai/warning/data/warning/470000.json",
        "https://api.p2pquake.net/v2/jma/tsunami?limit=3",
    ]


def test_upstream_failure_is_502(client, monkeypatch):
    monkeypatch.setattr(public_data.httpx, "AsyncClient", fake_transport(lambda r: httpx.Response(500), []))
    assert client.get("/api/public/quake").status_code == 502
    monkeypatch.setattr(public_data.httpx, "AsyncClient", fake_transport(lambda r: httpx.Response(200, content=b"<html>not json"), []))
    assert client.get("/api/public/tsunami").status_code == 502  # 壊れたデータは返さない・キャッシュしない
    assert "tsunami" not in public_data._cache


def test_oversized_upstream_is_rejected(client, monkeypatch):
    big = json.dumps({"x": "a" * (public_data.MAX_BYTES + 10)}).encode()
    monkeypatch.setattr(public_data.httpx, "AsyncClient", fake_transport(lambda r: httpx.Response(200, content=big), []))
    assert client.get("/api/public/quake").status_code == 502


@pytest.mark.anyio
async def test_stale_data_is_served_when_upstream_is_down(monkeypatch):
    public_data._cache.clear()
    now = [1000.0]
    calls = []
    state = {"up": True}

    def handler(request):
        return httpx.Response(200, json={"v": 1}) if state["up"] else httpx.Response(503)

    monkeypatch.setattr(public_data.httpx, "AsyncClient", fake_transport(handler, calls))
    assert json.loads(await public_data.get_public_json("quake", clock=lambda: now[0])) == {"v": 1}
    state["up"] = False
    now[0] += public_data.CACHE_SECONDS + 5  # キャッシュ切れ → 取得失敗 → 古いデータを返す
    assert json.loads(await public_data.get_public_json("quake", clock=lambda: now[0])) == {"v": 1}
    now[0] += public_data.STALE_SECONDS  # 古すぎる → エラー
    with pytest.raises(public_data.UpstreamError):
        await public_data.get_public_json("quake", clock=lambda: now[0])
    public_data._cache.clear()

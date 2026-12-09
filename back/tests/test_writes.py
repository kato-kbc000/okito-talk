"""保存 API（writes.py）のテスト。Supabase への通信は偽物に差し替える。"""
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from back.app import auth, writes
from back.app.config import Settings, get_settings
from back.app.main import app
from back.app.rules import is_allowed_email, is_okinawa

SETTINGS = Settings("https://example.supabase.co", "pub-key", "", ())
AUTH = {"Authorization": "Bearer good"}


@pytest.fixture()
def client():
    app.dependency_overrides[get_settings] = lambda: SETTINGS
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture()
def supabase(monkeypatch):
    """Supabase の偽物。届いたリクエストを calls に記録する。"""
    calls = []
    state = {"respond": lambda request: httpx.Response(201, json=[{"id": 1}])}

    def handler(request: httpx.Request):
        if request.url.path == "/auth/v1/user":
            return httpx.Response(200, json={"id": "me", "email": "a@gmail.com"})
        calls.append(request)
        return state["respond"](request)

    real = httpx.AsyncClient

    def factory(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(auth.httpx, "AsyncClient", factory)
    monkeypatch.setattr(writes.httpx, "AsyncClient", factory)
    return {"calls": calls, "state": state}


def test_rules():
    assert is_okinawa(26.21, 127.68)          # 那覇
    assert not is_okinawa(27.04, 128.42)      # 与論島（鹿児島県）
    assert not is_okinawa(35.68, 139.76)      # 東京
    assert is_allowed_email("Taro@Gmail.com")
    assert is_allowed_email("x@kbc.stu.ac.jp")
    assert is_allowed_email("Sensei@KBCgroup.ac.jp")
    assert not is_allowed_email("x@example.com")
    assert not is_allowed_email("x@stu.ac.jp")


def test_register_rejects_unknown_domain(client, supabase):
    r = client.post("/api/register", json={"email": "a@example.com", "password": "password1", "username": "taro", "display_name": "太郎"})
    assert r.status_code == 400
    assert "登録できません" in r.json()["detail"]["message"]
    assert supabase["calls"] == []  # Supabase には送っていない


def test_register_allowed_domain(client, supabase):
    supabase["state"]["respond"] = lambda request: httpx.Response(200, json={"id": "new", "email": "a@kbc.stu.ac.jp"})
    r = client.post("/api/register", json={"email": "a@kbc.stu.ac.jp", "password": "password1", "username": "taro", "display_name": "太郎"})
    assert r.status_code == 200
    assert r.json() == {"user": {"id": "new", "email": "a@kbc.stu.ac.jp"}, "session": None}
    sent = json.loads(supabase["calls"][0].content)
    assert sent["data"] == {"username": "taro", "display_name": "太郎"}


def test_post_outside_okinawa_is_rejected(client, supabase):
    r = client.post("/api/posts", json={"content": "東京から", "latitude": 35.68, "longitude": 139.76}, headers=AUTH)
    assert r.status_code == 400 and r.json()["detail"]["message"] == "沖縄県内の場所を選んでください。"
    assert supabase["calls"] == []


def test_post_requires_login(client):
    assert client.post("/api/posts", json={"content": "hi"}).status_code == 401


def test_post_saved_as_current_user(client, supabase):
    r = client.post("/api/posts", json={"content": "那覇なう", "latitude": 26.21, "longitude": 127.68, "user_id": "someone-else"}, headers=AUTH)
    assert r.status_code == 200
    sent = json.loads(supabase["calls"][0].content)
    assert sent["user_id"] == "me"  # ほかの人として保存できない
    assert supabase["calls"][0].headers["Authorization"] == "Bearer good"  # 本人のトークン（RLSが効く）


def test_post_content_length(client, supabase):
    r = client.post("/api/posts", json={"content": "あ" * 201}, headers=AUTH)
    assert r.status_code == 400


def test_spot_and_traffic(client, supabase):
    ok = client.post("/api/spots", json={"name": "事故", "latitude": 26.3, "longitude": 127.8, "traffic_type": "accident"}, headers=AUTH)
    assert ok.status_code == 200
    ng = client.post("/api/spots", json={"name": "与論", "latitude": 27.04, "longitude": 128.42}, headers=AUTH)
    assert ng.status_code == 400


def test_locations(client, supabase):
    assert client.put("/api/live-location", json={"latitude": 26.2, "longitude": 127.7}, headers=AUTH).status_code == 200
    assert supabase["calls"][-1].url.params["on_conflict"] == "user_id"
    assert client.put("/api/live-location", json={"latitude": 35.6, "longitude": 139.7}, headers=AUTH).status_code == 400
    r = client.put("/api/community-location", json={"community_id": 3, "latitude": 24.34, "longitude": 124.15}, headers=AUTH)
    assert r.status_code == 200


def test_database_constraint_message(client, supabase):
    supabase["state"]["respond"] = lambda request: httpx.Response(400, json={"code": "23514", "message": "violates check constraint \"posts_okinawa_coordinates\""})
    r = client.post("/api/posts", json={"content": "x", "latitude": 26.2, "longitude": 127.7}, headers=AUTH)
    assert r.status_code == 400 and r.json()["detail"]["message"] == "沖縄県内の場所を選んでください。"

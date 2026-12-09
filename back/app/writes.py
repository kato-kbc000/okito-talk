"""保存まわりの API（新規登録・投稿・ピン・位置情報）。

ここでチェックしてから Supabase に保存します。
  - 座標は沖縄県内だけ（rules.is_okinawa）
  - 新規登録は決まったドメインのメールアドレスだけ（rules.is_allowed_email）
  - user_id はログイン中の本人に固定（ほかの人として保存できない）

Supabase には「本人のアクセストークン」で問い合わせるので、RLS（行ごとの権限）もそのまま効きます。
service_role キー（何でもできる秘密の鍵）は使いません。
"""
from datetime import datetime, timedelta, timezone
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator, model_validator

from .auth import CurrentUser, get_current_user
from .config import Settings, get_settings
from .rules import is_allowed_email, is_okinawa

router = APIRouter(prefix="/api")

LOCATION_SHARE_TTL_MINUTES = 30  # front/js/api.js と同じ
OUTSIDE_OKINAWA = "沖縄県内の場所を選んでください。"
EMAIL_NOT_ALLOWED = (
    "このメールアドレスでは登録できません。Gmail・Yahoo!メール・iCloud・携帯会社のメール、"
    "または学校（@kbc.stu.ac.jp・@kbcgroup.ac.jp）のアドレスを使ってください。"
)


def fail(message: str, code: str = "invalid", http_status: int = status.HTTP_400_BAD_REQUEST):
    raise HTTPException(http_status, {"message": message, "code": code})


def char_len(value: str) -> int:
    return len(value)  # Python の len は絵文字も1文字として数える（JS の [...str].length と同じ）


# ---------- 入力の形 ----------

class Coordinates(BaseModel):
    latitude: float | None = None
    longitude: float | None = None

    @model_validator(mode="after")
    def check_okinawa(self):
        has_lat, has_lng = self.latitude is not None, self.longitude is not None
        if has_lat != has_lng:
            raise ValueError("緯度と経度は両方そろえてください。")
        if has_lat and not is_okinawa(self.latitude, self.longitude):
            raise ValueError(OUTSIDE_OKINAWA)
        return self


class RequiredCoordinates(Coordinates):
    latitude: float
    longitude: float


class RegisterIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(min_length=8, max_length=72)
    username: str = Field(pattern=r"^[A-Za-z0-9_]{1,30}$")
    display_name: str = Field(min_length=1, max_length=50)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        value = value.strip()
        if "@" not in value:
            raise ValueError("メールアドレスの形式が正しくありません。")
        if not is_allowed_email(value):
            raise ValueError(EMAIL_NOT_ALLOWED)
        return value


class PostIn(Coordinates):
    content: str
    community_id: int | str | None = None
    visibility: Literal["public", "followers", "private"] = "public"
    image_urls: list[str] = Field(default_factory=list, max_length=2)
    location_name: str | None = Field(default=None, max_length=100)
    location_address: str | None = Field(default=None, max_length=200)

    @field_validator("content")
    @classmethod
    def check_content(cls, value: str) -> str:
        value = value.strip()
        if not value or char_len(value) > 200:
            raise ValueError("投稿内容は1〜200文字で入力してください。")
        return value

    @field_validator("image_urls")
    @classmethod
    def check_images(cls, urls: list[str]) -> list[str]:
        cleaned = [url.strip() for url in urls]
        if any(not url.lower().startswith("https://") for url in cleaned):
            raise ValueError("投稿画像のURLが正しくありません。")
        return cleaned


class SpotIn(RequiredCoordinates):
    name: str = Field(min_length=1, max_length=100)
    category: str = Field(default="その他", max_length=30)
    address: str | None = Field(default=None, max_length=200)
    memo: str | None = Field(default=None, max_length=500)
    traffic_type: Literal["accident", "traffic", "construction"] | None = None
    starts_at: datetime | None = None
    expires_at: datetime | None = None

    @model_validator(mode="after")
    def check_period(self):
        if (self.starts_at is None) != (self.expires_at is None):
            raise ValueError("開始・終了日時は両方指定してください。")
        if self.starts_at and (self.traffic_type != "construction" or self.expires_at <= self.starts_at):
            raise ValueError("有効な開始・終了日時を指定してください。")
        return self


class LiveLocationIn(RequiredCoordinates):
    pass


class CommunityLocationIn(RequiredCoordinates):
    community_id: int | str
    label: str = Field(default="現在地", max_length=60)


# ---------- Supabase への問い合わせ ----------

def rest_headers(settings: Settings, user: CurrentUser, prefer: str) -> dict:
    return {
        "apikey": settings.supabase_key,
        "Authorization": f"Bearer {user.token}",
        "Content-Type": "application/json",
        "Prefer": prefer,
    }


def raise_supabase_error(response: httpx.Response):
    try:
        body = response.json()
    except ValueError:
        body = {}
    code = str(body.get("code") or body.get("error_code") or "")
    message = str(body.get("message") or body.get("msg") or "")
    if code == "23514" and "okinawa" in message.lower():
        fail(OUTSIDE_OKINAWA, code)
    if "email_domain_not_allowed" in message.lower():
        fail(EMAIL_NOT_ALLOWED, "email_domain_not_allowed")
    if code == "42501" or response.status_code in (401, 403):
        fail("この操作をする権限がありません。", code or "forbidden", status.HTTP_403_FORBIDDEN)
    # それ以外は Supabase のコードと内容をそのまま返す（フロントの既存のエラー表示に任せる）
    fail(message or "保存できませんでした。", code or "supabase_error")


async def rest_request(method: str, path: str, *, settings: Settings, user: CurrentUser,
                       json: dict, prefer: str, params: dict | None = None) -> httpx.Response:
    try:
        async with httpx.AsyncClient(timeout=10, base_url=f"{settings.supabase_url}/rest/v1") as client:
            response = await client.request(method, path, json=json, params=params,
                                            headers=rest_headers(settings, user, prefer))
    except httpx.HTTPError:
        fail("データベースに接続できませんでした。", "bad_gateway", status.HTTP_502_BAD_GATEWAY)
    if response.status_code >= 400:
        raise_supabase_error(response)
    return response


def first_row(response: httpx.Response) -> dict:
    rows = response.json()
    return rows[0] if isinstance(rows, list) and rows else (rows or {})


# ---------- API ----------

@router.post("/register")
async def register(body: RegisterIn, settings: Settings = Depends(get_settings)):
    """新規登録。メールアドレスのドメインを確認してから Supabase Auth に登録する。"""
    if not settings.auth_configured:
        fail("サーバーに SUPABASE_URL / SUPABASE_KEY が設定されていません。", "not_configured",
             status.HTTP_503_SERVICE_UNAVAILABLE)
    payload = {
        "email": body.email,
        "password": body.password,
        "data": {"username": body.username, "display_name": body.display_name},
    }
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(f"{settings.supabase_url}/auth/v1/signup", json=payload,
                                         headers={"apikey": settings.supabase_key})
    except httpx.HTTPError:
        fail("認証サーバーに接続できませんでした。", "bad_gateway", status.HTTP_502_BAD_GATEWAY)
    if response.status_code >= 400:
        raise_supabase_error(response)

    data = response.json()
    # メール確認が有効なときは user だけ、無効なときはログイン情報（session）も返ってくる
    user = data.get("user") or (data if data.get("id") else None)
    session = None
    if data.get("access_token"):
        session = {"access_token": data["access_token"], "refresh_token": data.get("refresh_token")}
    if not user:
        fail("登録ユーザーを取得できませんでした。", "no_user", status.HTTP_502_BAD_GATEWAY)
    return {"user": {"id": user["id"], "email": user.get("email")}, "session": session}


@router.post("/posts")
async def create_post(body: PostIn, user: CurrentUser = Depends(get_current_user),
                      settings: Settings = Depends(get_settings)):
    row = {
        "user_id": user.id,
        "community_id": body.community_id,
        "content": body.content,
        "image_url": body.image_urls[0] if body.image_urls else None,
        "image_urls": body.image_urls,
        "location_name": body.location_name,
        "location_address": body.location_address,
        "latitude": body.latitude,
        "longitude": body.longitude,
        "visibility": "public" if body.community_id else body.visibility,
    }
    response = await rest_request("POST", "/posts", settings=settings, user=user, json=row,
                                  prefer="return=representation")
    return first_row(response)


@router.post("/spots")
async def create_spot(body: SpotIn, user: CurrentUser = Depends(get_current_user),
                      settings: Settings = Depends(get_settings)):
    """ピン（交通情報を含む）の登録。"""
    row = {
        "user_id": user.id,
        "name": body.name,
        "category": body.category,
        "address": body.address,
        "memo": body.memo,
        "latitude": body.latitude,
        "longitude": body.longitude,
    }
    if body.traffic_type:
        row["traffic_type"] = body.traffic_type
    if body.starts_at:
        row["starts_at"] = body.starts_at.astimezone(timezone.utc).isoformat()
        row["expires_at"] = body.expires_at.astimezone(timezone.utc).isoformat()
    response = await rest_request("POST", "/spots", settings=settings, user=user, json=row,
                                  prefer="return=representation")
    return first_row(response)


@router.put("/live-location")
async def save_live_location(body: LiveLocationIn, user: CurrentUser = Depends(get_current_user),
                             settings: Settings = Depends(get_settings)):
    """位置情報共有ページの現在地。"""
    row = {"user_id": user.id, "latitude": body.latitude, "longitude": body.longitude,
           "updated_at": datetime.now(timezone.utc).isoformat()}
    await rest_request("POST", "/live_locations", settings=settings, user=user, json=row,
                       params={"on_conflict": "user_id"},
                       prefer="resolution=merge-duplicates,return=minimal")
    return {"ok": True}


@router.put("/community-location")
async def save_community_location(body: CommunityLocationIn, user: CurrentUser = Depends(get_current_user),
                                  settings: Settings = Depends(get_settings)):
    """コミュニティ内の現在地の共有。"""
    now = datetime.now(timezone.utc)
    row = {
        "community_id": body.community_id,
        "user_id": user.id,
        "label": body.label.strip() or "現在地",
        "latitude": body.latitude,
        "longitude": body.longitude,
        "updated_at": now.isoformat(),
        "expires_at": (now + timedelta(minutes=LOCATION_SHARE_TTL_MINUTES)).isoformat(),
    }
    await rest_request("POST", "/community_location_shares", settings=settings, user=user, json=row,
                       params={"on_conflict": "community_id,user_id"},
                       prefer="resolution=merge-duplicates,return=minimal")
    return {"ok": True}

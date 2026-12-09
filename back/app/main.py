"""おきとーーーーーーく  FastAPI サーバー

  - フロント（front/ と images/）をそのまま配信する
  - ログイン確認つきの API（/api/...）を提供する
  - 保存の API（新規登録・投稿・ピン・位置情報）… writes.py

起動（プロジェクトのルートで）:
    pip install -r back/requirements.txt
    uvicorn back.app.main:app --reload --port 8000
"""
import httpx
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .auth import CurrentUser, get_current_user
from .config import ROOT_DIR, Settings, get_settings
from .geocode import search_places
from .pages import router as pages_router
from .writes import router as writes_router

app = FastAPI(title="おきとーーーーーーく API", version="1.0.0")

_settings = get_settings()
if _settings.cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(_settings.cors_origins),
        allow_methods=["GET", "POST", "PUT"],
        allow_headers=["Authorization", "Content-Type"],
    )


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError):
    """入力チェックのエラーを、画面に出せる日本語1文にして返す。"""
    errors = exc.errors()
    message = "入力内容を確認してください。"
    if errors:
        raw = str(errors[0].get("msg", ""))
        message = raw.removeprefix("Value error, ") if raw.startswith("Value error, ") else message
    return JSONResponse(status_code=400, content={"detail": {"message": message, "code": "invalid"}})


app.include_router(writes_router)


@app.get("/api/health")
async def health(settings: Settings = Depends(get_settings)):
    return {"status": "ok", "auth_configured": settings.auth_configured, "geocoding": "google+osm" if settings.google_geocoding_key else "osm"}


@app.get("/api/me")
async def me(user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings)):
    """ログイン中ユーザーのプロフィールと未読メッセージ数。RLS が効くよう本人のトークンで Supabase に問い合わせる。"""
    headers = {"apikey": settings.supabase_key, "Authorization": f"Bearer {user.token}"}
    try:
        async with httpx.AsyncClient(timeout=8, base_url=f"{settings.supabase_url}/rest/v1") as client:
            profile = await client.get("/profiles", params={"id": f"eq.{user.id}", "select": "*"}, headers=headers)
            unread = await client.get(
                "/messages",
                params={"receiver_id": f"eq.{user.id}", "is_read": "eq.false", "select": "id"},
                headers={**headers, "Prefer": "count=exact", "Range-Unit": "items", "Range": "0-0"},
            )
    except httpx.HTTPError:
        raise HTTPException(502, "データベースに接続できませんでした。")
    if profile.status_code != 200:
        raise HTTPException(502, "プロフィールを取得できませんでした。")
    rows = profile.json()
    total = 0
    if unread.status_code in (200, 206):
        total = int(unread.headers.get("content-range", "*/0").split("/")[-1] or 0)
    return {"id": user.id, "email": user.email, "profile": rows[0] if rows else None, "unread_messages": total}


@app.get("/api/geocode")
async def geocode_endpoint(
    q: str = Query(..., min_length=1, max_length=160, description="店名・住所"),
    _user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """沖縄県内の場所候補（最大5件）。先頭の候補は latitude/longitude/address にも入れて返す。"""
    candidates = await search_places(q, settings.google_geocoding_key)
    if not candidates:
        raise HTTPException(404, "沖縄県内の場所を確認できませんでした。店名・市町村名・番地を確認してください。")
    return {**candidates[0], "candidates": candidates}


# ---- 画面（.html なしの短いURL）と静的ファイル ----
# 公開するのは画面・JS・CSS・画像だけ（.env・back/・supabase/・.git などは配信しない）
app.include_router(pages_router)
app.mount("/front/js", StaticFiles(directory=ROOT_DIR / "front" / "js"), name="js")
app.mount("/front/css", StaticFiles(directory=ROOT_DIR / "front" / "css"), name="css")
app.mount("/front/images", StaticFiles(directory=ROOT_DIR / "images"), name="front-images")
app.mount("/images", StaticFiles(directory=ROOT_DIR / "images"), name="images")

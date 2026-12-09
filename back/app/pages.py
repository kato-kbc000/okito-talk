"""画面（HTML）を「.html なし」の短いURLで配信する（dev_server.py と同じ決まり）。

  front/html/login.html                      → /login
  front/html/home.html                       → /home
  front/html/home/profile.html               → /profile
  front/html/home/community/community_home.html → /community/community_home

- 古いURL（/front/html/～.html）で開かれたら、短いURLへ転送する
- 公開するのは画面・JS・CSS・画像だけ。back/ や supabase/、.env、.git は配信しない
- フォルダの中身の一覧も表示しない
"""
import re

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse

from .config import ROOT_DIR

HTML_DIR = ROOT_DIR / "front" / "html"
router = APIRouter()


def _build_routes() -> dict[str, str]:
    routes: dict[str, str] = {}
    for file in sorted(HTML_DIR.rglob("*.html")):
        relative = file.relative_to(HTML_DIR).with_suffix("").as_posix()
        route = "/" + (relative.removeprefix("home/") if relative.startswith("home/") else relative)
        routes[route] = "/front/html/" + file.relative_to(HTML_DIR).as_posix()
    return routes


ROUTES = _build_routes()               # 短いURL → 元のファイルの場所
LEGACY = {v: k for k, v in ROUTES.items()}  # 元のファイルの場所 → 短いURL


def _with_query(path: str, request: Request) -> str:
    return path + (f"?{request.url.query}" if request.url.query else "")


def _render(route: str) -> HTMLResponse:
    legacy = ROUTES[route]
    file = ROOT_DIR / legacy.lstrip("/")
    if not file.is_file():
        raise HTTPException(404)
    html = file.read_text(encoding="utf-8-sig")
    # ページ内の相対パス（../css/… など）は、元のファイルの場所を基準にしたまま動かす
    html = re.sub(r"(<head\b[^>]*>)", lambda m: m[0] + f'\n<base href="{legacy}">', html, count=1, flags=re.I)
    helper = '<script src="/front/js/dev-clean-url.js"></script>'
    html = re.sub(r"(<head\b[^>]*>\s*<base[^>]*>)", lambda m: m[0] + helper, html, count=1, flags=re.I)
    return HTMLResponse(html, headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.get("/", include_in_schema=False)
async def root():
    return RedirectResponse("/login")


@router.get("/front/html/{path:path}", include_in_schema=False)
async def legacy_page(path: str, request: Request):
    """古いURL（.html つき）は短いURLへ転送"""
    route = LEGACY.get(f"/front/html/{path}")
    if not route:
        raise HTTPException(404)
    return RedirectResponse(_with_query(route, request), status_code=301)


def _register(route: str):
    async def page():
        return _render(route)
    router.add_api_route(route, page, methods=["GET"], include_in_schema=False, name=f"page:{route}")


for _route in ROUTES:
    _register(_route)

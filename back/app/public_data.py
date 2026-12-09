"""公開データ（気象警報・地震・津波）の中継。

ブラウザから直接取れないとき（CORS など）の予備として、サーバーが代わりに取得して返す。
・取得先は下の 3 つに固定（ユーザーが URL を指定できない → SSRF の心配なし）
・120 秒キャッシュ。取得に失敗したときは、30 分以内の古いデータを返す
・応答サイズは 2MB まで
"""
import time

import httpx

PUBLIC_SOURCES = {
    "jma-warning": "https://www.jma.go.jp/bosai/warning/data/warning/470000.json",
    "quake": "https://api.p2pquake.net/v2/jma/quake?limit=10",
    "tsunami": "https://api.p2pquake.net/v2/jma/tsunami?limit=3",
}
CACHE_SECONDS = 120
STALE_SECONDS = 30 * 60
MAX_BYTES = 2_000_000

_cache: dict[str, tuple[float, bytes]] = {}


class UpstreamError(Exception):
    pass


async def get_public_json(source: str, clock=time.monotonic) -> bytes:
    """source の JSON を（キャッシュ込みで）バイト列で返す。未知の source は KeyError。"""
    url = PUBLIC_SOURCES[source]
    now = clock()
    cached = _cache.get(source)
    if cached and now - cached[0] < CACHE_SECONDS:
        return cached[1]
    try:
        async with httpx.AsyncClient(timeout=8, follow_redirects=False, headers={"User-Agent": "okito-talk/1.0"}) as client:
            response = await client.get(url)
        if response.status_code != 200:
            raise UpstreamError(f"upstream {response.status_code}")
        body = response.content
        if len(body) > MAX_BYTES:
            raise UpstreamError("upstream too large")
        response.json()  # JSON として読めるか確認（壊れたデータをキャッシュしない）
    except (httpx.HTTPError, ValueError, UpstreamError) as error:
        if cached and now - cached[0] < STALE_SECONDS:
            return cached[1]
        raise UpstreamError(str(error)) from error
    _cache[source] = (now, body)
    return body

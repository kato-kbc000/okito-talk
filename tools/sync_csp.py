"""全 HTML の <meta> CSP を、サーバーの CSP（back/app/security.py の CSP_DIRECTIVES）に合わせて書き換える。

CSP を変えたら、security.py を直してからこのスクリプトを実行してください:
    python tools/sync_csp.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from back.app.security import CSP_DIRECTIVES  # noqa: E402

CSP = "; ".join(CSP_DIRECTIVES)
PATTERN = re.compile(r'(http-equiv="Content-Security-Policy"\s+content=")[^"]*(")')


def main() -> int:
    changed = 0
    for path in sorted((ROOT / "front" / "html").rglob("*.html")):
        text = path.read_text(encoding="utf-8")
        if not PATTERN.search(text):
            print(f"CSP の <meta> がありません: {path.relative_to(ROOT)}")
            return 1
        new = PATTERN.sub(lambda m: m.group(1) + CSP + m.group(2), text)
        if new != text:
            path.write_text(new, encoding="utf-8")
            changed += 1
    print(f"{changed} ファイルを更新しました")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

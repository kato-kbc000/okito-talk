"""Local static frontend server. Run from the project root with Python 3."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote
import re
import io

ROOT = Path(__file__).resolve().parent
HTML = ROOT / 'front' / 'html'
ROUTES = {}
for file in sorted(HTML.rglob('*.html')):
    relative = file.relative_to(HTML).with_suffix('').as_posix()
    route = '/' + (relative.removeprefix('home/') if relative.startswith('home/') else relative)
    ROUTES[route] = '/front/html/' + file.relative_to(HTML).as_posix()
LEGACY = {v: k for k, v in ROUTES.items()}

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_head(self):
        url = urlsplit(self.path)
        path = unquote(url.path)
        if path == '/' or path in LEGACY:
            target = LEGACY.get(path, '/login')
            self.send_response(302)
            self.send_header('Location', target + ('?' + url.query if url.query else ''))
            self.send_header('Content-Length', '0')
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            return None
        if path in ROUTES:
            legacy = ROUTES[path]
            file = ROOT / legacy.lstrip('/')
            if not file.is_file():
                self.send_error(404); return None
            html = file.read_text(encoding='utf-8-sig')
            # Keep existing relative asset URLs, links and JS navigation working.
            html = re.sub(r'(<head\b[^>]*>)', lambda m: m[0] + '\n<base href="' + legacy + '">', html, count=1, flags=re.I)
            # Fragment-only anchors must refer to the current clean URL, not the base.
            # Keep query parameters by handling these links in the browser.
            helper = '''<script src="/front/js/dev-clean-url.js"></script>'''
            html = re.sub(r'(<head\b[^>]*>\s*<base[^>]*>)', lambda m: m[0] + helper, html, count=1, flags=re.I)
            data = html.encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            return io.BytesIO(data)
        # Only public frontend assets; never expose the project root, SQL, or .git.
        parts = path.split('/')
        if any(p.startswith('.') or '\\' in p or ':' in p for p in parts if p):
            self.send_error(404); return None
        if not path.startswith(('/front/js/', '/front/css/', '/images/', '/front/images/')):
            self.send_error(404); return None
        if path.startswith('/front/images/'):
            path = path.removeprefix('/front')
        file = (ROOT / path.lstrip('/')).resolve()
        allowed = [(ROOT / p).resolve() for p in ('front/js','front/css','images')]
        if not any(file.is_relative_to(p) for p in allowed) or not file.is_file() or file.suffix.lower() not in {'.js','.mjs','.css','.png','.jpg','.jpeg','.svg','.gif','.webp','.ico','.woff','.woff2','.ttf','.avif'}:
            self.send_error(404); return None
        self.path = path
        return super().send_head()

    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

if __name__ == '__main__':
    if not HTML.is_dir():
        raise SystemExit('Place dev_server.py next to the front folder.')
    print('Open http://127.0.0.1:5501/home  (Ctrl+C to stop)', flush=True)
    with ThreadingHTTPServer(('127.0.0.1', 5501), Handler) as server:
        server.serve_forever()

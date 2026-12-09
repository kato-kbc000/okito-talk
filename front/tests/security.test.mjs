// 実行: node --test front/tests/security.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { location: { href: 'https://okito.example/front/html/home.html', protocol: 'https:' } };
const { escapeHtml, safeImageUrl, cssUrl } = await import('../js/security.js');

test('escapeHtml は引用符も含めて無害化する', () => {
  assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(escapeHtml('" onerror="x'), '&quot; onerror=&quot;x');
  assert.equal(escapeHtml("a'b`c&d"), 'a&#39;b&#96;c&amp;d');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(0), '0');
});

test('safeImageUrl は安全な URL だけ通す', () => {
  const ok = [
    'https://abc.supabase.co/storage/v1/object/public/post-images/u/1.png',
    'blob:https://okito.example/1234',
    'data:image/png;base64,iVBORw0KGgo=',
    '../../images/hibiscus.png',
  ];
  ok.forEach((u) => assert.equal(safeImageUrl(u), u, u));
  const ng = [
    'javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=',
    'data:image/svg+xml;base64,PHN2Zz4=', 'http://evil.example/a.png', 'vbscript:x', 'file:///etc/passwd',
    'https://x.example/a.png\n"onerror="x', 'https://a.supabase.co/a.png" onerror="x', 'https://a.supabase.co/a b.png', '', null, undefined,
  ];
  ng.forEach((u) => assert.equal(safeImageUrl(u), '', String(u)));
});

test('cssUrl は url("...") から抜け出せない', () => {
  // 引用符や括弧を含む URL は、そもそも画像 URL として拒否される
  assert.equal(cssUrl('https://x.example/a").evil{x:url(b.png'), '');
  // 正当な URL に括弧があっても、エスケープされて url("...") の中に収まる
  const css = cssUrl('https://x.example/a(1).png');
  assert.equal(css, 'url("https://x.example/a%281%29.png")');
  assert.equal((css.match(/"/g) || []).length, 2);
  assert.equal(cssUrl('javascript:alert(1)'), '');
});

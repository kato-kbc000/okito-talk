// 実行: node --test front/tests/analytics.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window = { location: { hostname: 'x', origin: 'https://x', pathname: '/', protocol: 'https:' } };
globalThis.document = { title: '', head: { append() {} } };
const { trackingDecision, pageViewParams, initAnalytics, OPT_OUT_KEY, GA_MEASUREMENT_ID } = await import('../js/analytics.js');

const base = { id: 'G-ABCDE12345', hostname: 'okito.example.com' };

test('測定IDが未設定のあいだは何も送らない（出荷時の状態）', () => {
  assert.equal(GA_MEASUREMENT_ID === '' || /^G-/.test(GA_MEASUREMENT_ID), true);
  assert.equal(trackingDecision({ ...base, id: '' }).ok, false);
  assert.equal(trackingDecision({ ...base, id: 'UA-123-1' }).ok, false);
  assert.equal(trackingDecision({ ...base, id: 'G-abc' }).ok, false);
});

test('送ってよいのは、本番・拒否設定なし・オプトアウトなし のときだけ', () => {
  assert.equal(trackingDecision(base).ok, true);
  for (const hostname of ['localhost', '127.0.0.1', '']) assert.equal(trackingDecision({ ...base, hostname }).ok, false);
  assert.equal(trackingDecision({ ...base, doNotTrack: '1' }).ok, false);
  assert.equal(trackingDecision({ ...base, globalPrivacyControl: true }).ok, false);
  assert.equal(trackingDecision({ ...base, optedOut: true }).ok, false);
});

test('page_view は ? や # を含まず、未読数の (3) も外す', () => {
  const p = pageViewParams({ origin: 'https://okito.example.com', pathname: '/front/html/home/profile.html', search: '?userId=abc', hash: '#x' }, '(3) プロフィール | おきとーーーーーーく');
  assert.deepEqual(p, {
    page_location: 'https://okito.example.com/front/html/home/profile.html',
    page_path: '/front/html/home/profile.html',
    page_title: 'プロフィール | おきとーーーーーーく',
  });
});

function fakeEnv(over = {}) {
  const appended = [];
  const win = {
    location: { hostname: 'okito.example.com', origin: 'https://okito.example.com', pathname: '/front/html/home.html', protocol: 'https:', search: '?userId=secret' },
    navigator: {}, localStorage: { getItem: () => null },
    ...over.win,
  };
  const doc = { title: '(2) ホーム', head: { append: (n) => appended.push(n) }, createElement: () => ({}) };
  return { win, doc, appended, id: over.id ?? 'G-ABCDE12345' };
}

test('開始すると gtag と page_view が入り、スクリプトを 1 つ足す', () => {
  const env = fakeEnv();
  assert.equal(initAnalytics(env), true);
  const calls = env.win.dataLayer.map((a) => Array.from(a));
  assert.equal(calls[0][0], 'js');
  const config = calls.find((c) => c[0] === 'config');
  assert.equal(config[1], 'G-ABCDE12345');
  assert.equal(config[2].send_page_view, false);
  assert.equal(config[2].allow_google_signals, false);
  assert.equal(config[2].allow_ad_personalization_signals, false);
  assert.equal(config[2].cookie_flags, 'SameSite=Lax;Secure');
  assert.equal('user_id' in config[2], false);
  const pv = calls.find((c) => c[0] === 'event' && c[1] === 'page_view');
  assert.equal(pv[2].page_location, 'https://okito.example.com/front/html/home.html'); // ?userId=secret は含まない
  assert.equal(pv[2].page_title, 'ホーム');
  assert.equal(env.appended.length, 1);
  assert.equal(env.appended[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-ABCDE12345');
});

test('ID なし・DNT・オプトアウトでは何も読み込まない', () => {
  for (const env of [fakeEnv({ id: '' }), fakeEnv({ win: { navigator: { doNotTrack: '1' } } }), fakeEnv({ win: { localStorage: { getItem: (k) => (k === OPT_OUT_KEY ? '1' : null) } } })]) {
    assert.equal(initAnalytics(env), false);
    assert.equal(env.appended.length, 0);
    assert.equal(env.win.dataLayer, undefined);
  }
});

test('okitoTrack は安全な値だけを送る', () => {
  const env = fakeEnv();
  initAnalytics(env);
  env.win.okitoTrack('post_created', { has_image: true, n: 3, who: 'a'.repeat(300), obj: { a: 1 }, fn() {} });
  env.win.okitoTrack('Bad Name!', { a: 1 });
  const events = env.win.dataLayer.map((a) => Array.from(a)).filter((c) => c[1] === 'post_created');
  assert.equal(events.length, 1);
  assert.equal(Object.keys(events[0][2]).sort().join(), 'has_image,n,who');
  assert.equal(events[0][2].who.length, 100);
  assert.equal(env.win.dataLayer.some((a) => Array.from(a)[1] === 'Bad Name!'), false);
});

// 実行: node --test front/tests/hazards-data.test.mjs
// ※ 形式は気象庁・P2P地震情報の公開仕様にもとづくテストデータ（実データでの確認は公開後に行うこと）
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseJmaWarnings, parseQuakes, parseTsunami, parseP2PTime, classifyWarningCode, fetchSource, loadHazards,
} from '../js/hazards-data.js';

const NOW = new Date('2026-11-17T12:00:00+09:00');

const warningJson = {
  reportDatetime: '2026-11-17T10:40:00+09:00',
  publishingOffice: '沖縄気象台',
  headlineText: '強風と高波に警戒してください。',
  areaTypes: [{
    areas: [
      { code: '471000', warnings: [{ code: '15', status: '継続' }, { code: '05', status: '発表' }, { code: '16', status: '解除' }] },
      { code: '472000', warnings: [{ code: '14', status: '発表警報・注意報はなし' }] },
      { code: '473000', warnings: [{ code: '33', status: '発表' }, { code: '03', status: '継続' }] },
      { code: '474000', warnings: [] },
      { code: '130000', warnings: [{ code: '05', status: '発表' }] }, // 沖縄以外は無視
    ],
  }, { areas: [{ code: '4720100', warnings: [{ code: '03', status: '発表' }] }] }],
};

test('警報コードの分類', () => {
  assert.equal(classifyWarningCode('33'), 'special');
  assert.equal(classifyWarningCode('03'), 'warning');
  assert.equal(classifyWarningCode('15'), 'advisory');
  assert.equal(classifyWarningCode(5), 'warning');
});

test('気象警報: 発表中だけを地域ごとにまとめ、重い順に並べる', () => {
  const r = parseJmaWarnings(warningJson);
  assert.equal(r.office, '沖縄気象台');
  assert.equal(r.items.length, 2);
  const [honto, miyako] = r.items;
  assert.equal(honto.area, '沖縄本島地方');
  assert.equal(honto.level, 'warning');
  assert.equal(honto.text, '暴風警報・強風注意報'); // 解除された波浪注意報は出ない
  assert.equal(miyako.area, '宮古島地方');
  assert.equal(miyako.level, 'special');
  assert.equal(miyako.names[0], '大雨特別警報');
});

test('気象警報: 形式が違っても落ちない', () => {
  assert.deepEqual(parseJmaWarnings({}).items, []);
  assert.deepEqual(parseJmaWarnings(null).items, []);
  assert.deepEqual(parseJmaWarnings({ areaTypes: [{ areas: 'x' }] }).items, []);
});

test('P2P の時刻は日本時間として読む', () => {
  assert.equal(parseP2PTime('2026/11/17 11:30:05.123').toISOString(), '2026-11-17T02:30:05.000Z');
  assert.equal(parseP2PTime('bad'), null);
});

const quake = (over) => ({
  earthquake: { time: '2026/11/17 09:00:00', hypocenter: { name: '沖縄本島近海', latitude: 26.5, longitude: 128.2, magnitude: 5.1 }, maxScale: 40 },
  points: [{ pref: '沖縄県', addr: '那覇市', scale: 30 }, { pref: '沖縄県', addr: '名護市', scale: 40 }],
  time: '2026/11/17 09:02:00',
  ...over,
});

test('地震: 沖縄の最大震度と M を出す／古い・遠い・同じ地震の続報は除く', () => {
  const list = [
    quake({}),
    quake({ earthquake: { time: '2026/11/17 09:00:00', hypocenter: { name: '沖縄本島近海', magnitude: 5.0 }, maxScale: 30 } }), // 同じ地震の古い続報
    quake({ earthquake: { time: '2026/11/17 08:00:00', hypocenter: { name: '福島県沖', latitude: 37.3, longitude: 141.6, magnitude: 6.0 }, maxScale: 50 }, points: [{ pref: '福島県', scale: 50 }] }),
    quake({ earthquake: { time: '2026/11/15 09:00:00', hypocenter: { name: '沖縄本島近海', magnitude: 4.0 }, maxScale: 30 } }), // 2日前
    quake({ earthquake: { time: '2026/11/17 07:00:00', hypocenter: { name: '与那国島近海', latitude: 24.2, longitude: 122.9, magnitude: 4.4 }, maxScale: -1 }, points: [] }), // 震度なしでも近海 M4+
    { issue: { type: 'Foreign' } }, // 地震の情報ではない
  ];
  const items = parseQuakes(list, NOW);
  assert.equal(items.length, 2);
  assert.equal(items[0].text, '沖縄で震度4　M5.1');
  assert.equal(items[0].level, 'advisory');
  assert.equal(items[0].area, '沖縄本島近海');
  assert.equal(items[1].text, '地震　M4.4');
  assert.equal(items[1].level, 'info');
});

test('地震: 震度5弱以上は警報レベル', () => {
  const items = parseQuakes([quake({ points: [{ pref: '沖縄県', scale: 45 }] })], NOW);
  assert.equal(items[0].level, 'warning');
  assert.equal(items[0].text.startsWith('沖縄で震度5弱'), true);
});

test('津波: 沖縄の予報区だけ・取り消しは除く', () => {
  const list = [
    { cancelled: false, issue: { time: '2026/11/17 10:00:00' }, areas: [{ grade: 'Warning', name: '沖縄本島地方' }, { grade: 'Watch', name: '宮古島・八重山地方' }, { grade: 'Warning', name: '高知県' }] },
    { cancelled: true, issue: { time: '2026/11/17 10:30:00' }, areas: [] },
    { cancelled: false, issue: { time: '2026/11/16 01:00:00' }, areas: [{ grade: 'MajorWarning', name: '沖縄本島地方' }] }, // 古い
  ];
  const items = parseTsunami(list, NOW);
  assert.deepEqual(items.map((i) => [i.area, i.level, i.text]), [
    ['沖縄本島地方', 'warning', '津波警報'],
    ['宮古島・八重山地方', 'advisory', '津波注意報'],
  ]);
});

const jsonResponse = (body) => ({ ok: true, status: 200, json: async () => body });

test('取得: 直接が失敗したらサーバー経由で取る', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith('https://')) throw new TypeError('CORS');
    return jsonResponse([{ ok: 1 }]);
  };
  const data = await fetchSource('quake', { fetchImpl });
  assert.deepEqual(data, [{ ok: 1 }]);
  assert.deepEqual(calls, ['https://api.p2pquake.net/v2/jma/quake?limit=10', '/api/public/quake']);
});

test('取得: 両方失敗したら例外', async () => {
  await assert.rejects(fetchSource('quake', { fetchImpl: async () => { throw new TypeError('x'); } }));
  await assert.rejects(fetchSource('nope', { fetchImpl: async () => jsonResponse({}) }));
});

test('まとめて取得: 重い順に並ぶ／一部失敗は errors に入る', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('jma.go.jp') || url.includes('jma-warning')) return jsonResponse(warningJson);
    if (url.includes('/jma/quake') || url.includes('/public/quake')) return jsonResponse([quake({})]);
    throw new Error('down'); // 津波は失敗
  };
  const r = await loadHazards({ now: NOW, fetchImpl });
  assert.deepEqual(r.items.map((i) => i.level), ['special', 'warning', 'advisory']);
  assert.deepEqual(r.errors, ['津波情報']);
  assert.equal(r.allFailed, false);
  assert.equal(r.reportedAt.toISOString(), '2026-11-17T01:40:00.000Z');
});

test('まとめて取得: すべて失敗', async () => {
  const r = await loadHazards({ now: NOW, fetchImpl: async () => { throw new Error('x'); } });
  assert.equal(r.allFailed, true);
  assert.equal(r.items.length, 0);
});

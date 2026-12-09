/*
 * 沖縄の災害情報（気象警報・地震・津波）のデータ取得と整形。画面（DOM）には触らない。
 *
 * データの出どころ
 *   ・気象警報・注意報 … 気象庁の防災情報 JSON（沖縄県 = 470000）
 *   ・地震・津波       … P2P地震情報 API（気象庁の発表をもとにしたJSON）
 *
 * 取得は「ブラウザから直接」→ だめなら「このサイトのサーバー（/api/public/…）経由」の順に試します。
 * どちらも失敗した情報は errors に入れ、画面側で「取得できませんでした」と正直に表示します。
 */

export const SOURCES = {
  warnings: {
    label: '気象警報・注意報',
    direct: 'https://www.jma.go.jp/bosai/warning/data/warning/470000.json',
    proxy: '/api/public/jma-warning',
  },
  quake: {
    label: '地震情報',
    direct: 'https://api.p2pquake.net/v2/jma/quake?limit=10',
    proxy: '/api/public/quake',
  },
  tsunami: {
    label: '津波情報',
    direct: 'https://api.p2pquake.net/v2/jma/tsunami?limit=3',
    proxy: '/api/public/tsunami',
  },
};

export const LEVEL_ORDER = { special: 4, warning: 3, advisory: 2, info: 1 };
export const LEVEL_LABEL = { special: '特別警報', warning: '警報', advisory: '注意', info: '情報' };

/* ---------- 気象警報・注意報 ---------- */

// 気象庁の警報・注意報コード（防災情報 JSON の warnings[].code）
export const WARNING_NAMES = {
  '02': '暴風雪警報', '03': '大雨警報', '04': '洪水警報', '05': '暴風警報', '06': '大雪警報', '07': '波浪警報', '08': '高潮警報',
  '10': '大雨注意報', '12': '大雪注意報', '13': '風雪注意報', '14': '雷注意報', '15': '強風注意報', '16': '波浪注意報',
  '17': '融雪注意報', '18': '洪水注意報', '19': '高潮注意報', '20': '濃霧注意報', '21': '乾燥注意報', '22': 'なだれ注意報',
  '23': '低温注意報', '24': '霜注意報', '25': '着氷注意報', '26': '着雪注意報', '27': 'その他の注意報',
  '32': '暴風雪特別警報', '33': '大雨特別警報', '35': '暴風特別警報', '36': '大雪特別警報', '37': '波浪特別警報', '38': '高潮特別警報',
};
const SPECIAL_CODES = new Set(['32', '33', '35', '36', '37', '38']);
const WARNING_CODES = new Set(['02', '03', '04', '05', '06', '07', '08']);

// 沖縄県の予報区（一次細分区域）
export const REGION_NAMES = {
  '471000': '沖縄本島地方',
  '472000': '大東島地方',
  '473000': '宮古島地方',
  '474000': '八重山地方',
};

// 発表中ではない状態（これらは表示しない）
const INACTIVE_STATUS = new Set(['解除', '発表警報・注意報はなし']);

export function classifyWarningCode(code) {
  const c = String(code).padStart(2, '0');
  if (SPECIAL_CODES.has(c)) return 'special';
  if (WARNING_CODES.has(c)) return 'warning';
  return 'advisory';
}

function toDate(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 気象庁 JSON → { reportedAt, office, headline, items: [{ kind:'warning', level, area, text, names[] }] } */
export function parseJmaWarnings(json) {
  const result = {
    reportedAt: toDate(json?.reportDatetime),
    office: json?.publishingOffice || '気象庁',
    headline: json?.headlineText || '',
    items: [],
  };
  const areas = json?.areaTypes?.[0]?.areas;
  if (!Array.isArray(areas)) return result;

  for (const area of areas) {
    const code = String(area?.code ?? '');
    if (!code.startsWith('47')) continue;
    const active = (area.warnings || []).filter((w) => w && w.code != null && !INACTIVE_STATUS.has(w.status));
    if (!active.length) continue;
    const entries = active
      .map((w) => ({ name: WARNING_NAMES[String(w.code).padStart(2, '0')] || `警報・注意報(${w.code})`, level: classifyWarningCode(w.code) }))
      .sort((a, b) => LEVEL_ORDER[b.level] - LEVEL_ORDER[a.level]);
    result.items.push({
      kind: 'warning',
      level: entries[0].level,
      area: REGION_NAMES[code] || code,
      text: entries.map((e) => e.name).join('・'),
      names: entries.map((e) => e.name),
      time: result.reportedAt,
    });
  }
  return result;
}

/* ---------- 地震・津波（P2P地震情報） ---------- */

/** "2024/01/01 16:08:00(.123)" は日本時間。Date にする。 */
export function parseP2PTime(value) {
  if (!value) return null;
  const m = String(value).match(/^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  return toDate(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`);
}

const SCALE_LABEL = { 10: '1', 20: '2', 30: '3', 40: '4', 45: '5弱', 50: '5強', 55: '6弱', 60: '6強', 70: '7' };
export function scaleLabel(code) {
  return SCALE_LABEL[code] ?? '';
}

const OKINAWA_PLACE = /沖縄|先島|石垣|宮古|八重山|大東島|与那国|久米島|西表|波照間/;
const NEAR_OKINAWA = { lat: [23.0, 28.5], lng: [122.0, 131.5] };

function isNearOkinawa(h) {
  const lat = Number(h?.latitude);
  const lng = Number(h?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90) return false;
  return lat >= NEAR_OKINAWA.lat[0] && lat <= NEAR_OKINAWA.lat[1] && lng >= NEAR_OKINAWA.lng[0] && lng <= NEAR_OKINAWA.lng[1];
}

/** 沖縄で揺れた、または沖縄近海が震源の地震（直近 withinHours 時間）。同じ地震の続報は新しい方だけ。 */
export function parseQuakes(list, now = new Date(), withinHours = 24) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const items = [];
  for (const q of list) {
    const e = q?.earthquake;
    if (!e) continue;
    const time = parseP2PTime(e.time) || parseP2PTime(q.time);
    if (!time || now - time > withinHours * 3600_000 || time - now > 3600_000) continue;

    const points = Array.isArray(q.points) ? q.points : [];
    const okinawaPoints = points.filter((p) => p?.pref === '沖縄県');
    const place = e.hypocenter?.name || '';
    const magnitude = Number(e.hypocenter?.magnitude);
    const nearby = OKINAWA_PLACE.test(place) || (isNearOkinawa(e.hypocenter) && magnitude >= 4);
    if (!okinawaPoints.length && !nearby) continue;

    const key = `${e.time}|${place}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const okinawaMax = okinawaPoints.reduce((max, p) => Math.max(max, Number(p.scale) || 0), 0);
    const scale = okinawaMax || Number(e.maxScale) || 0;
    const label = scaleLabel(scale);
    const mText = Number.isFinite(magnitude) && magnitude > 0 ? `M${magnitude.toFixed(1)}` : '';
    const level = scale >= 45 ? 'warning' : scale >= 30 ? 'advisory' : 'info';
    items.push({
      kind: 'quake',
      level,
      area: place || '震源情報なし',
      text: [label ? `沖縄で震度${label}` : '地震', mText].filter(Boolean).join('　'),
      time,
    });
  }
  return items;
}

const TSUNAMI_AREA = /沖縄|大東島|宮古島|八重山/;

export function parseTsunami(list, now = new Date(), withinHours = 12) {
  if (!Array.isArray(list)) return [];
  const items = [];
  for (const t of list) {
    if (!t || t.cancelled) continue;
    const time = parseP2PTime(t.issue?.time) || parseP2PTime(t.time);
    if (!time || now - time > withinHours * 3600_000) continue;
    for (const area of t.areas || []) {
      if (!TSUNAMI_AREA.test(area?.name || '')) continue;
      const grade = String(area.grade || '');
      const level = grade.startsWith('MajorWarning') ? 'special' : grade.startsWith('Warning') ? 'warning' : grade.startsWith('Watch') ? 'advisory' : 'info';
      const name = level === 'special' ? '大津波警報' : level === 'warning' ? '津波警報' : level === 'advisory' ? '津波注意報' : '津波予報';
      items.push({ kind: 'tsunami', level, area: area.name, text: name, time });
    }
  }
  return items;
}

/* ---------- 取得 ---------- */

async function getJson(url, { fetchImpl, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/** まずブラウザから直接、だめなら同じサイトのサーバー経由で取得する。 */
export async function fetchSource(name, { fetchImpl = globalThis.fetch?.bind(globalThis), timeoutMs = 8000 } = {}) {
  const source = SOURCES[name];
  if (!source || !fetchImpl) throw new Error('取得できません');
  try {
    return await getJson(source.direct, { fetchImpl, timeoutMs });
  } catch (directError) {
    try {
      return await getJson(source.proxy, { fetchImpl, timeoutMs });
    } catch {
      throw directError;
    }
  }
}

/** 3 つの情報を取得して、重要度の高い順に並べる。 */
export async function loadHazards({ now = new Date(), fetchImpl, timeoutMs } = {}) {
  const jobs = {
    warnings: fetchSource('warnings', { fetchImpl, timeoutMs }).then((j) => parseJmaWarnings(j)),
    quake: fetchSource('quake', { fetchImpl, timeoutMs }).then((j) => parseQuakes(j, now)),
    tsunami: fetchSource('tsunami', { fetchImpl, timeoutMs }).then((j) => parseTsunami(j, now)),
  };
  const settled = await Promise.allSettled(Object.values(jobs));
  const names = Object.keys(jobs);
  const items = [];
  const errors = [];
  let reportedAt = null;
  settled.forEach((r, i) => {
    if (r.status === 'rejected') {
      errors.push(SOURCES[names[i]].label);
      return;
    }
    if (names[i] === 'warnings') {
      reportedAt = r.value.reportedAt;
      items.push(...r.value.items);
    } else {
      items.push(...r.value);
    }
  });
  items.sort((a, b) => (LEVEL_ORDER[b.level] - LEVEL_ORDER[a.level]) || ((b.time?.getTime() || 0) - (a.time?.getTime() || 0)));
  return { items, errors, reportedAt, updatedAt: now, allFailed: errors.length === names.length };
}

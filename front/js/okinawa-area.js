/*
 * 沖縄県の範囲まわりの共通設定（ほかのファイルに依存しない）
 *  - 沖縄県内かどうかの判定
 *  - 地図を沖縄県の外へ動かせないようにする設定
 *  - 沖縄県の市町村一覧（ホームのエリア絞り込み用）
 */

/*
 * 沖縄県内かどうかの判定
 *  - 南端：波照間島（北緯24.0°）／西端：与那国島（東経122.9°）
 *  - 北端：伊平屋島（北緯27.1°前後）／東端：大東諸島（東経131.4°）
 *  - 与論島・沖永良部島など奄美群島（鹿児島県）は除外する
 *    （辺戸岬より東側では北緯26.95°より北を県外とみなす）
 */
export function isOkinawaCoordinate(latitude, longitude) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < 24.0 || lat > 27.2 || lng < 122.9 || lng > 131.4) return false;
  if (lng >= 128.33 && lat > 26.95) return false;
  return true;
}

/* 場所検索の範囲（だいたいの四角形） */
export const OKINAWA_BOUNDS = { north: 27.2, south: 24.0, east: 131.4, west: 122.9 };

/* 地図を動かせる範囲（沖縄県の外へはスクロール・縮小できない） */
export const OKINAWA_MAP_RESTRICTION = {
  latLngBounds: { north: 27.5, south: 23.7, east: 131.7, west: 122.6 },
  strictBounds: false
};

/** 地図の共通オプション（沖縄県の外へ動かせない） */
export function okinawaMapOptions(extra = {}) {
  return {
    center: { lat: 26.2124, lng: 127.6809 },
    zoom: 9,
    minZoom: 7,
    restriction: OKINAWA_MAP_RESTRICTION,
    mapTypeControl: false,
    streetViewControl: false,
    ...extra
  };
}

/* 沖縄県の全41市町村（ホームのエリア絞り込み用） */
export const OKINAWA_MUNICIPALITIES = [
  { group: '市', names: ['那覇市', '宜野湾市', '石垣市', '浦添市', '名護市', '糸満市', '沖縄市', '豊見城市', 'うるま市', '宮古島市', '南城市'] },
  { group: '国頭郡', names: ['国頭村', '大宜味村', '東村', '今帰仁村', '本部町', '恩納村', '宜野座村', '金武町', '伊江村'] },
  { group: '中頭郡', names: ['読谷村', '嘉手納町', '北谷町', '北中城村', '中城村', '西原町'] },
  { group: '島尻郡', names: ['与那原町', '南風原町', '渡嘉敷村', '座間味村', '粟国村', '渡名喜村', '南大東村', '北大東村', '伊平屋村', '伊是名村', '久米島町', '八重瀬町'] },
  { group: '宮古郡', names: ['多良間村'] },
  { group: '八重山郡', names: ['竹富町', '与那国町'] }
];

const ALL_MUNICIPALITY_NAMES = OKINAWA_MUNICIPALITIES.flatMap((item) => item.names);

/**
 * 住所・場所名が、その市町村に当てはまるか。
 * 「中城村」で「北中城村」が引っかからないように、長い名前を先に取り除いてから調べる。
 */
export function matchesMunicipality(text, area) {
  if (!text || !area) return false;
  let value = String(text);
  ALL_MUNICIPALITY_NAMES
    .filter((name) => name !== area && name.includes(area))
    .forEach((name) => { value = value.split(name).join(''); });
  return value.includes(area);
}

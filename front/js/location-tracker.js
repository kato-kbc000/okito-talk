/*
 * 位置情報共有：ページを移動しても現在地を送り続ける
 *
 * 共通ヘッダー（common-header.js）から全ページで読み込まれます。
 *  - 「位置情報を共有する」がONで、共有する相手がいて、
 *    ブラウザで位置情報がすでに「許可」されているときだけ動きます（勝手に許可を求めない）
 *  - 位置情報共有ページで「取得を停止」を押したら、このタブでは止めたままにします
 *  - 沖縄県外にいる間は送りません
 *  - ブラウザで沖トークのページを1つも開いていないときは送れません（ブラウザの仕組み上）
 */
import { getProfileSettings, getLocationShareTargets, saveLiveLocation } from './api.js';
import { isOkinawaCoordinate } from './okinawa-area.js';

export const GPS_STOPPED_KEY = 'okito-gps-stopped';        // sessionStorage：このタブで停止中
export const GPS_GRANTED_KEY = 'okito-gps-granted';        // localStorage：一度許可された
export const LAST_SENT_KEY = 'okito-location-last-sent';   // localStorage：最後に送った時刻
export const SENT_EVENT = 'okito-location-sent';           // 送ったときに window に出す合図
export const TRACKING_EVENT = 'okito-location-tracking';   // このページで送信を始めた・止めた合図

const MIN_DISTANCE_M = 15;
const MIN_INTERVAL_MS = 30000;

let watchId = null;
let lastSent = null;
let sending = false;

function distance(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

function storage(kind) {
  try { return kind === 'session' ? window.sessionStorage : window.localStorage; } catch { return null; }
}

/** 最後に送った時刻を記録して、マイページなどに知らせる */
export function markLocationSent(time = Date.now()) {
  storage('local')?.setItem(LAST_SENT_KEY, String(time));
  window.dispatchEvent(new CustomEvent(SENT_EVENT, { detail: { time } }));
}

export function lastLocationSentAt() {
  const value = Number(storage('local')?.getItem(LAST_SENT_KEY));
  return Number.isFinite(value) && value > 0 ? value : null;
}

async function permissionGranted() {
  try {
    const status = await navigator.permissions?.query({ name: 'geolocation' });
    if (status) return status.state === 'granted';
  } catch { /* permissions API がないブラウザ */ }
  return storage('local')?.getItem(GPS_GRANTED_KEY) === '1';
}

async function onPosition(userId, position) {
  const { latitude, longitude } = position.coords;
  if (!isOkinawaCoordinate(latitude, longitude)) return;
  const now = Date.now();
  const current = { latitude, longitude };
  if (lastSent && distance(lastSent, current) < MIN_DISTANCE_M && now - lastSent.time < MIN_INTERVAL_MS) return;
  if (sending) return;
  sending = true;
  try {
    await saveLiveLocation(userId, latitude, longitude);
    lastSent = { ...current, time: now };
    markLocationSent(now);
  } catch (error) {
    console.warn('現在地を送れませんでした。', error);
  } finally {
    sending = false;
  }
}

/** このページで現在地の送信が動いているか */
export function isBackgroundTracking() {
  return watchId !== null;
}

/** 位置情報共有ページで「取得を停止」が押されているか（このタブ） */
export function isGpsStoppedByUser() {
  return storage('session')?.getItem(GPS_STOPPED_KEY) === '1';
}

/** ブラウザで位置情報が許可されているか */
export const isGpsPermissionGranted = permissionGranted;

function notifyTracking() {
  window.dispatchEvent(new CustomEvent(TRACKING_EVENT, { detail: { active: watchId !== null } }));
}

export function stopBackgroundTracking() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  notifyTracking();
}

/** 条件がそろっていれば、このページで現在地の送信を始める */
export async function startBackgroundTracking(userId) {
  if (!userId || watchId !== null || !navigator.geolocation || !window.isSecureContext) return;
  // 位置情報共有ページは自分で GPS を管理する
  if (/\/location-sharing(\.html)?$/.test(location.pathname)) return;
  if (storage('session')?.getItem(GPS_STOPPED_KEY) === '1') return;
  try {
    const [settings, targets] = await Promise.all([
      getProfileSettings(userId),
      getLocationShareTargets(userId)
    ]);
    if (!settings?.location_sharing || !targets?.length) return;
    if (!(await permissionGranted())) return;
    watchId = navigator.geolocation.watchPosition(
      (position) => onPosition(userId, position),
      (error) => { if (error.code === 1) stopBackgroundTracking(); },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 }
    );
    window.addEventListener('pagehide', stopBackgroundTracking, { once: true });
    notifyTracking();
  } catch (error) {
    console.warn('位置情報共有を再開できませんでした。', error);
  }
}

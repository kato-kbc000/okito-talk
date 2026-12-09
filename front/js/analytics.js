/*
 * Google Analytics 4（GA4）の読み込み。全ページの <head> から読み込まれます。
 *
 * ★ 設定はここだけ：GA4 の「測定 ID」（G- で始まる ID）を下の 1 か所に入れてください。
 *    空のままなら、何も読み込まず、何も送りません。
 *      GA4 管理画面 → 管理 → データストリーム → ウェブ → 測定 ID
 *
 * 個人情報を送らないための設計
 *   ・ページの URL は「?」以降を外して送る（?userId=… などの利用者 ID を送らない）
 *   ・ユーザー ID（user_id）やメールアドレスは設定しない
 *   ・Google シグナル・広告のパーソナライズは無効
 *   ・ブラウザの「トラッキングしない（DNT）」「Global Privacy Control」がオンなら送らない
 *   ・自分の開発環境（localhost）では送らない（アクセス数が汚れないように）
 *
 * 公開するときは、プライバシーポリシーなどで「アクセス解析のために Google に情報を送信している」
 * ことを利用者に分かるように示してください（日本の電気通信事業法の外部送信規律）。
 */
export const GA_MEASUREMENT_ID = '';

const ID_PATTERN = /^G-[A-Z0-9]{6,14}$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '']);
export const OPT_OUT_KEY = 'okito_ga_optout'; // 'okitalk' で始めない（ログアウト時の全削除で消えないように）

/** 送ってよい状況か。理由つきで返す（テスト・確認用）。 */
export function trackingDecision({ id, hostname, doNotTrack, globalPrivacyControl, optedOut }) {
  if (!id) return { ok: false, reason: '測定IDが未設定' };
  if (!ID_PATTERN.test(id)) return { ok: false, reason: '測定IDの形式が違う（G-XXXXXXXXXX）' };
  if (LOCAL_HOSTS.has(hostname)) return { ok: false, reason: '開発環境（localhost）' };
  if (doNotTrack === '1' || doNotTrack === 'yes' || globalPrivacyControl === true) return { ok: false, reason: 'ブラウザのトラッキング拒否設定' };
  if (optedOut) return { ok: false, reason: '利用者がオプトアウト' };
  return { ok: true, reason: '' };
}

/** page_view に付ける情報。URL からクエリとハッシュを外し、タイトルの「(未読数)」も外す。 */
export function pageViewParams(location, title) {
  const path = location.pathname;
  return {
    page_location: `${location.origin}${path}`,
    page_path: path,
    page_title: String(title || '').replace(/^\(\d+\)\s*/, ''),
  };
}

function readOptOut(storage) {
  try {
    return storage?.getItem(OPT_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

/** GA4 を開始する。開始したら true。env はテスト用に差し替えられる。 */
export function initAnalytics(env = {}) {
  const win = env.win ?? window;
  const doc = env.doc ?? document;
  const id = env.id ?? GA_MEASUREMENT_ID;
  const nav = win.navigator || {};
  const decision = trackingDecision({
    id,
    hostname: win.location.hostname,
    doNotTrack: nav.doNotTrack ?? win.doNotTrack,
    globalPrivacyControl: nav.globalPrivacyControl,
    optedOut: readOptOut(win.localStorage),
  });
  if (!decision.ok) return false;

  win.dataLayer = win.dataLayer || [];
  // gtag は「arguments オブジェクト」をそのまま push する決まり（配列にすると動かない）
  win.gtag = win.gtag || function gtag() { win.dataLayer.push(arguments); };

  win.gtag('js', new Date());
  win.gtag('config', id, {
    send_page_view: false, // 自分で URL を整えてから送る
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    cookie_flags: win.location.protocol === 'https:' ? 'SameSite=Lax;Secure' : 'SameSite=Lax',
  });
  win.gtag('event', 'page_view', pageViewParams(win.location, doc.title));

  const script = doc.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  doc.head.append(script);

  /** 画面から使える簡易イベント送信： window.okitoTrack('post_created', { has_image: true }) */
  win.okitoTrack = (name, params = {}) => {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(String(name))) return;
    const safe = {};
    for (const [key, value] of Object.entries(params || {})) {
      if (['string', 'number', 'boolean'].includes(typeof value)) safe[key] = typeof value === 'string' ? value.slice(0, 100) : value;
    }
    win.gtag('event', name, safe);
  };
  return true;
}

initAnalytics();

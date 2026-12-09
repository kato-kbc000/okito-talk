/*
 * 画面に出す文字・URL を安全にするための共通部品。
 *
 * ・escapeHtml  : innerHTML に入れる文字を無害化する（引用符も含めて）
 * ・safeImageUrl: 画像として使ってよい URL だけ通す（javascript: などを拒否）
 * ・setBackgroundImage: style の url("...") を安全に設定する
 *
 * ※ ブラウザ側の対策は「破られにくくする」ためのものです。
 *   権限の本当の防御は Supabase の RLS（supabase/setup.sql）です。
 */

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };

/** HTML に埋め込む文字を無害化する。属性の中（"..."）でも安全。 */
export function escapeHtml(value = '') {
  return String(value ?? '').replace(/[&<>"'`]/g, (ch) => HTML_ESCAPES[ch]);
}

const DATA_IMAGE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

/**
 * 画像に使ってよい URL なら、そのまま返す。だめなら '' を返す。
 *  - https:（ローカル開発中の http://localhost 系だけ http: も可）
 *  - blob:（アップロード前のプレビュー）
 *  - data:image/png|jpeg|webp|gif;base64,…（プレビュー）
 *  - 同じサイト内の相対パス
 */
export function safeImageUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 2_000_000) return '';
  // 制御文字・空白・引用符・山かっこを含む URL は、正当な画像 URL ではないので拒否
  if (/[\u0000-\u0020\u007f"'<>`\\]/.test(raw)) return '';
  if (DATA_IMAGE.test(raw)) return raw;
  let url;
  try {
    url = new URL(raw, window.location.href);
  } catch {
    return '';
  }
  if (url.protocol === 'https:' || url.protocol === 'blob:') return raw;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol === 'http:' && (local || window.location.protocol === 'http:')) return raw;
  return '';
}

/** CSS の url("...") 用に URL を組み立てる。許可されない URL は '' */
export function cssUrl(value) {
  const safe = safeImageUrl(value);
  if (!safe) return '';
  return `url("${safe.replace(/["\\()\s]/g, (ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, '0')}`)}")`;
}

/** element の背景画像を安全に設定する。許可されない URL なら背景を消す。戻り値: 設定できたか */
export function setBackgroundImage(element, value) {
  if (!element) return false;
  const css = cssUrl(value);
  element.style.backgroundImage = css;
  return Boolean(css);
}

// ブラウザ側の入力チェック。サーバー側の検証の代替ではありません。
export function validateText(value, max, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}を入力してください。`);
  if ([...value.trim()].length > max) throw new Error(`${label}は${max}文字以内で入力してください。`);
  return value.trim();
}

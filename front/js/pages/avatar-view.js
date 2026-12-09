/**
 * 共通プロフィールアイコン表示。
 * profiles.avatar_url: StorageのHTTPS URLまたは旧形式のdata:image URL
 * profiles.theme_color: 画像未設定時の背景色（マイページと同じグラデーション）
 */
const COLOR_FALLBACK = '#2589ff';
const VALID_IMAGE = /^(https:\/\/|http:\/\/localhost(?::\d+)?\/|data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,)/i;

function mixWhite(hex, ratio) {
  const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return '#' + channels.map(v => Math.round(v * (1 - ratio) + 255 * ratio).toString(16).padStart(2, '0')).join('');
}

export function applyProfileAvatar(element, profile) {
  if (!element) return;
  const p = profile || {};
  const color = /^#[\da-f]{6}$/i.test(p.theme_color || '') ? p.theme_color : COLOR_FALLBACK;
  const imageUrl = typeof p.avatar_url === 'string' ? p.avatar_url.trim() : '';
  const name = p.display_name || p.username || 'ユーザー';
  const initial = Array.from(name)[0] || 'ユ';

  // 以前の表示で残った背景画像・imgを取り除き、同じDOMを再利用しても正しく更新する。
  element.replaceChildren();
  element.style.setProperty('background-image', `linear-gradient(135deg, ${color}, ${mixWhite(color, 0.25)})`, 'important');
  element.style.setProperty('background-color', color, 'important');
  element.style.backgroundPosition = 'center';
  element.style.backgroundSize = 'cover';
  element.style.color = '#fff';
  element.style.overflow = 'hidden';
  element.style.position = 'relative';
  element.style.display = 'grid';
  element.style.placeItems = 'center';
  element.setAttribute('role', 'img');
  element.setAttribute('aria-label', `${name}のアイコン`);

  const letter = document.createElement('span');
  letter.textContent = initial;
  letter.setAttribute('aria-hidden', 'true');
  element.appendChild(letter);

  if (imageUrl && VALID_IMAGE.test(imageUrl)) {
    const image = document.createElement('img');
    image.alt = '';
    image.decoding = 'async';
    image.loading = 'lazy';
    image.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit;display:block;';
    image.addEventListener('load', () => { letter.hidden = true; }, { once: true });
    image.addEventListener('error', () => { image.remove(); letter.hidden = false; }, { once: true });
    image.src = imageUrl;
    element.appendChild(image);
  }
}

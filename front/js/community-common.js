import { setBackgroundImage, safeImageUrl } from './security.js';
import { getCurrentUser, ensureCurrentProfile } from './api.js';
import { profileQuery } from './profile-link.js';

/*
 * コミュニティ画面（マイ / 探す・作る / 作成 / コミュニティ）の共通部品
 */

const pageUrl = (file) => new URL(`../html/home/${file}`, import.meta.url).href;
export const URLS = {
  my: () => pageUrl('community.html'),
  find: () => pageUrl('community/community_find.html'),
  create: () => pageUrl('community/community_create.html'),
  room: (id) => pageUrl(`community/community_home.html?id=${encodeURIComponent(id)}`),
  settings: (id) => pageUrl(`community.html?settings=${encodeURIComponent(id)}`),
  login: () => new URL('../html/login.html', import.meta.url).href,
  profile: (id, username) => pageUrl(`profile.html?${profileQuery({ username }, id)}`)
};

export const EMOJIS = ['🌺', '🐠', '🐢', '🌊', '🏝️', '🍜', '☕', '🥁', '⚽', '🏀', '🚗', '📸', '🎵', '📚', '🎮', '🤝'];

export const COVERS = [
  { key: 'ocean', label: '海の青' },
  { key: 'sunset', label: '夕焼け' },
  { key: 'forest', label: 'やんばるの緑' },
  { key: 'coral', label: 'サンゴ' },
  { key: 'grape', label: '紫' },
  { key: 'sand', label: '砂浜' }
];

export const RULE_PRESETS = [
  '相手を尊重して交流しましょう。',
  '個人情報の投稿には注意してください。',
  '誹謗中傷・攻撃的な投稿は禁止です。',
  'コミュニティのテーマに沿って投稿しましょう。',
  '宣伝・勧誘の投稿は管理者に相談してください。',
  '他の人の写真は許可を得てから投稿しましょう。'
];

export const VISIBILITY_LABEL = { public: '公開', approval: '承認制', private: '非公開' };
export const ROLE_LABEL = { owner: 'オーナー', admin: '管理者', member: 'メンバー' };

/* ---------- 小さなユーティリティ ---------- */

export function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const displayName = (profile) => profile?.display_name || profile?.username || 'ユーザー';

export function formatRelativeTime(value) {
  const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 1) return 'たった今';
  if (minutes < 60) return `${minutes}分前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}日前`;
  return new Date(value).toLocaleDateString('ja-JP');
}

const AVATAR_COLORS = ['#2f8cff', '#22b8a7', '#ff9b40', '#ef5c73', '#7950f2'];

/** プロフィール画像があれば画像、なければ名前の先頭文字の丸いアイコン */
export function avatar(profile, className = 'cm-avatar') {
  const name = displayName(profile);
  if (profile?.avatar_url) {
    const img = make('img', className);
    img.src = safeImageUrl(profile.avatar_url);
    img.alt = `${name}のプロフィール画像`;
    return img;
  }
  const node = make('span', `${className} cm-avatar-text`, name.charAt(0));
  const index = [...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % AVATAR_COLORS.length;
  node.style.background = AVATAR_COLORS[index];
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/** コミュニティのカバー。header_url が "color:xxx" なら色、URLなら画像、なければ海の青 */
export function applyCover(element, community) {
  const value = community?.header_url || '';
  element.classList.remove(...COVERS.map((c) => `cover-${c.key}`));
  element.style.backgroundImage = '';
  if (/^https?:|^data:/.test(value) && setBackgroundImage(element, value)) {
    element.classList.add('cover-image');
  } else {
    const key = value.startsWith('color:') ? value.slice(6) : 'ocean';
    element.classList.add(`cover-${COVERS.some((c) => c.key === key) ? key : 'ocean'}`);
    element.classList.remove('cover-image');
  }
}

export function iconNode(community, className = 'cm-icon') {
  const node = make('span', className);
  if (community?.icon_url) {
    const img = make('img');
    img.src = safeImageUrl(community.icon_url);
    img.alt = '';
    node.append(img);
  } else node.textContent = community?.icon_emoji || '🌺';
  return node;
}

/* ---------- トースト ---------- */

let toastTimer = null;
export function toast(message, type = '') {
  const el = document.getElementById('cmToast');
  if (!el) return;
  clearTimeout(toastTimer);
  el.textContent = message;
  el.className = `cm-toast show ${type}`.trim();
  el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; el.className = 'cm-toast'; }, 3000);
}

/* ---------- 上部タブ（4画面で同じ位置・同じ見た目） ---------- */

export function renderTabs(active) {
  const host = document.querySelector('[data-community-tabs]');
  if (!host) return;
  host.className = 'cm-tabs';
  host.setAttribute('role', 'navigation');
  host.setAttribute('aria-label', 'コミュニティメニュー');
  host.replaceChildren(
    ...[['my', 'マイ', URLS.my()], ['find', '探す・作る', URLS.find()]].map(([key, label, href]) => {
      const a = make('a', `cm-tab${active === key ? ' active' : ''}`, label);
      a.href = href;
      if (active === key) a.setAttribute('aria-current', 'page');
      return a;
    })
  );
}

/** ログイン必須のページ用。未ログインならログイン画面へ。 */
export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) {
    window.location.replace(URLS.login());
    return null;
  }
  const profile = await ensureCurrentProfile(user);
  return { user, profile };
}

/* ---------- 共通フォーム部品 ---------- */

/** 選択肢のプルダウンを作る */
export function fillSelect(select, options, value) {
  select.replaceChildren(...options.map(([val, label]) => new Option(label, val)));
  if (value !== undefined) select.value = value;
}

/**
 * ルール入力：定型文のプルダウン + 自由入力1行 → チップで一覧表示（最大5件）
 * root 内に必要な要素 [data-rule-preset] [data-rule-free] [data-rule-add] [data-rule-chips] がある
 */
export function createRuleEditor(root, initial = []) {
  const preset = root.querySelector('[data-rule-preset]');
  const free = root.querySelector('[data-rule-free]');
  const add = root.querySelector('[data-rule-add]');
  const chips = root.querySelector('[data-rule-chips]');
  let rules = [...initial].slice(0, 5);

  fillSelect(preset, [['', '定型ルールを選んで追加…'], ...RULE_PRESETS.map((rule) => [rule, rule])], '');

  const render = () => {
    chips.replaceChildren(...rules.map((rule, index) => {
      const chip = make('span', 'cm-chip-rule');
      chip.append(make('span', '', rule));
      const remove = make('button', '', '✕');
      remove.type = 'button';
      remove.setAttribute('aria-label', `ルール「${rule}」を削除`);
      remove.addEventListener('click', () => { rules.splice(index, 1); render(); });
      chip.append(remove);
      return chip;
    }));
    add.disabled = rules.length >= 5;
  };
  const push = (text) => {
    const value = text.trim().slice(0, 60);
    if (!value || rules.includes(value)) return;
    if (rules.length >= 5) { toast('ルールは最大5件までです。', 'error'); return; }
    rules.push(value);
    render();
  };
  preset.addEventListener('change', () => { if (preset.value) push(preset.value); preset.value = ''; });
  add.addEventListener('click', () => { push(free.value); free.value = ''; free.focus(); });
  free.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); push(free.value); free.value = ''; }
  });
  render();
  return { get: () => [...rules], set: (next) => { rules = [...next].slice(0, 5); render(); } };
}

/**
 * カバー選択：色のプルダウン + 画像アップロード（2MBまで）
 * root 内に [data-cover-select] [data-cover-file] [data-cover-preview] [data-cover-clear]
 */
export function createCoverPicker(root, initialValue = 'color:ocean') {
  const select = root.querySelector('[data-cover-select]');
  const file = root.querySelector('[data-cover-file]');
  const preview = root.querySelector('[data-cover-preview]');
  const clear = root.querySelector('[data-cover-clear]');
  let pendingFile = null;
  let objectUrl = '';
  let value = initialValue || 'color:ocean';

  fillSelect(select, COVERS.map((c) => [`color:${c.key}`, c.label]));
  const paint = () => {
    if (pendingFile) applyCover(preview, { header_url: objectUrl });
    else applyCover(preview, { header_url: value });
    if (!pendingFile && value.startsWith('color:')) select.value = value;
    clear.hidden = !(pendingFile || /^https?:|^data:/.test(value));
  };
  select.addEventListener('change', () => {
    pendingFile = null;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    value = select.value;
    paint();
  });
  file.addEventListener('change', () => {
    const picked = file.files?.[0];
    file.value = '';
    if (!picked) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(picked.type)) { toast('JPEG・PNG・WebPの画像を選んでください。', 'error'); return; }
    if (picked.size > 2 * 1024 * 1024) { toast('画像は2MB以下にしてください。', 'error'); return; }
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    pendingFile = picked;
    objectUrl = URL.createObjectURL(picked);
    paint();
  });
  clear.addEventListener('click', () => {
    pendingFile = null;
    value = 'color:ocean';
    paint();
  });
  paint();
  return {
    /** 保存用の値を返す。画像が選ばれていればアップロード関数でURLにする */
    async resolve(upload) {
      if (pendingFile) return upload(pendingFile);
      return value;
    },
    set(next) { pendingFile = null; value = next || 'color:ocean'; paint(); }
  };
}

/** コミュニティカード（マイ・探すで共通） */
export function communityCard(community, { footer }) {
  const card = make('article', 'cm-card cm-community-card');
  card.dataset.id = community.id;
  const cover = make('div', 'cm-card-cover');
  applyCover(cover, community);
  cover.append(iconNode(community, 'cm-icon cm-icon-lg'));
  const body = make('div', 'cm-card-body');
  const title = make('h3', 'cm-card-title', community.name);
  const meta = make('div', 'cm-chips');
  meta.append(make('span', 'cm-chip', community.categoryName || 'その他'),
    make('span', 'cm-chip cm-chip-soft', VISIBILITY_LABEL[community.visibility] || '公開'));
  const desc = make('p', 'cm-card-desc', community.description || '説明はまだありません。');
  const stats = make('div', 'cm-card-stats');
  stats.append(make('span', '', `👥 ${community.memberCount ?? 0}`), make('span', '', `💬 ${community.postCount ?? 0}`));
  body.append(title, meta, desc, stats);
  if (footer) body.append(footer);
  card.append(cover, body);
  return card;
}

export function button(label, className = 'cm-btn', onClick) {
  const b = make('button', className, label);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

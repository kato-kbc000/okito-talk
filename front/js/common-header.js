import {
  getCurrentUser, ensureCurrentProfile, logoutUser,
  getUnreadMessageCount, subscribeToIncomingMessages
} from './api.js';
import { applyProfileAvatar } from './pages/avatar-view.js';
import { startBackgroundTracking } from './location-tracker.js';

/*
 * 共通ヘッダー
 *
 * 使い方: ページに <header class="site-header"></header> を置き、
 * Supabase CDN の後でこのファイルを type="module" で読み込みます。
 * リンクは、このファイル自身の場所を基準に組み立てるため、
 * ページがどの階層にあっても壊れません。
 */

const HTML_ROOT = new URL('../html/', import.meta.url);
const href = (file) => new URL(file, HTML_ROOT).href;
const IMAGE_ROOT = new URL('../../images/', import.meta.url);
const pagePath = () => new URL(document.baseURI).pathname;
// 開発サーバーの短いURL（/home など）でも判定できるよう、.html を外して比べる
const stripHtml = (name) => name.replace(/\.html$/, '');
const currentFile = stripHtml(pagePath().split('/').pop());

/*
 * メニューの項目は全ページ共通で固定。
 *  - コミュニティのページだけ「探す・作る」を表示
 *  - ログアウトは全ページに表示
 */
const IS_COMMUNITY_PAGE = /\/community(\.html)?$|\/community\//.test(pagePath());
const FIND_PAGE = /\/community\/community_(find|create)(\.html)?$/;

const FIND_ITEM = { file: 'home/community/community_find.html', label: '探す・作る', icon: 'find', alsoActive: FIND_PAGE };
const COMMUNITY_ITEM = { file: 'home/community.html', label: 'コミュニティ', icon: 'community', alsoActive: /\/community\/community_home/ };
const SWITCH_ITEM = IS_COMMUNITY_PAGE ? FIND_ITEM : null;

const NAV_ITEMS = [
  { file: 'home/search.html', label: '検索' },
  COMMUNITY_ITEM,
  SWITCH_ITEM,
  { file: 'home/messages.html', label: 'メッセージ', badge: true },
  { file: 'home/profile.html', label: 'マイアカウント', id: 'headerAccountLink' }
].filter(Boolean);

const ICONS = {
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10.5V20h13v-9.5"/><path d="M9.5 20v-6h5v6"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.7"/><path d="m16 16 4.5 4.5"/>',
  community: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3.5 19c.2-4 2.2-6 5.5-6s5.3 2 5.5 6"/><path d="M14.5 14c3.4-.7 5.7 1 6 4.5"/>',
  messages: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20c.4-4.3 3-6.5 7.5-6.5s7.1 2.2 7.5 6.5"/>',
  find: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/><path d="M10.5 7.5v6"/><path d="M7.5 10.5h6"/>',
  logout: '<path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4"/><path d="m16 8 4 4-4 4"/><path d="M20 12H9"/>'
};

const SIDE_ITEMS = [
  { file: 'home.html', label: 'ホーム', icon: 'home' },
  { file: 'home/search.html', label: '検索', icon: 'search' },
  COMMUNITY_ITEM,
  SWITCH_ITEM,
  { file: 'home/messages.html', label: 'メッセージ', icon: 'messages', badge: true },
  { file: 'home/profile.html', label: 'マイアカウント', icon: 'profile' }
].filter(Boolean);

// スマホ下部タブは幅が狭いので従来どおり（ホーム・検索・コミュニティ・メッセージ・マイ）
const MOBILE_ITEMS = SIDE_ITEMS.filter((item) => item !== FIND_ITEM);

/** ホームと同じ左メニュー。<aside class="side-menu" data-common-sidebar></aside> に描画する。 */
function renderSidebar() {
  const aside = document.querySelector('[data-common-sidebar]');
  if (!aside) return;
  const icon = (name) => `<span class="side-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${ICONS[name]}</svg></span>`;
  const links = SIDE_ITEMS.map((item) => {
    const active = isActive(item);
    return `<a href="${href(item.file)}" class="side-link${active ? ' active' : ''}"${active ? ' aria-current="page"' : ''}>
      ${active ? '<span class="active-line" aria-hidden="true"></span>' : ''}${icon(item.icon)}
      <span class="side-label">${item.label}</span>
      ${item.badge ? '<span class="side-notification" data-unread-badge hidden>0</span>' : ''}
    </a>`;
  }).join('');
  aside.innerHTML = `
    <div class="side-background" aria-hidden="true"><img src="${new URL('okinawa-sidebar.webp', IMAGE_ROOT).href}" alt=""></div>
    <nav class="side-navigation">
      ${links}
      <button type="button" class="side-link side-logout logout-link"${HAS_LOGOUT_MODAL ? ' id="sideLogoutButton"' : ''} data-sidebar-logout aria-label="ログアウトする">${icon('logout')}<span class="side-label">ログアウト</span></button>
    </nav>`;
}

/** スマホ用：画面下部のタブバー（幅760px以下でだけ表示される） */
function renderMobileTabbar() {
  // ページ独自のスマホメニュー（ハンバーガー）があるページでは二重に出さない
  if (document.querySelector('.mobile-tabbar') || document.getElementById('mobileMenuDrawer')) return;
  const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  const nav = document.createElement('nav');
  nav.className = 'mobile-tabbar';
  nav.setAttribute('aria-label', 'スマホ用メニュー');
  nav.innerHTML = MOBILE_ITEMS.map((item) => {
    const active = isActive(item);
    return `<a href="${href(item.file)}" class="mobile-tab${active ? ' active' : ''}"${active ? ' aria-current="page"' : ''}>
      ${svg(item.icon)}<span>${item.label.replace('マイアカウント', 'マイ').replace('コミュニティ', 'コミュニティ')}</span>
      ${item.badge ? '<i class="mobile-tab-badge" data-unread-badge hidden>0</i>' : ''}
    </a>`;
  }).join('') + `<button type="button" class="mobile-tab mobile-tab-logout" data-mobile-logout>${svg('logout')}<span>ログアウト</span></button>`;
  document.body.append(nav);
  nav.querySelector('[data-mobile-logout]')?.addEventListener('click', requestLogout);
  document.body.classList.add('has-mobile-tabbar');
}

function logoMarkup() {
  return `<div class="pop-logo"><span class="c1">お</span><span class="c2">き</span><span class="c3">と</span><span class="c4">ー</span><span class="c4">ー</span><span class="c4">ー</span><span class="c4">ー</span><span class="c5">く</span></div>`;
}

function isActive(item) {
  if (item.noActive) return false;
  // 探す・作るのページでは「コミュニティ」ではなく「探す・作る」を選択中にする
  if (item === COMMUNITY_ITEM && FIND_PAGE.test(pagePath())) return false;
  const target = stripHtml(item.file.split('#')[0].split('/').pop());
  if (target === currentFile) return true;
  return Boolean(item.alsoActive?.test(pagePath()));
}

function navLink(item) {
  const active = isActive(item);
  const idAttr = item.id ? ` id="${item.id}"` : '';
  const aria = active ? ' aria-current="page"' : '';
  return `<a href="${href(item.file)}" class="header-link${active ? ' active' : ''}"${aria}${idAttr}>${item.label}${item.badge ? '<span class="header-badge" id="headerUnreadBadge" data-unread-badge hidden>0</span>' : ''}</a>`;
}

// ホームには確認モーダル（#logoutModal）があり、home.js が #sideLogoutButton に処理を付ける
const HAS_LOGOUT_MODAL = Boolean(document.getElementById('logoutModal'));

/** ログアウトの入口はすべてここを通す（ホームでは確認モーダルを開く） */
function requestLogout(event) {
  if (HAS_LOGOUT_MODAL) {
    // 左メニューのボタンは home.js が処理するので、それ以外のボタンからはそれを押す
    if (event?.currentTarget?.id !== 'sideLogoutButton') document.getElementById('sideLogoutButton')?.click();
    return;
  }
  logout();
}

async function logout() {
  try {
    await logoutUser();
    window.location.replace(href('login.html'));
  } catch (error) {
    alert('ログアウトに失敗しました。再度お試しください。');
  }
}

async function initHeader() {
  renderSidebar();
  renderMobileTabbar();
  const header = document.querySelector('.site-header');
  if (header) {
    header.setAttribute('data-common-header', '');
    header.innerHTML = `
    <div class="header-inner">
      <a href="${href('home.html')}" class="site-logo" aria-label="おきとーーーーーーく ホーム">${logoMarkup()}</a>
      <nav class="header-nav" aria-label="メインナビゲーション">
        ${NAV_ITEMS.map(navLink).join('')}
        <button type="button" class="header-link header-logout" data-header-logout>ログアウト</button>
      </nav>
    </div>`;
  }
  // ページ内の [data-logout]（スマホメニュー等）も同じ処理にする。左メニューはホームのみ home.js 側
  document.querySelectorAll('[data-sidebar-logout], [data-header-logout], [data-logout]').forEach((button) => {
    if (HAS_LOGOUT_MODAL && button.id === 'sideLogoutButton') return;
    button.addEventListener('click', requestLogout);
  });

  try {
    const user = await getCurrentUser();
    if (!user) {
      window.location.replace(href('login.html'));
      return;
    }
    const profile = await ensureCurrentProfile(user);
    const account = document.getElementById('headerAccountLink');
    if (account && profile?.display_name) {
      account.title = `${profile.display_name}さんのプロフィール`;
    }
    // 上のバーの「マイアカウント」に自分のアイコンを出す（元の仕様を維持）
    if (account && !document.getElementById('headerUserAvatar')) {
      const avatar = document.createElement('span');
      avatar.id = 'headerUserAvatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.style.cssText = 'display:inline-grid;vertical-align:middle;width:26px;height:26px;border-radius:50%;margin-right:6px';
      account.prepend(avatar);
      applyProfileAvatar(avatar, profile);
    }
    initUnreadBadge(user.id);
    // 位置情報を共有中なら、どのページを開いていても現在地を送り続ける
    startBackgroundTracking(user.id);
  } catch (error) {
    console.error('ログイン状態の確認に失敗しました。');
  }

}

/*
 * 未読バッジ：ヘッダー・左メニュー・スマホタブの全部を 1 つの数字で更新する。
 * 新着（リアルタイム）・既読になった時・タブに戻った時・60 秒ごとに数え直すので、
 * 「付いたり付かなかったり」しない。
 */
async function initUnreadBadge(userId) {
  const baseTitle = document.title.replace(/^\(\d+\)\s*/, '');
  const refresh = async () => {
    try {
      const count = await getUnreadMessageCount(userId);
      document.querySelectorAll('[data-unread-badge], #headerUnreadBadge').forEach((badge) => {
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.hidden = count === 0;
        badge.setAttribute('aria-label', `未読メッセージ${count}件`);
      });
      document.title = count > 0 ? `(${count}) ${baseTitle}` : baseTitle;
    } catch (error) {
      console.warn('未読メッセージ数を取得できませんでした。');
    }
  };
  await refresh();
  subscribeToIncomingMessages(userId, refresh);
  window.addEventListener('okito:unread-changed', refresh);
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(refresh, 60000);
}

initHeader();

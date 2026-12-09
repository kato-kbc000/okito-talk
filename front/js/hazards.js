/*
 * ホームの「沖縄の災害・交通情報」カード。
 *   自然災害 … 気象警報・注意報／地震／津波（hazards-data.js が取得・整形）
 *   交通・事故 … このサイトの投稿のうち、#交通情報 #事故 #渋滞 #通行止め #交通規制 付きのもの
 *
 * 表示する文字はすべて textContent で入れます（innerHTML は使いません）。
 */
import { LEVEL_LABEL, loadHazards } from './hazards-data.js';
import { getRecentTrafficPosts, TRAFFIC_TAGS } from './api.js';

const REFRESH_MS = 3 * 60 * 1000;
const COLLAPSED_COUNT = 4;
const KIND_ICON = { warning: '⛈', quake: '🌐', tsunami: '🌊' };

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function link(href, text) {
  const a = el('a', 'hazard-link', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function clock(date) {
  return date ? date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '';
}

function ago(date) {
  if (!date) return '';
  const min = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 60000));
  if (min < 1) return 'たった今';
  if (min < 60) return `${min}分前`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h}時間前` : `${Math.floor(h / 24)}日前`;
}

function setCount(id, n, urgent = false) {
  const badge = $(id);
  if (!badge) return;
  badge.hidden = !n;
  badge.textContent = String(n || '');
  badge.classList.toggle('urgent', urgent);
}

/* ---------- 自然災害 ---------- */
function renderDisaster(result, expanded) {
  const panel = $('hazardDisaster');
  panel.replaceChildren();

  if (result.allFailed) {
    panel.append(el('p', 'hazard-empty warn', '災害情報を取得できませんでした。通信をご確認のうえ、気象庁の発表をご覧ください。'));
    panel.append(footer());
    return;
  }

  if (!result.items.length) {
    const ok = el('p', 'hazard-empty ok');
    ok.append(el('strong', null, '✓ 現在、沖縄県に発表中の警報・注意報や、直近の地震・津波の情報はありません。'));
    panel.append(ok);
  } else {
    const list = el('ul', 'hazard-list');
    const shown = expanded ? result.items : result.items.slice(0, COLLAPSED_COUNT);
    for (const item of shown) {
      const row = el('li', `hazard-item level-${item.level}`);
      row.append(el('span', 'hazard-icon', KIND_ICON[item.kind] || '⚠'));
      const body = el('div', 'hazard-body');
      const top = el('div', 'hazard-line');
      top.append(el('span', 'hazard-badge', LEVEL_LABEL[item.level]), el('strong', null, item.area), el('span', 'hazard-inline', item.text));
      body.append(top);
      row.append(body, el('time', 'hazard-time', clock(item.time)));
      list.append(row);
    }
    panel.append(list);
    if (result.items.length > COLLAPSED_COUNT) {
      const more = el('button', 'hazard-more', expanded ? '閉じる' : `ほか ${result.items.length - COLLAPSED_COUNT} 件を表示`);
      more.type = 'button';
      more.addEventListener('click', () => renderDisaster(result, !expanded));
      panel.append(more);
    }
  }
  if (result.errors.length) {
    panel.append(el('p', 'hazard-note warn', `${result.errors.join('・')}を取得できませんでした（表示は一部です）。`));
  }
  panel.append(footer());
}

function footer() {
  const foot = el('p', 'hazard-foot');
  foot.append('出典: 気象庁・P2P地震情報　', link('https://www.jma.go.jp/bosai/', '気象庁で詳しく見る ↗'));
  return foot;
}

/* ---------- 交通・事故 ---------- */
function useTrafficTemplate() {
  const input = $('postContent');
  if (!input) return;
  if (!input.value.includes('#交通情報')) input.value = `#交通情報 ${input.value}`.slice(0, 200);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.scrollIntoView({ behavior: 'smooth', block: 'center' });
  input.focus();
}

function renderTraffic(posts, failed) {
  const panel = $('hazardTraffic');
  panel.replaceChildren();

  if (failed) {
    panel.append(el('p', 'hazard-empty warn', '交通情報の投稿を読み込めませんでした。'));
  } else if (!posts.length) {
    panel.append(el('p', 'hazard-empty', '直近12時間の交通情報の投稿はまだありません。'));
  } else {
    const list = el('ul', 'hazard-list');
    for (const post of posts) {
      const row = el('li', 'hazard-item level-info');
      row.append(el('span', 'hazard-icon', '🚧'));
      const body = el('div', 'hazard-body');
      const top = el('div', 'hazard-line');
      top.append(el('strong', null, post.profiles?.display_name || 'ユーザー'));
      const place = post.location_name || post.location_address;
      if (place) top.append(el('span', 'hazard-place', `📍 ${place}`));
      body.append(top, el('p', 'hazard-text clamp', post.content));
      row.append(body, el('time', 'hazard-time', ago(post.created_at)));
      list.append(row);
    }
    panel.append(list);
  }

  const actions = el('div', 'hazard-actions');
  const post = el('button', 'hazard-post-button', '🚧 交通情報を投稿');
  post.type = 'button';
  post.addEventListener('click', useTrafficTemplate);
  actions.append(post, link('https://www.jartic.or.jp/', '道路交通情報（JARTIC）↗'), link('https://www.police.pref.okinawa.jp/', '沖縄県警 ↗'));
  panel.append(actions);

  const note = el('p', 'hazard-note', `利用者の投稿（${TRAFFIC_TAGS.join(' ')}）です。公的な確認はされていないため、運転前は公式の道路交通情報もご確認ください。`);
  panel.append(note);
}

/* ---------- 全体 ---------- */
let timer = null;
let loading = false;

async function refresh() {
  if (loading) return;
  loading = true;
  $('hazardRefresh')?.classList.add('spinning');
  try {
    const [hazards, traffic] = await Promise.all([
      loadHazards(),
      getRecentTrafficPosts().then((posts) => ({ posts, failed: false }), () => ({ posts: [], failed: true })),
    ]);
    renderDisaster(hazards, false);
    renderTraffic(traffic.posts, traffic.failed);
    const urgent = hazards.items.filter((i) => i.level === 'special' || i.level === 'warning').length;
    setCount('hazardDisasterCount', hazards.items.length, urgent > 0);
    setCount('hazardTrafficCount', traffic.posts.length);
    $('hazardUpdated').textContent = `${clock(new Date())} 更新`;
    $('hazardCard').classList.toggle('has-urgent', urgent > 0);
  } finally {
    loading = false;
    $('hazardRefresh')?.classList.remove('spinning');
  }
}

function selectTab(name) {
  document.querySelectorAll('[data-hazard-tab]').forEach((tab) => {
    const active = tab.dataset.hazardTab === name;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  $('hazardDisaster').hidden = name !== 'disaster';
  $('hazardTraffic').hidden = name !== 'traffic';
}

function schedule() {
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
}

function init() {
  if (!$('hazardCard')) return;
  document.querySelectorAll('[data-hazard-tab]').forEach((tab) => {
    tab.addEventListener('click', () => selectTab(tab.dataset.hazardTab));
  });
  $('hazardRefresh')?.addEventListener('click', refresh);
  $('hazardDisaster').append(el('p', 'hazard-empty', '読み込み中…'));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  refresh();
  schedule();
}

init();

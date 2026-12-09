import { safeImageUrl } from '../../security.js';
import { supabase } from '../../supabase.js';
import {
  getCommunity, getMyMemberships, getCommunityMembers, getCommunityPosts, createPost, uploadPostImage,
  addComment, deleteComment, deletePost, setPostLiked, setPostSaved, joinCommunity, leaveCommunity,
  upsertCommunityLocation, stopCommunityLocation, getCommunityLocations, getPostImages, MAX_POST_IMAGES
} from '../../api.js?v=20261209-api';
import { loadGoogleMaps, isOkinawaCoordinate, searchPlaces, okinawaMapOptions } from '../../maps.js';
import {
  URLS, ROLE_LABEL, VISIBILITY_LABEL, requireUser, renderTabs, make, button, avatar, displayName,
  formatRelativeTime, applyCover, iconNode, toast
} from '../../community-common.js';

/* コミュニティ画面：バナー + 投稿（ホームと同じ形）+ 専用マップ */

const $ = (id) => document.getElementById(id);
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const state = {
  user: null, profile: null, community: null, membership: null, members: [], posts: [], locations: [],
  images: [], place: null,
  map: null, mapReady: false, markers: [], infoWindow: null, previewMarker: null, fitted: false,
  share: { watchId: null, active: false, current: null, lastSent: null, sending: false, label: '' }
};

const isMember = () => state.membership?.status === 'approved';
const isManager = () => isMember() && ['owner', 'admin'].includes(state.membership.role);
const hasCoords = (row) => row.latitude !== null && row.longitude !== null && row.latitude !== undefined
  && Number.isFinite(Number(row.latitude)) && Number.isFinite(Number(row.longitude));

/* ---------- バナー ---------- */

function renderBanner() {
  const c = state.community;
  document.title = `${c.name} | おきとーーーーーーく`;
  applyCover($('bannerCover'), c);
  $('bannerIcon').replaceWith(Object.assign(iconNode(c), { id: 'bannerIcon' }));
  $('bannerChips').replaceChildren(
    make('span', 'cm-chip', c.categoryName),
    make('span', 'cm-chip cm-chip-soft', VISIBILITY_LABEL[c.visibility] || '公開'),
    ...(state.membership?.status === 'approved' ? [make('span', 'cm-chip', ROLE_LABEL[state.membership.role])] : [])
  );
  $('bannerName').textContent = c.name;
  $('bannerDesc').textContent = c.description || '';
  const stats = $('bannerStats');
  stats.replaceChildren();
  [[state.members.length, 'メンバー'], [state.posts.length, '投稿']].forEach(([n, label]) => {
    const span = make('span');
    span.append(make('b', '', String(n)), ` ${label}`);
    stats.append(span);
  });
  renderActions();
}

function renderActions() {
  const box = $('bannerActions');
  const m = state.membership;
  const items = [];
  if (isManager()) {
    const settings = make('a', 'cm-btn-primary', '⚙ 設定');
    settings.href = URLS.settings(state.community.id);
    items.push(settings);
  }
  if (m?.status === 'approved') {
    if (m.role !== 'owner') items.push(button('退出', 'cm-btn', leave));
  } else if (m?.status === 'pending') {
    const waiting = button('承認待ち', 'cm-btn');
    waiting.disabled = true;
    items.push(waiting, button('申請を取消', 'cm-btn cm-btn-ghost', leave));
  } else if (m?.status === 'rejected') {
    const no = button('参加できません', 'cm-btn');
    no.disabled = true;
    items.push(no);
  } else {
    items.push(button(state.community.visibility === 'public' ? '参加する' : '参加を申請', 'cm-btn-primary', join));
  }
  box.replaceChildren(...items);
}

async function join() {
  try {
    const status = await joinCommunity(state.community, state.user.id);
    state.membership = { role: 'member', status };
    toast(status === 'approved' ? 'コミュニティに参加しました。' : '参加を申請しました。承認をお待ちください。');
    await reloadAll();
  } catch (error) { toast(`操作できませんでした：${error.message}`, 'error'); }
}

async function leave() {
  const pending = state.membership?.status === 'pending';
  if (!window.confirm(pending ? '参加申請を取り消しますか？' : 'このコミュニティから退出しますか？')) return;
  try {
    await stopSharing({ quiet: true });
    await leaveCommunity(state.community.id, state.user.id);
    toast(pending ? '申請を取り消しました。' : '退出しました。');
    setTimeout(() => { window.location.href = URLS.my(); }, 600);
  } catch (error) { toast(`操作できませんでした：${error.message}`, 'error'); }
}

/* ---------- 右カラム：メンバー・ルール ---------- */

function renderSide() {
  $('memberCount').textContent = `${state.members.length}人`;
  const rows = state.members.slice(0, 8).map((member) => {
    const p = member.profile;
    const a = make('a', 'cm-member');
    a.href = URLS.profile(p.id, p.username);
    const text = make('span');
    text.append(make('strong', '', displayName(p)), make('small', '', p.username ? `@${p.username}` : ''));
    a.append(avatar(p, 'cm-avatar sm'), text);
    if (member.role !== 'member') a.append(make('span', 'cm-chip', ROLE_LABEL[member.role]));
    return a;
  });
  if (state.members.length > 8) rows.push(make('p', 'cm-hint', `ほか${state.members.length - 8}人`));
  $('memberList').replaceChildren(...rows);

  const rules = state.community.rules || [];
  $('rulesCard').hidden = rules.length === 0;
  $('ruleList').replaceChildren(...rules.map((rule) => make('li', '', rule)));
}

/* ---------- 投稿フォーム ---------- */

function updatePostCount() {
  const length = $('postText').value.length;
  $('postCount').textContent = `${length} / 200`;
  $('postSubmit').disabled = !length && !state.images.length && !state.place;
}

function renderThumbs() {
  const box = $('thumbs');
  box.hidden = state.images.length === 0;
  box.replaceChildren(...state.images.map((image, index) => {
    const item = make('div', 'cm-thumb');
    const img = make('img');
    img.src = safeImageUrl(image.url);
    img.alt = `画像${index + 1}`;
    const remove = make('button', '', '✕');
    remove.type = 'button';
    remove.setAttribute('aria-label', `画像${index + 1}を削除`);
    remove.addEventListener('click', () => { URL.revokeObjectURL(image.url); state.images.splice(index, 1); renderThumbs(); });
    item.append(img, remove);
    return item;
  }));
  updatePostCount();
}

function addImages(files) {
  const room = MAX_POST_IMAGES - state.images.length;
  if (files.length > room) toast(`画像は最大${MAX_POST_IMAGES}枚までです。`, 'error');
  files.slice(0, Math.max(room, 0)).forEach((file) => {
    if (!IMAGE_TYPES.includes(file.type) || file.size > 5 * 1024 * 1024) { toast(`「${file.name}」は追加できません（JPEG/PNG/WebP/GIF・5MBまで）。`, 'error'); return; }
    state.images.push({ file, url: URL.createObjectURL(file) });
  });
  renderThumbs();
}

function setPlace(place) {
  state.place = place;
  $('placeChip').hidden = !place;
  $('placeText').textContent = place ? `📍 ${place.name}` : '';
  if (place) setPreviewMarker(place.latitude, place.longitude); else clearPreviewMarker();
  updatePostCount();
}

function showCandidates(list) {
  const box = $('placeCandidates');
  box.hidden = list.length === 0;
  box.replaceChildren(...list.map((item) => {
    const name = item.name || item.address.split(/[ 、,]/)[0];
    const b = make('button', 'cm-candidate');
    b.type = 'button';
    b.append(make('strong', '', name), make('span', '', item.address));
    b.addEventListener('click', () => {
      setPlace({ name, latitude: item.latitude, longitude: item.longitude });
      $('placePanel').hidden = true;
      showCandidates([]);
      focusMap(item.latitude, item.longitude, 16);
    });
    return b;
  }));
}

async function searchPlace() {
  const query = $('placeInput').value.trim();
  if (!query) { toast('場所を入力してください。', 'error'); return; }
  $('placeSearch').disabled = true;
  try {
    const found = await searchPlaces(query);
    if (!found.length) toast('沖縄県内の場所が見つかりませんでした。マップをクリックして選ぶこともできます。', 'error');
    showCandidates(found);
  } catch (error) { toast(`検索できませんでした：${error.message}`, 'error'); }
  finally { $('placeSearch').disabled = false; }
}

async function submitPost() {
  if (!isMember()) { toast("参加メンバーのみ投稿できます。", "error"); return; }
  const content = $('postText').value.trim();
  if (!content && !state.images.length && !state.place) return;
  $('postSubmit').disabled = true;
  try {
    const imageUrls = await Promise.all(state.images.map((image) => uploadPostImage(state.user.id, image.file)));
    const created = await createPost({
      userId: state.user.id, content: content || state.place?.name || '', imageUrls,
      locationName: state.place?.name ?? null, latitude: state.place?.latitude ?? null, longitude: state.place?.longitude ?? null,
      communityId: state.community.id, visibility: 'public'
    });
    $('postText').value = '';
    state.images.forEach((i) => URL.revokeObjectURL(i.url));
    state.images = [];
    renderThumbs();
    setPlace(null);
    // 保存できた投稿を、読み込み直しを待たずにすぐ一覧の先頭へ出す
    if (created?.id != null) {
      const mine = {
        ...created,
        profiles: {
          username: state.profile?.username, display_name: state.profile?.display_name, avatar_url: state.profile?.avatar_url
        },
        likeCount: 0, liked: false, saved: false, comments: []
      };
      state.posts = [mine, ...state.posts.filter((p) => String(p.id) !== String(mine.id))];
      renderPosts();
      renderMarkers();
    }
    toast('投稿しました。');
    // そのあと最新の一覧に置き換える（失敗しても「投稿できませんでした」にはしない）
    refreshPosts({ force: true });
  } catch (error) {
    console.error(error);
    toast(`投稿できませんでした：${error.message}`, 'error');
  } finally { updatePostCount(); }
}

/* ---------- 投稿一覧 ---------- */

function postNode(post) {
  const card = make('article', 'cm-card cm-post');
  card.dataset.id = post.id;
  const head = make('div', 'cm-post-head');
  const who = make('div', 'who');
  who.append(make('strong', '', displayName(post.profiles)), make('small', '', `${post.profiles?.username ? `@${post.profiles.username} ・ ` : ''}${formatRelativeTime(post.created_at)}`));
  head.append(avatar(post.profiles), who);
  if (post.user_id === state.user.id || isManager()) {
    const del = make('button', 'cm-comment-del', '🗑');
    del.type = 'button';
    del.dataset.action = 'delete-post';
    del.setAttribute('aria-label', '投稿を削除');
    head.append(del);
  }
  card.append(head);
  if (post.content) card.append(make('p', 'cm-post-body', post.content));

  const images = getPostImages(post);
  if (images.length) {
    const grid = make('div', `cm-post-images n${Math.min(images.length, 4)}`);
    images.forEach((url) => { const img = make('img'); img.src = safeImageUrl(url); img.alt = '投稿画像'; img.loading = 'lazy'; grid.append(img); });
    card.append(grid);
  }
  if (post.location_name) {
    const place = make('button', 'cm-post-place', `📍 ${post.location_name}`);
    place.type = 'button';
    if (hasCoords(post)) place.dataset.action = 'focus-map'; else place.disabled = true;
    card.append(place);
  }

  const actions = make('div', 'cm-post-actions');
  const act = (name, label, cls = '') => { const b = make('button', `cm-act ${cls}`.trim(), label); b.type = 'button'; b.dataset.action = name; return b; };
  actions.append(
    act('like', `${post.liked ? '♥' : '♡'} ${post.likeCount}`, post.liked ? 'on' : ''),
    act('comment', `💬 ${post.comments.length}`),
    act('save', post.saved ? '🔖 保存済み' : '🔖 保存', post.saved ? 'saved' : '')
  );
  card.append(actions);

  if (post.comments.length || isMember()) {
    const box = make('div', 'cm-comments');
    post.comments.forEach((comment) => {
      const row = make('div', 'cm-comment');
      const bubble = make('div', 'cm-comment-bubble');
      const meta = make('div');
      meta.append(make('b', '', displayName(comment.profiles)), make('small', '', formatRelativeTime(comment.created_at)));
      bubble.append(meta, make('p', '', comment.content));
      row.append(avatar(comment.profiles, 'cm-avatar sm'), bubble);
      if (comment.user_id === state.user.id || isManager()) {
        const del = make('button', 'cm-comment-del', '✕');
        del.type = 'button';
        del.dataset.action = 'delete-comment';
        del.dataset.commentId = comment.id;
        del.setAttribute('aria-label', 'コメントを削除');
        row.append(del);
      }
      box.append(row);
    });
    if (isMember()) {
      const form = make('form', 'cm-comment-form');
      form.dataset.postId = post.id;
      const input = make('input', 'cm-input');
      Object.assign(input, { name: 'comment', maxLength: 150, placeholder: 'コメントを入力' });
      input.setAttribute('aria-label', 'コメント');
      const send = make('button', 'cm-btn-primary cm-btn-sm', '送信');
      send.type = 'submit';
      form.append(input, send);
      box.append(form);
    }
    card.append(box);
  }
  return card;
}

function renderPosts() {
  // 書きかけのコメントとカーソル位置は、描き直しても残す
  const drafts = new Map();
  let focusedPostId = null;
  let caret = null;
  $('postList').querySelectorAll('.cm-comment-form').forEach((form) => {
    const input = form.querySelector('input[name="comment"]');
    if (!input) return;
    if (input.value && !input.disabled) drafts.set(form.dataset.postId, input.value);
    if (document.activeElement === input) { focusedPostId = form.dataset.postId; caret = input.selectionStart; }
  });

  $('postList').replaceChildren(...state.posts.map(postNode));

  $('postList').querySelectorAll('.cm-comment-form').forEach((form) => {
    const input = form.querySelector('input[name="comment"]');
    if (!input) return;
    if (drafts.has(form.dataset.postId)) input.value = drafts.get(form.dataset.postId);
    if (form.dataset.postId === focusedPostId) {
      input.focus({ preventScroll: true });
      if (caret != null) input.setSelectionRange(caret, caret);
    }
  });
  $('postEmpty').hidden = state.posts.length > 0 || !isMember();
  renderBanner();
}

async function loadPosts() {
  state.posts = isMember() ? await getCommunityPosts(state.community.id, state.user.id) : [];
  state.postsSignature = postsSignature(state.posts);
  renderPosts();
  renderMarkers();
}

/* 一覧が変わったか（投稿・いいね・保存・コメントの数）を比べるための文字列 */
function postsSignature(posts) {
  return JSON.stringify(posts.map((p) => [p.id, p.content, p.likeCount, p.liked, p.saved, p.comments?.length || 0]));
}

/* 新しい投稿を取りに行き、変わっていたときだけ描き直す（自分の投稿の直後・ほかの人の投稿・定期確認） */
let refreshing = null;
let refreshAgain = false;
async function refreshPosts({ force = false } = {}) {
  if (!state.community || !isMember()) return;
  if (refreshing) { refreshAgain = true; return refreshing; }
  refreshing = (async () => {
    try {
      const posts = await getCommunityPosts(state.community.id, state.user.id);
      const signature = postsSignature(posts);
      if (!force && signature === state.postsSignature) return;
      state.posts = posts;
      state.postsSignature = signature;
      renderPosts();
      renderMarkers();
    } catch (error) {
      console.warn('投稿一覧を更新できませんでした。', error);
    } finally {
      refreshing = null;
      if (refreshAgain) { refreshAgain = false; refreshPosts(); }
    }
  })();
  return refreshing;
}

/* ほかのメンバーの投稿もすぐ出るように：Realtime（変更の通知）＋ 念のための定期確認 */
const POSTS_POLL_MS = 15000;
function watchPosts() {
  let timer = null;
  const soon = () => { clearTimeout(timer); timer = setTimeout(() => refreshPosts(), 300); };
  supabase.channel(`community-posts-${state.community.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'posts', filter: `community_id=eq.${state.community.id}` }, soon)
    .subscribe();
  setInterval(() => { if (!document.hidden) refreshPosts(); }, POSTS_POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshPosts(); });
}

const postById = (id) => state.posts.find((p) => String(p.id) === String(id));

async function toggleLike(post) {
  const next = !post.liked;
  post.liked = next;
  post.likeCount = Math.max(0, post.likeCount + (next ? 1 : -1));
  renderPosts();
  try { await setPostLiked(state.user.id, post.id, next); }
  catch (error) { post.liked = !next; post.likeCount = Math.max(0, post.likeCount + (next ? -1 : 1)); renderPosts(); toast(`いいねできませんでした：${error.message}`, 'error'); }
}

async function toggleSave(post) {
  const next = !post.saved;
  post.saved = next;
  renderPosts();
  try { await setPostSaved(state.user.id, post.id, next); toast(next ? '保存しました。' : '保存を解除しました。'); }
  catch (error) { post.saved = !next; renderPosts(); toast(`保存できませんでした：${error.message}`, 'error'); }
}

async function removePost(post) {
  if (!window.confirm('この投稿を削除しますか？')) return;
  try {
    if (post.user_id === state.user.id) await deletePost(post.id, state.user.id);
    else { const { error } = await supabase.from('posts').delete().eq('id', post.id); if (error) throw error; }
    state.posts = state.posts.filter((p) => p.id !== post.id);
    renderPosts();
    renderMarkers();
    toast('投稿を削除しました。');
  } catch (error) { toast(`削除できませんでした：${error.message}`, 'error'); }
}

async function removeComment(post, id) {
  if (!window.confirm('このコメントを削除しますか？')) return;
  try {
    await deleteComment(id);
    post.comments = post.comments.filter((c) => c.id !== id);
    renderPosts();
  } catch (error) { toast(`削除できませんでした：${error.message}`, 'error'); }
}

function onListClick(event) {
  const target = event.target.closest('[data-action]');
  const post = postById(target?.closest('.cm-post')?.dataset.id);
  if (!post) return;
  switch (target.dataset.action) {
    case 'like': toggleLike(post); break;
    case 'save': toggleSave(post); break;
    case 'comment': target.closest('.cm-post').querySelector('input[name="comment"]')?.focus(); break;
    case 'delete-post': removePost(post); break;
    case 'delete-comment': removeComment(post, target.dataset.commentId); break;
    case 'focus-map':
      focusMap(Number(post.latitude), Number(post.longitude), 17);
      $('mapCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
      break;
  }
}

async function onCommentSubmit(event) {
  const form = event.target.closest('.cm-comment-form');
  if (!form) return;
  event.preventDefault();
  const post = postById(form.dataset.postId);
  const input = form.querySelector('input[name="comment"]');
  const text = input.value.trim();
  if (!post || !text) return;
  input.disabled = true;
  try {
    const comment = await addComment({ postId: post.id, userId: state.user.id, content: text });
    post.comments.push(comment);
    renderPosts();
  } catch (error) { input.disabled = false; toast(`コメントできませんでした：${error.message}`, 'error'); }
}

/* ---------- 専用マップ ---------- */

async function initMap() {
  updateShareUi();
  try {
    const maps = await loadGoogleMaps();
    state.map = new maps.Map($('map'), okinawaMapOptions());
    state.infoWindow = new maps.InfoWindow();
    state.map.addListener('click', onMapClick);
    state.mapReady = true;
  } catch (error) {
    console.warn('地図を読み込めませんでした。', error);
    $('map').textContent = '地図を読み込めませんでした。';
    $('map').classList.add('error');
  }
  await loadLocations();
  setInterval(() => { if (!document.hidden) loadLocations(); }, 20000);
  if (isMember() && state.locations.some((row) => row.user_id === state.user.id)) startSharing(true);
}

async function loadLocations() {
  try { state.locations = isMember() ? await getCommunityLocations(state.community.id) : []; }
  catch (error) { console.warn('共有位置を取得できませんでした。', error); state.locations = []; }
  renderMarkers();
  updateShareUi();
}

const esc = (v = '') => String(v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const circle = (color) => ({ path: window.google.maps.SymbolPath.CIRCLE, scale: 13, fillColor: color, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 3 });

function addMarker(options, html) {
  const marker = new window.google.maps.Marker({ map: state.map, ...options });
  marker.addListener('click', () => { state.infoWindow.setContent(html); state.infoWindow.open({ map: state.map, anchor: marker }); });
  state.markers.push(marker);
}

function renderMarkers() {
  if (!state.mapReady) return;
  state.markers.forEach((m) => m.setMap(null));
  state.markers = [];
  const bounds = new window.google.maps.LatLngBounds();
  let count = 0;
  state.posts.filter(hasCoords).forEach((post) => {
    const position = { lat: Number(post.latitude), lng: Number(post.longitude) };
    addMarker({ position, title: post.location_name || '投稿の場所' }, `<strong>${esc(displayName(post.profiles))}</strong><br>${esc((post.content || '').slice(0, 60))}${post.location_name ? `<br>📍 ${esc(post.location_name)}` : ''}`);
    bounds.extend(position); count += 1;
  });
  state.locations.forEach((row) => {
    const mine = row.user_id === state.user.id;
    const live = mine && state.share.current ? state.share.current : row;
    if (!isOkinawaCoordinate(live.latitude, live.longitude)) return; // 沖縄県外の位置は表示しない
    const position = { lat: Number(live.latitude), lng: Number(live.longitude) };
    const name = displayName(row.profile);
    addMarker({ position, zIndex: mine ? 1000 : 500, title: `${name}の現在地`, icon: circle(mine ? '#16a34a' : '#2f8cff'),
      label: { text: name.charAt(0), color: '#fff', fontWeight: '700', fontSize: '12px' } },
      `<strong>${esc(name)}${mine ? '（自分）' : ''}</strong><br>📍 ${esc(row.label || '現在地')}<br><small>${esc(formatRelativeTime(row.updated_at))}に更新</small>`);
    bounds.extend(position); count += 1;
  });
  if (state.share.current && !state.locations.some((r) => r.user_id === state.user.id)) {
    const position = { lat: state.share.current.latitude, lng: state.share.current.longitude };
    addMarker({ position, zIndex: 1000, title: '自分の現在地', icon: circle('#16a34a'), label: { text: displayName(state.profile).charAt(0), color: '#fff', fontWeight: '700', fontSize: '12px' } }, '<strong>自分</strong>');
    bounds.extend(position); count += 1;
  }
  state.bounds = bounds; state.boundsCount = count;
  if (count && !state.fitted) fitMap();
}

function fitMap() {
  if (!state.mapReady || !state.boundsCount) return;
  state.fitted = true;
  state.map.fitBounds(state.bounds, 40);
  window.google.maps.event.addListenerOnce(state.map, 'idle', () => { if (state.map.getZoom() > 16) state.map.setZoom(16); });
}

function focusMap(latitude, longitude, zoom = 16) {
  if (!state.mapReady) return;
  state.map.setCenter({ lat: latitude, lng: longitude });
  state.map.setZoom(zoom);
}

function setPreviewMarker(latitude, longitude) {
  if (!state.mapReady) return;
  const position = { lat: latitude, lng: longitude };
  if (!state.previewMarker) {
    state.previewMarker = new window.google.maps.Marker({ map: state.map, position, draggable: true, title: '投稿に付ける場所（ドラッグで移動）', animation: window.google.maps.Animation.DROP });
    state.previewMarker.addListener('dragend', (event) => onMapClick(event, true));
  } else state.previewMarker.setPosition(position);
}

function clearPreviewMarker() { state.previewMarker?.setMap(null); state.previewMarker = null; }

/** 「場所」を開いているときだけ、マップのクリックで投稿の場所を決める */
function onMapClick(event, dragged = false) {
  if ($('placePanel').hidden && !dragged) return;
  const latitude = event.latLng.lat();
  const longitude = event.latLng.lng();
  if (!isOkinawaCoordinate(latitude, longitude)) { toast('沖縄県内の場所を選んでください。', 'error'); return; }
  setPlace({ name: dragged && state.place ? state.place.name : '地図で選んだ場所', latitude, longitude });
  if (!dragged) { $('placePanel').hidden = true; showCandidates([]); }
}

/* ---------- 現在地の共有（自動追跡） ---------- */

function distance(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

async function reverseLabel(latitude, longitude) {
  try {
    const maps = await loadGoogleMaps();
    const { results } = await new maps.Geocoder().geocode({ location: { lat: latitude, lng: longitude }, language: 'ja' });
    const parts = results?.[0]?.address_components || [];
    const pick = (type) => parts.find((p) => p.types.includes(type))?.long_name;
    return ([pick('locality') || pick('administrative_area_level_2'), pick('sublocality_level_1')].filter(Boolean).join(' ')).slice(0, 60) || '現在地';
  } catch { return '現在地'; }
}

function shareMessage(text, error = false) { $('shareMsg').textContent = text; $('shareMsg').classList.toggle('error', error); }

function updateShareUi() {
  const active = state.share.active;
  const others = state.locations.filter((r) => r.user_id !== state.user.id).length;
  $('shareStatus').textContent = active ? '共有中' : (others ? `共有停止中（${others}人が共有中）` : '共有停止中');
  $('shareStatus').classList.toggle('on', active);
  $('shareToggle').textContent = active ? '■ 共有を停止' : '📍 現在地を共有して追跡';
  $('shareToggle').className = active ? 'cm-btn-danger cm-btn-sm' : 'cm-btn-primary cm-btn-sm';
  $('shareToggle').disabled = !isMember();
  if (!isMember()) shareMessage('コミュニティに参加すると、現在地を共有してメンバーの位置を見られます。');
}

function startSharing(resume = false) {
  if (!isMember() || state.share.watchId !== null) return;
  if (!navigator.geolocation) { shareMessage('このブラウザでは現在地を取得できません。', true); return; }
  state.share.active = true;
  shareMessage(resume ? '前回の共有を再開しています…' : '現在地を取得しています…（許可を求められたら「許可」を選んでください）');
  updateShareUi();
  state.share.watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
}

async function onPosition(position) {
  const { latitude, longitude, accuracy } = position.coords;
  // 沖縄県外にいるときは位置を送らない（すでに送った位置も消す）
  if (!isOkinawaCoordinate(latitude, longitude)) {
    state.share.current = null;
    renderMarkers();
    if (state.share.lastSent) {
      state.share.lastSent = null;
      state.share.label = '';
      try { await stopCommunityLocation(state.community.id, state.user.id); await loadLocations(); } catch (error) { console.warn('共有位置を削除できませんでした。', error); }
    }
    shareMessage('現在地が沖縄県外のため、位置は共有していません。沖縄県内に入ると自動で共有を再開します。', true);
    return;
  }
  const now = Date.now();
  state.share.current = { latitude, longitude, accuracy };
  renderMarkers();
  const last = state.share.lastSent;
  if (last && distance(last, state.share.current) < 15 && now - last.time < 30000) return;
  if (state.share.sending) return;
  state.share.sending = true;
  try {
    if (!state.share.label) state.share.label = await reverseLabel(latitude, longitude);
    await upsertCommunityLocation({ communityId: state.community.id, userId: state.user.id, label: state.share.label, latitude, longitude });
    state.share.lastSent = { latitude, longitude, time: now };
    const time = new Date(now).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
    shareMessage(`共有中：${state.share.label}（${time}に更新・精度 約${Math.round(accuracy)}m）。ページを開いている間、自動で更新されます。`);
    if (!state.locations.some((r) => r.user_id === state.user.id)) await loadLocations();
  } catch (error) {
    console.error(error);
    shareMessage(`位置を送信できませんでした：${error.message}`, true);
  } finally { state.share.sending = false; }
}

function onPositionError(error) {
  if (error.code === 1) {
    stopSharing({ quiet: true });
    shareMessage('位置情報の利用が許可されていません。ブラウザの設定で「位置情報」を許可してください。', true);
  } else shareMessage('現在地を取得できません。電波やGPSの状態を確認してください（取得でき次第、自動で再開します）。', true);
}

async function stopSharing({ quiet = false } = {}) {
  if (state.share.watchId !== null) navigator.geolocation.clearWatch(state.share.watchId);
  Object.assign(state.share, { watchId: null, active: false, current: null, lastSent: null, label: '' });
  try { await stopCommunityLocation(state.community.id, state.user.id); } catch (error) { console.warn('共有位置を削除できませんでした。', error); }
  if (!quiet) shareMessage('共有を停止しました。あなたの現在地は、他のメンバーに表示されなくなりました。');
  await loadLocations();
}

/* ---------- 初期化 ---------- */

async function reloadAll() {
  state.members = (await getCommunityMembers(state.community.id)).filter((m) => m.profile);
  const refreshed = await getCommunity(state.community.id);
  if (refreshed) state.community = refreshed;
  await loadPosts();
  renderSide();
  updateFormVisibility();
  await loadLocations();
}

function updateFormVisibility() {
  $('postForm').hidden = !isMember();
  const hint = $('postHint');
  hint.hidden = isMember();
  if (!isMember()) {
    const c = state.community;
    hint.replaceChildren(make('strong', '', c.visibility === 'public' ? '参加すると投稿やコメントができます' : '投稿は、承認されたメンバーだけが見られます'),
      make('span', '', c.visibility === 'public' ? '上の「参加する」から参加しましょう。' : '上の「参加を申請」から申請してください。'));
  }
}

async function init() {
  renderTabs('my');
  const auth = await requireUser();
  if (!auth) return;
  state.user = auth.user;
  state.profile = auth.profile;
  $('meAvatar').replaceWith(Object.assign(avatar(auth.profile), { id: 'meAvatar' }));

  const id = new URLSearchParams(location.search).get('id');
  const community = id ? await getCommunity(id) : null;
  if (!community) {
    $('bannerName').textContent = 'コミュニティが見つかりません';
    $('bannerDesc').textContent = '存在しないか、閲覧できないコミュニティです。マイに戻って選び直してください。';
    $('postHint').hidden = true;
    return;
  }
  state.community = community;
  state.membership = (await getMyMemberships(auth.user.id))[community.id] || null;
  state.members = (await getCommunityMembers(community.id)).filter((m) => m.profile);
  state.posts = await getCommunityPosts(community.id, auth.user.id);
  state.postsSignature = postsSignature(state.posts);

  renderBanner();
  renderSide();
  renderPosts();
  updateFormVisibility();
  updatePostCount();

  $('postText').addEventListener('input', updatePostCount);
  $('imageButton').addEventListener('click', () => $('imageInput').click());
  $('imageInput').addEventListener('change', (e) => { addImages([...e.target.files]); e.target.value = ''; });
  $('placeButton').addEventListener('click', () => { $('placePanel').hidden = !$('placePanel').hidden; if (!$('placePanel').hidden) $('placeInput').focus(); });
  $('placeSearch').addEventListener('click', searchPlace);
  $('placeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchPlace(); } });
  $('placeClear').addEventListener('click', () => setPlace(null));
  $('postSubmit').addEventListener('click', submitPost);
  $('postList').addEventListener('click', onListClick);
  $('postList').addEventListener('submit', onCommentSubmit);
  $('shareToggle').addEventListener('click', () => (state.share.active ? stopSharing() : startSharing()));
  $('fitButton').addEventListener('click', fitMap);

  initMap().catch((error) => console.warn('マップの初期化に失敗しました。', error));
  watchPosts();
}

init().catch((error) => { console.error(error); toast(`読み込めませんでした：${error.message}`, 'error'); });

import { profileQuery } from '../profile-link.js';
import { lastLocationSentAt, LAST_SENT_KEY, SENT_EVENT as LOCATION_SENT_EVENT, TRACKING_EVENT as LOCATION_TRACKING_EVENT, isGpsStoppedByUser, isGpsPermissionGranted } from '../location-tracker.js';
import { escapeHtml as esc } from "../security.js";
import {
    getCurrentUser,
    ensureCurrentProfile,
    getProfile,
    getProfileByUsername,
    updateProfile,
    isUsernameTaken,
    getUserPosts,
    updatePost,
    deletePost,
    getFollowing,
    getFollowers,
    getMutualFollows,
    getFollowState,
    followUser,
    unfollowUser,
    getLikedPosts,
    getSavedPosts,
    setPostLiked,
    setPostSaved,
    getPostEngagement,
    getUserPlaces,
    deletePlace,
    getProfileSettings,
    saveProfileSettings,
    getLocationShareTargets,
    replaceLocationShareTargets
  , getPostImages,
    uploadProfileImage,
    uploadPostImage,
    getPostCommentCounts,
    getPostComments,
    addPostComment,
    setPostPinned
} from '../api.js?v=20261209-api';

const $ = id => document.getElementById(id);
const state = {
    authUser: null,
    ownProfile: null,
    viewedProfile: null,
    isOwn: true,
    posts: [],
    likedPosts: [],
    savedPosts: [],
    places: [],
    following: [],
    followers: [],
    mutual: [],
    followState: { isFollowing: false, isFollower: false, isMutual: false },
    settings: { location_sharing: false },
    shareTargets: [],
    currentTab: 'posts',
    currentListType: 'following',
    pendingIcon: null,
    pendingHeader: null,
    editingPost: null,
    editPostImages: [],
    editNewImages: [],
    likedIds: new Set(),
    savedIds: new Set(),
    likeCounts: new Map(),
    commentCounts: new Map(),
    openCommentIds: new Set(),

    /* 必要になったデータだけ取得するための読み込み状態 */
    loaded: {
        posts: false,
        relations: false,
        likes: false,
        saved: false,
        places: false,
        settings: false,
        shareTargets: false
    },

    loading: {}
};


const first = value => [...String(value || '沖').trim()][0] || '沖';
const byId = id => document.getElementById(id);

function toast(message) {
    const el = $('toast');
    if (!el) { alert(message); return; }
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('show'), 2500);
}

function openModal(id) {
    const el = $(id);
    if (!el) return;
    el.classList.add('open');
    el.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
}

function closeModal(id) {
    const el = $(id);
    if (!el) return;
    el.classList.remove('open');
    el.setAttribute('aria-hidden', 'true');
    if (!document.querySelector('.modal.open')) document.body.classList.remove('modal-open');
}

function showFeatureError(error) {
    toast(
        error?.isPendingDatabaseFeature
            ? error.message
            : `処理に失敗しました：${"再度お試しください。"}`
    );
}

/*
 * 同じAPIを連続で呼ばないための共通処理です。
 * ボタンを連打しても、進行中の同じ通信を再利用します。
 */
function runOnce(key, task) {
    if (state.loading[key]) {
        return state.loading[key];
    }

    state.loading[key] = Promise.resolve()
        .then(task)
        .finally(() => {
            delete state.loading[key];
        });

    return state.loading[key];
}

function showTabLoading(tab, isLoading) {
    const target = $(
        tab === "posts"
            ? "myPostList"
            : tab === "likes"
                ? "likedPostList"
                : tab === "saved"
                    ? "savedPostList"
                    : "spotList"
    );

    if (!target) return;

    target.classList.toggle("is-loading", isLoading);
    target.setAttribute("aria-busy", String(isLoading));
}

function applyAvatar(element, profile) {
    if (!element || !profile) return;
    element.style.backgroundImage = profile.avatar_url ? `url("${profile.avatar_url}")` : '';
    element.style.backgroundSize = 'cover';
    element.style.backgroundPosition = 'center';
    element.textContent = profile.avatar_url ? '' : first(profile.display_name);
}

function applyTheme(profile) {
    const color = /^#[0-9a-f]{6}$/i.test(profile.theme_color || '') ? profile.theme_color : '#2589ff';
    const mix = (hex, target, ratio) => {
        const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
        const a = rgb(hex), b = rgb(target);
        return '#' + a.map((v, i) => Math.round(v * (1 - ratio) + b[i] * ratio).toString(16).padStart(2, '0')).join('');
    };
    const root = document.documentElement;
    root.style.setProperty('--profile-primary', color);
    root.style.setProperty('--profile-secondary', mix(color, '#ffffff', .25));
    root.style.setProperty('--profile-soft', mix(color, '#ffffff', .88));
    root.style.setProperty('--profile-primary-dark', mix(color, '#000000', .15));
    root.style.setProperty('--profile-primary-shadow', `${color}2e`);
}

function renderProfile() {
    const p = state.viewedProfile;
    if (!p) return;
    applyTheme(p);
    $('profileName').textContent = p.display_name || 'ユーザー';
    $('profileUserId').textContent = `@${p.username || 'user'}`;
    $('profileDescription').textContent = p.bio || '自己紹介はまだありません。';
    $('profileLocation').textContent = p.city ? `📍 ${p.city}` : '📍 地域未設定';
    applyAvatar($('profileIcon'), p);
    if (!state.pendingIcon) applyAvatar($('editIconPreview'), p);
    if ($('profileCover')) $('profileCover').style.backgroundImage = p.header_url ? `url("${p.header_url}")` : '';
    if ($('editCoverPreview') && !state.pendingHeader) $('editCoverPreview').style.backgroundImage = p.header_url ? `url("${p.header_url}")` : '';
    $('postCount').textContent = state.posts.length;
    $('followingCount').textContent = state.following.length;
    $('followerCount').textContent = state.followers.length;
    if ($('mutualCount')) $('mutualCount').textContent = state.mutual.length;

    const ownOnly = ['openProfileEditButton', 'openProfileSettingButton', 'openLocationSharingButton', 'openSpotAddButton'];
    ownOnly.forEach(id => { if ($(id)) $(id).hidden = !state.isOwn; });
    if ($('copyProfileUrlButton')) $('copyProfileUrlButton').hidden = false;
    if ($('openMutualButton')) $('openMutualButton').hidden = !state.isOwn;
    if ($('savedTabButton')) $('savedTabButton').hidden = !state.isOwn;
    if ($('otherProfileActions')) {
        $('otherProfileActions').hidden =
            state.isOwn || !state.loaded.relations;
    }
    if ($('locationShareStatus')) $('locationShareStatus').hidden = !state.isOwn;

    if (!state.isOwn) renderOtherProfileActions();
    renderLocationStatus();
}

function renderOtherProfileActions() {
    const label = $('otherProfileFollowingLabel');
    const followButton = $('otherProfileFollowButton');
    const messageButton = $('otherProfileMessageButton');
    if (!followButton) return;
    label.hidden = !state.followState.isFollowing;
    followButton.textContent = state.followState.isFollowing ? 'フォローを外す' : 'フォローする';
    followButton.classList.toggle('other-profile-unfollow-button', state.followState.isFollowing);
    followButton.onclick = async () => {
        try {
            if (state.followState.isFollowing) {
                if (!confirm(`${state.viewedProfile.display_name}さんのフォローを外しますか？`)) return;
                await unfollowUser(state.authUser.id, state.viewedProfile.id);
            } else {
                await followUser(state.authUser.id, state.viewedProfile.id);
            }
            await loadRelations({ force: true });
            renderProfile();
        } catch (error) { alert("処理に失敗しました。入力内容をご確認ください。"); }
    };
    if (messageButton) messageButton.onclick = () => {
        location.href = `messages.html?userId=${encodeURIComponent(state.viewedProfile.id)}`;
    };
}

function visibleForViewer(post) {
    if (state.isOwn || post.user_id === state.authUser.id) return true;
    if (post.visibility === 'private') return false;
    if (post.visibility === 'followers') return state.followState.isFollowing;
    return true;
}

function createPostCard(post, { editable = false, showPinned = false } = {}) {
    const profile = post.profiles || state.viewedProfile;
    const article = document.createElement('article');
    article.className = 'post-card';
    article.innerHTML = `
        <div class="post-icon"></div>
        <div class="post-content">
            ${showPinned && post.pinned_at ? '<p class="post-pinned-label">📌 固定中の投稿</p>' : ''}
            <div class="post-header">
                <div class="post-header-main">
                    <strong>${esc(profile?.display_name || 'ユーザー')}</strong>
                    <span>@${esc(profile?.username || 'user')}</span>
                    <span>・${new Date(post.created_at).toLocaleString('ja-JP')}</span>
                </div>
                ${editable ? `<div class="post-menu-wrapper"><button type="button" class="post-menu-button">⋯</button><div class="post-menu">${post.community_id ? '' : `<button type="button" data-pin>${post.pinned_at ? '固定を外す' : '投稿を固定する'}</button>`}<button type="button" data-edit>編集</button><button type="button" class="delete-post-button" data-delete>削除</button></div></div>` : ''}
            </div>
            <span class="visibility-label">${post.visibility === 'private' ? '🔒 自分のみ' : post.visibility === 'followers' ? '👥 フォロワーのみ' : '🌐 全体公開'}</span>
            <p class="post-text">${esc(post.content).replaceAll('\n', '<br>')}</p>
            ${getPostImages(post).length ? `<div class="profile-post-image-grid ${getPostImages(post).length === 2 ? 'two-images' : ''}">${getPostImages(post).slice(0, 2).map((url, index) => `<button type="button" class="profile-post-image-open" data-image-index="${index}" aria-label="画像${index + 1}を拡大"><img class="profile-post-image" src="${esc(url)}" alt="投稿画像 ${index + 1}" loading="lazy"></button>`).join('')}</div>` : ''}
            ${post.location_name ? `<p class="post-location">📍 ${esc(post.location_name)}</p>` : ''}
            <div class="post-action">
                <button type="button" class="post-action-button ${state.likedIds.has(post.id) ? 'active' : ''}" data-like aria-pressed="${state.likedIds.has(post.id)}">
                    ${state.likedIds.has(post.id) ? '♥' : '♡'} いいね <span>${state.likeCounts.get(post.id) || 0}</span>
                </button>
                <button type="button" class="post-action-button" data-comments aria-expanded="${state.openCommentIds.has(post.id)}">💬 コメント <span data-comment-count>${state.commentCounts.get(post.id) ?? 0}</span></button>
                <button type="button" class="post-action-button ${state.savedIds.has(post.id) ? 'active' : ''}" data-save aria-pressed="${state.savedIds.has(post.id)}">
                    ${state.savedIds.has(post.id) ? '🔖 保存済み' : '🔗 保存'}
                </button>
            </div>
            <section class="post-comment-section" ${state.openCommentIds.has(post.id) ? '' : 'hidden'}>
                <div class="post-comment-list" aria-live="polite">コメントを読み込んでいます…</div>
                <form class="post-comment-form">
                    <div class="post-comment-avatar profile-comment-own-avatar" aria-hidden="true"></div>
                    <input class="post-comment-input" type="text" maxlength="500" placeholder="コメントを入力…" aria-label="コメントを入力" required>
                    <button class="post-comment-send" type="submit">送信</button>
                </form>
            </section>
        </div>`;
    applyAvatar(article.querySelector('.post-icon'), profile || state.viewedProfile);
    applyAvatar(article.querySelector('.profile-comment-own-avatar'), state.ownProfile || state.viewedProfile);
    article.querySelectorAll('.profile-post-image-open').forEach(button => button.addEventListener('click', () => openProfileImageLightbox(getPostImages(post).slice(0, 2), Number(button.dataset.imageIndex))));
    if (state.openCommentIds.has(post.id)) loadInlineProfileComments(post.id, article.querySelector('.post-comment-section'));
    article.querySelector('[data-like]')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        const nextLiked = !state.likedIds.has(post.id);
        button.disabled = true;
        try {
            await setPostLiked(state.authUser.id, post.id, nextLiked);
            if (nextLiked) {
                state.likedIds.add(post.id);
                state.likeCounts.set(post.id, (state.likeCounts.get(post.id) || 0) + 1);
                toast('いいねしました。');
            } else {
                state.likedIds.delete(post.id);
                state.likeCounts.set(post.id, Math.max(0, (state.likeCounts.get(post.id) || 0) - 1));
                toast('いいねを取り消しました。');
            }
            state.loaded.likes = false;
            renderPosts();
        } catch (e) {
            alert("処理に失敗しました。入力内容をご確認ください。");
            button.disabled = false;
        }
    });
    const commentButton = article.querySelector('[data-comments]');
    const commentSection = article.querySelector('.post-comment-section');
    commentButton?.addEventListener('click', () => {
        const opening = !state.openCommentIds.has(post.id);
        if (opening) state.openCommentIds.add(post.id);
        else state.openCommentIds.delete(post.id);
        commentButton.setAttribute('aria-expanded', String(opening));
        commentSection.hidden = !opening;
        if (opening) loadInlineProfileComments(post.id, commentSection);
    });
    commentSection?.querySelector('form')?.addEventListener('submit', async event => {
        event.preventDefault();
        const input = commentSection.querySelector('.post-comment-input');
        const content = input.value.trim();
        if (!content || !state.authUser) return;
        const button = commentSection.querySelector('.post-comment-send');
        button.disabled = true;
        try {
            await addPostComment(post.id, state.authUser.id, content);
            input.value = '';
            await loadInlineProfileComments(post.id, commentSection);
        } catch (error) { alert(`コメントを送信できませんでした。再度お試しください。`); }
        finally { button.disabled = false; }
    });
    article.querySelector('[data-save]')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        const nextSaved = !state.savedIds.has(post.id);
        button.disabled = true;
        try {
            await setPostSaved(state.authUser.id, post.id, nextSaved);
            if (nextSaved) {
                state.savedIds.add(post.id);
                toast('保存しました。');
            } else {
                state.savedIds.delete(post.id);
                toast('保存を解除しました。');
            }
            state.loaded.saved = false;
            renderPosts();
        } catch (e) {
            alert("処理に失敗しました。入力内容をご確認ください。");
            button.disabled = false;
        }
    });
    if (editable) {
        const menuButton = article.querySelector('.post-menu-button');
        const menu = article.querySelector('.post-menu');
        menuButton?.addEventListener('click', () => menu.classList.toggle('open'));
        article.querySelector('[data-pin]')?.addEventListener('click', async (event) => {
            menu.classList.remove('open');
            const button = event.currentTarget;
            button.disabled = true;
            const pin = !post.pinned_at;
            try {
                await setPostPinned(state.authUser.id, post.id, pin);
                toast(pin ? '投稿を固定しました。' : '固定を外しました。');
                await loadPosts({ force: true });
                renderPosts();
            } catch (error) {
                console.error(error);
                alert(error?.isPendingDatabaseFeature ? '投稿の固定はまだ使えません。Supabaseで supabase/post_pin.sql を実行してください。' : '固定を変更できませんでした。再度お試しください。');
                button.disabled = false;
            }
        });
        article.querySelector('[data-edit]')?.addEventListener('click', () => {
            state.editingPost = post;
            state.editPostImages = [...getPostImages(post)];
            state.editNewImages = [];
            $('editPostId').value = post.id;
            $('editPostText').value = post.content || '';
            $('editPostLocation').value = post.location_name || '';
            $('editPostVisibility').value = post.visibility || 'public';
            $('postFormError').textContent = '';
            if ($('editPostImageInput')) $('editPostImageInput').value = '';
            updatePostEditPreview();
            $('postCharacterCount').textContent = $('editPostText').value.length;
            openModal('postEditModal');
        });
        article.querySelector('[data-delete]')?.addEventListener('click', async () => {
            if (!confirm('この投稿を削除しますか？')) return;
            await deletePost(post.id, state.authUser.id);
            await loadPosts({ force: true });
        });
    }
    return article;
}

function renderPosts() {
    const lists = { posts: $('myPostList'), likes: $('likedPostList'), saved: $('savedPostList') };
    Object.values(lists).forEach(list => { if (list) list.textContent = ""; });
    const source = state.currentTab === 'likes' ? state.likedPosts : state.currentTab === 'saved' ? state.savedPosts : state.posts;
    let rows = source.filter(visibleForViewer);
    const onPostsTab = !['likes', 'saved'].includes(state.currentTab);
    // 投稿タブでは、固定した投稿を一番上に出す（ほかの人が見ても同じ）
    if (onPostsTab) rows = [...rows.filter(post => post.pinned_at), ...rows.filter(post => !post.pinned_at)];
    const target = lists[state.currentTab] || lists.posts;
    rows.forEach(post => target?.appendChild(createPostCard(post, { editable: onPostsTab && state.isOwn, showPinned: onPostsTab })));
    if ($('postEmptyMessage')) $('postEmptyMessage').style.display = state.currentTab === 'posts' && !rows.length ? 'block' : 'none';
    if ($('likeEmptyMessage')) $('likeEmptyMessage').style.display = state.currentTab === 'likes' && !rows.length ? 'block' : 'none';
    if ($('savedEmptyMessage')) $('savedEmptyMessage').style.display = state.currentTab === 'saved' && !rows.length ? 'block' : 'none';
}

function mapLink(kind, id) {
    const url = new URL('../home.html', document.baseURI);
    url.searchParams.set('mapTarget', `${kind}:${id}`);
    return url.href;
}
function renderPlaces() {

    const list = $('favoriteSpotList') || $('spotList');
    if (!list) return;
    list.textContent = "";
    const places = state.places || [];
    if ($('spotEmptyMessage')) $('spotEmptyMessage').style.display = places.length ? 'none' : 'block';
    places.forEach(place => {
        const card = document.createElement('article');
        card.className = 'spot-card';
        card.innerHTML = `<div class="spot-card-header"><span class="spot-category">📍 ${esc(place.category || '登録スポット')}</span>${state.isOwn ? '<button type="button" class="spot-delete-button">削除</button>' : ''}</div><h3>${esc(place.name || '名称未設定')}</h3><p>${esc(place.address || place.city || '')}</p><p>${esc(place.description || place.memo || '')}</p>`;
        if (place.latitude != null && place.longitude != null) {
            const heading = card.querySelector('h3');
            const link = document.createElement('a');
            link.href = mapLink('place', place.id);
            link.textContent = heading.textContent;
            heading.replaceChildren(link);
        }
        card.querySelector('.spot-delete-button')?.addEventListener('click', async () => {
            if (!confirm('このスポットを削除しますか？')) return;
            try { await deletePlace(place.id, state.authUser.id); await loadPlaces({ force: true }); }
            catch (error) { showFeatureError(error); }
        });
        list.appendChild(card);
    });
}

/*
 * 位置情報共有の状態（位置情報共有ページと同じ設定を表示）
 *  - OFF                    → 位置情報は共有していません
 *  - ON・相手なし            → 共有ON・相手が選ばれていません（相互フォローが必要）
 *  - ON・相手あり・送信中    → ○人に共有中（12:15に送信）
 *  - ON・相手あり・止まっている → 理由を表示（停止中／許可待ち）
 * 押すと位置情報共有ページを開きます（自分のページだけ）
 */
const RECENT_SENT_MS = 10 * 60 * 1000;
let gpsPermission = null;

function renderLocationStatus() {
    const box = $('locationShareStatus');
    const label = $('locationShareStatusText');
    if (!box || !label) return;
    const on = Boolean(state.settings.location_sharing);
    const count = state.shareTargets.length;
    const sentAt = lastLocationSentAt();
    const recent = sentAt && Date.now() - sentAt < RECENT_SENT_MS;
    const time = sentAt ? new Date(sentAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '';

    let text = '位置情報は共有していません';
    let mode = '';
    if (on && !count) {
        text = state.loaded.relations && state.mutual.length === 0
            ? '共有ON・相互フォローの相手がいないため、まだ誰にも共有されていません'
            : '共有ON・共有する相手が選ばれていません';
        mode = 'warning';
    } else if (on) {
        text = `${count}人に位置情報を共有中`;
        mode = 'sharing';
        if (recent) text += `（${time}に送信）`;
        else if (isGpsStoppedByUser()) { text += '・現在地の送信は停止中'; mode = 'warning'; }
        else if (gpsPermission === false) { text += '・「現在地を取得・共有開始」を押してください'; mode = 'warning'; }
        else text += '・現在地を取得しています…';
    }
    box.classList.toggle('sharing', mode === 'sharing');
    box.classList.toggle('warning', mode === 'warning');
    label.textContent = text;
}

// 自分のページでは、押すと位置情報共有ページを開く
function setupLocationStatusLink() {
    const box = $('locationShareStatus');
    if (!box || !state.isOwn || box.dataset.linked) return;
    box.dataset.linked = '1';
    box.classList.add('clickable');
    box.setAttribute('role', 'link');
    box.tabIndex = 0;
    box.title = '位置情報共有の設定を開く';
    const open = () => { location.href = 'location-sharing.html'; };
    box.addEventListener('click', open);
    box.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
}

// 現在地を送った・送信が始まった／止まったら表示を更新（このページ・別のタブの両方）
window.addEventListener(LOCATION_SENT_EVENT, renderLocationStatus);
window.addEventListener(LOCATION_TRACKING_EVENT, renderLocationStatus);
window.addEventListener('storage', (event) => { if (event.key === LAST_SENT_KEY) renderLocationStatus(); });
// 「○時○分に送信」の表示が古くならないよう、1分ごとに書き直す
setInterval(() => { if (!document.hidden && state.isOwn) renderLocationStatus(); }, 60000);

async function loadPosts({ force = false } = {}) {
    if (state.loaded.posts && !force) return state.posts;

    return runOnce("posts", async () => {
        showTabLoading("posts", true);

        try {
            state.posts = await getUserPosts(state.viewedProfile.id);
            state.posts = state.posts.map(post => ({
                ...post,
                profiles: state.viewedProfile
            }));

            const engagement = await getPostEngagement(
                state.posts.map(post => post.id),
                state.authUser.id
            );
            state.likedIds = engagement.likedIds;
            state.savedIds = engagement.savedIds;
            state.likeCounts = engagement.likeCounts;
            try { state.commentCounts = await getPostCommentCounts(state.posts.map(post => post.id)); }
            catch (error) { console.warn('コメント件数の取得に失敗:', error); state.commentCounts = new Map(); }
            state.loaded.posts = true;

            renderPosts();
            renderProfile();
            return state.posts;
        } finally {
            showTabLoading("posts", false);
        }
    });
}

async function loadRelations({ force = false } = {}) {
    if (state.loaded.relations && !force) {
        return {
            following: state.following,
            followers: state.followers,
            mutual: state.mutual
        };
    }

    return runOnce("relations", async () => {
        const [followingResult, followersResult] = await Promise.allSettled([
            getFollowing(state.viewedProfile.id),
            getFollowers(state.viewedProfile.id)
        ]);

        state.following =
            followingResult.status === "fulfilled"
                ? followingResult.value
                : [];

        state.followers =
            followersResult.status === "fulfilled"
                ? followersResult.value
                : [];

        state.mutual =
            state.isOwn
                ? await getMutualFollows(state.viewedProfile.id).catch(() => [])
                : [];

        if (!state.isOwn) {
            state.followState =
                await getFollowState(
                    state.authUser.id,
                    state.viewedProfile.id
                ).catch(() => ({
                    isFollowing: false,
                    isFollower: false,
                    isMutual: false,
                    databasePending: true
                }));
        }

        state.loaded.relations = true;
        renderProfile();

        return {
            following: state.following,
            followers: state.followers,
            mutual: state.mutual
        };
    });
}

async function loadLikes({ force = false } = {}) {
    if (state.loaded.likes && !force) return state.likedPosts;

    return runOnce("likes", async () => {
        showTabLoading("likes", true);
        try {
            state.likedPosts =
                await getLikedPosts(state.viewedProfile.id)
                    .catch(() => []);
            try {
                const tabPosts = state.likedPosts;
                const counts = await getPostCommentCounts(tabPosts.map(post => post.id));
                counts.forEach((count, id) => state.commentCounts.set(id, count));
            } catch (error) { console.warn('コメント件数の取得に失敗:', error); }
            state.loaded.likes = true;
            if (state.currentTab === "likes") renderPosts();
            return state.likedPosts;
        } finally {
            showTabLoading("likes", false);
        }
    });
}

async function loadSaved({ force = false } = {}) {
    if (!state.isOwn) return [];
    if (state.loaded.saved && !force) return state.savedPosts;

    return runOnce("saved", async () => {
        showTabLoading("saved", true);
        try {
            state.savedPosts =
                await getSavedPosts(state.authUser.id)
                    .catch(() => []);
            try {
                const tabPosts = state.savedPosts;
                const counts = await getPostCommentCounts(tabPosts.map(post => post.id));
                counts.forEach((count, id) => state.commentCounts.set(id, count));
            } catch (error) { console.warn('コメント件数の取得に失敗:', error); }
            state.loaded.saved = true;
            if (state.currentTab === "saved") renderPosts();
            return state.savedPosts;
        } finally {
            showTabLoading("saved", false);
        }
    });
}

async function loadPlaces({ force = false } = {}) {
    if (state.loaded.places && !force) return state.places;

    return runOnce("places", async () => {
        showTabLoading("spots", true);
        try {
            state.places =
                await getUserPlaces(state.viewedProfile.id)
                    .catch(() => []);
            state.loaded.places = true;
            if (state.currentTab === "spots") renderPlaces();
            return state.places;
        } finally {
            showTabLoading("spots", false);
        }
    });
}

async function loadSettings({ force = false } = {}) {
    if (!state.isOwn) return state.settings;
    if (state.loaded.settings && !force) return state.settings;

    return runOnce("settings", async () => {
        state.settings =
            await getProfileSettings(state.authUser.id, { force })
                .catch(() => ({
                    location_sharing: false,
                    databasePending: true
                }));
        state.loaded.settings = true;
        renderLocationStatus();
        return state.settings;
    });
}

async function loadShareTargets({ force = false } = {}) {
    if (!state.isOwn) return [];
    if (state.loaded.shareTargets && !force) return state.shareTargets;

    return runOnce("shareTargets", async () => {
        state.shareTargets =
            await getLocationShareTargets(state.authUser.id, { force })
                .catch(() => []);
        state.loaded.shareTargets = true;
        renderLocationStatus();
        return state.shareTargets;
    });
}

async function openUserList(type) {
    state.currentListType = type;

    if (!state.loaded.relations) {
        if ($('userList')) {
            $('userList').innerHTML = '<p class="user-list-loading">読み込み中…</p>';
        }
        openModal('userListModal');
        await loadRelations();
    }
    const rows = type === 'followers' ? state.followers : type === 'mutual' ? state.mutual : state.following;
    $('userListTitle').textContent = type === 'followers' ? 'フォロワー' : type === 'mutual' ? '相互フォロー' : 'フォロー中';
    $('userList').textContent = "";
    rows.forEach(profile => {
        const item = document.createElement('div');
        item.className = 'user-list-item';
        const isSelf = profile.id === state.authUser.id;
        item.innerHTML = `<a class="user-list-icon" aria-label="プロフィールを開く"></a><div class="user-list-information"><button type="button" class="user-name-link"><strong>${esc(profile.display_name)}</strong></button><span>@${esc(profile.username)}</span></div><div class="user-list-actions"></div>`;
        applyAvatar(item.querySelector('.user-list-icon'), profile);
        item.querySelector('.user-list-icon').href = `profile.html?${profileQuery(profile)}`;
        item.querySelector('.user-name-link').onclick = () => location.href = `profile.html?${profileQuery(profile)}`;
        const actions = item.querySelector('.user-list-actions');
        if (!isSelf) {
            const message = document.createElement('button');
            message.type = 'button'; message.className = 'user-message-button'; message.textContent = '✉ メッセージ';
            message.onclick = () => location.href = `messages.html?userId=${encodeURIComponent(profile.id)}`;
            actions.appendChild(message);
            if (state.isOwn && type !== 'followers') {
                const unfollow = document.createElement('button');
                unfollow.type = 'button'; unfollow.className = 'unfollow-button'; unfollow.textContent = 'フォローを外す';
                unfollow.onclick = async () => {
                    if (!confirm(`${profile.display_name}さんのフォローを外しますか？`)) return;

                    try {
                        await unfollowUser(state.authUser.id, profile.id);
                        await loadRelations({ force: true });
                        renderProfile();
                        openUserList(type);
                    } catch (error) {
                        showFeatureError(error);
                    }
                };
                actions.prepend(unfollow);
            }
        }
        $('userList').appendChild(item);
    });
    openModal('userListModal');
}

async function changeTab(tab) {
    if (!state.isOwn && tab === 'saved') return;
    state.currentTab = tab;
    document.querySelectorAll('.profile-tab').forEach(button => {
        const active = button.dataset.tab === tab;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.profile-tab-content').forEach(content => content.classList.remove('active'));
    $(`${tab}TabContent`)?.classList.add('active');
    $('postTools').style.display = ['posts', 'likes', 'saved'].includes(tab) ? '' : 'none';
    if (tab === 'likes' && !state.loaded.likes) {
        await loadLikes();
        return;
    }

    if (tab === 'saved' && !state.loaded.saved) {
        await loadSaved();
        return;
    }

    if (tab === 'spots' && !state.loaded.places) {
        await loadPlaces();
        return;
    }

    if (tab === 'spots') renderPlaces();
    else renderPosts();
}

function readFile(input, callback) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { alert('JPEG・PNG・WebP画像を選択してください。'); return; }
    if (file.size > 2 * 1024 * 1024) { alert('画像は2MB以下にしてください。'); return; }
    callback({ file, preview: URL.createObjectURL(file) });
}

/** 選択済みの画像をStorageへアップロードしてURLを返す。未変更なら現在の値、削除なら null */
async function resolveProfileImage(pending, current) {
    if (pending === null) return current;
    if (pending === '') return null;
    return uploadProfileImage(state.authUser.id, pending.file);
}

async function init() {
    try {
        state.authUser = await getCurrentUser();

        if (!state.authUser) {
            location.replace('../login.html');
            return;
        }

        // URLの入力値を検証してからプロフィール取得処理に進む。
        const params = new URLSearchParams(location.search);
        const ids = params.getAll('userId');
        const names = params.getAll('username');
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const usernamePattern = /^[A-Za-z0-9_]{1,30}$/;
        if (ids.length + names.length > 1 ||
            (ids.length === 1 && !uuidPattern.test(ids[0])) ||
            (names.length === 1 && !usernamePattern.test(names[0]))) {
            alert('プロフィールのURLが正しくありません。');
            location.replace(new URL('../home.html', document.baseURI).href);
            return;
        }

        state.ownProfile = await ensureCurrentProfile(state.authUser);
        const requestedId = ids[0]?.toLowerCase();
        const requestedName = names[0];
        if ((!requestedId && !requestedName) ||
            requestedId === state.authUser.id ||
            requestedName === state.ownProfile.username) {
            state.viewedProfile = state.ownProfile;
        } else {
            try {
                state.viewedProfile = requestedId
                    ? await getProfile(requestedId)
                    : await getProfileByUsername(requestedName);
                if (!state.viewedProfile?.id) throw new Error('Profile unavailable');
            } catch {
                alert('プロフィールを表示できませんでした。');
                location.replace(new URL('../home.html', document.baseURI).href);
                return;
            }
        }
        state.isOwn = state.viewedProfile.id === state.authUser.id;
        // アドレス欄にIDを残さない（ユーザー名のURLに書き換える。ページは読み込み直さない）
        {
            const clean = new URL(location.href);
            clean.searchParams.delete('userId');
            clean.searchParams.delete('username');
            if (profileQuery(state.viewedProfile).startsWith('username=')) clean.searchParams.set('username', state.viewedProfile.username);
            history.replaceState(history.state, '', clean.pathname + clean.search + clean.hash);
        }

        /*
         * 基本プロフィールを先に描画し、ここでページを表示します。
         * いいね・保存・スポット・設定は、必要になった時だけ取得します。
         */
        renderProfile();
        document.documentElement.classList.remove('okitalk-page-loading');

        // 自分のページなら、位置情報共有の状態を最新で読み込む（位置情報共有ページの設定と同じもの）
        if (state.isOwn) {
            setupLocationStatusLink();
            Promise.allSettled([
                loadSettings({ force: true }),
                loadShareTargets({ force: true }),
                isGpsPermissionGranted().then((granted) => { gpsPermission = granted; })
            ]).then(renderLocationStatus);
        }

        /* 投稿と件数はバックグラウンドで並行取得します。 */
        Promise.allSettled([
            loadPosts({ force: true }),
            loadRelations()
        ]).then(() => {
            renderProfile();
        });
    } catch (error) {
        console.error(error);
        document.documentElement.classList.remove('okitalk-page-loading');
        const name = $('profileName');
        if (name) name.textContent = 'プロフィールを読み込めませんでした';
        const userId = $('profileUserId');
        if (userId) userId.textContent = "読み込みに失敗しました";
        alert(`プロフィールを読み込めませんでした。再度お試しください。`);
    }
}

// タブ・件数ボタン
document.querySelectorAll('.profile-tab').forEach(button => button.addEventListener('click', () => changeTab(button.dataset.tab)));
$('postCountButton')?.addEventListener('click', () => { changeTab('posts'); $('profilePostsSection')?.scrollIntoView({ behavior: 'smooth' }); });
$('openFollowingButton')?.addEventListener('click', () => openUserList('following'));
$('openFollowerButton')?.addEventListener('click', () => openUserList('followers'));
$('openMutualButton')?.addEventListener('click', () => state.isOwn && openUserList('mutual'));
$('openSpotAddButton')?.addEventListener('click', () => {
    location.href = '../home.html#mapSection';
});

// モーダル
document.querySelectorAll('[data-close-modal]').forEach(button => button.addEventListener('click', () => {
    const map = { profile: 'profileEditModal', setting: 'profileSettingModal', post: 'postEditModal', 'post-edit': 'postEditModal', spot: 'spotAddModal', delete: 'deleteConfirmModal', 'user-list': 'userListModal' };
    closeModal(map[button.dataset.closeModal] || button.dataset.closeModal);
}));
$('openProfileEditButton')?.addEventListener('click', () => {
    const p = state.ownProfile;
    $('editName').value = p.display_name || '';
    $('editUserId').value = p.username || '';
    $('editDescription').value = p.bio || '';
    $('editLocation').value = p.city || '';
    state.pendingIcon = state.pendingHeader = null;
    applyAvatar($('editIconPreview'), p);
    $('editCoverPreview').style.backgroundImage = p.header_url ? `url("${p.header_url}")` : '';
    openModal('profileEditModal');
});
$('openProfileSettingButton')?.addEventListener('click', async () => {
    openModal('profileSettingModal');

    await Promise.allSettled([
        loadRelations(),
        loadSettings(),
        loadShareTargets()
    ]);

    if ($('themeColorInput')) {
        $('themeColorInput').value =
            state.ownProfile.theme_color || '#2589ff';
        if ($('themeColorValue')) $('themeColorValue').textContent = $('themeColorInput').value.toUpperCase();
        if ($('themeColorPreview')) $('themeColorPreview').style.backgroundColor = $('themeColorInput').value;
    }

});

$('themeColorInput')?.addEventListener('input', event => {
    const color = event.target.value;
    applyTheme({ theme_color: color });
    if ($('themeColorValue')) $('themeColorValue').textContent = color.toUpperCase();
    if ($('themeColorPreview')) $('themeColorPreview').style.backgroundColor = color;
});
// 保存しないで設定を閉じた場合は元のテーマに戻す。
document.querySelectorAll('[data-close-modal="setting"]').forEach(button => button.addEventListener('click', () => {
    if (state.viewedProfile) applyTheme(state.viewedProfile);
}));

$('openLocationSharingButton')?.addEventListener('click', () => {
    if (state.isOwn) location.href = 'location-sharing.html';
});

$('iconImageInput')?.addEventListener('change', e => readFile(e.target, value => { state.pendingIcon = value; $('editIconPreview').style.backgroundImage = `url("${value.preview}")`; $('editIconPreview').textContent = ''; }));
$('coverImageInput')?.addEventListener('change', e => readFile(e.target, value => { state.pendingHeader = value; $('editCoverPreview').style.backgroundImage = `url("${value.preview}")`; }));
$('removeIconImageButton')?.addEventListener('click', () => { state.pendingIcon = ''; $('editIconPreview').style.backgroundImage = ''; $('editIconPreview').textContent = first(state.ownProfile.display_name); });
$('removeCoverImageButton')?.addEventListener('click', () => { state.pendingHeader = ''; $('editCoverPreview').style.backgroundImage = ''; });

$('profileEditForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    const username = $('editUserId').value.trim();
    const displayName = $('editName').value.trim();
    try {
        if (!/^[A-Za-z0-9_]+$/.test(username)) throw new Error('ユーザーIDは半角英数字とアンダーバーで入力してください。');
        if (await isUsernameTaken(username, state.authUser.id)) throw new Error('このユーザーIDは使用されています。');
        const [avatarUrl, headerUrl] = await Promise.all([
            resolveProfileImage(state.pendingIcon, state.ownProfile.avatar_url),
            resolveProfileImage(state.pendingHeader, state.ownProfile.header_url)
        ]);
        state.ownProfile = await updateProfile(state.authUser.id, {
            username,
            displayName,
            bio: $('editDescription').value.trim(),
            city: $('editLocation').value.trim(),
            avatarUrl,
            headerUrl,
            isPrivate: state.ownProfile.is_private,
            themeColor: state.ownProfile.theme_color
        });
        state.viewedProfile = state.ownProfile;
        if (state.pendingIcon?.preview) URL.revokeObjectURL(state.pendingIcon.preview);
        if (state.pendingHeader?.preview) URL.revokeObjectURL(state.pendingHeader.preview);
        state.pendingIcon = state.pendingHeader = null;
        closeModal('profileEditModal'); renderProfile(); renderPosts(); toast('プロフィールを保存しました。');
    } catch (error) { $('profileFormError').textContent = "処理に失敗しました。入力内容をご確認ください。"; }
});

$('profileSettingForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    try {
        const themeColor = $('themeColorInput')?.value || '#2589ff';
        state.ownProfile = await updateProfile(state.authUser.id, {
            username: state.ownProfile.username,
            displayName: state.ownProfile.display_name,
            bio: state.ownProfile.bio,
            city: state.ownProfile.city,
            avatarUrl: state.ownProfile.avatar_url,
            headerUrl: state.ownProfile.header_url,
            isPrivate: state.ownProfile.is_private,
            themeColor
        });
        // 位置情報の共有設定は「位置情報共有」ページで保存するため、ここでは変更しない
        state.viewedProfile = state.ownProfile;
        closeModal('profileSettingModal'); renderProfile(); toast('設定を保存しました。');
    } catch (error) { alert("処理に失敗しました。入力内容をご確認ください。"); }
});


// ホームと同じ投稿内展開式のコメント一覧（投稿・いいね・保存で共通）
function profileCommentTime(value) {
    const timestamp = new Date(value).getTime();
    if (!Number.isFinite(timestamp)) return '';
    const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (seconds < 60) return 'たった今';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}分前`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}時間前`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)}日前`;
    return new Date(value).toLocaleDateString('ja-JP');
}

async function loadInlineProfileComments(postId, section) {
    if (!section?.isConnected) return;
    const list = section.querySelector('.post-comment-list');
    list.textContent = 'コメントを読み込んでいます…';
    try {
        const comments = await getPostComments(postId);
        if (!section.isConnected) return;
        list.replaceChildren();
        if (!comments.length) {
            const empty = document.createElement('p');
            empty.className = 'post-comment-empty';
            empty.textContent = 'まだコメントはありません。最初のコメントを投稿しよう！';
            list.append(empty);
        }
        for (const comment of comments) {
            const profile = comment.profiles || {};
            const item = document.createElement('div'); item.className = 'post-comment-item';
            const avatar = document.createElement('div'); avatar.className = 'post-comment-avatar';
            applyAvatar(avatar, profile);
            const bubble = document.createElement('div'); bubble.className = 'post-comment-bubble';
            const name = document.createElement('strong');
            name.textContent = profile.display_name || profile.username || 'ユーザー';
            const time = document.createElement('span'); time.className = 'post-comment-time';
            time.textContent = profileCommentTime(comment.created_at);
            const content = document.createElement('p'); content.textContent = comment.content;
            bubble.append(name, time, content);
            if (comment.user_id === state.authUser?.id) {
                const remove = document.createElement('button');
                remove.type = 'button'; remove.className = 'post-comment-delete'; remove.textContent = '削除';
                remove.addEventListener('click', async () => {
                    if (!confirm('このコメントを削除しますか？')) return;
                    remove.disabled = true;
                    try {
                        const { supabase } = await import('../supabase.js');
                        const { error } = await supabase.from('post_comments').delete().eq('id', comment.id).eq('user_id', state.authUser.id);
                        if (error) throw error;
                        await loadInlineProfileComments(postId, section);
                    } catch (error) { alert(`コメントを削除できませんでした。再度お試しください。`); remove.disabled = false; }
                });
                bubble.append(remove);
            }
            item.append(avatar, bubble); list.append(item);
        }
        state.commentCounts.set(postId, comments.length);
        const counter = section.closest('.post-card')?.querySelector('[data-comment-count]');
        if (counter) counter.textContent = comments.length;
    } catch (error) { if (section.isConnected) list.textContent = `コメントを読み込めませんでした。再度お試しください。`; }
}

// ホームと同じ拡大表示：2枚のとき左右矢印・キーボードで切り替え
let profileLightboxUrls = [];
let profileLightboxIndex = 0;
function profileLightboxElements() {
    let root = $('profileImageLightbox');
    if (!root) {
        root = document.createElement('div');
        root.id = 'profileImageLightbox'; root.className = 'post-image-lightbox';
        root.hidden = true; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-label', '投稿画像を拡大表示');
        root.innerHTML = `<button type="button" class="lightbox-close" aria-label="閉じる">×</button>
            <button type="button" class="lightbox-nav lightbox-prev" aria-label="前の画像">‹</button>
            <img class="profile-lightbox-image" alt="投稿画像の拡大表示">
            <button type="button" class="lightbox-nav lightbox-next" aria-label="次の画像">›</button>
            <span class="lightbox-counter"></span>`;
        document.body.append(root);
        root.querySelector('.lightbox-close').addEventListener('click', closeProfileImageLightbox);
        root.querySelector('.lightbox-prev').addEventListener('click', () => moveProfileImageLightbox(-1));
        root.querySelector('.lightbox-next').addEventListener('click', () => moveProfileImageLightbox(1));
        root.addEventListener('click', event => { if (event.target === root) closeProfileImageLightbox(); });
    }
    return root;
}
function showProfileImageLightbox() {
    const root = profileLightboxElements();
    root.querySelector('img').src = profileLightboxUrls[profileLightboxIndex];
    root.querySelector('.lightbox-counter').textContent = `${profileLightboxIndex + 1} / ${profileLightboxUrls.length}`;
    root.querySelectorAll('.lightbox-nav').forEach(button => { button.hidden = profileLightboxUrls.length < 2; });
}
function openProfileImageLightbox(urls, index) {
    if (!urls.length) return;
    profileLightboxUrls = urls; profileLightboxIndex = index;
    showProfileImageLightbox();
    profileLightboxElements().hidden = false;
    document.body.classList.add('lightbox-open');
    profileLightboxElements().querySelector('.lightbox-close').focus();
}
function closeProfileImageLightbox() {
    const root = $('profileImageLightbox');
    if (!root) return;
    root.hidden = true; root.querySelector('img').removeAttribute('src');
    document.body.classList.remove('lightbox-open');
}
function moveProfileImageLightbox(step) {
    if (profileLightboxUrls.length < 2) return;
    profileLightboxIndex = (profileLightboxIndex + step + profileLightboxUrls.length) % profileLightboxUrls.length;
    showProfileImageLightbox();
}
document.addEventListener('keydown', event => {
    if ($('profileImageLightbox')?.hidden !== false) return;
    if (event.key === 'Escape') closeProfileImageLightbox();
    if (event.key === 'ArrowLeft') moveProfileImageLightbox(-1);
    if (event.key === 'ArrowRight') moveProfileImageLightbox(1);
});

// 投稿編集：画像は最大2枚まで。既存画像の削除と新しい画像の追加に対応。
function updatePostEditPreview() {
    const area = $('editPostImagePreview');
    if (!area) return;
    area.textContent = "";
    const images = [
        ...state.editPostImages.map(url => ({ url, existing: true })),
        ...state.editNewImages.map(item => ({ url: item.preview, existing: false }))
    ];
    images.forEach((image, index) => {
        const item = document.createElement('div');
        item.className = 'post-edit-image-item';
        const img = document.createElement('img'); img.src = image.url; img.alt = `投稿画像 ${index + 1}`;
        const remove = document.createElement('button');
        remove.type = 'button'; remove.textContent = '×'; remove.setAttribute('aria-label', `画像${index + 1}を削除`);
        remove.addEventListener('click', () => {
            if (image.existing) state.editPostImages.splice(index, 1);
            else {
                const newIndex = index - state.editPostImages.length;
                URL.revokeObjectURL(state.editNewImages[newIndex].preview);
                state.editNewImages.splice(newIndex, 1);
            }
            updatePostEditPreview();
        });
        item.append(img, remove); area.appendChild(item);
    });
    if ($('editPostImageInput')) $('editPostImageInput').disabled = images.length >= 2;
}
$('editPostText')?.addEventListener('input', event => {
    if ($('postCharacterCount')) $('postCharacterCount').textContent = event.target.value.length;
});
$('editPostImageInput')?.addEventListener('change', event => {
    const files = [...(event.target.files || [])]; event.target.value = '';
    if (state.editPostImages.length + state.editNewImages.length + files.length > 2) {
        toast('投稿画像は最大2枚です。'); return;
    }
    for (const file of files) {
        if (!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type) || file.size > 5 * 1024 * 1024) {
            toast('画像はJPEG・PNG・WebP・GIF、5MB以下にしてください。'); continue;
        }
        state.editNewImages.push({ file, preview: URL.createObjectURL(file) });
    }
    updatePostEditPreview();
});
$('postEditForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!state.editingPost || !state.isOwn) return;
    const button = $('savePostButton');
    const content = $('editPostText').value.trim();
    if (!content || [...content].length > 200) { $('postFormError').textContent = '投稿内容は1〜200文字で入力してください。'; return; }
    button.disabled = true;
    try {
        const newUrls = await Promise.all(state.editNewImages.map(item => uploadPostImage(state.authUser.id, item.file)));
        const images = [...state.editPostImages, ...newUrls];
        const values = {
            content, location_name: $('editPostLocation').value.trim() || null,
            visibility: $('editPostVisibility').value,
            image_url: images[0] || null, image_urls: images
        };
        await updatePost(state.editingPost.id, state.authUser.id, values);
        state.editNewImages.forEach(item => URL.revokeObjectURL(item.preview));
        state.editNewImages = []; state.editingPost = null;
        closeModal('postEditModal');
        await loadPosts({ force: true });
        toast('投稿を更新しました。');
    } catch (error) { $('postFormError').textContent = "処理に失敗しました。入力内容をご確認ください。"; }
    finally { button.disabled = false; }
});

$('copyProfileUrlButton')?.addEventListener('click', async () => { await navigator.clipboard.writeText(`${location.origin}${location.pathname}?${profileQuery(state.viewedProfile)}`); toast('プロフィールURLをコピーしました。'); });

document.addEventListener('DOMContentLoaded', init);

import { escapeHtml as esc } from "../security.js";
import { profileQuery } from '../profile-link.js';
import { applyProfileAvatar } from './avatar-view.js';
import { getCurrentUser, getFollowState, followUser, unfollowUser } from '../api.js?v=20261021-avatar-v6';
const $=id=>document.getElementById(id);
let currentUser=null;
// 検索結果はユーザーと投稿をそれぞれ独立して10件ずつ取得する。
import { supabase } from '../supabase.js';
const PAGE_SIZE = 10;
const paging = { people: 0, posts: 0, keyword: '', peopleBusy: false, postsBusy: false };
const postCache = new Map();
let rankedPosts = [];
function searchTerm(text) { return text.replace(/[%,()]/g, ' ').trim(); }
async function loadPeople(reset = false) {
    if (paging.peopleBusy) return;
    paging.peopleBusy = true;
    const more = $('peopleMore'); more.disabled = true;
    try {
        if (reset) { paging.people = 0; $('peopleList').replaceChildren(); }
        let query = supabase.from('profiles').select('*').order('display_name').order('id');
        const term = searchTerm(paging.keyword);
        if (term) query = query.or(`display_name.ilike.%${term}%,username.ilike.%${term}%,bio.ilike.%${term}%`);
        const offset = paging.people * PAGE_SIZE;
        const { data, error } = await query.range(offset, offset + PAGE_SIZE);
        if (error) throw error;
        const rows = data || [];
        await renderPeople(rows, !reset);
        paging.people++;
        more.hidden = rows.length <= PAGE_SIZE;
        $('peopleEmpty').style.display = $('peopleList').children.length ? 'none' : 'block';
    } finally { paging.peopleBusy = false; more.disabled = false; }
}
async function loadPosts(reset = false) {
    if (paging.postsBusy) return;
    paging.postsBusy = true;
    const more = $('postsMore'); more.disabled = true;
    try {
        if (reset) { paging.posts = 0; $('postSearchList').replaceChildren(); postCache.clear(); }
        if (reset) {
            const all = [];
            const term = searchTerm(paging.keyword);
            for (let start = 0;; start += 100) {
                let query = supabase.from('posts').select('*, profiles:user_id(username, display_name, avatar_url), likes(count)').is('community_id', null).order('id');
                if (term) query = query.ilike('content', `%${term}%`);
                const {data, error} = await query.range(start, start + 99);
                if (error) throw error;
                all.push(...(data || []));
                if (!data || data.length < 100) break;
            }
            rankedPosts = all.sort((a,b) => (b.likes?.[0]?.count ?? 0) - (a.likes?.[0]?.count ?? 0) || new Date(b.created_at)-new Date(a.created_at) || String(a.id).localeCompare(String(b.id)));
        }
        const offset = paging.posts * PAGE_SIZE;
        const rows = rankedPosts.slice(offset, offset + PAGE_SIZE + 1);
        renderPosts(rows.slice(0, PAGE_SIZE), !reset);
        paging.posts++;
        more.hidden = rows.length <= PAGE_SIZE;
        $('postEmpty').style.display = $('postSearchList').children.length ? 'none' : 'block';
    } finally { paging.postsBusy = false; more.disabled = false; }
}
// 既存のフォロー操作とアイコン表示を保ったまま、続きの10件を追加する。
async function renderPeople(rows, append = false) {
    if (!append) $('peopleList').replaceChildren();
    for (const p of rows.slice(0, PAGE_SIZE)) {
        const el = document.createElement('div'); el.className = 'person-row';
        const own = p.id === currentUser?.id;
        el.innerHTML = `<a class="person-main" href="profile.html?${profileQuery(p)}"><div class="person-avatar"></div><div class="person-info"><strong>${esc(p.display_name||'ユーザー')}</strong><span>@${esc(p.username||'user')}</span><span>${esc(p.bio||'')}</span></div></a>${own?'':`<button type="button" class="search-follow-button">確認中…</button>`}`;
        $('peopleList').appendChild(el);
        applyProfileAvatar(el.querySelector('.person-avatar'), p);
        if (!own) {
            const button = el.querySelector('.search-follow-button');
            try {
                let state = await getFollowState(currentUser.id, p.id);
                const paint = () => { button.textContent = state.isFollowing ? 'フォロー中' : 'フォロー'; button.classList.toggle('following', state.isFollowing); };
                paint();
                button.addEventListener('click', async () => {
                    button.disabled = true;
                    try { if (state.isFollowing) { await unfollowUser(currentUser.id,p.id); state={...state,isFollowing:false}; }
                          else { await followUser(currentUser.id,p.id); state={...state,isFollowing:true}; } paint(); }
                    catch(e) { alert(`フォローを更新できませんでした。再度お試しください。`); }
                    finally { button.disabled = false; }
                });
            } catch(e) { button.textContent = 'プロフィール'; button.addEventListener('click', () => location.href=`profile.html?${profileQuery(p)}`); }
        }
    }
}
function renderPosts(rows, append = false) {
    if (!append) $('postSearchList').replaceChildren();
    rows.forEach(p => {
        postCache.set(String(p.id), p);
        const el = document.createElement('button'); el.type = 'button'; el.className = 'search-post-card search-post-open';
        el.setAttribute('aria-label', `${p.profiles?.display_name || 'ユーザー'}の投稿の詳細を見る`);
        el.innerHTML = `<strong>${esc(p.profiles?.display_name||'ユーザー')} <small>@${esc(p.profiles?.username||'user')}</small></strong><p>${esc(p.content)}</p><small>${new Date(p.created_at).toLocaleString('ja-JP')}</small><span class="search-post-hint">♡ ${Number(p.likes?.[0]?.count ?? 0)}　詳細を見る →</span>`;
        el.addEventListener('click', () => openPost(p));
        $('postSearchList').appendChild(el);
    });
}
function openPost(p) {
    const dialog = $('searchPostDialog');
    $('searchPostAuthor').textContent = `${p.profiles?.display_name || 'ユーザー'} (@${p.profiles?.username || 'user'})`;
    $('searchPostTime').textContent = p.created_at ? new Date(p.created_at).toLocaleString('ja-JP') : '';
    $('searchPostContent').textContent = p.content || '';
    const image = $('searchPostImage');
    image.hidden = !p.image_url;
    if (p.image_url && /^https:\/\//i.test(p.image_url)) image.src = p.image_url;
    else { image.hidden = true; image.removeAttribute('src'); }
    const location = $('searchPostLocation');
    location.textContent = p.location_name || p.location_address ? `📍 ${p.location_name || p.location_address}` : '';
    const authorLink = $('searchPostProfile');
    authorLink.href = `profile.html?${profileQuery(p.profiles, p.user_id)}`;
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open','');
}
async function run() {
    if (paging.peopleBusy || paging.postsBusy) return;
    paging.keyword = $('searchInput').value.trim();
    $('peopleMore').hidden = true; $('postsMore').hidden = true;
    try { await Promise.all([loadPeople(true), loadPosts(true)]); }
    catch(e) { alert(`検索に失敗しました。再度お試しください。`); }
}
$('peopleMore').addEventListener('click', () => loadPeople().catch(e => alert(`アカウントの追加取得に失敗しました。再度お試しください。`)));
$('postsMore').addEventListener('click', () => loadPosts().catch(e => alert(`投稿の追加取得に失敗しました。再度お試しください。`)));
$('searchPostClose').addEventListener('click', () => $('searchPostDialog').close());
$('searchPostDialog').addEventListener('click', e => { if (e.target === $('searchPostDialog')) $('searchPostDialog').close(); });
$('searchForm').addEventListener('submit',e=>{e.preventDefault();run();});
document.addEventListener('DOMContentLoaded',async()=>{currentUser=await getCurrentUser();if(!currentUser){location.replace('../login.html');return;}run();});

import { createIconPicker } from '../../community-icon-picker.js';
import {
  listCommunities, getMyMemberships, getCategories, getCommunityMembers, leaveCommunity,
  updateCommunityRecord, deleteCommunityRecord, setMemberStatus, setMemberRole, uploadCommunityImage
} from '../../api.js';
import {
  URLS, EMOJIS, ROLE_LABEL, requireUser, renderTabs, communityCard, button, make, avatar, displayName,
  fillSelect, createRuleEditor, createCoverPicker, toast
} from '../../community-common.js';

/* マイ：参加中のコミュニティ一覧 + その場で開く設定パネル */

const $ = (id) => document.getElementById(id);
const state = {
  user: null, mine: [], memberships: {}, pending: {}, categories: [],
  openId: null, sub: 'basic'
};
let rules = null;
let cover = null, icon = null;

const isManager = (id) => ['owner', 'admin'].includes(state.memberships[id]?.role) && state.memberships[id]?.status === 'approved';
const isOwner = (id) => state.memberships[id]?.role === 'owner';

/* ---------- 一覧 ---------- */

function footerFor(community) {
  const m = state.memberships[community.id];
  const box = make('div', 'cm-card-actions');
  if (m.status === 'pending') {
    const waiting = button('承認待ち', 'cm-btn cm-btn-sm');
    waiting.disabled = true;
    box.append(waiting, button('取消', 'cm-btn cm-btn-sm', () => leave(community, true)));
    return box;
  }
  box.append(button('開く', 'cm-btn-primary cm-btn-sm', () => { window.location.href = URLS.room(community.id); }));
  if (isManager(community.id)) {
    const label = state.pending[community.id] ? `設定 (${state.pending[community.id]})` : '設定';
    box.append(button(label, 'cm-btn cm-btn-sm', () => openSettings(community.id)));
  } else {
    box.append(button('退出', 'cm-btn cm-btn-sm', () => leave(community)));
  }
  return box;
}

function renderGrid() {
  $('myGrid').replaceChildren(...state.mine.map((c) => {
    const card = communityCard(c, { footer: footerFor(c) });
    const m = state.memberships[c.id];
    card.querySelector('.cm-chips').append(make('span', 'cm-chip', m.status === 'pending' ? '承認待ち' : ROLE_LABEL[m.role]));
    if (state.pending[c.id]) {
      const badge = make('span', 'cm-badge', String(state.pending[c.id]));
      badge.title = `${state.pending[c.id]}件の参加申請が承認待ちです`;
      card.querySelector('.cm-card-cover').append(badge);
      badge.style.cssText = 'position:absolute;top:10px;right:10px';
    }
    return card;
  }));
  $('myCount').textContent = `${state.mine.length}件`;
  $('myEmpty').hidden = state.mine.length > 0;
}

async function leave(community, cancel = false) {
  const message = cancel ? '参加申請を取り消しますか？' : `「${community.name}」から退出しますか？`;
  if (!window.confirm(message)) return;
  try {
    await leaveCommunity(community.id, state.user.id);
    state.mine = state.mine.filter((c) => c.id !== community.id);
    delete state.memberships[community.id];
    if (state.openId === community.id) closeSettings();
    renderGrid();
    toast(cancel ? '申請を取り消しました。' : '退出しました。');
  } catch (error) {
    toast(`操作できませんでした：${error.message}`, 'error');
  }
}

/* ---------- 設定パネル ---------- */

const community = () => state.mine.find((c) => c.id === state.openId);

function switchSub(sub) {
  state.sub = sub;
  document.querySelectorAll('.cm-subtab').forEach((tab) => tab.classList.toggle('active', tab.dataset.sub === sub));
  document.querySelectorAll('[data-pane]').forEach((pane) => { pane.hidden = pane.dataset.pane !== sub; });
}

async function openSettings(id) {
  if (!isManager(id)) { toast('設定はオーナー・管理者だけが使えます。', 'error'); return; }
  state.openId = id;
  const c = community();
  $('settingsPanel').hidden = false;
  $('setTitle').textContent = `「${c.name}」の設定`;
  $('dangerTab').hidden = !isOwner(id);

  $('setName').value = c.name;
  $('setDesc').value = c.description || '';
  if (![...$('setCategory').options].some((o) => o.value === c.categoryName)) $('setCategory').add(new Option(c.categoryName, c.categoryName));
  $('setCategory').value = c.categoryName;
  const visibilityOptions = [['public', '公開（誰でもすぐ参加できる）'], ['approval', '承認制（管理者が承認した人だけ参加）']];
  if (c.visibility === 'private') visibilityOptions.push(['private', '非公開（一覧・検索に出ない）']);
  fillSelect($('setVisibility'), visibilityOptions, c.visibility);
  const emojis = EMOJIS.includes(c.icon_emoji) || !c.icon_emoji ? EMOJIS : [c.icon_emoji, ...EMOJIS];
  fillSelect($('setIcon'), emojis.map((e) => [e, e]), c.icon_emoji || EMOJIS[0]);
  rules.set(c.rules || []);
  icon.set(c.icon_url);
  cover.set(c.header_url || 'color:ocean');
  $('setNameError').textContent = '';
  $('setDescError').textContent = '';
  $('deleteConfirm').value = '';
  $('deleteButton').disabled = true;

  switchSub('basic');
  $('settingsPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  await Promise.all([loadMembers(), loadRequests()]);
}

function closeSettings() {
  state.openId = null;
  $('settingsPanel').hidden = true;
}

async function save(event) {
  event.preventDefault();
  const name = $('setName').value.trim();
  const desc = $('setDesc').value.trim();
  $('setNameError').textContent = name ? '' : 'コミュニティ名を入力してください。';
  $('setDescError').textContent = desc ? '' : '説明を入力してください。';
  if (!name || !desc) return;
  const button = $('setSave');
  button.disabled = true;
  try {
    const id = state.openId;
    const headerUrl = await cover.resolve((file) => uploadCommunityImage(state.user.id, file));
    const iconUrl = await icon.resolve((file) => uploadCommunityImage(state.user.id, file));
    await updateCommunityRecord(id, {
      name, description: desc, rules: rules.get(), categoryName: $('setCategory').value,
      visibility: $('setVisibility').value, iconEmoji: $('setIcon').value, iconUrl, headerUrl
    });
    Object.assign(community(), {
      name, description: desc, rules: rules.get(), categoryName: $('setCategory').value,
      visibility: $('setVisibility').value, icon_emoji: $('setIcon').value, icon_url: iconUrl, header_url: headerUrl
    });
    $('setTitle').textContent = `「${name}」の設定`;
    renderGrid();
    toast('設定を保存しました。');
  } catch (error) {
    toast('保存できませんでした。再度お試しください。', 'error');
  } finally { button.disabled = false; }
}

function personRow(member, extras) {
  const p = member.profile || member.profiles;
  const row = make('div', 'cm-row');
  const main = make('div', 'cm-row-main');
  main.append(make('strong', '', displayName(p)), make('span', '', p?.username ? `@${p.username}` : ''));
  row.append(avatar(p, 'cm-avatar sm'), main, ...extras);
  return row;
}

async function loadMembers() {
  const id = state.openId;
  const members = (await getCommunityMembers(id, 'approved')).filter((m) => m.profile);
  $('memberList').replaceChildren(...members.map((member) => {
    const extras = [];
    if (member.role === 'owner') {
      extras.push(make('span', 'cm-chip', ROLE_LABEL.owner));
    } else {
      const select = make('select', 'cm-select');
      fillSelect(select, [['member', ROLE_LABEL.member], ['admin', ROLE_LABEL.admin]], member.role);
      select.disabled = !isOwner(id);
      select.setAttribute('aria-label', '権限');
      select.addEventListener('change', async () => {
        try { await setMemberRole(id, member.user_id, select.value); member.role = select.value; toast('権限を変更しました。'); }
        catch (error) { select.value = member.role; toast(`変更できませんでした：${error.message}`, 'error'); }
      });
      extras.push(select, button('削除', 'cm-btn cm-btn-sm', async () => {
        if (!window.confirm(`${displayName(member.profile)}さんをコミュニティから削除しますか？`)) return;
        try { await leaveCommunity(id, member.user_id); await loadMembers(); toast('メンバーを削除しました。'); }
        catch (error) { toast(`削除できませんでした：${error.message}`, 'error'); }
      }));
    }
    return personRow(member, extras);
  }));
}

async function loadRequests() {
  const id = state.openId;
  const pending = (await getCommunityMembers(id, 'pending')).filter((m) => m.profile);
  state.pending[id] = pending.length;
  const badge = $('reqBadge');
  badge.textContent = String(pending.length);
  badge.hidden = pending.length === 0;
  renderGrid();
  if (!pending.length) {
    $('requestList').replaceChildren(make('div', 'cm-empty', '承認待ちの参加リクエストはありません。'));
    return;
  }
  $('requestList').replaceChildren(...pending.map((member) => {
    const decide = (status) => async () => {
      try {
        await setMemberStatus(id, member.user_id, status);
        toast(status === 'approved' ? '参加を承認しました。' : '参加を拒否しました。');
        await Promise.all([loadRequests(), loadMembers()]);
      } catch (error) { toast(`操作できませんでした：${error.message}`, 'error'); }
    };
    return personRow(member, [button('承認', 'cm-btn-primary cm-btn-sm', decide('approved')), button('拒否', 'cm-btn cm-btn-sm', decide('rejected'))]);
  }));
}

async function remove() {
  const c = community();
  if ($('deleteConfirm').value !== c.name) return;
  $('deleteButton').disabled = true;
  try {
    await deleteCommunityRecord(c.id);
    state.mine = state.mine.filter((x) => x.id !== c.id);
    closeSettings();
    renderGrid();
    toast('コミュニティを削除しました。');
  } catch (error) {
    $('deleteButton').disabled = false;
    toast(`削除できませんでした：${error.message}`, 'error');
  }
}

/* ---------- 初期化 ---------- */

async function init() {
  renderTabs('my');
  $('goFind').href = URLS.find();
  const auth = await requireUser();
  if (!auth) return;
  state.user = auth.user;

  const [all, memberships, categories] = await Promise.all([listCommunities(), getMyMemberships(auth.user.id), getCategories()]);
  state.memberships = memberships;
  state.categories = categories;
  state.mine = all.filter((c) => ['approved', 'pending'].includes(memberships[c.id]?.status));
  // 自分が管理しているコミュニティの承認待ち件数
  await Promise.all(state.mine.filter((c) => isManager(c.id)).map(async (c) => {
    try { state.pending[c.id] = (await getCommunityMembers(c.id, 'pending')).length; } catch { state.pending[c.id] = 0; }
  }));

  fillSelect($('setCategory'), categories.map((c) => [c.name, c.name]));
  rules = createRuleEditor($('basicForm').querySelector('[data-rules]'), []);
  icon = createIconPicker($('setIcon'));
  cover = createCoverPicker($('basicForm').querySelector('[data-cover]'));

  $('setTabs').addEventListener('click', (e) => { const tab = e.target.closest('.cm-subtab'); if (tab) switchSub(tab.dataset.sub); });
  $('setClose').addEventListener('click', closeSettings);
  $('basicForm').addEventListener('submit', save);
  $('deleteConfirm').addEventListener('input', () => { $('deleteButton').disabled = !community() || $('deleteConfirm').value !== community().name; });
  $('deleteButton').addEventListener('click', remove);

  renderGrid();
  const wanted = new URLSearchParams(location.search).get('settings');
  if (wanted && state.mine.some((c) => c.id === wanted)) await openSettings(wanted);
}

init().catch((error) => { console.error(error); toast('読み込めませんでした。再度お試しください。', 'error'); });

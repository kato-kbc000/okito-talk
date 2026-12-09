import { listCommunities, getMyMemberships, getCategories, joinCommunity } from '../../api.js';
import { URLS, requireUser, renderTabs, communityCard, button, make, fillSelect, toast } from '../../community-common.js';

/* 探す・作る：検索（キーワード + カテゴリ）と参加 */

const $ = (id) => document.getElementById(id);
const state = { user: null, communities: [], memberships: {}, keyword: '', category: '' };

function footerFor(community) {
  const status = state.memberships[community.id]?.status;
  const box = make('div', 'cm-card-actions');
  const open = () => { window.location.href = URLS.room(community.id); };

  if (status === 'approved') {
    box.append(button('開く', 'cm-btn-primary cm-btn-sm', open));
    return box;
  }
  box.append(button('見る', 'cm-btn cm-btn-sm', open));
  if (status === 'pending') {
    const waiting = button('承認待ち', 'cm-btn cm-btn-sm');
    waiting.disabled = true;
    box.append(waiting);
  } else if (status === 'rejected') {
    const no = button('参加不可', 'cm-btn cm-btn-sm');
    no.disabled = true;
    box.append(no);
  } else {
    const label = community.visibility === 'public' ? '参加する' : '参加を申請';
    box.append(button(label, 'cm-btn-primary cm-btn-sm', () => join(community)));
  }
  return box;
}

async function join(community) {
  try {
    const status = await joinCommunity(community, state.user.id);
    state.memberships[community.id] = { role: 'member', status };
    if (status === 'approved') community.memberCount += 1;
    render();
    toast(status === 'approved' ? `「${community.name}」に参加しました。` : '参加を申請しました。承認をお待ちください。');
  } catch (error) {
    toast(`参加できませんでした：${error.message}`, 'error');
  }
}

function filtered() {
  const words = state.keyword.toLowerCase().split(/\s+/).filter(Boolean);
  return state.communities
    .filter((c) => (!state.category || c.categoryName === state.category)
      && words.every((w) => `${c.name} ${c.description || ''}`.toLowerCase().includes(w)))
    .sort((a, b) => (b.memberCount * 2 + b.postCount) - (a.memberCount * 2 + a.postCount));
}

function render() {
  const list = filtered();
  $('findGrid').replaceChildren(...list.map((c) => communityCard(c, { footer: footerFor(c) })));
  $('findEmpty').hidden = list.length > 0;
  $('findCount').textContent = `${list.length}件のコミュニティ`;
}

async function init() {
  renderTabs('find');
  const auth = await requireUser();
  if (!auth) return;
  state.user = auth.user;
  const [communities, memberships, categories] = await Promise.all([
    listCommunities(), getMyMemberships(auth.user.id), getCategories()
  ]);
  state.communities = communities;
  state.memberships = memberships;
  fillSelect($('findCategory'), [['', 'すべてのカテゴリ'], ...categories.map((c) => [c.name, c.name])], '');
  $('findInput').addEventListener('input', (e) => { state.keyword = e.target.value.trim(); render(); });
  $('findCategory').addEventListener('change', (e) => { state.category = e.target.value; render(); });
  $('findForm').addEventListener('submit', (e) => e.preventDefault());
  render();
}

init().catch((error) => { console.error(error); toast(`読み込めませんでした：${error.message}`, 'error'); });

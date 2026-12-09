import { escapeHtml as esc } from "../security.js";
import { applyProfileAvatar } from './avatar-view.js';
import { supabase } from '../supabase.js';
import { getCurrentUser, getFollowing, getFollowers, getProfile, getMessages, sendMessage, getUnreadMessageCount, markConversationRead, subscribeToIncomingMessages } from '../api.js';
const $=id=>document.getElementById(id);
const state={user:null,profiles:[],selected:null};


/*
 * メッセージ担当版の表示処理を維持し、
 * プロフィール画像とテーマカラーだけを反映します。
 */
function applyAvatar(el,p){ applyProfileAvatar(el,p); }
const inbox = new Map();
// フォロー関係とは無関係に、過去に会話したユーザーも一覧へ戻す。
async function includeConversationPartners() {
    if (!state.user || !inbox.size) return;
    const existing = new Set(state.profiles.map(profile => profile.id));
    const missing = [...inbox.keys()].filter(id => id && id !== state.user.id && !existing.has(id));
    if (!missing.length) return;
    const { data, error } = await supabase.from('profiles').select('*').in('id', missing);
    if (error) {
        console.warn('会話相手のプロフィール取得に失敗しました', error);
        return;
    }
    const found = new Map((data || []).map(profile => [profile.id, profile]));
    // profiles の参照権限がない相手も、履歴一覧から消さない。
    state.profiles.push(...missing.map(id => found.get(id) || {
        id, display_name: 'ユーザー', username: id.slice(0, 8)
    }));
}

const timeLabel = date => { const d = new Date(date); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ja-JP', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}); };
async function refreshInbox(){
    if(!state.user)return;
    // 自分に関連する会話の最新状態を取得。取得失敗時も画面全体を止めない。
    const {data,error}=await supabase.from('messages').select('sender_id,receiver_id,created_at,is_read,content')
        .or(`sender_id.eq.${state.user.id},receiver_id.eq.${state.user.id}`)
        .order('created_at',{ascending:false}).limit(1000);
    if(error){console.warn('会話一覧の取得に失敗',error);return;}
    inbox.clear();
    for(const m of data||[]){
        const other=m.sender_id===state.user.id?m.receiver_id:m.sender_id;
        const entry=inbox.get(other)||{latest:null,unread:0,preview:''};
        if(!entry.latest){entry.latest=m.created_at;entry.preview=m.content||'';}
        if(m.receiver_id===state.user.id&&!m.is_read)entry.unread++;
        inbox.set(other,entry);
    }
    await includeConversationPartners();
}

function renderProfiles(){
    const q=$('messageSearch').value.toLowerCase();
    const rows=state.profiles.filter(
        p=>`${p.display_name||''} ${p.username||''}`.toLowerCase().includes(q)
    ).sort((x,y)=>{
        const ax=Date.parse(inbox.get(x.id)?.latest||'')||0;
        const by=Date.parse(inbox.get(y.id)?.latest||'')||0;
        return by-ax || String(x.display_name||'').localeCompare(String(y.display_name||''),'ja');
    });

    $('conversationItems').textContent = "";
    $('conversationEmpty').style.display=rows.length?'none':'block';

    rows.forEach(p=>{
        const b=document.createElement('button');
        b.type='button';
        b.className='conversation-item';
        const summary=inbox.get(p.id);
        b.innerHTML=`<span class="conversation-avatar"></span><span class="conversation-summary"><strong>${esc(p.display_name||'ユーザー')}</strong><small>@${esc(p.username||'user')}</small><small class="conversation-preview">${esc(summary?.preview||'')}</small></span>${summary?.unread?`<span class="conversation-unread" aria-label="未読${summary.unread}件">${summary.unread>99?'99+':summary.unread}</span>`:''}`;

        applyAvatar(
            b.querySelector('.conversation-avatar'),
            p
        );

        b.addEventListener(
            'click',
            ()=>selectProfile(p,b)
        );

        $('conversationItems').appendChild(b);
    });
}

async function selectProfile(p,button=null){
    state.selected=p;
    document.querySelector('[data-compact-tabs="messages"] button:nth-child(2)')?.click();

    document
        .querySelectorAll('.conversation-item')
        .forEach(el=>el.classList.remove('active'));

    button?.classList.add('active');

    $('chatUserName').textContent=p.display_name||'ユーザー';
    $('chatUserId').textContent=`@${p.username||'user'}`;

    applyAvatar(
        $('chatUserIcon'),
        p
    );

    $('messageInput').disabled=false;
    $('messageForm').querySelector('button').disabled=false;
    await renderMessages();
}
async function refreshUnreadBadge(){const badge=$('messageUnreadBadge');if(!badge||!state.user)return;const count=await getUnreadMessageCount(state.user.id);badge.textContent=count>99?'99+':String(count);badge.hidden=count===0;badge.setAttribute('aria-label',`未読メッセージ${count}件`);}
async function renderMessages(){
    if(!state.selected)return;
    const selectedId=state.selected.id;
    await markConversationRead(state.user.id,selectedId);
    const rows=await getMessages(state.user.id,selectedId);
    if(state.selected?.id!==selectedId)return;
    const container=$('chatMessages');container.replaceChildren();
    if(!rows.length){const empty=document.createElement('p');empty.className='chat-empty';empty.textContent='まだメッセージはありません。';container.appendChild(empty);}
    for(const m of rows){
        const mine=m.sender_id===state.user.id;
        const bubble=document.createElement('div');bubble.className=`message-bubble ${mine?'mine':'theirs'}`;
        const body=document.createElement('span');body.textContent=m.content||'';bubble.appendChild(body);
        const meta=document.createElement('small');meta.className='message-meta';
        meta.textContent=`${timeLabel(m.created_at)}${mine?' · '+(m.is_read||m.read_at?'既読':'未読'):''}`;
        bubble.appendChild(meta);container.appendChild(bubble);
    }
    container.scrollTop=container.scrollHeight;
    await refreshInbox();renderProfiles();await refreshUnreadBadge();
}
$('messageSearch').addEventListener('input',renderProfiles);$('messageForm').addEventListener('submit',async e=>{e.preventDefault();const content=$('messageInput').value.trim();if(!content||!state.selected)return;try{await sendMessage({senderId:state.user.id,receiverId:state.selected.id,content});$('messageInput').value='';await renderMessages();}catch(err){alert(`送信できませんでした。再度お試しください。`);}});
document.addEventListener('DOMContentLoaded',async()=>{
    try{
        state.user=await getCurrentUser();

        if(!state.user){
            location.replace('../login.html');
            return;
        }

        const relations = await Promise.allSettled([getFollowing(state.user.id), getFollowers(state.user.id)]);
        const following = relations[0].status === 'fulfilled' ? relations[0].value : [];
        const followers = relations[1].status === 'fulfilled' ? relations[1].value : [];
        state.profiles = [...new Map([...following, ...followers]
            .filter(p => p?.id && p.id !== state.user.id)
            .map(p => [p.id, p])).values()];
        await refreshInbox();renderProfiles();
        await refreshUnreadBadge();
        subscribeToIncomingMessages(state.user.id, async payload=>{await refreshInbox();renderProfiles();await refreshUnreadBadge();if(state.selected?.id===payload.new.sender_id)await renderMessages();});

        /*
         * プロフィールページから渡されたユーザーIDがある場合だけ、
         * 対象の会話を自動で開きます。
         */
        const requested=
            new URLSearchParams(location.search).get('userId');

        if(requested){
            let target=
                state.profiles.find(p=>p.id===requested);

            if(!target){
                target=await getProfile(requested);
                state.profiles.unshift(target);
                renderProfiles();
            }

            const buttons=[
                ...document.querySelectorAll('.conversation-item')
            ];

            const index=
                state.profiles.findIndex(p=>p.id===target.id);

            await selectProfile(
                target,
                buttons[index]||null
            );
        }
    }catch(error){
        console.error(error);
        alert(
            `メッセージを読み込めませんでした。再度お試しください。`
        );
    }
});

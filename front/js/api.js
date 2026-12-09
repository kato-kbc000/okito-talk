import { validateText, safeImageUrl } from "./security.js";
// image_urls（複数枚）と image_url（旧形式）の双方を読み込みます。
export function getPostImages(post) {
    let multiple = post?.image_urls;
    if (typeof multiple === 'string') {
        try { multiple = JSON.parse(multiple); } catch { multiple = []; }
    }
    const urls = Array.isArray(multiple) ? multiple : [];
    const legacy = typeof post?.image_url === 'string' ? post.image_url : '';
    // 旧形式のURLは、複数枚データが存在しないときだけ補完します。
    const candidates = urls.length ? urls : [legacy];
    return [...new Set(candidates.filter(url => typeof url === 'string' && /^https?:\/\//i.test(url.trim()) && safeImageUrl(url.trim())).map(url => url.trim()))].slice(0, 2);
}

// front/js/api.js
import { supabase } from "./supabase.js";

/* ========================================
   DB機能の段階導入に対応する共通処理
======================================== */

function isPendingDatabaseFeature(error) {
    const message = String(error?.message || "").toLowerCase();
    const code = String(error?.code || "");

    return (
        code === "42P01" ||
        code === "42703" ||
        code === "PGRST204" ||
        code === "PGRST205" ||
        message.includes("could not find the table") ||
        message.includes("schema cache") ||
        message.includes("does not exist") ||
        (message.includes("column") && message.includes("not found"))
    );
}

function createPendingFeatureError(featureName) {
    const error = new Error(
        `${featureName}はデータベース準備中です。DB担当メンバーによるテーブル作成後に利用できます。`
    );
    error.name = "PendingDatabaseFeatureError";
    error.isPendingDatabaseFeature = true;
    return error;
}

export function isDatabaseFeaturePending(error) {
    return Boolean(
        error?.isPendingDatabaseFeature ||
        isPendingDatabaseFeature(error)
    );
}

/* ========================================
   ページ間で共有する短時間キャッシュ
======================================== */

/*
 * sessionStorageを使用するため、同じタブ内で
 * ホーム → プロフィール → メッセージと移動しても
 * 取得済みデータを再利用できます。
 *
 * 投稿・プロフィール更新などの書き込み後は、
 * 関係するキャッシュだけを削除します。
 */
const API_CACHE_PREFIX = "okitalk_api_cache:v3:";
const PROFILE_CACHE_TTL = 5 * 60 * 1000;
const LIST_CACHE_TTL = 60 * 1000;
const TIMELINE_CACHE_TTL = 30 * 1000;
const MESSAGE_PROFILE_CACHE_TTL = 2 * 60 * 1000;

/*
 * 同じページ内で同じAPIが同時に呼ばれた場合は、
 * 進行中のPromiseを共有して多重通信を防ぎます。
 */
const pendingRequests = new Map();

function createCacheKey(name, ...parts) {
    return `${API_CACHE_PREFIX}${name}:${parts.map(String).join(":")}`;
}

function readApiCache(key, ttl) {
    try {
        const raw = sessionStorage.getItem(key);
        if (!raw) return null;

        const cached = JSON.parse(raw);
        const age = Date.now() - Number(cached.savedAt || 0);

        if (age > ttl) {
            sessionStorage.removeItem(key);
            return null;
        }

        return cached.value;
    } catch (error) {
        console.warn("APIキャッシュを読み込めませんでした。", error);
        return null;
    }
}

function writeApiCache(key, value) {
    const serialized = JSON.stringify({ value, savedAt: Date.now() });

    try {
        sessionStorage.setItem(key, serialized);
    } catch (error) {
        // 古いAPIキャッシュを削除して一度だけ再試行します。
        removeApiCacheByPrefix(API_CACHE_PREFIX);
        try {
            sessionStorage.setItem(key, serialized);
        } catch {
            // キャッシュできなくてもDB処理自体は正常に継続します。
        }
    }
}

function removeApiCache(key) {
    try {
        sessionStorage.removeItem(key);
    } catch (error) {
        console.warn("APIキャッシュを削除できませんでした。", error);
    }
}

function removeApiCacheByPrefix(prefix) {
    try {
        const targets = [];

        for (let index = 0; index < sessionStorage.length; index += 1) {
            const key = sessionStorage.key(index);

            if (key?.startsWith(prefix)) {
                targets.push(key);
            }
        }

        targets.forEach((key) => sessionStorage.removeItem(key));
    } catch (error) {
        console.warn("関連キャッシュを削除できませんでした。", error);
    }
}

async function withRequestCache({
    key,
    ttl,
    loader,
    force = false
}) {
    if (!force) {
        const cached = readApiCache(key, ttl);

        if (cached !== null) {
            return cached;
        }
    }

    if (pendingRequests.has(key)) {
        return pendingRequests.get(key);
    }

    const request = Promise.resolve()
        .then(loader)
        .then((value) => {
            writeApiCache(key, value);
            return value;
        })
        .finally(() => {
            pendingRequests.delete(key);
        });

    pendingRequests.set(key, request);
    return request;
}

/*
 * ログアウト時や利用者切替時に呼び出せる
 * 共通キャッシュ削除関数です。
 */
export function clearSharedApiCache() {
    removeApiCacheByPrefix(API_CACHE_PREFIX);
}

/* ========================================
   プロフィールキャッシュ互換処理
======================================== */

const PROFILE_CACHE_PREFIX = `${API_CACHE_PREFIX}profile:`;
const PROFILE_ENTRY_CACHE_TTL = 30 * 1000;

function readProfileCache(userId) {
    try {
        const raw = sessionStorage.getItem(`${PROFILE_CACHE_PREFIX}${userId}`);
        if (!raw) return null;

        const cached = JSON.parse(raw);
        if (
            !cached?.profile ||
            Date.now() - Number(cached.savedAt || 0) > PROFILE_ENTRY_CACHE_TTL
        ) {
            sessionStorage.removeItem(`${PROFILE_CACHE_PREFIX}${userId}`);
            return null;
        }

        return cached.profile;
    } catch (error) {
        console.warn("プロフィールキャッシュの読み込みに失敗しました。", error);
        return null;
    }
}

function writeProfileCache(profile) {
    if (!profile?.id) return;

    try {
        sessionStorage.setItem(
            `${PROFILE_CACHE_PREFIX}${profile.id}`,
            JSON.stringify({
                profile,
                savedAt: Date.now()
            })
        );
    } catch {
        // 容量超過時はAPIキャッシュを整理します。キャッシュ失敗は画面動作に影響させません。
        removeApiCacheByPrefix(API_CACHE_PREFIX);
        try {
            sessionStorage.setItem(
                `${PROFILE_CACHE_PREFIX}${profile.id}`,
                JSON.stringify({ profile, savedAt: Date.now() })
            );
        } catch {
            // 保存できない場合はキャッシュを使わず継続します。
        }
    }
}

function clearProfileCache(userId) {
    if (!userId) return;
    sessionStorage.removeItem(`${PROFILE_CACHE_PREFIX}${userId}`);
}


/* ========================================
   FastAPI サーバー経由の保存
   - サーバー（back/app/writes.py）で「沖縄県内か」「登録できるメールか」を確認してから保存します
   - サーバーが動いていないとき（dev_server.py で開いたときなど）は、今までどおり Supabase に直接保存します
     （その場合もデータベース側のチェック SQL で県外の座標・対象外のメールは止まります）
======================================== */

async function saveViaServer(method, path, body, { auth = true } = {}) {
    const headers = { "Content-Type": "application/json", Accept: "application/json" };
    if (auth) {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return null;
        headers.Authorization = `Bearer ${session.access_token}`;
    }
    let response;
    try {
        response = await fetch(`/api${path}`, { method, headers, body: JSON.stringify(body) });
    } catch {
        return null; // サーバーにつながらない
    }
    if (!(response.headers.get("content-type") || "").includes("json")) return null; // API のないサーバー
    const data = await response.json().catch(() => null);
    if (response.ok) return data ?? {};
    // 古いサーバーで API がまだない場合
    if ([404, 405].includes(response.status) && typeof data?.detail === "string") return null;
    const detail = data?.detail && typeof data.detail === "object" ? data.detail : {};
    const error = new Error(detail.message || (typeof data?.detail === "string" ? data.detail : "保存できませんでした。"));
    error.code = detail.code || String(response.status);
    error.fromServer = true;
    throw error;
}

export async function registerUser({ email, password, username, displayName }) {
    const viaServer = await saveViaServer("POST", "/register",
        { email, password, username, display_name: displayName }, { auth: false });
    if (viaServer) {
        if (viaServer.session) {
            const { error } = await supabase.auth.setSession(viaServer.session);
            if (error) throw error;
            const { data: { session } } = await supabase.auth.getSession();
            return { user: viaServer.user, session };
        }
        return { user: viaServer.user, session: null };
    }

    const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { username, display_name: displayName } }
    });
    if (error) throw error;
    if (!data.user) throw new Error("登録ユーザーを取得できませんでした。");
    return data;
}

export async function loginUser({ email, password }) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (!data.user || !data.session) throw new Error("ログインセッションを取得できませんでした。");
    return data;
}

export async function logoutUser() {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;

    clearSharedApiCache();
}

export async function getCurrentUser() {
    /*
     * getSession はブラウザ内の認証情報を先に利用するため、
     * ページ移動のたびに認証APIへ問い合わせる待ち時間を減らせます。
     */
    const {
        data: { session },
        error: sessionError
    } = await supabase.auth.getSession();

    if (sessionError) throw sessionError;
    if (!session?.user) return null;

    const {
        data: { user },
        error
    } = await supabase.auth.getUser();

    if (error) {
        if (error.name === "AuthSessionMissingError" || error.status === 401) return null;
        throw error;
    }
    return user;
}

export async function getCurrentSession() {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error) throw error;
    return session;
}

export async function isUsernameTaken(username, excludeUserId = null) {
    let query = supabase.from("profiles").select("id").eq("username", username);
    if (excludeUserId) query = query.neq("id", excludeUserId);
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    return data !== null;
}

export async function createProfile({ userId, username, displayName }) {
    const { data, error } = await supabase
        .from("profiles")
        .upsert({ id: userId, username, display_name: displayName }, { onConflict: "id" })
        .select()
        .single();
    if (error) throw error;
    writeProfileCache(data);
    return data;
}

export async function ensureCurrentProfile(user) {
    const cached = readProfileCache(user.id);
    if (cached) return cached;

    const { data: existing, error: selectError } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();

    if (selectError) throw selectError;

    if (existing) {
        writeProfileCache(existing);
        return existing;
    }

    const metadata = user.user_metadata ?? {};
    const base = (user.email?.split("@")[0] || `user_${user.id.slice(0, 8)}`)
        .replace(/[^a-zA-Z0-9_]/g, "_")
        .slice(0, 30);

    return createProfile({
        userId: user.id,
        username: metadata.username || base,
        displayName: metadata.display_name || metadata.full_name || base
    });
}

export async function getProfile(userId) {
    const cached = readProfileCache(userId);
    if (cached) return cached;

    const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .single();

    if (error) throw error;
    writeProfileCache(data);
    return data;
}

/*
 * 投稿者アイコンへカーソルを合わせた時などに、
 * 次に開くプロフィールを先に取得します。
 */
export async function updateProfile(userId, values) {
    const baseValues = {
        username: values.username,
        display_name: values.displayName,
        bio: values.bio ?? null,
        avatar_url: values.avatarUrl ?? null,
        header_url: values.headerUrl ?? null,
        city: values.city ?? null,
        is_private: Boolean(values.isPrivate)
    };

    let response = await supabase
        .from("profiles")
        .update({
            ...baseValues,
            theme_color: values.themeColor ?? undefined
        })
        .eq("id", userId)
        .select()
        .single();

    if (response.error && isPendingDatabaseFeature(response.error)) {
        response = await supabase
            .from("profiles")
            .update(baseValues)
            .eq("id", userId)
            .select()
            .single();
    }

    if (response.error) throw response.error;

    const updatedProfile = {
        ...response.data,
        theme_color:
            response.data?.theme_color ??
            values.themeColor ??
            "#2589ff"
    };

    clearProfileCache(userId);
    writeProfileCache(updatedProfile);

    /*
     * メッセージ一覧などのプロフィール一覧にも
     * 名前・画像変更を即時反映させます。
     */
    removeApiCacheByPrefix(`${API_CACHE_PREFIX}other-profiles:`);

    return updatedProfile;
}

export async function createPost({ userId, content, locationName = null, locationAddress = null, latitude = null, longitude = null, imageUrl = null, imageUrls = [], visibility = "public", communityId = null }) {
    content = validateText(content, 200, "投稿内容");
    if (!["public", "followers", "private"].includes(visibility)) throw new Error("公開範囲が正しくありません。");
    // 画像を選択した投稿で、URLが空のまま保存されることを防ぎます。
    if (!Array.isArray(imageUrls)) throw new Error("投稿画像のデータ形式が正しくありません。");
    const urls = imageUrls.length ? imageUrls : (imageUrl ? [imageUrl] : []);
    if (urls.length > 2 || urls.some(url => typeof url !== "string" || !/^https:\/\//i.test(url.trim()))) {
        throw new Error("投稿画像のURLを取得できませんでした。再度お試しください。");
    }
    const baseValues = {
        user_id: userId,
        community_id: communityId,
        content,
        image_url: urls[0] || null,
        image_urls: urls,
        location_name: locationName,
        location_address: locationAddress,
        latitude,
        longitude
    };

    const viaServer = await saveViaServer("POST", "/posts", {
        content,
        community_id: communityId,
        visibility,
        image_urls: urls,
        location_name: locationName,
        location_address: locationAddress,
        latitude,
        longitude
    });
    let saved = viaServer;
    if (!saved) {
        // 公開範囲・投稿先を省略した再登録は行わない。
        const response = await supabase.from("posts")
            .insert({ ...baseValues, visibility: communityId ? "public" : visibility })
            .select().single();
        if (response.error) throw response.error;
        saved = response.data;
    }

    removeApiCacheByPrefix(`${API_CACHE_PREFIX}timeline:`);
    removeApiCache(createCacheKey("user-posts", userId));
    return saved;
}

export async function uploadPostImage(userId, file) {
    if (!userId || !file) throw new Error("画像ファイルを確認できません。");
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!allowed.includes(file.type)) throw new Error("JPEG・PNG・WebP・GIF画像を選択してください。");
    if (file.size > 5 * 1024 * 1024) throw new Error("投稿画像は5MB以下にしてください。");

    const extension = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    const path = `${userId}/${crypto.randomUUID()}.${extension || "jpg"}`;
    const { error } = await supabase.storage
        .from("post-images")
        .upload(path, file, { cacheControl: "3600", upsert: false, contentType: file.type });
    if (error) throw error;

    const { data } = supabase.storage.from("post-images").getPublicUrl(path);
    if (!data?.publicUrl || !/^https:\/\//i.test(data.publicUrl)) {
        throw new Error("画像URLを取得できませんでした。");
    }
    return data.publicUrl;
}

export async function getTimelinePosts({ force = false, page = 0, pageSize = 30 } = {}) {
    const safePage = Math.max(0, Number(page) || 0);
    const safePageSize = Math.min(100, Math.max(1, Number(pageSize) || 30));
    const key = createCacheKey("timeline", safePage, safePageSize);

    return withRequestCache({
        key,
        ttl: TIMELINE_CACHE_TTL,
        force,
        loader: async () => {
            const { data, error } = await supabase
                .from("posts")
                .select("*, profiles:user_id(username, display_name, avatar_url)")
                .is("community_id", null)
                .order("created_at", { ascending: false })
                .range(safePage * safePageSize, (safePage + 1) * safePageSize - 1);

            if (error) throw error;
            return data ?? [];
        }
    });
}

export async function getUserPosts(userId, { force = false } = {}) {
    const key = createCacheKey("user-posts", userId);

    return withRequestCache({
        key,
        ttl: TIMELINE_CACHE_TTL,
        force,
        loader: async () => {
            const { data, error } = await supabase
                .from("posts")
                .select("*")
                .eq("user_id", userId)
                .is("community_id", null)
                .order("created_at", { ascending: false });

            if (error) throw error;
            return data ?? [];
        }
    });
}

/* ---------- 投稿の固定（1人1件まで。全体投稿だけ） ---------- */

/**
 * 投稿を固定する／固定を外す。
 * 固定すると、同じ人がほかに固定していた投稿は自動で外れます。
 * ※ Supabase で supabase/post_pin.sql を実行しておく必要があります
 */
export async function setPostPinned(userId, postId, pinned) {
    if (!userId || postId == null) throw new Error("投稿を確認できません。");
    if (pinned) {
        const { error: clearError } = await supabase
            .from("posts")
            .update({ pinned_at: null })
            .eq("user_id", userId)
            .is("community_id", null)
            .not("pinned_at", "is", null)
            .neq("id", postId);
        if (clearError && isPendingDatabaseFeature(clearError)) throw createPendingFeatureError("投稿の固定");
        if (clearError) throw clearError;
    }
    const { data, error } = await supabase
        .from("posts")
        .update({ pinned_at: pinned ? new Date().toISOString() : null })
        .eq("id", postId)
        .eq("user_id", userId)
        .select("*")
        .single();
    if (error && isPendingDatabaseFeature(error)) throw createPendingFeatureError("投稿の固定");
    if (error) throw error;
    removeApiCacheByPrefix(`${API_CACHE_PREFIX}timeline:`);
    removeApiCache(createCacheKey("user-posts", userId));
    removeApiCache(createCacheKey("pinned-post", userId));
    return data;
}

/** その人が固定している全体投稿（なければ null）。ホームで古い投稿でも一番上に出すため */
export async function getPinnedPost(userId, { force = false } = {}) {
    if (!userId) return null;
    return withRequestCache({
        key: createCacheKey("pinned-post", userId),
        ttl: TIMELINE_CACHE_TTL,
        force,
        loader: async () => {
            const { data, error } = await supabase
                .from("posts")
                .select("*, profiles:user_id(username, display_name, avatar_url)")
                .eq("user_id", userId)
                .is("community_id", null)
                .not("pinned_at", "is", null)
                .order("pinned_at", { ascending: false })
                .limit(1)
                .maybeSingle();
            if (error && isPendingDatabaseFeature(error)) return null; // SQL未実行のときは固定なし
            if (error) throw error;
            return data ?? null;
        }
    });
}

/** 投稿が固定されているか */
export function isPinnedPost(post) {
    return Boolean(post?.pinned_at);
}

export async function searchProfiles(keyword = '') {
    let query = supabase.from('profiles').select('*').order('display_name');
    const term = keyword.trim();
    if (term) query = query.or(`display_name.ilike.%${term}%,username.ilike.%${term}%,bio.ilike.%${term}%`);
    const { data, error } = await query.limit(30);
    if (error) throw error;
    return data ?? [];
}

export async function searchPosts(keyword = '') {
    let query = supabase
        .from('posts')
        .select('*, profiles:user_id(username, display_name, avatar_url)')
        .is("community_id", null)
                .order('created_at', { ascending: false });
    const term = keyword.trim();
    if (term) query = query.ilike('content', `%${term}%`);
    const { data, error } = await query.limit(40);
    if (error) throw error;
    return data ?? [];
}

export async function deletePost(postId, userId) {
    const { error } = await supabase
        .from("posts")
        .delete()
        .eq("id", postId)
        .eq("user_id", userId);

    if (error) throw error;

    removeApiCacheByPrefix(`${API_CACHE_PREFIX}timeline:`);
    removeApiCache(createCacheKey("user-posts", userId));
    removeApiCacheByPrefix(`${API_CACHE_PREFIX}liked-posts:`);
    removeApiCacheByPrefix(`${API_CACHE_PREFIX}saved-posts:`);
}

export async function updatePost(postId, userId, values) {
    if (Object.hasOwn(values, "content")) values = { ...values, content: validateText(values.content, 200, "投稿内容") };
    const { data, error } = await supabase
        .from("posts")
        .update(values)
        .eq("id", postId)
        .eq("user_id", userId)
        .select()
        .single();

    if (error) throw error;

    removeApiCacheByPrefix(`${API_CACHE_PREFIX}timeline:`);
    removeApiCache(createCacheKey("user-posts", userId));
    removeApiCacheByPrefix(`${API_CACHE_PREFIX}liked-posts:`);
    removeApiCacheByPrefix(`${API_CACHE_PREFIX}saved-posts:`);

    return data;
}

export async function createPlace({ userId, name, address, description = null, latitude = null, longitude = null, category = "その他", trafficType = null, startsAt = null, expiresAt = null }) {
    // 現在のDBではスポット情報を public.spots に保存します。
    // 画面側の住所は address、エリア名は city、説明は memo に対応します。
    const row = {
        name,
        category,
        address: address || null,
        memo: description,
        latitude,
        longitude
    };
    if (trafficType) row.traffic_type = trafficType;
    if (startsAt && expiresAt) Object.assign(row, { starts_at: startsAt, expires_at: expiresAt });

    let data = await saveViaServer("POST", "/spots", row);
    if (!data) {
        const result = await supabase
            .from("spots")
            .insert({ user_id: userId, ...row })
            .select()
            .single();

        if (result.error && isPendingDatabaseFeature(result.error)) {
            throw createPendingFeatureError("ピン追加機能");
        }
        if (result.error) throw result.error;
        data = result.data;
    }

    removeApiCache(createCacheKey("spots"));
    removeApiCache(createCacheKey("user-spots", userId));

    return {
        ...data,
        address: data.address || data.city,
        description: data.memo
    };
}

export async function getPlaces({ force = false } = {}) {
    const key = createCacheKey("spots");

    return withRequestCache({
        key,
        ttl: LIST_CACHE_TTL,
        force,
        loader: async () => {
            const { data, error } = await supabase
                .from("spots")
                .select("*, profiles:user_id(username, display_name)")
                .order("created_at", { ascending: false });

            if (error && isPendingDatabaseFeature(error)) return [];
            if (error) throw error;

            return (data ?? []).map((spot) => ({
                ...spot,
                address: spot.address || spot.city,
                description: spot.memo
            }));
        }
    });
}

export async function getOtherProfiles(currentUserId, { force = false } = {}) {
    const key = createCacheKey("other-profiles", currentUserId);

    return withRequestCache({
        key,
        ttl: MESSAGE_PROFILE_CACHE_TTL,
        force,
        loader: async () => {
            const { data, error } = await supabase
                .from("profiles")
                .select("*")
                .neq("id", currentUserId)
                .order("display_name")
                .limit(50);

            if (error) throw error;

            (data ?? []).forEach(writeProfileCache);
            return data ?? [];
        }
    });
}
export async function getMessages(userId, otherUserId) {
    const { data, error } = await supabase.from('messages').select('*')
      .or(`and(sender_id.eq.${userId},receiver_id.eq.${otherUserId}),and(sender_id.eq.${otherUserId},receiver_id.eq.${userId})`)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return data ?? [];
}
export async function sendMessage({ senderId, receiverId, content }) {
    content = validateText(content, 500, "メッセージ");
    const { data, error } = await supabase.from('messages').insert({ sender_id: senderId, receiver_id: receiverId, content }).select().single();
    if (error) throw error;
    return data;
}
export async function getUnreadMessageCount(userId) {
    const { count, error } = await supabase
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('receiver_id', userId)
        .eq('is_read', false);
    if (error) throw error;
    return count ?? 0;
}
export async function markConversationRead(userId, senderId) {
    const { error } = await supabase
        .from('messages')
        .update({ is_read: true, read_at: new Date().toISOString() })
        .eq('receiver_id', userId)
        .eq('sender_id', senderId)
        .eq('is_read', false);
    if (error) throw error;
}
// 新着メッセージの監視は 1 ユーザーにつき 1 本だけ作り、複数の画面部品（ヘッダー・ページ本体）で共有する。
// 同じ名前のチャンネルを 2 回作ると「subscribe() の後に callbacks を追加できない」エラーになるため。
// api.js は ?v=… の有無で別々に読み込まれることがあるので、置き場所はページ全体（globalThis）にする。
const incomingMessageWatchers = (globalThis.__okitoIncomingMessageWatchers ??= new Map());
export function subscribeToIncomingMessages(userId, callback) {
    let watcher = incomingMessageWatchers.get(userId);
    if (!watcher) {
        const callbacks = new Set();
        const channel = supabase.channel(`incoming-messages-${userId}`)
            .on('postgres_changes', {
                event: 'INSERT', schema: 'public', table: 'messages', filter: `receiver_id=eq.${userId}`
            }, (payload) => {
                callbacks.forEach((fn) => {
                    try { fn(payload); } catch (error) { console.warn('新着メッセージの処理に失敗しました。', error); }
                });
            })
            .subscribe();
        watcher = { channel, callbacks };
        incomingMessageWatchers.set(userId, watcher);
    }
    watcher.callbacks.add(callback);
    return () => {
        watcher.callbacks.delete(callback);
        if (watcher.callbacks.size === 0) {
            supabase.removeChannel(watcher.channel);
            incomingMessageWatchers.delete(userId);
        }
    };
}
export async function getCommunities() {
    const { data, error } = await supabase.from('communities').select('*, profiles:owner_id(username, display_name)').order('created_at', { ascending: false });
    if (error) throw error;
    return data ?? [];
}
export async function createCommunity({ ownerId, name, description }) {
    const { data, error } = await supabase.from('communities').insert({ owner_id: ownerId, name, description }).select().single();
    if (error) throw error;
    await supabase.from('community_members').insert({ community_id: data.id, user_id: ownerId });
    return data;
}
// （旧 joinCommunity は、下のコミュニティ機能版に置き換えました）

// ========================================
// プロフィール拡張機能（Supabase）
// ========================================

export async function getProfileByUsername(username) {
    const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('username', username)
        .single();
    if (error) throw error;
    return data;
}

export async function getFollowState(currentUserId, targetUserId) {
    const [followingResult, followerResult] = await Promise.all([
        supabase.from("follows").select("*").eq("follower_id", currentUserId).eq("following_id", targetUserId).maybeSingle(),
        supabase.from("follows").select("*").eq("follower_id", targetUserId).eq("following_id", currentUserId).maybeSingle()
    ]);

    if (
        isPendingDatabaseFeature(followingResult.error) ||
        isPendingDatabaseFeature(followerResult.error)
    ) {
        return {
            isFollowing: false,
            isFollower: false,
            isMutual: false,
            databasePending: true
        };
    }

    if (followingResult.error) throw followingResult.error;
    if (followerResult.error) throw followerResult.error;

    return {
        isFollowing: Boolean(followingResult.data),
        isFollower: Boolean(followerResult.data),
        isMutual: Boolean(followingResult.data && followerResult.data),
        databasePending: false
    };
}

export async function followUser(followerId, followingId) {
    const { error } = await supabase.from("follows").upsert(
        { follower_id: followerId, following_id: followingId },
        { onConflict: "follower_id,following_id" }
    );

    if (error && isPendingDatabaseFeature(error)) {
        throw createPendingFeatureError("フォロー機能");
    }
    if (error) throw error;

    removeApiCache(createCacheKey("following", followerId));
    removeApiCache(createCacheKey("followers", followingId));
    removeApiCache(createCacheKey("following", followingId));
    removeApiCache(createCacheKey("followers", followerId));
}

export async function unfollowUser(followerId, followingId) {
    const { error } = await supabase.from("follows").delete()
        .eq("follower_id", followerId)
        .eq("following_id", followingId);

    if (error && isPendingDatabaseFeature(error)) {
        throw createPendingFeatureError("フォロー機能");
    }
    if (error) throw error;

    removeApiCache(createCacheKey("following", followerId));
    removeApiCache(createCacheKey("followers", followingId));
    removeApiCache(createCacheKey("following", followingId));
    removeApiCache(createCacheKey("followers", followerId));
}

export async function getFollowing(userId, { force = false } = {}) {
    const key = createCacheKey("following", userId);

    return withRequestCache({
        key,
        ttl: LIST_CACHE_TTL,
        force,
        loader: async () => {
            const { data, error } = await supabase
                .from("follows")
                .select("created_at, profile:following_id(*)")
                .eq("follower_id", userId)
                .order("created_at", { ascending: false });

            if (error && isPendingDatabaseFeature(error)) return [];
            if (error) throw error;

            const profiles =
                (data ?? [])
                    .map((row) => row.profile)
                    .filter(Boolean);

            profiles.forEach(writeProfileCache);
            return profiles;
        }
    });
}

export async function getFollowers(userId, { force = false } = {}) {
    const key = createCacheKey("followers", userId);

    return withRequestCache({
        key,
        ttl: LIST_CACHE_TTL,
        force,
        loader: async () => {
            const { data, error } = await supabase
                .from("follows")
                .select("created_at, profile:follower_id(*)")
                .eq("following_id", userId)
                .order("created_at", { ascending: false });

            if (error && isPendingDatabaseFeature(error)) return [];
            if (error) throw error;

            const profiles =
                (data ?? [])
                    .map((row) => row.profile)
                    .filter(Boolean);

            profiles.forEach(writeProfileCache);
            return profiles;
        }
    });
}

export async function getMutualFollows(userId) {
    const [following, followers] = await Promise.all([getFollowing(userId), getFollowers(userId)]);
    const followerIds = new Set(followers.map(profile => profile.id));
    return following.filter(profile => followerIds.has(profile.id));
}


export async function getPostEngagement(postIds, userId) {
    const ids = [...new Set((postIds || []).filter(Boolean))];
    if (!ids.length) {
        return { likedIds: new Set(), savedIds: new Set(), likeCounts: new Map() };
    }

    const [likesResult, bookmarksResult] = await Promise.all([
        supabase.from("likes").select("user_id,post_id").in("post_id", ids),
        userId
            ? supabase.from("bookmarks").select("user_id,post_id").eq("user_id", userId).in("post_id", ids)
            : Promise.resolve({ data: [], error: null })
    ]);

    if (likesResult.error) throw likesResult.error;
    if (bookmarksResult.error) throw bookmarksResult.error;

    const likedIds = new Set();
    const savedIds = new Set();
    const likeCounts = new Map(ids.map(id => [id, 0]));

    for (const row of likesResult.data || []) {
        likeCounts.set(row.post_id, (likeCounts.get(row.post_id) || 0) + 1);
        if (userId && row.user_id === userId) likedIds.add(row.post_id);
    }

    for (const row of bookmarksResult.data || []) {
        savedIds.add(row.post_id);
    }

    return { likedIds, savedIds, likeCounts };
}

export async function getPostLikeCount(postId) {
    const { count, error } = await supabase.from('likes').select('*', { count: 'exact', head: true }).eq('post_id', postId);
    if (error) throw error;
    return count ?? 0;
}

export async function getLikedPosts(userId, { force = false } = {}) {
    const key = createCacheKey("liked-posts", userId);

    return withRequestCache({
        key,
        ttl: LIST_CACHE_TTL,
        force,
        loader: async () => {
            const { data, error } = await supabase
                .from("likes")
                .select("created_at, post:post_id(*, profiles:user_id(username,display_name,avatar_url))")
                .eq("user_id", userId)
                .order("created_at", { ascending: false });

            if (error && isPendingDatabaseFeature(error)) return [];
            if (error) throw error;

            return (data ?? []).map((row) => row.post).filter(post => post && post.community_id == null);
        }
    });
}

export async function getSavedPosts(userId, { force = false } = {}) {
    const key = createCacheKey("saved-posts", userId);

    return withRequestCache({
        key,
        ttl: LIST_CACHE_TTL,
        force,
        loader: async () => {
            const { data, error } = await supabase
                .from("bookmarks")
                .select("created_at, post:post_id(*, profiles:user_id(username,display_name,avatar_url))")
                .eq("user_id", userId)
                .order("created_at", { ascending: false });

            if (error && isPendingDatabaseFeature(error)) return [];
            if (error) throw error;

            return (data ?? []).map((row) => row.post).filter(post => post && post.community_id == null);
        }
    });
}

export async function setPostLiked(userId, postId, liked) {
    const query = liked
        ? supabase.from("likes").upsert(
            { user_id: userId, post_id: postId },
            { onConflict: "user_id,post_id" }
        )
        : supabase.from("likes").delete()
            .eq("user_id", userId)
            .eq("post_id", postId);

    const { error } = await query;
    if (error && isPendingDatabaseFeature(error)) {
        throw createPendingFeatureError("いいね機能");
    }
    if (error) throw error;

    removeApiCache(createCacheKey("liked-posts", userId));
    removeApiCacheByPrefix(`${API_CACHE_PREFIX}timeline:`);
    removeApiCacheByPrefix(`${API_CACHE_PREFIX}user-posts:`);
}

export async function setPostSaved(userId, postId, saved) {
    const query = saved
        ? supabase.from("bookmarks").upsert(
            { user_id: userId, post_id: postId },
            { onConflict: "user_id,post_id" }
        )
        : supabase.from("bookmarks").delete()
            .eq("user_id", userId)
            .eq("post_id", postId);

    const { error } = await query;
    if (error && isPendingDatabaseFeature(error)) {
        throw createPendingFeatureError("保存機能");
    }
    if (error) throw error;

    removeApiCache(createCacheKey("saved-posts", userId));
}

export async function getUserPlaces(userId) {
    const { data, error } = await supabase
        .from("spots")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });

    if (error) throw error;

    return (data ?? []).map((spot) => ({
        ...spot,
        address: spot.city,
        description: spot.memo
    }));
}

export async function deletePlace(placeId, userId) {
    const { error } = await supabase
        .from("spots")
        .delete()
        .eq("id", placeId)
        .eq("user_id", userId);

    if (error) throw error;

    removeApiCache(createCacheKey("spots"));
    removeApiCache(createCacheKey("user-spots", userId));
}

export async function getProfileSettings(userId, { force = false } = {}) {
    const key = createCacheKey("profile-settings", userId);

    return withRequestCache({
        key,
        ttl: LIST_CACHE_TTL,
        force,
        loader: async () => {
            const { data, error } = await supabase
                .from("profile_settings")
                .select("*")
                .eq("user_id", userId)
                .maybeSingle();

            if (error && isPendingDatabaseFeature(error)) {
                return {
                    user_id: userId,
                    location_sharing: false,
                    databasePending: true
                };
            }

            if (error) throw error;

            return data ?? {
                user_id: userId,
                location_sharing: false,
                databasePending: false
            };
        }
    });
}

export async function saveProfileSettings(userId, values) {
    const { data, error } = await supabase
        .from("profile_settings")
        .upsert({
            user_id: userId,
            location_sharing: Boolean(values.locationSharing),
            updated_at: new Date().toISOString()
        }, { onConflict: "user_id" })
        .select()
        .single();

    if (error && isPendingDatabaseFeature(error)) {
        throw createPendingFeatureError("プロフィール設定");
    }
    if (error) throw error;

    removeApiCache(createCacheKey("profile-settings", userId));
    return data;
}

export async function getLocationShareTargets(ownerId, { force = false } = {}) {
    const key = createCacheKey("location-share-targets", ownerId);

    return withRequestCache({
        key,
        ttl: LIST_CACHE_TTL,
        force,
        loader: async () => {
            const { data, error } = await supabase
                .from("location_shares")
                .select("profile:shared_with_user_id(*)")
                .eq("user_id", ownerId);

            if (error && isPendingDatabaseFeature(error)) return [];
            if (error) throw error;

            const profiles =
                (data ?? [])
                    .map((row) => row.profile)
                    .filter(Boolean);

            profiles.forEach(writeProfileCache);
            return profiles;
        }
    });
}

export async function replaceLocationShareTargets(ownerId, targetIds) {
    // マイページ・ほかのページに古い共有相手が残らないようにする
    removeApiCache(createCacheKey("location-share-targets", ownerId));
    const { error: deleteError } = await supabase
        .from("location_shares")
        .delete()
        .eq("user_id", ownerId);

    if (deleteError && isPendingDatabaseFeature(deleteError)) {
        throw createPendingFeatureError("位置情報共有");
    }
    if (deleteError) throw deleteError;

    const uniqueIds = [...new Set(targetIds)]
        .filter(id => id && id !== ownerId);

    if (!uniqueIds.length) return;

    const { error } = await supabase
        .from("location_shares")
        .insert(
            uniqueIds.map(id => ({
                user_id: ownerId,
                shared_with_user_id: id
            }))
        );

    if (error && isPendingDatabaseFeature(error)) {
        throw createPendingFeatureError("位置情報共有");
    }
    if (error) throw error;
}


// 既存の公開画像用Storageをプロフィール画像にも利用
export async function uploadProfileImage(userId, file) {
    return uploadPostImage(userId, file);
}

// マイページのコメント機能（post_comments テーブル）
export async function getPostCommentCounts(postIds) {
    const ids = [...new Set((postIds || []).filter(Boolean))];
    const counts = new Map(ids.map(id => [id, 0]));
    if (!ids.length) return counts;
    const { data, error } = await supabase
        .from('post_comments')
        .select('post_id')
        .in('post_id', ids);
    if (error) throw error;
    for (const row of data || []) {
        counts.set(row.post_id, (counts.get(row.post_id) || 0) + 1);
    }
    return counts;
}

export async function getPostComments(postId) {
    const { data, error } = await supabase
        .from('post_comments')
        .select('id, post_id, user_id, content, created_at')
        .eq('post_id', postId)
        .order('created_at', { ascending: true });
    if (error) throw error;
    const comments = data || [];
    const ids = [...new Set(comments.map(comment => comment.user_id).filter(Boolean))];
    if (!ids.length) return comments;
    const { data: profiles, error: profileError } = await supabase
        .from('profiles')
        .select('id, username, display_name, avatar_url')
        .in('id', ids);
    if (profileError) throw profileError;
    const profileById = new Map((profiles || []).map(profile => [profile.id, profile]));
    return comments.map(comment => ({
        ...comment,
        profiles: profileById.get(comment.user_id) || null
    }));
}

export async function addPostComment(postId, userId, content) {
    const message = validateText(content, 500, "コメント");
    const { data, error } = await supabase
        .from('post_comments')
        .insert({ post_id: postId, user_id: userId, content: message })
        .select()
        .single();
    if (error) throw error;
    return data;
}

/* ===== コミュニティ機能（4ページ版）に必要な API。以下を追記 ===== */
export const MAX_POST_IMAGES = 4;

export async function uploadImage(bucket, userId, file, maxMb = 5) {
    if (!userId || !file) throw new Error("画像ファイルを確認できません。");
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!allowed.includes(file.type)) throw new Error("JPEG・PNG・WebP・GIF画像を選択してください。");
    if (file.size > maxMb * 1024 * 1024) throw new Error(`画像は${maxMb}MB以下にしてください。`);

    const extension = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    const path = `${userId}/${crypto.randomUUID()}.${extension || "jpg"}`;
    const { error } = await supabase.storage
        .from(bucket)
        .upload(path, file, { cacheControl: "3600", upsert: false, contentType: file.type });
    if (error) throw error;

    const { data } = supabase.storage.from(bucket).getPublicUrl(path);
    if (!data?.publicUrl) throw new Error("画像URLを取得できませんでした。");
    return data.publicUrl;
}



/* ========================================
   コミュニティ
======================================== */

const COMMUNITY_SELECT =
    "*, category:category_id(id,name), owner:owner_id(id,username,display_name,avatar_url), " +
    "members:community_members(count), posts(count)";

function normalizeCommunity(row) {
    return {
        ...row,
        categoryName: row.category?.name || "その他",
        ownerName: row.owner?.display_name || row.owner?.username || "管理者",
        memberCount: row.members?.[0]?.count ?? 0,
        postCount: row.posts?.[0]?.count ?? 0
    };
}

export async function getCategories() {
    const { data, error } = await supabase.from("categories").select("id,name").order("name");
    if (error) throw error;
    return data ?? [];
}

export async function listCommunities() {
    const { data, error } = await supabase
        .from("communities")
        .select(COMMUNITY_SELECT)
        .eq("members.status", "approved")
        .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(normalizeCommunity);
}

export async function getCommunity(communityId) {
    const { data, error } = await supabase
        .from("communities")
        .select(COMMUNITY_SELECT)
        .eq("id", communityId)
        .eq("members.status", "approved")
        .maybeSingle();
    if (error) throw error;
    return data ? normalizeCommunity(data) : null;
}

/** 自分の参加状況 { [communityId]: { role, status } } */
export async function getMyMemberships(userId) {
    const { data, error } = await supabase
        .from("community_members")
        .select("community_id, role, status")
        .eq("user_id", userId);
    if (error) throw error;
    return Object.fromEntries((data ?? []).map((row) => [row.community_id, row]));
}

export async function getCommunityMembers(communityId, status = "approved") {
    const { data, error } = await supabase
        .from("community_members")
        .select("community_id, user_id, role, status, joined_at, profile:user_id(id,username,display_name,avatar_url,bio,city)")
        .eq("community_id", communityId)
        .eq("status", status)
        .order("joined_at", { ascending: true });
    if (error) throw error;
    return data ?? [];
}

/** 公開 → 即参加 / 承認制・非公開 → 申請(pending)。結果の status を返す */
export async function joinCommunity(community, userId) {
    const status = community.visibility === "public" ? "approved" : "pending";
    const { error } = await supabase
        .from("community_members")
        .insert({ community_id: community.id, user_id: userId, role: "member", status });
    if (error) throw error;
    return status;
}

export async function leaveCommunity(communityId, userId) {
    const { error } = await supabase
        .from("community_members")
        .delete()
        .eq("community_id", communityId)
        .eq("user_id", userId);
    if (error) throw error;
}

export async function createCommunityRecord({ ownerId, name, description, categoryName, visibility, rules, iconEmoji, iconUrl = null, headerUrl = null }) {
    const { data: category, error: categoryError } = await supabase
        .from("categories").select("id").eq("name", categoryName).maybeSingle();
    if (categoryError) throw categoryError;
    if (!category) throw new Error(`カテゴリ「${categoryName}」がありません。supabase/setup.sql を実行してください。`);

    const { data, error } = await supabase
        .from("communities")
        .insert({
            owner_id: ownerId, name, description, category_id: category.id,
            visibility, is_private: visibility === "private",
            rules, icon_emoji: iconEmoji, icon_url: iconUrl, header_url: headerUrl
        })
        .select("id").single();
    if (error) throw error;

    const { error: memberError } = await supabase
        .from("community_members")
        .insert({ community_id: data.id, user_id: ownerId, role: "owner", status: "approved" });
    if (memberError) {
        await supabase.from("communities").delete().eq("id", data.id);
        throw memberError;
    }
    return data;
}

export async function updateCommunityRecord(communityId, values) {
    const patch = { updated_at: new Date().toISOString() };
    if (values.name !== undefined) patch.name = values.name;
    if (values.description !== undefined) patch.description = values.description;
    if (values.rules !== undefined) patch.rules = values.rules;
    if (values.iconEmoji !== undefined) patch.icon_emoji = values.iconEmoji;
    if (values.iconUrl !== undefined) patch.icon_url = values.iconUrl;
    if (values.headerUrl !== undefined) patch.header_url = values.headerUrl;
    if (values.visibility !== undefined) {
        patch.visibility = values.visibility;
        patch.is_private = values.visibility === "private";
    }
    if (values.categoryName !== undefined) {
        const { data: category, error: categoryError } = await supabase
            .from("categories").select("id").eq("name", values.categoryName).maybeSingle();
        if (categoryError) throw categoryError;
        if (category) patch.category_id = category.id;
    }
    const { data, error } = await supabase
        .from("communities").update(patch).eq("id", communityId).select("id").single();
    if (error) throw error;
    return data;
}

/** 関連データを先に消してからコミュニティを削除する（外部キー制約のため） */
export async function deleteCommunityRecord(communityId) {
    const { data: posts, error: postError } = await supabase
        .from("posts").select("id").eq("community_id", communityId);
    if (postError) throw postError;
    const postIds = (posts ?? []).map((post) => post.id);
    if (postIds.length) {
        for (const table of ["post_comments", "likes", "bookmarks"]) {
            const { error } = await supabase.from(table).delete().in("post_id", postIds);
            if (error) throw error;
        }
        const { error } = await supabase.from("posts").delete().in("id", postIds);
        if (error) throw error;
    }
    for (const table of ["community_location_shares", "community_keywords", "community_members"]) {
        const { error } = await supabase.from(table).delete().eq("community_id", communityId);
        if (error) throw error;
    }
    const { error } = await supabase.from("communities").delete().eq("id", communityId);
    if (error) throw error;
}

export async function setMemberStatus(communityId, userId, status) {
    const { error } = await supabase
        .from("community_members").update({ status })
        .eq("community_id", communityId).eq("user_id", userId);
    if (error) throw error;
}

export async function setMemberRole(communityId, userId, role) {
    const { error } = await supabase
        .from("community_members").update({ role })
        .eq("community_id", communityId).eq("user_id", userId);
    if (error) throw error;
}

/* ---------- コミュニティ投稿・コメント ---------- */

/** 投稿 + いいね数 + 自分のいいね/保存 + コメントをまとめて取得 */
export async function getCommunityPosts(communityId, userId) {
    const { data: posts, error } = await supabase
        .from("posts")
        .select("*, profiles:user_id(username, display_name, avatar_url)")
        .eq("community_id", communityId)
        .order("created_at", { ascending: false })
        .limit(200);
    if (error) throw error;
    const rows = posts ?? [];
    if (!rows.length) return [];

    const ids = rows.map((post) => post.id);
    const [engagement, commentResult] = await Promise.all([
        getPostEngagement(ids, userId),
        supabase.from("post_comments").select("id, post_id, user_id, content, created_at")
            .in("post_id", ids).order("created_at", { ascending: true })
    ]);
    if (commentResult.error) throw commentResult.error;
    const comments = commentResult.data ?? [];
    const authorIds = [...new Set(comments.map(c => c.user_id).filter(Boolean))];
    const authors = authorIds.length ? await supabase.from("profiles").select("id, username, display_name, avatar_url").in("id", authorIds) : { data: [], error: null };
    if (authors.error) throw authors.error;
    const byAuthor = new Map((authors.data ?? []).map(p => [p.id, p]));
    const commentsByPost = new Map();
    for (const comment of comments) {
        if (!commentsByPost.has(comment.post_id)) commentsByPost.set(comment.post_id, []);
        commentsByPost.get(comment.post_id).push({ ...comment, profiles: byAuthor.get(comment.user_id) ?? null });
    }
    return rows.map((post) => ({
        ...post,
        likeCount: engagement.likeCounts.get(post.id) || 0,
        liked: engagement.likedIds.has(post.id),
        saved: engagement.savedIds.has(post.id),
        comments: commentsByPost.get(post.id) ?? []
    }));
}

export async function addComment({ postId, userId, content }) {
    const comment = await addPostComment(postId, userId, content);
    const { data: profile, error } = await supabase.from("profiles").select("id, username, display_name, avatar_url").eq("id", userId).maybeSingle();
    return { ...comment, profiles: error ? null : profile };
}

/* ---------- コミュニティ内の位置共有（現在地の追跡） ---------- */

/** 位置情報の有効期間。更新が止まる（ページを閉じる等）と、この時間で自動的に消える */
export const LOCATION_SHARE_TTL_MINUTES = 30;

export async function upsertCommunityLocation({ communityId, userId, label, latitude, longitude }) {
    const viaServer = await saveViaServer("PUT", "/community-location", {
        community_id: communityId, label: label || "現在地", latitude, longitude
    });
    if (viaServer) return;
    const now = new Date();
    const { error } = await supabase
        .from("community_location_shares")
        .upsert({
            community_id: communityId,
            user_id: userId,
            label: label || "現在地",
            latitude,
            longitude,
            updated_at: now.toISOString(),
            expires_at: new Date(now.getTime() + LOCATION_SHARE_TTL_MINUTES * 60000).toISOString()
        }, { onConflict: "community_id,user_id" });
    if (error) throw error;
}

export async function stopCommunityLocation(communityId, userId) {
    const { error } = await supabase
        .from("community_location_shares")
        .delete()
        .eq("community_id", communityId)
        .eq("user_id", userId);
    if (error) throw error;
}

/** 有効期限内の共有位置（自分を含む）。RLSによりコミュニティの参加者だけが読める */
export async function getCommunityLocations(communityId) {
    const { data, error } = await supabase
        .from("community_location_shares")
        .select("*, profile:user_id(id,username,display_name,avatar_url)")
        .eq("community_id", communityId)
        .gt("expires_at", new Date().toISOString());
    if (error) throw error;
    return data ?? [];
}

export async function deleteComment(commentId) {
    const { error } = await supabase.from("post_comments").delete().eq("id", commentId);
    if (error) throw error;
}

export function uploadCommunityImage(userId, file) {
    return uploadImage("community-images", userId, file, 2);
}

/* ---------- 位置情報共有ページの現在地 ---------- */

export async function saveLiveLocation(userId, latitude, longitude) {
    const viaServer = await saveViaServer("PUT", "/live-location", { latitude, longitude });
    if (viaServer) return;
    const { error } = await supabase.from("live_locations").upsert(
        { user_id: userId, latitude, longitude, updated_at: new Date().toISOString() },
        { onConflict: "user_id" }
    );
    if (error) throw error;
}

/*
 * プロフィールページへのリンクの ? 以降を作る。
 * URL に中身のID（長い英数字）を出さないよう、ユーザー名があればユーザー名を使う。
 *   profileQuery({ username: 'taro' })        → 'username=taro'
 *   profileQuery({}, 'xxxxxxxx-xxxx-…')       → 'userId=…'（ユーザー名が分からないときだけ）
 */
export function profileQuery(profile, fallbackId) {
  const username = profile?.username;
  if (username && /^[A-Za-z0-9_]{1,30}$/.test(username)) return `username=${encodeURIComponent(username)}`;
  const id = fallbackId ?? profile?.id;
  return id ? `userId=${encodeURIComponent(id)}` : '';
}

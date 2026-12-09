/*
 * 新規登録で使えるメールアドレスのドメイン
 *  - ここに書いたドメインのメールアドレスだけ登録できます（大文字・小文字は区別しません）
 *  - 追加・削除するときは、supabase/email_domain_check.sql の一覧も同じように直してください
 *    （ブラウザ側のチェックはすり抜けられるため、データベース側でも止めています）
 */
export const ALLOWED_EMAIL_DOMAINS = [
  // 学校
  'kbc.stu.ac.jp', 'kbcgroup.ac.jp',
  // Google
  'gmail.com', 'googlemail.com',
  // Yahoo!
  'yahoo.co.jp', 'ymail.ne.jp',
  // Apple
  'icloud.com', 'me.com', 'mac.com',
  // Microsoft
  'outlook.com', 'outlook.jp', 'hotmail.com', 'hotmail.co.jp', 'live.jp',
  // 携帯会社
  'docomo.ne.jp', 'au.com', 'ezweb.ne.jp', 'softbank.ne.jp', 'i.softbank.jp',
  'ymobile.ne.jp', 'rakumail.jp'
];

/** メールアドレスのドメイン部分（@より後ろ）を小文字で返す */
export function emailDomain(email) {
  const value = String(email || '').trim().toLowerCase();
  const at = value.lastIndexOf('@');
  return at > 0 ? value.slice(at + 1) : '';
}

/** 登録できるメールアドレスか */
export function isAllowedEmail(email) {
  return ALLOWED_EMAIL_DOMAINS.includes(emailDomain(email));
}

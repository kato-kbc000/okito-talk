-- =====================================================================
-- 新規登録できるメールアドレスのドメインを制限する（2026-12-09）
-- Supabase の SQL Editor に貼り付けて、1回だけ実行してください（何回実行しても大丈夫）。
--
-- ・一覧にないドメインで登録しようとすると、登録そのものが失敗します
-- ・すでに登録済みのユーザーには影響しません
-- ・ドメインを増やす／減らすときは、下の一覧と front/js/email-policy.js の両方を直してください
-- =====================================================================

create or replace function public.check_signup_email_domain()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  allowed text[] := array[
    'kbc.stu.ac.jp', 'kbcgroup.ac.jp',
    'gmail.com', 'googlemail.com',
    'yahoo.co.jp', 'ymail.ne.jp',
    'icloud.com', 'me.com', 'mac.com',
    'outlook.com', 'outlook.jp', 'hotmail.com', 'hotmail.co.jp', 'live.jp',
    'docomo.ne.jp', 'au.com', 'ezweb.ne.jp', 'softbank.ne.jp', 'i.softbank.jp',
    'ymobile.ne.jp', 'rakumail.jp'
  ];
  domain text;
begin
  -- 電話番号や外部ログインなど、メールアドレスがない登録はそのまま通す
  if new.email is null or new.email = '' then
    return new;
  end if;
  domain := lower(split_part(new.email, '@', 2));
  if not (domain = any(allowed)) then
    raise exception 'email_domain_not_allowed: %', domain
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists check_signup_email_domain on auth.users;
create trigger check_signup_email_domain
  before insert on auth.users
  for each row execute function public.check_signup_email_domain();

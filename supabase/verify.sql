-- =====================================================================
-- setup.sql を実行したあとの「点検用」SQL（読み取り専用・何も変更しません）
-- SQL Editor に貼って Run すると、結果が 1 つの表で出ます。
-- result 列が NG の行があれば、その detail を見て setup.sql をもう一度実行してください。
-- =====================================================================
with
need_tables(t) as (values
  ('profiles'),('categories'),('communities'),('posts'),('community_members'),('community_keywords'),
  ('follows'),('likes'),('bookmarks'),('location_shares'),('spots'),('messages'),('profile_settings'),
  ('community_location_shares'),('comments'),('notifications')),
need_cols(t,c) as (values
  ('posts','image_urls'),('posts','visibility'),('posts','community_id'),
  ('communities','rules'),('communities','icon_emoji'),('communities','visibility'),('communities','header_url'),
  ('comments','image_url'),('spots','address'),('profiles','theme_color'),('profiles','updated_at'),
  ('community_members','status'),('community_location_shares','expires_at')),
need_funcs(f) as (values
  ('is_community_member'),('community_visibility'),('community_owner_id'),('is_community_manager'),
  ('can_read_community'),('is_following'),('can_read_post')),
need_buckets(b) as (values ('post-images'),('community-images'),('profile-images'))
select * from (
  select 1 as ord, 'テーブル: '||t as check_name,
         case when to_regclass('public.'||t) is not null then 'OK' else 'NG' end as result,
         case when to_regclass('public.'||t) is not null then '' else '無い → setup.sql を実行' end as detail
  from need_tables
  union all
  select 2, 'RLS有効: '||t,
         case when exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
                           where n.nspname='public' and c.relname=t and c.relrowsecurity) then 'OK' else 'NG' end,
         ''
  from need_tables where to_regclass('public.'||t) is not null
  union all
  select 3, 'ポリシー数: '||t,
         case when (select count(*) from pg_policies where schemaname='public' and tablename=t) > 0 then 'OK' else 'NG' end,
         (select count(*) from pg_policies where schemaname='public' and tablename=t)||' 件'
  from need_tables where to_regclass('public.'||t) is not null
  union all
  select 4, '列: '||t||'.'||c,
         case when exists (select 1 from information_schema.columns where table_schema='public' and table_name=t and column_name=c) then 'OK' else 'NG' end,
         ''
  from need_cols
  union all
  select 5, '関数: '||f,
         case when exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=f) then 'OK' else 'NG' end,
         ''
  from need_funcs
  union all
  select 6, 'バケット: '||b,
         case when exists (select 1 from storage.buckets where id=b) then 'OK' else 'NG' end,
         coalesce((select case when public then '公開' else '非公開' end from storage.buckets where id=b),'')
  from need_buckets
  union all
  select 7, 'Realtime: messages',
         case when exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='messages') then 'OK' else 'NG' end,
         '新着メッセージのリアルタイム通知に必要'
  union all
  select 8, 'カテゴリの初期データ',
         case when (select count(*) from public.categories) >= 10 then 'OK' else 'NG' end,
         (select count(*) from public.categories)||' 件'
) r
order by ord, check_name;

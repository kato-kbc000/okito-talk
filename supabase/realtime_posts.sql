-- =====================================================================
-- コミュニティの投稿を、更新しなくてもすぐ表示するための設定（2026-12-09）
-- Supabase の SQL Editor に貼り付けて、1回だけ実行してください（何回実行しても大丈夫）。
-- posts テーブルの変更を Realtime（変更の通知）で画面に届けます。
-- 見られる投稿の範囲は、これまでどおり RLS（権限）で決まります。
-- ※実行しなくても、画面は15秒ごとに新しい投稿を確認します（自分の投稿は送ったらすぐ出ます）
-- =====================================================================
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'posts'
  ) then
    alter publication supabase_realtime add table public.posts;
  end if;
end $$;

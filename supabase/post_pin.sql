-- =====================================================================
-- 投稿の固定（2026-12-09）
-- Supabase の SQL Editor に貼り付けて、1回だけ実行してください（何回実行しても大丈夫）。
--
-- ・posts に「固定した日時」の列を追加します（空なら固定なし）
-- ・1人が固定できる全体投稿は1件まで（データベースでも2件目は入らない）
-- ・固定・固定解除は投稿した本人だけ（投稿の編集と同じ権限）
-- =====================================================================

alter table public.posts add column if not exists pinned_at timestamptz;

-- 同じ人の「固定中の全体投稿」は1件まで
create unique index if not exists posts_one_pinned_per_user
  on public.posts (user_id)
  where pinned_at is not null and community_id is null;

-- マイページで固定投稿をすぐ探せるように
create index if not exists posts_user_pinned_idx
  on public.posts (user_id, pinned_at desc)
  where pinned_at is not null;

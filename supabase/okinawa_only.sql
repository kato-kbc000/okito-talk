-- =====================================================================
-- 位置情報を沖縄県内だけに制限する（2026-12-09）
-- Supabase の SQL Editor に貼り付けて、1回だけ実行してください。
-- 何回実行しても大丈夫です。
--
-- 範囲：北緯24.0〜27.2°・東経122.9〜131.4°
--       ただし辺戸岬より東（東経128.33°以上）で北緯26.95°より北は県外
--       （与論島・沖永良部島など奄美群島＝鹿児島県を除くため）
-- 既に登録済みのデータはチェックしません（not valid）。今後の登録・更新だけ止めます。
-- =====================================================================

create or replace function public.is_okinawa_coordinate(lat double precision, lng double precision)
returns boolean
language sql
immutable
as $$
  select lat between 24.0 and 27.2
     and lng between 122.9 and 131.4
     and not (lng >= 128.33 and lat > 26.95);
$$;

do $$
declare
  t text;
begin
  foreach t in array array['spots', 'posts', 'live_locations', 'community_location_shares'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I drop constraint if exists %I', t, t || '_okinawa_coordinates');
      execute format(
        'alter table public.%I add constraint %I check ((latitude is null and longitude is null) or public.is_okinawa_coordinate(latitude, longitude)) not valid',
        t, t || '_okinawa_coordinates'
      );
    end if;
  end loop;
end $$;

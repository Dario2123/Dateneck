-- Read-only validation of the provisional view.
select minutes_status,count(*) from pitchapi.player_match_review_v1 group by 1;
select topspeed_status,count(*) from pitchapi.player_match_review_v1 group by 1;
select count(*) n,count(*) filter(where review_minutes is not null) reviewable,count(*) filter(where review_minutes is not null and has_advanced) reviewable_advanced,count(*) filter(where review_basic ? 'physical_metrics_topspeed') speed_leak,count(*) filter(where review_minutes is not null and review_minutes<>basic_minutes) bad_minutes,count(*) filter(where minutes_status='minutes_unverified' and review_minutes is not null) bad_fallback from pitchapi.player_match_review_v1;
select c.reloptions,has_table_privilege('anon',c.oid,'select') anon_select,has_table_privilege('authenticated',c.oid,'select') auth_select from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='pitchapi' and c.relname='player_match_review_v1';

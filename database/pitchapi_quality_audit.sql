-- Read-only quality audit, PitchAPI private schema.
select phase,last_error,last_tick from pitchapi.cloud_run;
select state,count(*) from pitchapi.cloud_jobs group by state;
select state,count(*) from pitchapi.cloud_fixtures group by state;
select l.name,count(*) planned,count(*) filter(where f.state='done') imported,count(*) filter(where f.state='blocked') blocked from pitchapi.cloud_fixtures f join pitchapi.leagues l on l.id=f.fixture->>'leagueId' group by l.name order by l.name;
select match_id,error from pitchapi.cloud_fixtures where state='blocked';
select route,state,error from pitchapi.cloud_jobs where state<>'done';
select count(*) jobs,count(distinct object_path) distinct_paths,count(*) filter(where o.id is null) missing_cache from pitchapi.cloud_jobs j left join storage.objects o on o.bucket_id='pitchapi-raw' and o.name=j.object_path;
select count(*) rows,count(*) filter(where minutes>0) played,count(*) filter(where minutes>0 and has_advanced) played_advanced,count(*) filter(where minutes>0 and not has_advanced) played_no_advanced,count(*) filter(where minutes>0 and not has_basic) played_no_basic,count(*) filter(where minutes>0 and started is null) played_unknown_start,count(*) filter(where minutes is null) unknown_minutes,count(*) filter(where minutes is null and started is false) bench_unknown_minutes,count(*) filter(where minutes is null and started is null) unknown_both,count(*) filter(where minutes is null and started is true) starter_unknown_minutes,min(minutes),max(minutes) from pitchapi.player_match_stats;
select count(*) orphan_players from pitchapi.player_match_stats p left join pitchapi.match_teams t on t.match_id=p.match_id and t.team_id=p.team_id where t.match_id is null;
select count(*) mismatched_teams from pitchapi.matches m where (select count(*) from pitchapi.match_teams t where t.match_id=m.id and ((t.side='home' and t.team_id=m.home_team_id) or (t.side='away' and t.team_id=m.away_team_id)))<>2;
select count(*) incomplete_teams from pitchapi.matches m where (select count(*) from pitchapi.team_match_stats t where t.match_id=m.id)<>2;
select count(*) invalid_advanced_values from pitchapi.player_match_stats p cross join lateral jsonb_each(p.advanced) e where jsonb_typeof(e.value)<>'number';
select count(*) invalid_basic_values from pitchapi.player_match_stats p cross join lateral jsonb_each(p.basic) e where jsonb_typeof(e.value)<>'number';
select item->>'provider_key' provider_key,item->>'label' label,count(distinct match_id) matches from pitchapi.cloud_fixtures cross join lateral jsonb_array_elements(coalesce(diagnostics->'unmappedBasic','[]')) item group by 1,2 order by 3 desc;
select m.id,l.name league,t.name team,count(*) filter(where p.started is true) starters,count(*) filter(where p.started is null) unknown_starts from pitchapi.player_match_stats p join pitchapi.matches m on m.id=p.match_id join pitchapi.leagues l on l.id=m.league_id join pitchapi.teams t on t.id=p.team_id group by m.id,l.name,t.name having count(*) filter(where p.started is true)<>11;
select count(*) tables,count(*) filter(where c.relrowsecurity) rls,count(*) filter(where has_table_privilege('anon',c.oid,'SELECT') or has_table_privilege('authenticated',c.oid,'INSERT')) unexpected_grants from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='pitchapi' and c.relkind='r';
select pg_database_size(current_database()) db_bytes,(select count(*) from public.players) original_players,(select count(*) from public.player_stats) original_stats,(select count(*) from pitchapi.player_season_stats) season_rows;

-- Additive, private PitchAPI staging. No changes to public/Sofascore tables.
create schema pitchapi;
revoke all on schema pitchapi from public, anon, authenticated;
create table pitchapi.leagues (
 id text primary key check (id ~ '^l_[A-Za-z0-9]{6}$'),
 name text not null, country_code text not null check (country_code ~ '^[A-Z]{3}$'),
 provider_name text not null, unique(country_code,name)
);
create table pitchapi.seasons (
 league_id text not null references pitchapi.leagues(id),
 season text not null check (season ~ '^[0-9]{4}/[0-9]{4}$' and split_part(season,'/',2)::int = split_part(season,'/',1)::int + 1),
 primary key (league_id,season)
);
create table pitchapi.teams (
 id text primary key check (id ~ '^t_[A-Za-z0-9]{6}$'), name text not null
);
create table pitchapi.players (
 id text primary key check (id ~ '^p_[A-Za-z0-9]{6}$'), name text not null, image_url text
);
create table pitchapi.matches (
 id text primary key check (id ~ '^m_[A-Za-z0-9]{6}$'),
 league_id text not null, season text not null,
 kickoff timestamptz not null, home_team_id text not null references pitchapi.teams(id),
 away_team_id text not null references pitchapi.teams(id), home_score int not null check(home_score>=0),
 away_score int not null check(away_score>=0), round_name text,
 foreign key (league_id,season) references pitchapi.seasons(league_id,season),
 check(home_team_id<>away_team_id), unique(id,league_id,season)
);
create index pitch_matches_season on pitchapi.matches(league_id,season,kickoff);
create table pitchapi.match_teams (
 match_id text not null references pitchapi.matches(id), team_id text not null references pitchapi.teams(id),
 side text not null check(side in ('home','away')), primary key(match_id,team_id), unique(match_id,side)
);
create table pitchapi.player_match_stats (
 match_id text not null, team_id text not null, player_id text not null references pitchapi.players(id),
 minutes smallint check(minutes between 0 and 150), started boolean, lineup_position_id integer,
 has_basic boolean not null, has_advanced boolean not null,
 basic jsonb not null default '{}' check(jsonb_typeof(basic)='object'),
 advanced jsonb not null default '{}' check(jsonb_typeof(advanced)='object'),
 primary key(match_id,player_id), foreign key(match_id,team_id) references pitchapi.match_teams(match_id,team_id)
);
create index pitch_player_matches_player on pitchapi.player_match_stats(player_id,match_id);
create index pitch_player_matches_team on pitchapi.player_match_stats(match_id,team_id);
create table pitchapi.team_match_stats (
 match_id text not null, team_id text not null, stats jsonb not null check(jsonb_typeof(stats)='object'),
 primary key(match_id,team_id), foreign key(match_id,team_id) references pitchapi.match_teams(match_id,team_id)
);
create table pitchapi.player_season_stats (
 league_id text not null, season text not null, player_id text not null references pitchapi.players(id),
 scope_key text not null, team_id text references pitchapi.teams(id),
 appearances int not null check(appearances>0), minutes int not null check(minutes>0),
 starts int not null check(starts>=0), starts_known int not null check(starts_known>=0),
 advanced_appearances int not null check(advanced_appearances>=0), metrics jsonb not null check(jsonb_typeof(metrics)='object'),
 primary key(league_id,season,player_id,scope_key),
 foreign key(league_id,season) references pitchapi.seasons(league_id,season),
 check((team_id is null and scope_key='all') or (team_id is not null and scope_key=team_id)),
 check(starts<=starts_known and starts_known<=appearances and advanced_appearances<=appearances)
);
create index pitch_season_player on pitchapi.player_season_stats(player_id,season);
create index pitch_season_team on pitchapi.player_season_stats(team_id,season);
-- Cross-provider mapping stays empty until manually validated; no name-only joins.
create table pitchapi.player_identity_links (
 pitch_player_id text primary key references pitchapi.players(id),
 sofascore_id bigint not null unique, evidence text not null check(length(trim(evidence))>0),
 verified_at timestamptz not null default now()
);
create table pitchapi.import_runs (
 snapshot_id text primary key check(snapshot_id ~ '^[a-f0-9]{64}$'),
 season text not null, manifest_sha256 text not null check(manifest_sha256 ~ '^[a-f0-9]{64}$'),
 planned_matches int not null check(planned_matches>0), imported_matches int not null check(imported_matches>=0),
 report jsonb not null check(jsonb_typeof(report)='object'),
 imported_at timestamptz not null default now(), check(imported_matches<=planned_matches)
);
-- Defense in depth: no browser/API access, no public policies, privileged importer only.
do $$
declare t record;
begin
 for t in select tablename from pg_tables where schemaname='pitchapi' loop
  execute format('alter table pitchapi.%I enable row level security',t.tablename);
  execute format('revoke all on table pitchapi.%I from public, anon, authenticated',t.tablename);
 end loop;
end $$;

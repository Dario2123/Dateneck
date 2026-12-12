-- Cloud orchestrator: private, disabled by default.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create table pitchapi.cloud_run (
 id uuid primary key default gen_random_uuid(), season text not null unique,
 phase text not null default 'paused' check(phase in ('paused','planning','testing','ready','running','complete','blocked')),
 plan jsonb, lease_until timestamptz, lease_token uuid, last_error text, last_tick timestamptz,
 created_at timestamptz not null default now(), test_completed_at timestamptz
);
create table pitchapi.cloud_fixtures (
 run_id uuid not null references pitchapi.cloud_run(id), match_id text not null,
 fixture jsonb not null, sample boolean not null default false,
 state text not null default 'pending' check(state in ('pending','done','blocked')),
 error text, diagnostics jsonb, primary key(run_id,match_id)
);
create table pitchapi.cloud_jobs (
 run_id uuid not null references pitchapi.cloud_run(id), route text not null,
 match_id text, state text not null default 'pending' check(state in ('pending','done','unavailable','failed')),
 attempts integer not null default 0, not_before timestamptz not null default now(),
 object_path text, bytes integer, error text,
 primary key(run_id,route), foreign key(run_id,match_id) references pitchapi.cloud_fixtures(run_id,match_id)
);
create index pitch_cloud_jobs_pending on pitchapi.cloud_jobs(run_id,state,not_before);
create index pitch_cloud_jobs_match on pitchapi.cloud_jobs(run_id,match_id);
create table pitchapi.cloud_quota (
 utc_day date primary key, requests integer not null default 0 check(requests>=0),
 provider_remaining integer
);
alter table pitchapi.cloud_run enable row level security;
alter table pitchapi.cloud_fixtures enable row level security;
alter table pitchapi.cloud_jobs enable row level security;
alter table pitchapi.cloud_quota enable row level security;
revoke all on pitchapi.cloud_run,pitchapi.cloud_fixtures,pitchapi.cloud_jobs,pitchapi.cloud_quota from public,anon,authenticated;
insert into pitchapi.cloud_run(season) values ('2026/2027') on conflict do nothing;
-- Only the trusted postgres job may invoke this function; token never in code.
create function pitchapi.cloud_tick() returns bigint language plpgsql security invoker set search_path='' as $$
declare req bigint;
begin
 if not exists(select 1 from pitchapi.cloud_run where phase in ('planning','testing','running') and (lease_until is null or lease_until<now())) then return null; end if;
 select net.http_post(
 url:='https://odgphwlzejffpbixryov.supabase.co/functions/v1/pitchapi-worker',
 headers:=jsonb_build_object('Content-Type','application/json','x-import-token',(select decrypted_secret from vault.decrypted_secrets where name='pitchapi_worker_token')),
 body:='{}'::jsonb,timeout_milliseconds:=110000) into req;
 return req;
end $$;
revoke all on function pitchapi.cloud_tick() from public,anon,authenticated;

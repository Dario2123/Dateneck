import postgres from 'npm:postgres@3.4.5'
import {createClient} from 'npm:@supabase/supabase-js@2.49.4'
import config from './config.json' with {type:'json'}
import {resolveLeagues,fixture,joinPlayers,rows,id} from './normalize.mjs'
const bucket='pitchapi-raw'
const env=(k:string)=>{const v=Deno.env.get(k);if(!v)throw Error('Missing '+k);return v}
const reply=(status:number,obj:unknown)=>new Response(JSON.stringify(obj),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
const scheduleRoute=(l:any)=>'/v1/leagues/'+l.id+'/matches?season='+encodeURIComponent(config.season)+'&status=played'
const matchRoute=(m:string,e:string)=>'/v1/matches/'+m+'/'+e
const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))).map(x=>x.toString(16).padStart(2,'0')).join('')
const safe=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/pk_live_[A-Za-z0-9_-]+/g,'[redacted]').slice(0,350)
async function ensureBucket(admin:any){
 const r=await admin.storage.getBucket(bucket)
 if(r.data){if(r.data.public)throw Error('Raw bucket must be private');return}
 const c=await admin.storage.createBucket(bucket,{public:false,fileSizeLimit:5*1024*1024,allowedMimeTypes:['application/gzip']})
 if(c.error)throw Error('Cannot create private raw bucket')
}
async function read(sql:any,admin:any,obj:string){
 const [meta]=await sql`select exists(select 1 from storage.objects where bucket_id=${bucket} and name=${obj}) as present`
 if(!meta.present)return null
 const r=await admin.storage.from(bucket).download(obj)
 if(r.data)return JSON.parse(await new Response(r.data.stream().pipeThrough(new DecompressionStream('gzip'))).text())
 throw Error('Existing cache object could not be downloaded')
}
async function save(sql:any,admin:any,obj:string,record:any){
 const b=new Uint8Array(await new Response(new Blob([JSON.stringify(record)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
 const r=await admin.storage.from(bucket).upload(obj,b,{contentType:'application/gzip',upsert:false})
 if(r.error){const old=await read(sql,admin,obj);if(!old||old.route!==record.route)throw Error('Storage write failed')}
 return b.length
}
async function getJob(sql:any,admin:any,run:any,j:any,key:string){
 const route=j.route
 if(j.match_id){id(j.match_id,'m');if(!config.endpoints.some(e=>route===matchRoute(j.match_id,e)))throw Error('Invalid match route')}
 else if(route!=='/v1/leagues'&&!config.leagues.some(l=>route===scheduleRoute({id:l.expectedId})))throw Error('Invalid schedule route')
 const obj=run.id+'/'+await hash(route)+'.json.gz'
 let record=await read(sql,admin,obj),size=j.bytes??null
 if(!record){
  const [q]=await sql`insert into pitchapi.cloud_quota(utc_day,requests) values((now() at time zone 'UTC')::date,1) on conflict(utc_day) do update set requests=pitchapi.cloud_quota.requests+1 where pitchapi.cloud_quota.requests<13000 and coalesce(pitchapi.cloud_quota.provider_remaining,15000)>500 returning requests`
  if(!q)throw Error('QUOTA_STOP')
  const r=await fetch('https://api.pitchapi.dev'+route,{headers:{'X-API-KEY':key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)})
  const h=r.headers.get('x-quota-remaining')
  if(h!==null&&Number.isFinite(Number(h)))await sql`update pitchapi.cloud_quota set provider_remaining=${Number(h)} where utc_day=(now() at time zone 'UTC')::date`
  if(r.status===429)throw Error('QUOTA_STOP')
  if(r.status===401||r.status===403)throw Error('AUTH_STOP')
  const b=await r.json(),unavailable=r.status===404&&b.error?.code==='ANALYTICS_UNAVAILABLE'
  if(!(r.ok&&b.data!=null)&&!unavailable)throw Error('Provider HTTP '+r.status)
  record={route,status:unavailable?'unavailable':'ok',data:unavailable?null:b.data}
  size=await save(sql,admin,obj,record)
  await new Promise(r=>setTimeout(r,250))
 }
 if(record.route!==route||!['ok','unavailable'].includes(record.status))throw Error('Cache mismatch')
 if(!j.match_id){
  if(record.status!=='ok')throw Error('Catalogue unavailable')
  if(route==='/v1/leagues'){
   const leagues=resolveLeagues(rows(record.data,'leagues'),config.leagues)
   await sql.begin(async(tx:any)=>{
    await tx`update pitchapi.cloud_run set plan=${tx.json({leagues})} where id=${run.id}`
    for(const l of leagues)await tx`insert into pitchapi.cloud_jobs(run_id,route) values(${run.id},${scheduleRoute(l)}) on conflict do nothing`
   })
  }else{
   const [r]=await sql`select plan from pitchapi.cloud_run where id=${run.id}`
   const l=r.plan?.leagues.find((l:any)=>scheduleRoute(l)===route)
   if(!l)throw Error('League mapping missing')
   const ms=rows(record.data,'matches').map((m:any)=>fixture(m,l,config.season))
   if(!ms.length||new Set(ms.map((m:any)=>m.id)).size!==ms.length)throw Error('Empty or duplicate schedule')
   await sql.begin(async(tx:any)=>{
    await tx`insert into pitchapi.leagues(id,name,country_code,provider_name) values(${l.id},${l.name},${l.country},${l.providerName}) on conflict do nothing`
    await tx`insert into pitchapi.seasons(league_id,season) values(${l.id},${config.season}) on conflict do nothing`
    for(const m of ms){
     await tx`insert into pitchapi.cloud_fixtures(run_id,match_id,fixture) values(${run.id},${m.id},${tx.json(m)}) on conflict do nothing`
    }
    const jobs=ms.flatMap((m:any)=>config.endpoints.map(e=>({run_id:run.id,match_id:m.id,route:matchRoute(m.id,e)})))
    await tx`insert into pitchapi.cloud_jobs ${tx(jobs,'run_id','match_id','route')} on conflict do nothing`
   })
  }
 }
 await sql`update pitchapi.cloud_jobs set state=${record.status==='ok'?'done':'unavailable'},object_path=${obj},bytes=${size},error=null where run_id=${run.id} and route=${route}`
}
async function normalize(sql:any,admin:any,run:any,f:any){
 const js=await sql`select route,state,object_path from pitchapi.cloud_jobs where run_id=${run.id} and match_id=${f.match_id}`
 if(js.length!==4||js.some((j:any)=>j.state!=='done'))throw Error('Endpoint coverage incomplete')
 const p:any={}
 for(const j of js){const e=config.endpoints.find(e=>j.route===matchRoute(f.match_id,e));const r=await read(sql,admin,j.object_path);if(!e||!r||r.route!==j.route||r.status!=='ok')throw Error('Missing cached endpoint');p[e]=r.data}
 const m=f.fixture,ps=joinPlayers(m,p.players,p['advanced/players'],p.lineups),teams=rows(p.advanced,'teams')
 const ids=teams.map((t:any)=>id(t.team?.id,'t'))
 if(p.advanced.match_id!==m.id||ids.length!==2||!ids.includes(m.home)||!ids.includes(m.away))throw Error('Team identity conflict')
 const appeared=ps.filter((r:any)=>r.minutes>0)
 if(!appeared.length||!appeared.some((r:any)=>r.has_basic&&Object.keys(r.basic).length)||!appeared.some((r:any)=>r.has_advanced))throw Error('Missing player stats')
 await sql.begin(async(tx:any)=>{
  await tx`insert into pitchapi.teams(id,name) values(${m.home},${m.raw.home_team.name}),(${m.away},${m.raw.away_team.name}) on conflict do nothing`
  await tx`insert into pitchapi.matches(id,league_id,season,kickoff,home_team_id,away_team_id,home_score,away_score,round_name) values(${m.id},${m.leagueId},${m.season},${m.raw.time_utc},${m.home},${m.away},${m.raw.score_home},${m.raw.score_away},${m.raw.round_name??null}) on conflict do nothing`
  const [x]=await tx`select league_id,season,home_team_id,away_team_id from pitchapi.matches where id=${m.id}`
  if(x.league_id!==m.leagueId||x.season!==m.season||x.home_team_id!==m.home||x.away_team_id!==m.away)throw Error('Stored match identity conflict')
  await tx`insert into pitchapi.match_teams(match_id,team_id,side) values(${m.id},${m.home},'home'),(${m.id},${m.away},'away') on conflict do nothing`
  for(const r of ps){
   await tx`insert into pitchapi.players(id,name,image_url) values(${r.player_id},${r.player.name},${r.player.image_url??null}) on conflict do nothing`
   await tx`insert into pitchapi.player_match_stats(match_id,team_id,player_id,minutes,started,lineup_position_id,has_basic,has_advanced,basic,advanced) values(${r.match_id},${r.team_id},${r.player_id},${r.minutes},${r.started},${r.lineup_position_id},${r.has_basic},${r.has_advanced},${tx.json(r.basic)},${tx.json(r.advanced)}) on conflict do nothing`
  }
  const [cnt]=await tx`select count(*)::int n from pitchapi.player_match_stats where match_id=${m.id}`
  if(cnt.n!==ps.length)throw Error('Player count conflict')
  for(const t of teams)await tx`insert into pitchapi.team_match_stats(match_id,team_id,stats) values(${m.id},${t.team.id},${tx.json(t)}) on conflict do nothing`
  await tx`update pitchapi.cloud_fixtures set state='done',error=null,diagnostics=${tx.json({players:ps.length,appeared:appeared.length,unknownMinutes:ps.filter((p:any)=>p.minutes===null).length,unmappedBasic:[...new Set(ps.flatMap((r:any)=>r.unmapped_basic.map((x:any)=>JSON.stringify(x))))].map(JSON.parse)})} where run_id=${run.id} and match_id=${m.id}`
 })
}
Deno.serve(async(req)=>{
 if(req.method!=='POST'||!req.headers.get('x-import-token'))return reply(401,{error:'Unauthorized'})
 let sql:any,run:any
 try{
  sql=postgres(env('SUPABASE_DB_URL'),{max:1,prepare:false,connect_timeout:10,idle_timeout:5})
  const [a]=await sql`select exists(select 1 from vault.decrypted_secrets where name='pitchapi_worker_token' and decrypted_secret=${req.headers.get('x-import-token')}) ok`
  if(!a.ok)return reply(401,{error:'Unauthorized'})
  const admin=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}})
  await ensureBucket(admin)
  const key=Deno.env.get('PITCHAPI_API_KEY')
  if(!key)return reply(200,{storageReady:true,keyConfigured:false})
  ;[run]=await sql`update pitchapi.cloud_run set lease_token=gen_random_uuid(),lease_until=now()+interval '140 seconds',last_tick=now() where season=${config.season} and phase in ('planning','testing','running') and (lease_until is null or lease_until<now()) returning *`
  if(!run)return reply(200,{storageReady:true,keyConfigured:true,active:false})
  const [usage]=await sql`select pg_database_size(current_database())::bigint as db_bytes, coalesce(sum(case when metadata->>'size' ~ '^[0-9]+
  if(run.phase==='planning')await sql`insert into pitchapi.cloud_jobs(run_id,route) values(${run.id},'/v1/leagues') on conflict do nothing`
  let completed=0
  for(let i=0;i<12&&Date.now()<deadline;i++){
   const [j]=await sql`select j.* from pitchapi.cloud_jobs j left join pitchapi.cloud_fixtures f on f.run_id=j.run_id and f.match_id=j.match_id where j.run_id=${run.id} and j.state='pending' and j.not_before<=now() and ((${run.phase}='planning' and j.match_id is null) or (${run.phase}='testing' and f.sample and f.state='pending') or (${run.phase}='running' and f.state='pending')) order by j.match_id nulls first,j.route limit 1`
   if(!j)break
   try{await getJob(sql,admin,run,j,key);completed++}
   catch(e){const err=safe(e);if(err==='QUOTA_STOP'||err==='AUTH_STOP'){await sql`update pitchapi.cloud_run set phase='blocked',last_error=${err} where id=${run.id}`;return reply(200,{blocked:err})}
    await sql`update pitchapi.cloud_jobs set attempts=attempts+1,state=case when attempts>=3 then 'failed' else 'pending' end,not_before=now()+interval '60 seconds'*(attempts+1),error=${err} where run_id=${run.id} and route=${j.route}`
   }
  }
  if(run.phase==='planning'){
   const [s]=await sql`select count(*)::int n,count(*) filter(where state='done')::int done,count(*) filter(where state in ('failed','unavailable'))::int bad from pitchapi.cloud_jobs where run_id=${run.id} and match_id is null`
   if(s.bad)await sql`update pitchapi.cloud_run set phase='blocked',last_error='Catalogue job failed' where id=${run.id}`
   else if(s.n===11&&s.done===11){
    const [n]=await sql`select count(*)::int n from pitchapi.cloud_fixtures where run_id=${run.id}`
    if(n.n*4+11>12500)throw Error('Plan exceeds safe daily budget')
    await sql.begin(async(tx:any)=>{
     for(const l of config.leagues.slice(0,2))await tx`update pitchapi.cloud_fixtures set sample=true where run_id=${run.id} and match_id=(select match_id from pitchapi.cloud_fixtures where run_id=${run.id} and fixture->>'leagueId'=${l.expectedId} order by fixture->'raw'->>'time_utc' limit 1)`
     await tx`update pitchapi.cloud_run set phase='testing',last_error=null where id=${run.id}`
    })
   }
  }else{
   await sql`update pitchapi.cloud_fixtures f set state='blocked',error='Endpoint unavailable or failed' where f.run_id=${run.id} and f.state='pending' and (${run.phase}='running' or f.sample) and exists(select 1 from pitchapi.cloud_jobs j where j.run_id=f.run_id and j.match_id=f.match_id and j.state in ('failed','unavailable'))`
   const fs=await sql`select f.* from pitchapi.cloud_fixtures f where f.run_id=${run.id} and f.state='pending' and (${run.phase}='running' or f.sample) and 4=(select count(*) from pitchapi.cloud_jobs j where j.run_id=f.run_id and j.match_id=f.match_id and j.state='done') order by f.match_id limit 3`
   for(const f of fs){if(Date.now()>deadline)break;try{await normalize(sql,admin,run,f)}catch(e){await sql`update pitchapi.cloud_fixtures set state='blocked',error=${safe(e)} where run_id=${run.id} and match_id=${f.match_id}`}}
   const [s]=await sql`select count(*)::int n,count(*) filter(where state='done')::int done,count(*) filter(where state='blocked')::int bad from pitchapi.cloud_fixtures where run_id=${run.id} and (${run.phase}='running' or sample)`
   if(s.bad)await sql`update pitchapi.cloud_run set phase='blocked',last_error='Review blocked fixture(s)' where id=${run.id}`
   else if(s.n>0&&s.n===s.done)await sql`update pitchapi.cloud_run set phase=${run.phase==='testing'?'ready':'complete'},test_completed_at=case when ${run.phase}='testing' then now() else test_completed_at end,last_error=null where id=${run.id}`
  }
  return reply(200,{phase:run.phase,completed})
 }catch(e){const err=safe(e);if(sql&&run)try{await sql`update pitchapi.cloud_run set phase='blocked',last_error=${err} where id=${run.id}`}catch{};console.error('Worker failure',err);return reply(500,{error:'Worker failed'})}
 finally{if(sql&&run)try{await sql`update pitchapi.cloud_run set lease_until=null,lease_token=null where id=${run.id} and lease_token=${run.lease_token}`}catch{};if(sql)await sql.end({timeout:1})}
})
 then (metadata->>'size')::bigint else 0 end),0)::bigint as storage_bytes from storage.objects`
  if(Number(usage.db_bytes)>=400*1024*1024||Number(usage.storage_bytes)>=800*1024*1024){
   await sql`update pitchapi.cloud_run set phase='blocked',last_error='STORAGE_BUDGET_STOP' where id=${run.id}`
   return reply(200,{blocked:'STORAGE_BUDGET_STOP'})
  }
  const deadline=Date.now()+75000
  if(run.phase==='planning')await sql`insert into pitchapi.cloud_jobs(run_id,route) values(${run.id},'/v1/leagues') on conflict do nothing`
  let completed=0
  for(let i=0;i<12&&Date.now()<deadline;i++){
   const [j]=await sql`select j.* from pitchapi.cloud_jobs j left join pitchapi.cloud_fixtures f on f.run_id=j.run_id and f.match_id=j.match_id where j.run_id=${run.id} and j.state='pending' and j.not_before<=now() and ((${run.phase}='planning' and j.match_id is null) or (${run.phase}='testing' and f.sample and f.state='pending') or (${run.phase}='running' and f.state='pending')) order by j.match_id nulls first,j.route limit 1`
   if(!j)break
   try{await getJob(sql,admin,run,j,key);completed++}
   catch(e){const err=safe(e);if(err==='QUOTA_STOP'||err==='AUTH_STOP'){await sql`update pitchapi.cloud_run set phase='blocked',last_error=${err} where id=${run.id}`;return reply(200,{blocked:err})}
    await sql`update pitchapi.cloud_jobs set attempts=attempts+1,state=case when attempts>=3 then 'failed' else 'pending' end,not_before=now()+interval '60 seconds'*(attempts+1),error=${err} where run_id=${run.id} and route=${j.route}`
   }
  }
  if(run.phase==='planning'){
   const [s]=await sql`select count(*)::int n,count(*) filter(where state='done')::int done,count(*) filter(where state in ('failed','unavailable'))::int bad from pitchapi.cloud_jobs where run_id=${run.id} and match_id is null`
   if(s.bad)await sql`update pitchapi.cloud_run set phase='blocked',last_error='Catalogue job failed' where id=${run.id}`
   else if(s.n===11&&s.done===11){
    const [n]=await sql`select count(*)::int n from pitchapi.cloud_fixtures where run_id=${run.id}`
    if(n.n*4+11>12500)throw Error('Plan exceeds safe daily budget')
    await sql.begin(async(tx:any)=>{
     for(const l of config.leagues.slice(0,2))await tx`update pitchapi.cloud_fixtures set sample=true where run_id=${run.id} and match_id=(select match_id from pitchapi.cloud_fixtures where run_id=${run.id} and fixture->>'leagueId'=${l.expectedId} order by fixture->'raw'->>'time_utc' limit 1)`
     await tx`update pitchapi.cloud_run set phase='testing',last_error=null where id=${run.id}`
    })
   }
  }else{
   await sql`update pitchapi.cloud_fixtures f set state='blocked',error='Endpoint unavailable or failed' where f.run_id=${run.id} and f.state='pending' and (${run.phase}='running' or f.sample) and exists(select 1 from pitchapi.cloud_jobs j where j.run_id=f.run_id and j.match_id=f.match_id and j.state in ('failed','unavailable'))`
   const fs=await sql`select f.* from pitchapi.cloud_fixtures f where f.run_id=${run.id} and f.state='pending' and (${run.phase}='running' or f.sample) and 4=(select count(*) from pitchapi.cloud_jobs j where j.run_id=f.run_id and j.match_id=f.match_id and j.state='done') order by f.match_id limit 3`
   for(const f of fs){if(Date.now()>deadline)break;try{await normalize(sql,admin,run,f)}catch(e){await sql`update pitchapi.cloud_fixtures set state='blocked',error=${safe(e)} where run_id=${run.id} and match_id=${f.match_id}`}}
   const [s]=await sql`select count(*)::int n,count(*) filter(where state='done')::int done,count(*) filter(where state='blocked')::int bad from pitchapi.cloud_fixtures where run_id=${run.id} and (${run.phase}='running' or sample)`
   if(s.bad)await sql`update pitchapi.cloud_run set phase='blocked',last_error='Review blocked fixture(s)' where id=${run.id}`
   else if(s.n>0&&s.n===s.done)await sql`update pitchapi.cloud_run set phase=${run.phase==='testing'?'ready':'complete'},test_completed_at=case when ${run.phase}='testing' then now() else test_completed_at end,last_error=null where id=${run.id}`
  }
  return reply(200,{phase:run.phase,completed})
 }catch(e){const err=safe(e);if(sql&&run)try{await sql`update pitchapi.cloud_run set phase='blocked',last_error=${err} where id=${run.id}`}catch{};console.error('Worker failure',err);return reply(500,{error:'Worker failed'})}
 finally{if(sql&&run)try{await sql`update pitchapi.cloud_run set lease_until=null,lease_token=null where id=${run.id} and lease_token=${run.lease_token}`}catch{};if(sql)await sql.end({timeout:1})}
})

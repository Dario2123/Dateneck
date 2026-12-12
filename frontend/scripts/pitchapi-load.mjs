// Offline loader; never contacts PitchAPI. Node 22+, psql for --apply.
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const hash=s=>createHash('sha256').update(s).digest('hex')
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
export const csvCell=v=>v==null?'\\N':'"'+String(typeof v==='object'?JSON.stringify(v):v).replaceAll('"','""')+'"'
export function assertUnique(rows,key,name){
 const seen=new Set()
 for(const row of rows){const k=key(row);check(!seen.has(k),'Duplicate '+name+': '+k);seen.add(k)}
}
const columns={
 leagues:['id','name','country_code','provider_name'],
 seasons:['league_id','season'],
 teams:['id','name'],
 players:['id','name','image_url'],
 matches:['id','league_id','season','kickoff','home_team_id','away_team_id','home_score','away_score','round_name'],
 match_teams:['match_id','team_id','side'],
 player_match_stats:['match_id','team_id','player_id','minutes','started','lineup_position_id','has_basic','has_advanced','basic','advanced'],
 team_match_stats:['match_id','team_id','stats'],
 player_season_stats:['league_id','season','player_id','scope_key','team_id','appearances','minutes','starts','starts_known','advanced_appearances','metrics'],
 import_runs:['snapshot_id','season','manifest_sha256','planned_matches','imported_matches','report']
}
export function normalize(manifest,report,ex,manifestHash,snapshotId){
 check(report.readyForReview===true&&report.complete===report.planned&&report.unavailable===0&&report.missingOrInvalid?.length===0,'Report not ready')
 check(manifest.matches.length===report.planned&&ex.matches.length===report.planned&&ex.players.length===report.players&&ex.player_match_stats.length===report.playerMatchRows&&ex.player_season_advanced.length===report.seasonRows,'Export counts differ from report')
 const mm=new Map(manifest.matches.map(m=>[m.id,m])), leagues=new Set(manifest.leagues.map(l=>l.id))
 const teams=new Set(ex.teams.map(t=>t.id)),players=new Set(ex.players.map(p=>p.id))
 for(const m of ex.matches)check(mm.has(m.id)&&JSON.stringify(m)===JSON.stringify(mm.get(m.id))&&m.season===manifest.season&&leagues.has(m.leagueId)&&teams.has(m.home)&&teams.has(m.away),'Match identity differs from manifest: '+m.id)
 const fact=p=>{const m=mm.get(p.match_id);return m&&p.league_id===m.leagueId&&p.season===m.season&&[m.home,m.away].includes(p.team_id)}
 for(const p of ex.player_match_stats)check(fact(p)&&players.has(p.player_id),'Invalid player match reference '+p.match_id)
 for(const p of ex.team_match_advanced)check(fact(p)&&p.stats?.team?.id===p.team_id,'Invalid team reference '+p.match_id)
 check(ex.team_match_advanced.length===report.planned*2,'Team stats count mismatch')
 for(const p of ex.player_season_advanced)check(leagues.has(p.league_id)&&p.season===manifest.season&&players.has(p.player_id)&&(p.team_id==null||teams.has(p.team_id)),'Invalid season reference '+p.player_id)
 const data={
 leagues:manifest.leagues.map(l=>[l.id,l.name,l.country,l.providerName]),
 seasons:manifest.leagues.map(l=>[l.id,manifest.season]),
 teams:ex.teams.map(t=>[t.id,t.name]),
 players:ex.players.map(p=>[p.id,p.name,p.image_url??null]),
 matches:ex.matches.map(m=>[m.id,m.leagueId,m.season,m.raw.time_utc,m.home,m.away,m.raw.score_home,m.raw.score_away,m.raw.round_name??null]),
 match_teams:ex.matches.flatMap(m=>[[m.id,m.home,'home'],[m.id,m.away,'away']]),
 player_match_stats:ex.player_match_stats.map(p=>[p.match_id,p.team_id,p.player_id,p.minutes,p.started,p.lineup_position_id,p.has_basic,p.has_advanced,p.basic,p.advanced]),
 team_match_stats:ex.team_match_advanced.map(p=>[p.match_id,p.team_id,p.stats]),
 player_season_stats:ex.player_season_advanced.map(p=>[p.league_id,p.season,p.player_id,p.team_id??'all',p.team_id,p.appearances,p.minutes,p.starts,p.starts_known,p.advanced_appearances,p.metrics]),
 import_runs:[[snapshotId,manifest.season,manifestHash,report.planned,report.complete,report]]
 }
 const keys={leagues:[0],seasons:[0,1],teams:[0],players:[0],matches:[0],match_teams:[0,1],player_match_stats:[0,2],team_match_stats:[0,1],player_season_stats:[0,1,2,3],import_runs:[0]}
 for(const [name,rs] of Object.entries(data))assertUnique(rs,r=>JSON.stringify(keys[name].map(i=>r[i])),name)
 return data
}
async function main(){
 const args=process.argv.slice(2),i=args.indexOf('--dir')
 const root=path.resolve(i<0?'.pitchapi-cache':args[i+1]),apply=args.includes('--apply')
 const mb=await fs.readFile(path.join(root,'manifest.json')),rb=await fs.readFile(path.join(root,'export','report.json'))
 const manifest=JSON.parse(mb),report=JSON.parse(rb),ex={},parts=[hash(mb),hash(rb)]
 for(const name of ['players','teams','matches','player_match_stats','player_season_advanced','team_match_advanced']){
  const b=await fs.readFile(path.join(root,'export',name+'.ndjson.gz'))
  parts.push(hash(b));ex[name]=gunzipSync(b).toString('utf8').split('\n').filter(Boolean).map(JSON.parse)
 }
 const snapshotId=hash(parts.join(':')),data=normalize(manifest,report,ex,hash(mb),snapshotId)
 console.log('LOAD_PLAN',JSON.stringify({snapshotId,rows:Object.fromEntries(Object.entries(data).map(([k,v])=>[k,v.length])),apply}))
 if(!apply)return
 check(process.env.PGHOST&&process.env.PGUSER&&process.env.PGDATABASE,'Configure local libpq PGHOST, PGPORT, PGUSER, PGDATABASE and pgpass or PGPASSWORD')
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dateneck-pitch-load-'))
 try{
  let sql="\\set ON_ERROR_STOP on\nbegin;\nselect pg_advisory_xact_lock(28122026);\n"
  for(const [table,cols] of Object.entries(columns)){
   const rs=data[table]
   await fs.writeFile(path.join(dir,table+'.csv'),rs.length?rs.map(r=>r.map(csvCell).join(',')).join('\n')+'\n':'',{mode:0o600})
   sql+='create temporary table load_'+table+' (like pitchapi.'+table+' including defaults) on commit drop;\n'
   sql+="\\copy load_"+table+" ("+cols.join(',')+") from '"+table+".csv' with (format csv, null '\\N', encoding 'UTF8')\n"
  }
  sql+="do $$ begin\n"
  sql+="if exists(select 1 from pitchapi.import_runs r join load_import_runs l using(snapshot_id)) then raise exception 'Snapshot already imported'; end if;\n"
  sql+="if exists(select 1 from pitchapi.matches m join load_seasons s using(league_id,season)) then raise exception 'Existing season data; initial loader refuses overwrite'; end if;\n"
  sql+="if exists(select 1 from pitchapi.leagues p join load_leagues l using(id) where (p.name,p.country_code) is distinct from (l.name,l.country_code)) then raise exception 'League identity mismatch'; end if;\nend $$;\n"
  for(const [table,cols] of Object.entries(columns)){
   if(table==='import_runs')continue
   const conflict=['leagues','seasons','players','teams'].includes(table)?' on conflict do nothing':''
   sql+='insert into pitchapi.'+table+' ('+cols.join(',')+') select '+cols.join(',')+' from load_'+table+conflict+';\n'
  }
  sql+="do $$ begin\n"
  sql+="if pg_database_size(current_database()) > 400::bigint*1024*1024 then raise exception '400 MiB safety threshold exceeded'; end if;\n"
  sql+="if (select count(*) from pitchapi.matches m join load_seasons s using(league_id,season)) <> (select count(*) from load_matches) then raise exception 'Match count mismatch'; end if;\n"
  sql+="if (select count(*) from pitchapi.player_match_stats p join load_matches m on p.match_id=m.id) <> (select count(*) from load_player_match_stats) then raise exception 'Player match count mismatch'; end if;\nend $$;\n"
  const cols=columns.import_runs.join(',')
  sql+='insert into pitchapi.import_runs ('+cols+') select '+cols+' from load_import_runs;\ncommit;\n'
  await fs.writeFile(path.join(dir,'load.sql'),sql,{mode:0o600})
  const r=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-f','load.sql'],{cwd:dir,env:{...process.env,PGSSLMODE:process.env.PGSSLMODE??'require'},stdio:'inherit'})
  check(r.status===0,'Database load failed or snapshot already exists; transaction not committed')
 }finally{await fs.rm(dir,{recursive:true,force:true})}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error('LOAD_STOP',e.message);process.exitCode=1})

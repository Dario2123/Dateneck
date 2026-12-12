// Persistent, read-only PitchAPI warehouse. Node 22+, no dependencies.
// The public provider ID is the primary key; never join to Sofascore by name.
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
const config = JSON.parse(await fs.readFile(new URL('./pitchapi-config.json', import.meta.url),'utf8'))
const BASE = 'https://api.pitchapi.dev'
const sleep = ms => new Promise(r=>setTimeout(r,ms))
const hash = s => createHash('sha256').update(s).digest('hex')
const norm = s => String(s??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'')
const finite = v => typeof v==='number' && Number.isFinite(v)
export function id(v,prefix) {
  if(typeof v!=='string'||!new RegExp('^'+prefix+'_[0-9A-Za-z]{6}$').test(v)) throw Error('Invalid '+prefix+' ID: '+String(v))
  return v
}
export function rows(data,key) {
  const a=Array.isArray(data)?data:data?.[key]
  if(!Array.isArray(a)) throw Error('Unexpected collection: '+key)
  return a
}
export function resolveLeagues(catalogue, targets=config.leagues) {
  const seen=new Set()
  return targets.map(t=>{
    const candidates=catalogue.filter(x=>x.country_code===t.country&&t.aliases.some(a=>norm(a)===norm(x.name)))
    if(candidates.length!==1) throw Error('Ambiguous or missing league: '+t.name+' ('+t.country+'), candidates='+JSON.stringify(catalogue.filter(x=>x.country_code===t.country).map(x=>({id:x.id,name:x.name}))))
    const l=candidates[0], leagueId=id(l.id,'l')
    if(t.expectedId&&t.expectedId!==leagueId)throw Error('League ID changed: '+t.name+' '+leagueId)
    if(seen.has(leagueId)) throw Error('Duplicate league mapping: '+leagueId)
    seen.add(leagueId)
    return {name:t.name,country:t.country,id:leagueId,providerName:l.name,seasons:l.seasons}
  })
}
export function fixture(m,league,season) {
  const matchId=id(m.id,'m'), home=id(m.home_team?.id,'t'), away=id(m.away_team?.id,'t')
  if(home===away||m.league?.id&&m.league.id!==league.id) throw Error('Fixture identity conflict: '+matchId)
  if(!m.home_team?.name||!m.away_team?.name||!Number.isFinite(Date.parse(m.time_utc))) throw Error('Missing fixture metadata: '+matchId)
  if(!finite(m.score_home)||!finite(m.score_away)) throw Error('Non-settled fixture: '+matchId)
  if(Date.parse(m.time_utc)>Date.now()) throw Error('Future fixture: '+matchId)
  return {id:matchId,leagueId:league.id,season,home,away,raw:m}
}
export function playerIndex(data,match) {
  if(data?.match_id&&data.match_id!==match.id)throw Error('Wrong match in player response '+match.id)
  const index=new Map()
  for(const p of rows(data,'players')){
    const playerId=id(p.player?.id,'p'), teamId=id(p.team_id,'t')
    if(teamId!==match.home&&teamId!==match.away) throw Error('Foreign team in '+match.id+' / '+playerId)
    if(!p.player?.name||index.has(playerId)) throw Error('Missing name or duplicate player: '+match.id+' / '+playerId)
    index.set(playerId,p)
  }
  return index
}
function lineups(data,match,statIds,issues){
  const map=new Map()
  if(!data) return map
  if(data.match_id&&data.match_id!==match.id||data.home_team?.id&&data.home_team.id!==match.home||data.away_team?.id&&data.away_team.id!==match.away)throw Error('Lineup identity conflict '+match.id)
  for(const [side,teamId] of [['home',match.home],['away',match.away]]){
    const sheet=data[side]
    if(!sheet||sheet.confirmed!==true) continue
    for(const [group,started] of [['starters',true],['substitutes',false]]){
      const arr=sheet[group]??(group==='substitutes'?(sheet.subs??sheet.bench):undefined)
      if(!Array.isArray(arr)) {if(started)throw Error('Confirmed XI missing: '+match.id);continue}
      for(const row of arr){
        const pid=id(row.player_id??row.player?.id??row.id,'p')
        const entry={teamId,started,position_id:row.position_id??null,shirt_number:row.shirt_number??null,name:row.name??row.player?.name??null}
        if(map.has(pid)){
          const previous=map.get(pid)
          // Ambiguous unused bench records have no associated statistical facts.
          // Keep the original payload, record the conflict, and never guess a player identity.
          if(!statIds.has(pid)&&!previous.started&&!started&&previous.teamId===teamId){
            issues.push({kind:'duplicate_unused_bench_id',player_id:pid,first:previous,duplicate:entry})
            continue
          }
          throw Error('Duplicate lineup ID: '+match.id+' '+pid)
        }
        map.set(pid,entry)
      }
    }
  }
  return map
}
export function basicMetrics(p,unmapped=[]){
  const out=Object.create(null)
  if(!p)return out
  if(!Array.isArray(p.stats))throw Error('Basic stats groups must be an array')
  for(const group of p.stats){
    const raw=Array.isArray(group)?group:(group.stats??group.items??group.values??group.statistics)
    let items
    if(Array.isArray(raw))items=raw
    else if(raw&&typeof raw==='object'){
      items=Object.entries(raw).map(([key,v])=>{
        if(v===null)return {key,type:'missing'}
        if(typeof v!=='object'||Array.isArray(v))throw Error('Untyped stat '+key+' in group '+group.key)
        // Provider dictionary keys are translated display labels, not metric IDs.
        // The nested key is canonical; the stat object contains the typed value.
        const canonical=v.key??key
        if(typeof canonical!=='string'||! /^[A-Za-z][A-Za-z0-9_]*$/.test(canonical)){
          // No invented metric ID. Preserve the full response in the raw cache.
          unmapped.push({group:group.key??null,label:key,provider_key:v.key??null})
          return null
        }
        const stat=v.stat??v
        if(!stat||typeof stat!=='object'||Array.isArray(stat))throw Error('Invalid stat payload '+canonical)
        return {...stat,key:canonical}
      })
    }else throw Error('Unknown basic group shape: '+Object.keys(group).join(','))
    for(const item of items){
      const s=item?.stat?{...item.stat,key:item.key}:item
      if(!s)continue
      if(typeof s.key!=='string'||! /^[A-Za-z][A-Za-z0-9_]*$/.test(s.key)){unmapped.push({group:group.key??null,label:item?.label??null,provider_key:s.key??null});continue}
      if(!['integer','double','fractionWithPercentage','distanceWithPercentage','distance','speed','fantasyPoints'].includes(s.type))continue
      if(finite(s.value)){
        if(Object.hasOwn(out,s.key)&&out[s.key]!==s.value)throw Error('Conflicting basic key: '+s.key)
        out[s.key]=s.value
      }
      if(finite(s.total)){
        const k=s.key+'__total'
        if(Object.hasOwn(out,k)&&out[k]!==s.total)throw Error('Conflicting basic total: '+s.key)
        out[k]=s.total
      }
    }
  }
  return out
}
export const ADDITIVE=[
 'actions','passing.passes','passing.progressive_passes','passing.progressive_pass_distance','passing.passes_into_box','passing.key_passes','passing.assists','passing.through_balls','passing.crosses','passing.switches',
 'carrying.carries','carrying.carry_distance','carrying.progressive_carries','carrying.progressive_carry_distance','carrying.carries_into_box','carrying.carries_into_final_third','carrying.take_ons','carrying.take_ons_won','carrying.dispossessed','carrying.miscontrols',
 'creation.sca','creation.gca','creation.second_assists','creation.xag','creation.xg_chain','creation.xg_buildup',
 'defending.tackles','defending.interceptions','defending.blocks','defending.clearances','defending.duels_won','defending.aerials','defending.aerials_won',
 'possession_value.xt_total','possession_value.vaep_total','possession_value.vaep_offensive','possession_value.vaep_defensive','possession_value.pv_total','possession_value.pv_offensive','possession_value.pv_defensive'
]
const at=(o,k)=>k.split('.').reduce((v,p)=>v?.[p],o)
export function joinPlayers(match,basic,advanced,xi,lineupIssues=[]){
  const b=basic?playerIndex(basic,match):new Map(),a=advanced?playerIndex(advanced,match):new Map(),l=lineups(xi,match,new Set([...b.keys(),...a.keys()]),lineupIssues)
  const result=[]
  for(const pid of new Set([...b.keys(),...a.keys()])){
    const bp=b.get(pid),ap=a.get(pid),p=ap??bp,teamId=p.team_id
    if(bp&&ap&&bp.team_id!==ap.team_id||l.has(pid)&&l.get(pid).teamId!==teamId)throw Error('Cross-endpoint team mismatch '+match.id+' / '+pid)
    const unmapped=[]
    const stats=basicMetrics(bp,unmapped)
    const minutes=finite(ap?.minutes_played)?ap.minutes_played:finite(stats.minutes_played)?stats.minutes_played:finite(stats.minutesPlayed)?stats.minutesPlayed:finite(stats.minutes)?stats.minutes:null
    if(minutes!==null&&(minutes<0||minutes>150))throw Error('Invalid minutes '+match.id+' / '+pid)
    // Keep bench/unknown rows in raw cache; exclude from appearance/season aggregation.
    const metrics=Object.fromEntries(ADDITIVE.map(k=>[k,at(ap,k)]).filter(([,v])=>finite(v)))
    result.push({match_id:match.id,league_id:match.leagueId,season:match.season,team_id:teamId,player_id:pid,player:{...bp?.player,...ap?.player},minutes,started:l.has(pid)?l.get(pid).started:null,lineup_position_id:l.get(pid)?.position_id??null,basic:stats,unmapped_basic:unmapped,advanced:metrics,has_basic:!!bp,has_advanced:!!ap})
  }
  return result
}
export function seasonSummaries(players){
  const groups=new Map()
  for(const p of players){
    if(!(p.minutes>0))continue
    for(const team of [null,p.team_id]){
      const key=JSON.stringify([p.league_id,p.season,p.player_id,team])
      let g=groups.get(key)
      if(!g){g={league_id:p.league_id,season:p.season,player_id:p.player_id,team_id:team,name:p.player.name,appearances:0,minutes:0,starts:0,starts_known:0,advanced_appearances:0,metrics:{}};groups.set(key,g)}
      g.appearances++;g.minutes+=p.minutes
      if(p.started!==null){g.starts_known++;g.starts+=Number(p.started)}
      if(p.has_advanced)g.advanced_appearances++
      for(const [k,v] of Object.entries(p.advanced)){
        const m=g.metrics[k]??={total:0,observed_matches:0,observed_minutes:0}
        m.total+=v;m.observed_matches++;m.observed_minutes+=p.minutes
      }
    }
  }
  return [...groups.values()].map(g=>({...g,metrics:Object.fromEntries(Object.entries(g.metrics).map(([k,v])=>[k,{...v,per90:v.observed_minutes?90*v.total/v.observed_minutes:null,coverage:v.observed_minutes/g.minutes}]))}))
}
async function atomic(file,data){
  await fs.mkdir(path.dirname(file),{recursive:true})
  const tmp=file+'.'+process.pid+'.tmp'
  await fs.writeFile(tmp,data);await fs.rename(tmp,file)
}
async function readJson(file){return JSON.parse(await fs.readFile(file,'utf8'))}
export class Client {
  constructor(dir,{key=process.env.PITCHAPI_API_KEY,fetchImpl=fetch}={}){this.dir=dir;this.calls=0;this.next=0;this.remaining=null;this.key=key;this.fetchImpl=fetchImpl}
  file(route){return path.join(this.dir,'responses',hash(route)+'.json.gz')}
  async cached(route){
    try{
      const data=JSON.parse(gunzipSync(await fs.readFile(this.file(route))))
      if(data.route!==route||!['ok','unavailable'].includes(data.status))throw Error('Corrupt cache record '+route)
      return data
    }catch(e){if(e.code==='ENOENT')return null;throw e}
  }
  async get(route){
    const prior=await this.cached(route);if(prior)return prior
    if(!this.key)throw Error('PITCHAPI_API_KEY missing')
    for(let attempt=0;attempt<5;attempt++){
      if(this.calls>=config.dailyBudget||this.remaining!==null&&this.remaining<=config.quotaReserve)throw Error('Quota safety stop; resume from cache after reset')
      await sleep(Math.max(0,this.next-Date.now()));this.next=Date.now()+1000/config.requestsPerSecond
      this.calls++
      let r,j
      try{
        r=await this.fetchImpl(BASE+route,{headers:{'X-API-KEY':this.key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(20000)})
        const h=r.headers.get('x-quota-remaining');if(h!==null&&Number.isFinite(Number(h)))this.remaining=Number(h)
        j=await r.json()
      }catch(e){if(attempt===4)throw Error('Network/JSON failure '+route);await sleep(1000*2**attempt);continue}
      const code=j.error?.code
      if(r.ok&&j.data!=null||r.status===404&&code==='ANALYTICS_UNAVAILABLE'){
        const data={route,status:r.ok?'ok':'unavailable',data:r.ok?j.data:null,code:code??null,at:new Date().toISOString()}
        await atomic(this.file(route),gzipSync(JSON.stringify(data)));return data
      }
      if(r.status===429&&code==='DAILY_QUOTA_EXCEEDED')throw Error('Daily quota exceeded; resume after reset')
      if(r.status===429||r.status>=500){
        if(attempt===4)throw Error('Retry limit '+route+' '+r.status+' '+code)
        await sleep(Math.max(1000*2**attempt,Math.min(60000,1000*(Number(r.headers.get('retry-after'))||0))));continue
      }
      throw Error('API error '+r.status+' '+(code??'unknown')+' '+route)
    }
  }
}
const scheduleRoute=(l,s)=>'/v1/leagues/'+l.id+'/matches?season='+encodeURIComponent(s)+'&status=played'
const matchRoute=(m,e)=>'/v1/matches/'+m.id+'/'+e
const readData=async(c,route)=>(await c.get(route)).data
async function makePlan(c,season,dir){
  if(!/^\d{4}\/\d{4}$/.test(season)||+season.slice(5)!==+season.slice(0,4)+1)throw Error('Invalid season')
  const leagues=resolveLeagues(rows(await readData(c,'/v1/leagues'),'leagues'))
  const matches=[],ids=new Set()
  for(const l of leagues){
    if(Array.isArray(l.seasons)&&l.seasons.every(s=>typeof s==='string')&&!l.seasons.includes(season))throw Error('Season unavailable: '+l.name)
    const ms=rows(await readData(c,scheduleRoute(l,season)),'matches').map(m=>fixture(m,l,season))
    if(!ms.length)throw Error('No played matches: '+l.name)
    for(const m of ms){if(ids.has(m.id))throw Error('Duplicate match '+m.id);ids.add(m.id);matches.push(m)}
    console.log('LEAGUE',JSON.stringify({name:l.name,country:l.country,id:l.id,providerName:l.providerName,season,matches:ms.length}))
  }
  const plan={version:1,season,leagues,endpoints:config.endpoints,matches,created:new Date().toISOString()}
  await atomic(path.join(dir,'manifest.json'),JSON.stringify(plan))
  const total=matches.length*plan.endpoints.length
  console.log('PLAN',JSON.stringify({season,leagues:leagues.length,matches:matches.length,plannedMatchRequests:total,catalogueRequests:leagues.length+1,quotaRemaining:c.remaining,withinBudget:total<=config.dailyBudget-config.quotaReserve}))
  return plan
}
async function inspectMatch(c,m,endpoints,network){
  const parts={}
  for(const e of endpoints){const r=network?await c.get(matchRoute(m,e)):await c.cached(matchRoute(m,e));if(!r)throw Error('Missing cached endpoint '+m.id+' '+e);parts[e]=r.data}
  if(parts.advanced){
    const a=parts.advanced, teamIds=rows(a,'teams').map(x=>id(x.team?.id,'t'))
    if(a.match_id&&a.match_id!==m.id||teamIds.length!==2||!teamIds.includes(m.home)||!teamIds.includes(m.away))throw Error('Team advanced identity conflict '+m.id)
  }
  const players=joinPlayers(m,parts.players,parts['advanced/players'],parts.lineups)
  return {players,parts}
}
async function preflight(c,plan){
  // Two matches only; never launch the large run from CI.
  const selected=[plan.matches[0],plan.matches.find(m=>m.leagueId!==plan.matches[0].leagueId)].filter(Boolean)
  let sampleBytes=0
  for(const m of selected){
    // Cache all four endpoint responses before validating any join.
    for(const e of plan.endpoints)await c.get(matchRoute(m,e))
    const b0=(await c.cached(matchRoute(m,'players'))).data
    const first=b0?rows(b0,'players').find(p=>p.stats?.some(g=>Object.keys(g.stats??g.items??g.values??g.statistics??{}).length))??rows(b0,'players')[0]:null
    console.log('BASIC_SCHEMA',JSON.stringify({match:m.id,playerKeys:Object.keys(first?.player??{}),groups:(first?.stats??[]).map(g=>({keys:Object.keys(g),firstStat:Object.keys(Object.values(g.stats??g.items??g.values??g.statistics??g)[0]??{}),examples:Object.entries(g.stats??{}).slice(0,8).map(([label,v])=>({label,key:v?.key,type:v?.stat?.type??v?.type,fields:Object.keys(v?.stat??v??{})}))}))}))
    const {players,parts}=await inspectMatch(c,m,plan.endpoints,false)
    for(const e of plan.endpoints)sampleBytes+=(await fs.stat(c.file(matchRoute(m,e)))).size
    const b=parts.players?rows(parts.players,'players'):[],a=parts['advanced/players']?rows(parts['advanced/players'],'players'):[]
    const observed=players.filter(p=>p.minutes>0)
    if(!observed.length||!a.length||!b.length||!observed.some(p=>Object.keys(p.basic).length>0))throw Error('Sample has no usable stats '+m.id)
    console.log('SAMPLE',JSON.stringify({match:m.id,league:m.leagueId,basic:b.length,advanced:a.length,joined:players.length,appeared:observed.length,unknownMinutes:players.filter(p=>p.minutes===null).length,knownStarts:observed.filter(p=>p.started!==null).length,unmappedBasic:[...new Set(players.flatMap(p=>p.unmapped_basic.map(x=>JSON.stringify(x))))].map(JSON.parse),basicGroupKeys:Object.keys(b[0]?.stats?.[0]??{}),basicStatKeys:[...new Set(observed.flatMap(p=>Object.keys(p.basic)))].slice(0,40),advancedMetrics:[...new Set(players.flatMap(p=>Object.keys(p.advanced)))],teamAdvancedKeys:Object.keys(parts.advanced??{}),lineupKeys:Object.keys(parts.lineups??{})}))
  }
  await atomic(path.join(c.dir,'preflight.json'),JSON.stringify({validatorVersion:2,manifestHash:hash(JSON.stringify(plan)),samples:selected.map(m=>m.id),sampleCompressedBytes:sampleBytes,at:new Date().toISOString()}))
  console.log('PREFLIGHT_OK',JSON.stringify({calls:c.calls,quotaRemaining:c.remaining,compressedSampleBytes:sampleBytes,projectedCompressedBytes:Math.ceil(sampleBytes/selected.length*plan.matches.length)}))
}
async function fetchAll(c,plan){
  let pending=0
  for(const m of plan.matches)for(const e of plan.endpoints)if(!await c.cached(matchRoute(m,e)))pending++
  if(pending>config.dailyBudget-config.quotaReserve)throw Error('Plan exceeds safe daily budget; narrow scope')
  console.log('FETCH_PLAN',JSON.stringify({matches:plan.matches.length,pending}))
  let n=0; const failures=[]
  for(const m of plan.matches){
    // Separate fetching from normalization. A bad match must not force a second full download.
    for(const e of plan.endpoints){
      try{await c.get(matchRoute(m,e))}catch(err){
        if(/quota|API error (401|403)|KEY missing/i.test(err.message))throw err
        failures.push({match:m.id,endpoint:e,error:err.message})
      }
    }
    if(++n%25===0||n===plan.matches.length){
      await atomic(path.join(c.dir,'fetch-errors.json'),JSON.stringify(failures,null,2))
      console.log('PROGRESS',JSON.stringify({done:n,total:plan.matches.length,calls:c.calls,remaining:c.remaining,failedEndpoints:failures.length}))
    }
  }
}
async function report(c,plan,dir){
  const playerRows=[],issues=[],teamAdvanced=[],lineupRows=[],teams=new Map(),players=new Map(),coverage=Object.fromEntries(plan.endpoints.map(e=>[e,{available:0,unavailable:0}]))
  let complete=0,unavailable=0
  for(const m of plan.matches){
    teams.set(m.home,m.raw.home_team);teams.set(m.away,m.raw.away_team)
    try{
      const r=await inspectMatch(c,m,plan.endpoints,false);complete++
      if(plan.endpoints.some(e=>!r.parts[e]))unavailable++
      for(const e of plan.endpoints)coverage[e][r.parts[e]?'available':'unavailable']++
      if(r.parts.advanced)for(const team of rows(r.parts.advanced,'teams'))teamAdvanced.push({match_id:m.id,league_id:m.leagueId,season:m.season,team_id:team.team.id,stats:team})
      if(r.parts.lineups)lineupRows.push({match_id:m.id,league_id:m.leagueId,season:m.season,lineups:r.parts.lineups})
      for(const p of r.players){playerRows.push(p);players.set(p.player_id,p.player)}
    }catch(e){issues.push({match:m.id,error:e.message})}
  }
  const unmappedBasic=Object.create(null)
  for(const p of playerRows)for(const u of p.unmapped_basic??[]){const k=JSON.stringify(u);unmappedBasic[k]=(unmappedBasic[k]??0)+1}
  const summary=seasonSummaries(playerRows)
  const writeRows=(name,rs)=>atomic(path.join(dir,'export',name+'.ndjson.gz'),gzipSync(rs.map(r=>JSON.stringify(r)).join('\n')+'\n'))
  await writeRows('players',[...players.values()]);await writeRows('teams',[...teams.values()]);await writeRows('matches',plan.matches)
  await writeRows('player_match_stats',playerRows);await writeRows('player_season_advanced',summary)
  await writeRows('team_match_advanced',teamAdvanced);await writeRows('lineups',lineupRows)
  const meta={planned:plan.matches.length,complete,unavailable,coverage,unmappedBasic:Object.entries(unmappedBasic).map(([k,count])=>({...JSON.parse(k),count})),missingOrInvalid:issues,players:players.size,playerMatchRows:playerRows.length,unknownMinutes:playerRows.filter(p=>p.minutes===null).length,seasonRows:summary.length,readyForReview:complete===plan.matches.length&&issues.length===0&&unavailable===0}
  await atomic(path.join(dir,'export','report.json'),JSON.stringify(meta,null,2))
  console.log('REPORT',JSON.stringify({...meta,missingOrInvalid:issues.length}))
  if(!meta.readyForReview)process.exitCode=2
}
async function main(){
  const [command,...args]=process.argv.slice(2)
  const arg=(k,def)=>{const i=args.indexOf(k);return i<0?def:args[i+1]}
  const dir=path.resolve(arg('--dir','.pitchapi-cache')),season=arg('--season',config.season)
  if(!['plan','preflight','fetch','report','run'].includes(command))throw Error('Usage: plan|preflight|fetch|report|run [--dir PATH] [--season YYYY/YYYY] [--confirm]')
  if(['fetch','run'].includes(command)&&!args.includes('--confirm'))throw Error('Large import requires --confirm')
  await fs.mkdir(dir,{recursive:true})
  const lock=path.join(dir,'.lock')
  let handle
  try{handle=await fs.open(lock,'wx');await handle.writeFile(String(process.pid))}catch(e){throw Error('Cache locked; remove .lock only after confirming previous process stopped')}
  const c=new Client(dir)
  try{
    let plan
    if(['plan','preflight','run'].includes(command)){
      try{plan=await readJson(path.join(dir,'manifest.json'))}catch(e){if(e.code!=='ENOENT')throw e;plan=await makePlan(c,season,dir)}
    }else plan=await readJson(path.join(dir,'manifest.json'))
    if(plan.season!==season||plan.version!==1||JSON.stringify(plan.endpoints)!==JSON.stringify(config.endpoints))throw Error('Manifest scope mismatch; use a different cache directory')
    const verified=new Set(plan.leagues.map(l=>l.id)), seenMatches=new Set()
    for(const l of config.leagues)if(l.expectedId&&!verified.has(l.expectedId))throw Error('Manifest league mismatch '+l.name)
    for(const m of plan.matches){
      const l=plan.leagues.find(x=>x.id===m.leagueId)
      if(!l||seenMatches.has(m.id))throw Error('Invalid manifest match '+m.id)
      const v=fixture(m.raw,l,season);if(v.id!==m.id||v.home!==m.home||v.away!==m.away||m.season!==season)throw Error('Manifest identity mismatch '+m.id)
      seenMatches.add(m.id)
    }
    if(command==='preflight')await preflight(c,plan)
    if(['fetch','run'].includes(command)){
      let proof=null;try{proof=await readJson(path.join(dir,'preflight.json'))}catch(e){if(e.code!=='ENOENT')throw e}
      if(proof?.validatorVersion!==2||proof?.manifestHash!==hash(JSON.stringify(plan)))await preflight(c,plan)
      await fetchAll(c,plan);await report(c,plan,dir)
    }
    if(command==='report')await report(c,plan,dir)
  }finally{await handle.close();await fs.unlink(lock)}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error('STOP',String(e.message).replaceAll(process.env.PITCHAPI_API_KEY||'__no_key__','[redacted]'));process.exitCode=1})

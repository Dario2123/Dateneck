import config from './config.json' with { type: 'json' }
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

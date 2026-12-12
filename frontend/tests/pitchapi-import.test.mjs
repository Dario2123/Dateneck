import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveLeagues,fixture,joinPlayers,seasonSummaries,basicMetrics,Client} from '../scripts/pitchapi-import.mjs'
const league={id:'l_1Isor4',name:'Bundesliga',country_code:'GER'}
const m=fixture({id:'m_ABC123',home_team:{id:'t_ABC123',name:'Home'},away_team:{id:'t_DEF123',name:'Away'},time_utc:'2026-09-01T12:00:00Z',score_home:1,score_away:0,league:{id:league.id}},league,'2026/2027')
const target=[{name:'Bundesliga',country:'GER',aliases:['Bundesliga']}]
const player={id:'p_ABC123',name:'Player'}
const basic={players:[{player,team_id:m.home,stats:[{stats:[{key:'minutes_played',type:'integer',value:90},{key:'accurate_passes',type:'fractionWithPercentage',value:10,total:12}]}]}]}
const advanced={players:[{player,team_id:m.home,minutes_played:90,passing:{progressive_passes:0,pass_accuracy:95},possession_value:{vaep_total:-.3}}]}
test('country resolves duplicated league name',()=>assert.equal(resolveLeagues([{...league,id:'l_ABC123',country_code:'AUT'},league],target)[0].id,league.id))
test('ambiguous league fails closed',()=>assert.throws(()=>resolveLeagues([league,{...league,id:'l_ABC123'}],target)))
test('player join preserves zero and negative; fraction totals',()=>{const p=joinPlayers(m,basic,advanced,null)[0];assert.equal(p.advanced['passing.progressive_passes'],0);assert.equal(p.advanced['possession_value.vaep_total'],-.3);assert.equal(p.basic.accurate_passes__total,12);assert.equal(p.advanced['passing.pass_accuracy'],undefined)})
test('team conflict rejected',()=>assert.throws(()=>joinPlayers(m,basic,{players:[{...advanced.players[0],team_id:m.away}]},null)))
test('duplicate player rejected',()=>assert.throws(()=>joinPlayers(m,basic,{players:[advanced.players[0],advanced.players[0]]},null)))
test('missing advanced metric is not zero; per90 observed minutes',()=>{const p=joinPlayers(m,basic,advanced,null)[0];const s=seasonSummaries([p,{...p,advanced:{},has_advanced:false}]).find(x=>x.team_id===null);assert.equal(s.minutes,180);assert.equal(s.metrics['possession_value.vaep_total'].per90,-.3);assert.equal(s.metrics['possession_value.vaep_total'].coverage,.5)})
test('bench excluded from season aggregates',()=>{const p=joinPlayers(m,basic,advanced,null)[0];assert.equal(seasonSummaries([{...p,minutes:0}]).length,0)})
test('confirmed starter mapped by provider ID',()=>{const p=joinPlayers(m,basic,advanced,{home:{confirmed:true,starters:[{player}],bench:[]},away:{confirmed:false}})[0];assert.equal(p.started,true)})
test('unknown group shape rejected',()=>assert.throws(()=>basicMetrics({stats:[{unknown:[]}]})))

test('real lineup format uses player_id and subs',()=>{const p=joinPlayers(m,basic,advanced,{match_id:m.id,home_team:{id:m.home},away_team:{id:m.away},home:{confirmed:true,starters:[],subs:[{player_id:player.id,position_id:2}]},away:{confirmed:false}})[0];assert.equal(p.started,false);assert.equal(p.lineup_position_id,2)})
test('wrong lineup team rejected',()=>assert.throws(()=>joinPlayers(m,basic,advanced,{match_id:m.id,home_team:{id:m.away}})))
test('array player payload and match wrapper both accepted',()=>assert.equal(joinPlayers(m,basic.players,advanced,null).length,1))
test('wrong advanced match rejected',()=>assert.throws(()=>joinPlayers(m,basic,{...advanced,match_id:'m_DEF123'},null)))

test('real basic group dictionary, empty bench group and typed totals',()=>{const p=basicMetrics({stats:[{key:'top_stats',title:'Top stats',stats:{minutes_played:{type:'integer',value:90},accurate_passes:{type:'fractionWithPercentage',value:10,total:12}}},{key:'attack',stats:{}}]});assert.equal(p.minutes_played,90);assert.equal(p.accurate_passes__total,12)})
test('unknown scalar field does not silently become zero',()=>assert.throws(()=>basicMetrics({stats:[{key:'top_stats',stats:{goals:0}}]})))
test('persisted successful requests are reused across process instances',async()=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path')
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pitch-cache-'))
 let calls=0
 try{
  const c=new Client(dir,{key:'test-not-live',fetchImpl:async()=>{calls++;return new Response(JSON.stringify({data:{players:[]}}),{status:200,headers:{'x-quota-remaining':'14999'}})}})
  await c.get('/v1/matches/m_ABC123/players')
  await c.get('/v1/matches/m_ABC123/players')
  const resumed=new Client(dir,{key:null,fetchImpl:async()=>{throw Error('network must not be used')}})
  assert.equal((await resumed.get('/v1/matches/m_ABC123/players')).status,'ok')
  assert.equal(calls,1)
 }finally{await fs.rm(dir,{recursive:true,force:true})}
})

test('live dictionary uses display labels, canonical IDs and nested stat objects',()=>{
 const p=basicMetrics({stats:[{key:'top_stats',stats:{'Accurate long balls':{key:'long_balls_accurate',stat:{type:'fractionWithPercentage',value:3,total:7}},'Expected assists (xA)':{key:'expected_assists',stat:{type:'double',value:0.12}}}}]})
 assert.equal(p.long_balls_accurate,3)
 assert.equal(p.long_balls_accurate__total,7)
 assert.equal(p.expected_assists,.12)
 assert.equal(p['Accurate long balls'],undefined)
})
test('nested array stats use canonical key',()=>assert.equal(basicMetrics({stats:[{stats:[{key:'goals',stat:{type:'integer',value:0}}]}]}).goals,0))

test('unkeyed provider metric is quarantined rather than invented or dropping the player',()=>{
 const unmapped=[]
 const p=basicMetrics({stats:[{key:'top_stats',stats:{'Unmapped display value':{key:'',stat:{type:'integer',value:42}},'Goals':{key:'goals',stat:{type:'integer',value:1}}}}]},unmapped)
 assert.equal(p.goals,1)
 assert.equal(Object.keys(p).length,1)
 assert.deepEqual(unmapped,[{group:'top_stats',label:'Unmapped display value',provider_key:''}])
})

test('unused duplicate bench IDs are recorded without creating statistical facts',()=>{
 const issues=[],other='p_DEF123'
 const xi={home:{confirmed:true,starters:[{player_id:player.id}],subs:[{player_id:other,name:'First',shirt_number:'30'},{player_id:other,name:'Second',shirt_number:'77'}]},away:{confirmed:false}}
 const ps=joinPlayers(m,basic,advanced,xi,issues)
 assert.equal(ps.length,1);assert.equal(ps[0].started,true);assert.equal(issues.length,1);assert.equal(issues[0].player_id,other)
})
test('duplicate lineup ID with statistics remains rejected',()=>{
 const xi={home:{confirmed:true,starters:[],subs:[{player_id:player.id},{player_id:player.id}]},away:{confirmed:false}}
 assert.throws(()=>joinPlayers(m,basic,advanced,xi),/Duplicate lineup ID/)
})
test('duplicate starter ID remains rejected even without statistics',()=>{
 const other='p_DEF123'
 assert.throws(()=>joinPlayers(m,basic,advanced,{home:{confirmed:true,starters:[{player_id:other},{player_id:other}],subs:[]},away:{confirmed:false}}),/Duplicate lineup ID/)
})
test('duplicate lineup ID across teams remains rejected',()=>{
 const other='p_DEF123'
 assert.throws(()=>joinPlayers(m,basic,advanced,{home:{confirmed:true,starters:[],subs:[{player_id:other}]},away:{confirmed:true,starters:[],subs:[{player_id:other}]}}),/Duplicate lineup ID/)
})

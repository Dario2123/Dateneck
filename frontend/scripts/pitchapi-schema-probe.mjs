// Small isolated schema diagnostic; no DB writes, no raw body or key logging.
const key=process.env.PITCHAPI_API_KEY
if(!key)throw Error('PITCHAPI_API_KEY missing')
const m='m_2R6XdR'
function shape(o){
  if(!o||typeof o!=='object')return typeof o
  const out={}
  for(const [k,v] of Object.entries(o)){
    if(Array.isArray(v))out[k]=v.length?{length:v.length,first:typeof v[0]==='object'?Object.keys(v[0]):typeof v[0]}:{length:0}
    else if(v&&typeof v==='object')out[k]={keys:Object.keys(v),ids:Object.fromEntries(Object.entries(v).filter(([a,b])=>/id$/.test(a)&&typeof b==='string'))}
    else if(/id$/.test(k)||['key','type','confirmed','status'].includes(k))out[k]=v
    else out[k]=typeof v
  }
  return out
}
for(const endpoint of ['','/players','/advanced/players','/advanced','/lineups']){
 const r=await fetch('https://api.pitchapi.dev/v1/matches/'+m+endpoint,{headers:{'X-API-KEY':key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(15000)})
 const j=await r.json();if(!r.ok)throw Error('HTTP '+r.status+' '+j.error?.code)
 const d=j.data
 console.log('SHAPE',endpoint||'match',JSON.stringify(shape(d)))
 if(d.players?.length){
   const p=d.players[0];console.log('PLAYER',endpoint,JSON.stringify(shape(p)))
   if(p.stats?.length){console.log('GROUP',JSON.stringify(shape(p.stats[0])));let g=p.stats[0];let arr=Object.values(g).find(Array.isArray);if(arr)console.log('STAT',JSON.stringify(shape(arr[0])))}
 }
 if(endpoint==='/lineups'){
   for(const side of ['home','away']){
      const s=d[side];console.log('SIDE',side,JSON.stringify(shape(s)))
      for(const field of ['starters','substitutes','bench'])if(s?.[field]?.length)console.log('XI',side,field,JSON.stringify(shape(s[field][0])))
   }
 }
}

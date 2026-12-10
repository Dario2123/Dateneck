// Read-only provider discovery. Run manually with a server-side key.
// No database writes; no credentials or raw response payloads in logs.
const key = process.env.PITCHAPI_API_KEY
const base = 'https://api.pitchapi.dev'
const season = '2026/2027'
let calls = 0
function log(label, data) {
  console.log('[pitchapi-probe]', label, JSON.stringify(data))
}
function rows(data, names) {
  if (Array.isArray(data)) return data
  for (const name of names) if (Array.isArray(data?.[name])) return data[name]
  throw new Error('Unexpected collection envelope: ' + Object.keys(data ?? {}).join(','))
}
async function get(path) {
  if (++calls > 8) throw new Error('Probe call limit exceeded')
  const response = await fetch(base + path, {
    headers: {'X-API-KEY': key, Accept: 'application/json'},
    redirect: 'error',
    signal: AbortSignal.timeout(15000)
  })
  const json = await response.json()
  log('request', {path, status: response.status, quotaRemaining: response.headers.get('x-quota-remaining'), quotaLimit: response.headers.get('x-quota-limit'), errorCode: json.error?.code})
  if (!response.ok || json.data == null) throw new Error('Provider request failed: ' + response.status)
  return json.data
}
function countryName(league) {
  return typeof league.country === 'string' ? league.country : league.country?.name ?? league.country?.code ?? league.country_name ?? league.countryName ?? league.country_code ?? league.countryCode ?? league.category?.name ?? league.category ?? ''
}
function coverage(players) {
  const fields = new Map()
  function visit(o, prefix = '', depth = 0) {
    if (!o || typeof o !== 'object' || Array.isArray(o) || depth > 4) return
    for (const [k,v] of Object.entries(o)) {
      if (!/^[a-zA-Z0-9_]+$/.test(k)) continue
      const path = prefix ? prefix + '.' + k : k
      if (typeof v === 'number' && Number.isFinite(v)) {
        const f = fields.get(path) ?? {numeric:0, nonzero:0}
        f.numeric++; if (v !== 0) f.nonzero++
        fields.set(path, f)
      } else if (v && typeof v === 'object' && !Array.isArray(v)) visit(v, path, depth + 1)
    }
  }
  players.forEach(p => visit(p))
  return Object.fromEntries([...fields].filter(([k]) => /progress|carry|carrie|threat|vaep|xt_|(^|\.)xt($|\.)|xg|xag|xa_|sca|gca|through|switch|box|penalty_area|pressure|recover|minutes|rating|final_third|possession_value/i.test(k)).sort(([a],[b]) => a.localeCompare(b)))
}
async function main() {
  if (!key) throw new Error('PITCHAPI_API_KEY is missing')
  const leagues = rows(await get('/v1/leagues'), ['leagues','items'])
  const candidates = leagues.filter(l => l.name === 'Bundesliga')
  let league = candidates.find(l => /germany|deutschland|^de$|^ger$/i.test(String(countryName(l))))
  log('catalogue', {count: leagues.length, bundesligaCandidates: candidates.map(l=>({id:l.id,name:l.name,country:countryName(l), keys:Object.keys(l), labels:Object.fromEntries(Object.entries(l).filter(([k,v])=>typeof v==='string' && /country|region|category|slug/i.test(k)))}))})
  if (!league) {
    for (const candidate of candidates) {
      if (!/^l_[A-Za-z0-9_-]+$/.test(candidate.id)) continue
      const raw = await get('/v1/leagues/' + candidate.id)
      const detail = raw.league ?? raw
      log('league-detail', {id:candidate.id, keys:Object.keys(detail), labels:Object.fromEntries(Object.entries(detail).filter(([k,v])=>typeof v==='string' && /country|region|category|slug|name/i.test(k)))})
      if (/germany|deutschland|^de$|^ger$/i.test(String(countryName(detail)))) { league = candidate; break }
    }
  }
  if (!league || typeof league.id !== 'string' || !/^l_[A-Za-z0-9_-]+$/.test(league.id)) throw new Error('German Bundesliga not resolved')
  const matches = rows(await get('/v1/leagues/' + league.id + '/matches?season=' + encodeURIComponent(season) + '&status=played'), ['matches','items'])
  log('season', {season, matches:matches.length})
  const sorted = matches.filter(m => typeof m.id === 'string' && /^m_[A-Za-z0-9_-]+$/.test(m.id)).sort((a,b) => String(b.time_utc ?? b.date ?? '').localeCompare(String(a.time_utc ?? a.date ?? '')))
  if (!sorted.length) throw new Error('No played matches')
  for (const match of sorted.slice(0,2)) {
    const data = rows(await get('/v1/matches/' + match.id + '/advanced/players'), ['players','items'])
    const basic = rows(await get('/v1/matches/' + match.id + '/players'), ['players','items'])
    log('match', {id:match.id,time:match.time_utc,home:match.home_team?.name,away:match.away_team?.name,advancedPlayers:data.length,basicPlayers:basic.length,advancedGroups:Object.keys(data[0]??{}),basicGroups:Object.keys(basic[0]??{}),coverage:coverage(data)})
  }
}
try { await main(); log('complete',{calls}) } catch(e) {
  // Avoid printing request headers, raw provider content, or stack traces.
  log('failed',{message:String(e.message).replaceAll(key || '__no_key__','[redacted]'),calls})
  process.exitCode = 1
}

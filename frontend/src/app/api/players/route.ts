import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase-server'
import { validateLeague, findUnexpectedParams } from '@/lib/validation'
import { DEFAULT_SEASON, validateSeason } from '@/lib/season'

export const dynamic = 'force-dynamic'
const PAGE_SIZE = 200
const MAX_PAGES = 25

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const league = validateLeague(searchParams.get('league'))
  const season = searchParams.get('season') ?? DEFAULT_SEASON

  if (
    !league ||
    !validateSeason(season) ||
    findUnexpectedParams(searchParams, ['league', 'season']).length ||
    searchParams.getAll('league').length !== 1 ||
    searchParams.getAll('season').length > 1
  ) {
    return NextResponse.json({ error: 'Invalid league or season parameter' }, { status: 400 })
  }

  try {
    const db = getSupabaseServer()
    const rows: unknown[] = []
    for (let page = 0; page < MAX_PAGES; page++) {
      const start = page * PAGE_SIZE
      const { data, error } = await db
        .from('players')
        .select('*, player_stats(*)')
        .eq('league', league)
        .eq('player_stats.season', season)
        .order('sofascore_id', { ascending: true })
        .range(start, start + PAGE_SIZE - 1)

      if (error) throw error
      rows.push(...(data ?? []))
      if (!data || data.length < PAGE_SIZE) {
        return NextResponse.json({ data: rows, season })
      }
    }
    // Never return a silently truncated league.
    throw new Error('League data exceeds configured page limit')
  } catch (error) {
    console.error('[/api/players] request failed', error)
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}

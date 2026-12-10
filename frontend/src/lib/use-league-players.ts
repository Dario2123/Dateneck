'use client'

import { useEffect, useState } from 'react'

type PlayerRow = Record<string, unknown> & {
  player_stats?: Record<string, unknown>[]
}

export async function fetchLeaguePlayers<T>(
  league: string,
  signal?: AbortSignal,
): Promise<T[]> {
  const params = new URLSearchParams({ league })
  const response = await fetch('/api/players?' + params, { signal })
  if (!response.ok) throw new Error('Spielerdaten konnten nicht geladen werden.')
  const body: { data?: PlayerRow[] } = await response.json()
  if (!Array.isArray(body.data)) throw new Error('Ungültige Serverantwort.')
  return body.data.map(({ player_stats, ...player }) => ({
    ...player,
    ...(player_stats?.[0] ?? {}),
  })) as T[]
}

export function useLeaguePlayers<T>(league: string) {
  const [players, setPlayers] = useState<T[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setPlayers([])
    setLoading(true)
    setError(null)
    fetchLeaguePlayers<T>(league, controller.signal)
      .then(data => { if (!controller.signal.aborted) setPlayers(data) })
      .catch(() => {
        if (!controller.signal.aborted) setError('Spielerdaten konnten nicht geladen werden. Bitte erneut versuchen.')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [league])

  return { players, loading, error }
}

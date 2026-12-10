// The baseline is the historical 2025/26 snapshot, not today's clock.
export function getDepartureYear(contractUntil: string | null | undefined, baselineStartYear: number): number | undefined {
  if (!contractUntil || !/^\d{4}-\d{2}-\d{2}$/.test(contractUntil)) return undefined
  const expiry = Date.parse(contractUntil + 'T00:00:00Z')
  if (!Number.isFinite(expiry) || new Date(expiry).toISOString().slice(0, 10) !== contractUntil) return undefined
  for (let season = 2; season <= 4; season++) {
    if (expiry < Date.UTC(baselineStartYear + season - 1, 6, 1)) return season
  }
  return undefined
}

// The existing data pipeline imports the 2025/26 snapshot.
// Do not silently switch to a new season before importing matching data.
export const DEFAULT_SEASON = '25/26'

export function validateSeason(value: string): boolean {
  if (!/^\d{2}\/\d{2}$/.test(value)) return false
  const [start, end] = value.split('/').map(Number)
  return (start + 1) % 100 === end
}

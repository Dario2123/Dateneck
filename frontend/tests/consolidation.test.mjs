import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SEASON, validateSeason } from '../src/lib/season.ts'
import { getDepartureYear } from '../src/lib/cycle-projection.ts'
import { validateLeague, findUnexpectedParams } from '../src/lib/validation.ts'

test('existing snapshot and valid consecutive seasons', () => {
  assert.equal(DEFAULT_SEASON, '25/26')
  for (const season of ['25/26', '26/27', '99/00']) assert.equal(validateSeason(season), true)
  for (const season of ['', '2025/2026', '25/27', 'xx/yy']) assert.equal(validateSeason(season), false)
})

test('league validation and unknown parameters', () => {
  assert.equal(validateLeague('Bundesliga'), 'Bundesliga')
  assert.equal(validateLeague('not a league'), null)
  assert.deepEqual(findUnexpectedParams(new URLSearchParams('league=Bundesliga&unexpected=1'), ['league', 'season']), ['unexpected'])
})

test('contract boundaries use the fixed historical snapshot', () => {
  assert.equal(getDepartureYear('2026-06-30', 2025), 2)
  assert.equal(getDepartureYear('2026-07-01', 2025), 3)
  assert.equal(getDepartureYear('2027-06-30', 2025), 3)
  assert.equal(getDepartureYear('2028-06-30', 2025), 4)
  assert.equal(getDepartureYear('2028-07-01', 2025), undefined)
})

test('missing and invalid contract dates', () => {
  for (const date of [null, undefined, '', 'not-a-date', '2026-02-31']) {
    assert.equal(getDepartureYear(date, 2025), undefined)
  }
})

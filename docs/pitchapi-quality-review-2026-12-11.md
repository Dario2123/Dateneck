# PitchAPI snapshot quality review — 2026-12-11

Scope: ten pinned leagues, season 2026/2027, fixture manifest from 2026-12-10. Read-only SQL review of the private cloud ingestion database at 2026-12-11 18:03 UTC. No provider re-fetch, publication or changes to source tables. This review is of the captured snapshot, not an assurance of current-season completeness after the manifest date or of every provider statistic's real-world accuracy.

## Outcome

Structurally consistent, with documented data-coverage exceptions. Keep publication/full-completion gate closed pending resolution of the blocked fixture and metric mapping review.

- 1,382 planned fixtures, 1,381 imported; 1 blocked.
- 5,539 jobs, 5,537 successful, 2 explicitly unavailable, zero pending or failed. All jobs reference distinct existing cache objects. 19,269,927 raw-cache bytes (includes unavailable markers).
- 5,610 distinct player IDs; 58,625 player-match rows; 43,294 positive-minute rows; 43,020 of those have Advanced Stats (99.37%).
- 2,762 match-team rows and 2,762 team-stat rows. Zero orphan player-to-match-team rows, invalid home/away assignments, incomplete team-stat pairs, missing imported fixtures, cache metadata gaps or player-count diagnostic mismatches.
- Zero nonnumeric values in normalized basic/advanced JSON; observed minutes 1–105. Zero known starters with missing minutes.
- All 15 private tables have RLS; checked grants (anon SELECT and authenticated INSERT) absent. Original public counts remain 5,511 players and 4,910 stats rows.
- 127,405,203 database bytes. Season aggregates still empty.

## Coverage by league

| League | Planned | Imported | Positive-minute rows | Advanced rows |
|---|---:|---:|---:|---:|
| 2. Bundesliga | 117 | 117 | 3641 | 3591 |
| Bundesliga | 108 | 108 | 3394 | 3367 |
| Championship | 240 | 240 | 7459 | 7420 |
| Eredivisie | 134 | 134 | 4202 | 4152 |
| La Liga | 152 | 152 | 4807 | 4799 |
| Ligue 1 | 117 | 117 | 3651 | 3639 |
| Premier League | 140 | 140 | 4324 | 4301 |
| Primeira Liga | 108 | 107 | 3412 | 3383 |
| Serie A | 140 | 140 | 4440 | 4430 |
| Super Lig | 126 | 126 | 3964 | 3938 |

## Open quality findings

1. Braga–Gil Vicente, 2026-10-19, m_4SRyIC: both advanced endpoints returned unavailable; basic players and lineups were cached successfully. Review a basic-only import with explicit missing Advanced Stats and missing team-stat coverage; do not treat absent values as zero or mark all endpoints successful.
2. 274 positive-minute rows have no advanced payload; 95 lack basic data. Progressive passes, progressive carries, xT and VAEP each present for all 43,020 positive-minute advanced rows. Aggregate per-metric coverage using only observed minutes for per-90; do not manufacture zeros.
3. 15,331 rows lack minutes; none have advanced or nonempty basic metrics, none are known starters. 15,282 are nonstarters and 49 have unknown starting status. Do not silently interpret these as appearances or exact zero minutes.
4. 127 positive-minute rows lack confirmed starting status. Three match-team groups lack 11 mapped starters: both teams of m_041XzQ (Cambuur/Go Ahead Eagles; zero confirmed starters in normalized records), Karlsruher SC in m_3byyjJ (10). Preserve unknown starts rather than infer.
5. Every imported fixture logs unmapped Shotmap (empty key) and Tackles (matchstats.headers.tackles). Verify explicit canonical mapping and backfill from cache, not provider re-fetch. Shotmap is not a numeric scouting metric. Advanced defending.tackles is distinct from basic provider mapping.
6. m_303qJY has two different unused bench players sharing an ID; diagnostic preserved, no player fact row for the ambiguous ID. This is a known source identity conflict, not a resolved identity.
7. No independent match-by-match source comparison, full cached payload checksum audit, or fresh run of the added regression tests has been performed in this review. Season aggregation and UI integration remain pending.

## Repeatable checks

See database/pitchapi_quality_audit.sql. Run read-only before aggregation and after any remediation. A complete API-job queue is not equivalent to complete metric coverage.

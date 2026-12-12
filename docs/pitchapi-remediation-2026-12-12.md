# Provisional data remediation — 2026-12-12

Applied migration pitchapi_provisional_quality_review_v1. Source player_match_stats and original cached responses remain untouched. Review view is private (security_invoker=true; no anon/authenticated SELECT), not a published data source.

## Minutes policy
Prefer valid integer basic minutes 1–90 as a provisional regulation-time denominator. Keep imported minutes, advanced minutes (only when advanced payload exists), difference and status. No advanced-only fallback; do not infer missing minutes or starts. A difference greater than 5 is flagged, not treated as verified. This is a review policy, not a fully validated independent source.
External spot checks support rejecting full-match durations for late substitutions:
- Aitor Mañas, Racing–Alavés, 2026-09-12: entered 86th minute, later removed due to injury. https://www.laliga.com/en-NG/match/temporada-2026-2027-laliga-ea-sports-r-racing-club-deportivo-alaves-5 and https://gate.statbunker.com/competitions/MatchDetails/La-Liga-26/27/Racing-Santander-VS-CD-Alaves?comp_id=792&date=12-Sep-2026&match_id=129094
- Ricky-Jade Jones, Hannover–St. Pauli, 2026-10-17: substitute later withdrawn injured. https://www.bundesliga.com/en/2bundesliga/matchday/2026-2027/8/hannover-96-vs-fc-st-pauli/liveticker/ and https://datencenter.dfb.de/datencenter/2-bundesliga/2026-27/8-spieltag/hannover-96-fc-st-pauli-2419344
- Maximilian Breunig, Fürth–Heidenheim, 2026-09-06: substitute later withdrawn. https://www.sportschau.de/live-und-ergebnisse/european-championships/deutschland-2-bundesliga/ma12194179/spvgg-greuther-fuerth_1-fc-heidenheim_1846/liveticker and https://sport.sky.de/fussball/gr-fuerth-vs-heidenheim/spielfilm/563648
These spot checks support the source preference, not exact equality of all basic minutes with independent event timings.

## Live verification
58,625 view rows; 43,041 valid basic review minutes, of which 42,767 also have Advanced Stats. 33,034 basic preferred within 5 minutes; 9,733 discrepancies >5; 274 basic-only; 253 positive imported minutes without valid basic minutes (review minutes null); 15,331 appearance unknown. No non-basic minute fallback. Examples review/old: Mañas 3/96, Jones 4/94, Breunig 4/90.
Top speed: 24 outliers above 45 in unverified provider units, 4,104 remaining numeric values unit-unverified, 54,497 missing. All 4,128 speed values removed from review_basic pending unit confirmation; retained separately for inspection. review_topspeed is a provisional range-filtered value only, not for ranking.
Original 58,625 player-match rows; original public counts 5,511 players, 4,910 stats. Zero season aggregate rows. One fixture remains blocked due to unavailable Advanced Stats. Tackles mapping, basic-only fixture handling, regression tests, final minute policy and season aggregation remain open. No provider requests made.

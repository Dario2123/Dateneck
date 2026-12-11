# Semantic quality review — 2026-12-11

Read-only review of the private PitchAPI snapshot. No new provider requests, no changes to source tables, no production deployment. Publication and aggregation remain gated.

## Results
- 58,625 player-match rows; 1,381 imported matches, 1 blocked (m_4SRyIC; advanced endpoints unavailable); zero season aggregate rows.
- 2,762/2,762 match-team score sums reconcile with basic player goals plus opponent own goals; no team with more assists than goals. Missing goal fields were coalesced to zero only for this reconciliation test, not for individual season totals.
- Zero advanced progressive passes > passes, progressive carries > carries, won take-ons > attempts, won aerials > aerials; zero PV/VAEP component-sum discrepancies above 0.0002.
- Zero basic numerator > associated denominator across nine tested fraction/distance metric pairs.
- 43,041 positive-minute rows have basic minutes; 41,301 differ from the selected minutes; 9,733 differ by >5 minutes; max difference 93. Of 42,767 with advanced payload and basic minutes, 9,731 have advanced minutes higher by >5, two lower by >5. Major examples: Aitor Mañas (m_2kB9UX) basic 3 / selected 96; Ricky-Jade Jones (m_4IKt5y) 4 / 94; Maximilian Breunig (m_2LiZVg) 4 / 90; Andrea Cambiaso (m_2xDJfN) 10 / 85. Selected minutes prioritize advanced source, which can seriously distort per-90. Retain both sources, validate playing time against substitution logs and choose a documented canonical denominator; do not blindly overwrite.
- 24 of 4,128 basic topspeed values exceed 100 in source units, all Premier League. Range 144.100006 to 9900.799805. Quarantine physical-speed outliers from rankings pending unit validation, preserve raw values.
- Previous findings (missing Advanced Stats, ambiguous bench ID, missing starts, unrecognized basic Tackles key) remain open.
## Independent spot checks
- Bayern–Stuttgart, 2026-08-28, 5:1, official Bundesliga: https://www.bundesliga.com/de/bundesliga/news/fc-bayern-muenchen-vfb-stuttgart-spieltag-1-spielbericht-highlights-38852/
- Holstein Kiel–St. Pauli, 2026-08-14, 2:2, NDR: https://www.ndr.de/sport/ergebnisse/spielstatistik-3514.html
- Arsenal–Coventry, 2026-08-21, 3:0, goal scorers Kai Havertz, Bukayo Saka and Martin Ødegaard match imported player goals: https://www.skysports.com/football/arsenal-vs-coventry/report/559444
- Three score checks and one scorer check are not an independent verification of every match or of the provider's xT/VAEP models.
## Release gates
1. Establish canonical minutes by independent substitution/lineup checks, store provenance and coverage; do not aggregate with current unchecked denominator.
2. Quarantine implausible physical metrics, verify units, backfill explicitly mapped basic Tackles from cache; avoid double counting advanced tackles.
3. Review basic-only fixture import with explicit missing advanced coverage.
4. Test coverage-aware aggregation, per-90 only with valid observed minutes, weighted fractions, missing vs zero, team transfers and regression suite.
5. Check API/provider publication rights and deploy preview only after quality gates. Production untouched.

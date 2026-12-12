# Dateneck consolidation (phase 1)

Source: TalentLens commit `d179d9dc55d8db36e8b7e6ae882e9891770a6b0c`. See [original MIT notice](talentlens-license.txt) for inherited source. Dateneck base: `4f5ca1a7f2235fc28c9a5cf640c1e4d18f145303`.

## Decisions
- Preserve Dateneck branding, Vercel deployment target, Python pipeline, and Cycle Radar.
- Import TalentLens+ detail features, Kickbase, metrics, and server-side API infrastructure.
- Keep existing Next.js 15 / React 18 dependencies for this integration; upgrade separately after a compatibility and security review.
- Retain the 25/26 snapshot and its four season labels. Treat projections as scenarios, not predictions of live results.
- No database or production deployment changes; no repository archival in this phase.

## Before merge
- [ ] Install dependencies, generate and commit the npm lockfile, type-check, build, and run tests using Node 22.
- [ ] Check the Vercel preview with the existing anonymous Supabase credentials.
- [ ] Verify database RLS/read grants and `players.contract_until`; test against a non-production environment first.
- [ ] Check all five modules and rapid league switching; verify empty and failed API responses.
- [ ] Compare sample player IDs, 25/26 scores, Kickbase estimates, and Cycle Radar projections with both original applications.
- [ ] Validate source-data rights and current dependency advisories.
- [ ] Add automated tests for metrics, data imports and browser flows; move the limiter to a shared store if required by traffic.
- [ ] Only after successful verification, merge and link/archive predecessor repositories as a separate decision.

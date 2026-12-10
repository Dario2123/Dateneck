# PitchAPI initial ingestion — staged, no production writes

Scope: existing 10 Dateneck leagues, 2026/2027, settled matches only. Prior 25/26 Sofascore snapshot stays independent. Four requests per match: player basics, player advanced, team advanced, confirmed lineups. No N+1 player requests. All provider payloads cached compressed with route identity. All IDs opaque, validate prefix + six base62 characters; leagues by exact country and normalized explicit names. Transfers retain team per match; season aggregation by player/league/season and by team. No fuzzy joins to Sofascore IDs. Separate identity crosswalk later, only verified matches; age/market/contract gaps remain null.

Node 22 or newer. From frontend, set PITCHAPI_API_KEY as an environment variable or use Node --env-file with an untracked file. Never commit credentials/cache.
1. npm test (offline)
2. npm run pitchapi:preflight (11 catalogue/schedule calls plus 8 sample calls in a fresh cache, unless a validation fails)
3. Review LEAGUE, PLAN, SAMPLE, PREFLIGHT_OK output and coverage. Keep the same cache directory.
4. npm run pitchapi:fetch -- --confirm (explicit approval; resumes cached endpoints)
5. npm run pitchapi:report (offline; verify report.json and gzip NDJSON exports)

Use --dir PATH and --season 2026/2027 consistently, with a separate directory for any other season or refreshed snapshot. Local disk or persistent runner only, not a Vercel serverless function or ephemeral CI build. On crash the .lock may remain: verify no process is running before removal. Cached ANALYTICS_UNAVAILABLE is explicit, never a zero. To retry a provider correction use a new snapshot or deliberately remove the specific cached route after review. Do not delete the whole cache to retry an error.

The export is staging only, not a production database migration. Raw responses contain full provider metrics; season export currently only additive allowlisted advanced fields, missing observations excluded from the per90 denominator and coverage retained. Basic stats preserved by key and fraction totals, no averaging percentages. Confirm basic field names, lineups, and actual metric semantics in sample before scaling. Ratings and weighted percentages require a separate reviewed aggregation. No cross-provider xA/xAG substitution. No full tracking/packing inferred.

Before database load: measure compressed and projected PostgreSQL size, compare with free quota and current DB; select compact typed columns, preserve raw locally. Design FK/unique keys and RLS (public read only if intended), staging validation, season publication gate. No production table or data changes from this script.

Docs: https://pitchapi.dev/docs ; https://pitchapi.dev/docs/leagues ; https://pitchapi.dev/docs/teams-players ; https://pitchapi.dev/docs/player-stats ; https://pitchapi.dev/docs/metrics ; https://pitchapi.dev/docs/lineups

## Verified schema and budget (2026-12-10)

All ten league IDs are pinned in pitchapi-config.json and rechecked against the provider catalogue. Initial plan: 1,382 fixtures; 5,528 match requests plus 11 catalogue/schedule requests. Lineups use `player_id` and `subs`; player basic response is an array, advanced response is wrapped in `players` with `match_id`. Use `npm run pitchapi:run -- --confirm` for a single invocation that plans, validates samples, fetches and reports. All successful responses are immediately cached; sample matches are reused. Validation failures are quarantined in the report without re-fetching successfully cached endpoints. Review raw/derived coverage before upload. Team advanced and lineup exports are also available. Actual PostgreSQL size is not inferred from gzip size.

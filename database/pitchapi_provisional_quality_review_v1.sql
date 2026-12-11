-- Private, provisional review layer. Do not use for publication.
create view pitchapi.player_match_review_v1 with (security_invoker=true) as
WITH src AS (
         SELECT p.match_id,
            p.team_id,
            p.player_id,
            p.minutes,
            p.started,
            p.lineup_position_id,
            p.has_basic,
            p.has_advanced,
            p.basic,
            p.advanced,
            m.league_id,
            m.season,
                CASE
                    WHEN jsonb_typeof(p.basic -> 'minutes_played'::text) = 'number'::text THEN (p.basic ->> 'minutes_played'::text)::numeric
                    ELSE NULL::numeric
                END AS basic_minutes,
                CASE
                    WHEN p.has_advanced THEN p.minutes
                    ELSE NULL::smallint
                END AS advanced_minutes,
                CASE
                    WHEN jsonb_typeof(p.basic -> 'physical_metrics_topspeed'::text) = 'number'::text THEN (p.basic ->> 'physical_metrics_topspeed'::text)::numeric
                    ELSE NULL::numeric
                END AS raw_topspeed
           FROM pitchapi.player_match_stats p
             JOIN pitchapi.matches m ON m.id = p.match_id
        )
 SELECT match_id,
    player_id,
    team_id,
    league_id,
    season,
    started,
    has_basic,
    has_advanced,
    minutes AS imported_minutes,
    basic_minutes,
    advanced_minutes,
        CASE
            WHEN basic_minutes >= 1::numeric AND basic_minutes <= 90::numeric AND mod(basic_minutes, 1::numeric) = 0::numeric THEN basic_minutes::smallint
            ELSE NULL::smallint
        END AS review_minutes,
        CASE
            WHEN basic_minutes >= 1::numeric AND basic_minutes <= 90::numeric AND mod(basic_minutes, 1::numeric) = 0::numeric THEN
            CASE
                WHEN advanced_minutes IS NULL THEN 'basic_only'::text
                WHEN abs(basic_minutes - advanced_minutes::numeric) > 5::numeric THEN 'basic_preferred_discrepancy'::text
                ELSE 'basic_preferred'::text
            END
            WHEN minutes > 0 THEN 'minutes_unverified'::text
            ELSE 'appearance_unknown'::text
        END AS minutes_status,
        CASE
            WHEN basic_minutes IS NOT NULL AND advanced_minutes IS NOT NULL THEN advanced_minutes::numeric - basic_minutes
            ELSE NULL::numeric
        END AS minutes_delta,
    raw_topspeed,
        CASE
            WHEN raw_topspeed >= 0::numeric AND raw_topspeed <= 45::numeric THEN raw_topspeed
            ELSE NULL::numeric
        END AS review_topspeed,
        CASE
            WHEN raw_topspeed IS NULL THEN 'missing'::text
            WHEN raw_topspeed >= 0::numeric AND raw_topspeed <= 45::numeric THEN 'unit_unverified'::text
            ELSE 'outlier_quarantined'::text
        END AS topspeed_status,
    basic - 'physical_metrics_topspeed'::text AS review_basic,
    advanced
   FROM src;
revoke all on pitchapi.player_match_review_v1 from public,anon,authenticated;
comment on view pitchapi.player_match_review_v1 is 'Private provisional review only: basic regulation-time minutes preferred; missing minutes not replaced by advanced minutes. No publication or approved per-90 denominator implied. All speed values withheld from metric JSON pending unit validation.';

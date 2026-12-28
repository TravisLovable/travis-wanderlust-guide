-- Transport card, one container per airport: the best way in, one plain-
-- language catch, at most 2 other options. Cities with more than one airport
-- (Tokyo: HND, NRT) get a toggle. Schema only: the rows' airports are filled
-- after approval (draft: supabase/drafts/transport_airports.sql). Rows without
-- airports keep working (the card builds one airport from options).
--
-- airports: [{ code, name, main, best: {label, tile, minutes_min, minutes_max, cost},
--              catch, others: [{label, minutes_min, minutes_max, cost}] }]

alter table public.transport_guides add column if not exists airports jsonb;

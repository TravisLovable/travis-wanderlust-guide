-- Ground, fourth source: Canadian government travel advice (travel.gc.ca),
-- from its open data (data.international.gc.ca/travel-voyage, Open Government
-- Licence – Canada). Automated (not approval-gated) and always labeled as
-- Canadian advice. One row per country, read at most daily (canadaAdvice.ts).

create table if not exists public.canada_travel_advice (
  country_code text primary key check (country_code ~ '^[A-Z]{2}$'),
  ok boolean not null default false, -- false: no advice, or the source was down
  slug text,                         -- travel.gc.ca/destinations/{slug}
  level int,                         -- 0 normal precautions … 3 avoid all travel
  reason text,                       -- the country-level "due to …"
  areas jsonb,                       -- parsed [{tier, name, partial, except[], text, reason}]
  last_error text,                   -- why the last read failed; null after a good one
  fetched_at timestamptz not null default now()
);

alter table public.canada_travel_advice enable row level security;
-- Read and written by Edge Functions with the service role only.

-- Ground, second source: UK government (FCDO) foreign travel advice from the
-- GOV.UK Content API. Automated (not approval-gated) and always labeled as UK
-- advice. One row per country, refreshed at most daily when a trip asks for it.

create table if not exists public.uk_travel_advice (
  country_code text primary key check (country_code ~ '^[A-Z]{2}$'),
  slug text,                 -- GOV.UK page, e.g. "mexico"
  uk_updated_at timestamptz, -- the page's public_updated_at
  areas jsonb,               -- parsed [{tier, text, except[], heading}]
  fetched_at timestamptz not null default now()
);

alter table public.uk_travel_advice enable row level security;
-- Read and written by Edge Functions with the service role only.

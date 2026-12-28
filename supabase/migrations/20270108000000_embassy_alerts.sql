-- Ground, third source: US embassy alerts, from each embassy's alerts feed
-- ({country}.usembassy.gov/category/alert/feed/). Automated (not
-- approval-gated) and labeled "US Embassy". One row per country, read at most
-- every 3 hours when a trip asks for it (embassyAlerts.ts).

create table if not exists public.embassy_alerts (
  country_code text primary key check (country_code ~ '^[A-Z]{2}$'),
  ok boolean not null default false, -- false: no feed, or it was down
  alerts jsonb,                      -- parsed [{type, title, url, posted_at, location, event}]
  fetched_at timestamptz not null default now()
);

alter table public.embassy_alerts enable row level security;
-- Read and written by Edge Functions with the service role only.

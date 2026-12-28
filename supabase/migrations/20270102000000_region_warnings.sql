-- Ground: region-level US State Department warnings ("Guerrero state – Do not
-- travel"), curated from the full advisory page and approval-gated. The data
-- API and RSS only carry the summary, and travel.state.gov refuses automated
-- requests, so these rows are made from the page text and approved by hand.
--
-- source_updated_at is the advisory's "Updated" time when the rows were made.
-- When the State Department API reports a newer time for that country, the
-- rows still show (the old warning most likely still applies) and an ops text
-- asks for a re-check; region_warning_checks records that alert once.

create table if not exists public.region_warnings (
  id uuid primary key default gen_random_uuid(),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  -- As the advisory names it, e.g. "Guerrero".
  area text not null,
  -- Names a place search may return for it, e.g. {Guerrero, Gro., Acapulco, Taxco}.
  match_names text[] not null default '{}',
  -- Carve-outs the advisory makes, e.g. "Cauca (excluding Popayán)" → {Popayán}.
  excluded_names text[] not null default '{}',
  tier text not null check (tier in ('do_not_travel', 'reconsider')),
  -- Plain reason, e.g. "crime".
  reason text,
  source_url text not null,
  source_updated_at timestamptz not null,
  last_verified date not null,
  approved_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (country_code, area)
);

create table if not exists public.region_warning_checks (
  country_code text primary key,
  -- The newer advisory time that triggered the re-check text.
  advisory_updated_at timestamptz not null,
  alerted_at timestamptz not null default now()
);

alter table public.region_warnings enable row level security;
alter table public.region_warning_checks enable row level security;
-- Read by Edge Functions with the service role only.

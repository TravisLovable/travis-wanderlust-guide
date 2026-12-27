-- Transport card: curated, approval-gated airport-to-city guides, one row per
-- destination city. Schema only: rows are inserted after approval (the draft
-- is supabase/drafts/transport_guides_top30.json). A row is shown only when
-- approved_at is set and active is true.
--
-- The web-search refresh layer may propose updates; it never edits a live
-- row. Proposals go to transport_guide_proposals and wait for approval.

create table if not exists public.transport_guides (
  id uuid primary key default gen_random_uuid(),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  city text not null,
  -- Other names a place search may return for this city (e.g. "Ciudad de México", "CDMX").
  places text[] not null default '{}',
  -- Ride apps that work in the city, most useful first, e.g. {Uber, DiDi, inDrive}.
  ride_apps text[] not null default '{}',
  airport_code text not null,
  airport_name text not null,
  -- Short airport-specific rules, e.g. "Rideshare pickup is at the Puerta 7 lot, not the curb."
  airport_rules text[] not null default '{}',
  -- The main airport-to-city option.
  main_option text not null,         -- e.g. "Official taxi from the taxi line"
  main_option_detail text,           -- e.g. "Fixed zone fare, printed at the kiosk"
  typical_minutes_min int not null check (typical_minutes_min > 0),
  typical_minutes_max int not null check (typical_minutes_max >= typical_minutes_min),
  typical_cost text not null,        -- e.g. "COP 30,000–40,000 (about US$8–10)"
  sources jsonb not null default '[]'::jsonb,  -- [{name, url}]
  last_verified date not null,
  approved_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (country_code, city)
);

create table if not exists public.transport_guide_proposals (
  id uuid primary key default gen_random_uuid(),
  guide_id uuid references public.transport_guides(id) on delete cascade,
  proposed jsonb not null,           -- the fields to change, with sources
  reason text not null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decision text check (decision in ('approved', 'rejected'))
);

alter table public.transport_guides enable row level security;
alter table public.transport_guide_proposals enable row level security;

-- Anyone can read approved, active guides. Proposals are service-role only.
drop policy if exists "read approved transport guides" on public.transport_guides;
create policy "read approved transport guides" on public.transport_guides
  for select using (active and approved_at is not null);

-- Ground: airport and airspace status (airportStatus.ts). One row per feed:
--   faa:events             FAA NAS airport events (ground stops, delay programs, closures, delays)
--   faa:flow               FAA airspace flow programs (for routes)
--   adb:tz:{IATA}          airport time zone (AeroDataBox)
--   adb:board:{IATA}:{day} cancellations/delays/flights by local hour (AeroDataBox)
-- Shared by every trip. Read and written by Edge Functions with the service role only.

create table if not exists public.aviation_feeds (
  key text primary key,
  ok boolean not null default false,
  data jsonb,
  fetched_at timestamptz not null default now(),
  last_error text
);

alter table public.aviation_feeds enable row level security;

-- Last week's boards are kept for comparison; older rows can go.
create index if not exists aviation_feeds_fetched_at on public.aviation_feeds (fetched_at);

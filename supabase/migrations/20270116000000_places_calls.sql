-- One row per Google Places request made by the google-places-autocomplete and
-- google-place-details functions: Google's status, our error category and the
-- time taken. No search text, place ids or user ids are stored.
create table if not exists public.places_calls (
  id bigserial primary key,
  at timestamptz not null default now(),
  fn text not null,            -- autocomplete | details
  mode text,                   -- city | destination | regions | broad (autocomplete)
  status text not null,        -- Google's status (OK, ZERO_RESULTS, INVALID_REQUEST...) or TIMEOUT / NETWORK / BAD_PLACE_ID
  category text not null,      -- ok | zero_results | bad_place_id | invalid_session | quota | key_restriction | timeout | network | other
  http integer,
  ms integer,
  had_session boolean not null default false,
  error text                   -- Google's error_message, trimmed
);
create index if not exists places_calls_at on public.places_calls (at desc);
alter table public.places_calls enable row level security;
-- Service role only (the functions write; no client reads).

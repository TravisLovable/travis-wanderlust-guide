-- Live layer cost guardrails: what each live check cost, a monthly cap, and
-- one-time-per-month spend alerts to the owner.

alter table public.ground_live_checks
  add column if not exists cost_usd numeric(10,4),
  add column if not exists input_tokens integer,
  add column if not exists output_tokens integer,
  add column if not exists skipped text;  -- e.g. 'cap' when a refresh was held back

-- Operator settings (service role only).
create table if not exists public.ops_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.ops_settings enable row level security;

insert into public.ops_settings (key, value) values
  ('live_search_cap_usd', '50'::jsonb),
  -- Owner account that gets spend alerts by text.
  ('ops_alert_user_id', '"6f104b72-73ff-46c3-be8d-32be06c2bdd7"'::jsonb)
on conflict (key) do nothing;

-- One alert per kind per month.
create table if not exists public.ops_alerts_sent (
  month text not null,          -- 'YYYY-MM' (UTC)
  kind text not null,           -- 'live_spend_80' | 'live_spend_100'
  spend_usd numeric(10,2),
  sent_at timestamptz not null default now(),
  primary key (month, kind)
);
alter table public.ops_alerts_sent enable row level security;

create index if not exists ground_live_checks_checked_at_idx on public.ground_live_checks (checked_at);

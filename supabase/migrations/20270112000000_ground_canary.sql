-- Ground canary (ground-canary, hourly) and each Ground source's health.
-- Service role only (RLS on, no policies).

-- One row per source: faa_events, faa_flow, aerodatabox, news_search,
-- anthropic_api, advisories, embassy_alerts, canada_advice, scheduled.
create table if not exists public.source_health (
  source text primary key,
  ok boolean not null,
  checked_at timestamptz not null default now(),
  last_ok_at timestamptz,
  failing_since timestamptz,   -- first failure since the last success
  last_error text,
  alerted_at timestamptz       -- the "failing over an hour" text; cleared with the "working again" one
);
alter table public.source_health enable row level security;

create table if not exists public.canary_runs (
  id bigserial primary key,
  ran_at timestamptz not null default now(),
  ok boolean not null,
  report jsonb                 -- per hub: Ground items, raw signals, misses, traffic vs baseline
);
alter table public.canary_runs enable row level security;
create index if not exists canary_runs_ran_at on public.canary_runs (ran_at);

-- How often each hub's news is checked by the canary (hours; 0 = off).
-- About $0.03–0.10 a check, counted in the live-search cap.
insert into public.ops_settings (key, value) values ('canary_news_hours', '24'::jsonb)
on conflict (key) do nothing;

select cron.schedule(
  'ground-canary-hourly',
  '20 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/ground-canary',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_secret')
    ),
    body := jsonb_build_object('run', 'hourly'),
    timeout_milliseconds := 150000
  );
  $$
);

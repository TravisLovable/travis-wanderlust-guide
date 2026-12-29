-- Travel programs: where TSA PreCheck, CLEAR, Global Entry, Mobile Passport
-- Control and preclearance apply, US departure checkpoints, and automated
-- passport gates abroad. For the Entry card's "Your programs" and the brief.
--
-- Curated and owner-approved, like entry_forms: a row is used only when
-- status = 'approved'. Every row names its official source and the day it was
-- checked. Unknown stays unknown: a null means the source doesn't say, and the
-- app says nothing about it (never "not available").
--
-- program_sources lists every page the rows come from; the monthly
-- program-sources job fetches each one and texts ops when one changes.

create table if not exists public.airport_programs (
  airport text not null check (airport ~ '^[A-Z]{3}$'),       -- IATA
  program text not null check (program in ('precheck', 'clear', 'global_entry', 'mpc', 'preclearance')),
  available boolean,                        -- null = the source doesn't say
  detail text,                              -- "Global Entry processing", "Preclearance at the International Terminal"
  country_code text not null default 'US' check (country_code ~ '^[A-Z]{2}$'),  -- preclearance airports are abroad
  source_url text not null check (source_url ~ '^https://'),
  checked_on date not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'retired')),
  approved_at timestamptz,
  primary key (airport, program)
);

create table if not exists public.security_checkpoints (
  airport text not null check (airport ~ '^[A-Z]{3}$'),
  terminal text not null,                   -- as the airport names it ("North Terminal (Concourse D)")
  checkpoint text not null,                 -- as the airport names it ("1", "DFIS", "Checkpoint A")
  hours text,                               -- as stated ("4:00 am – 8:15 pm", "open 24 hours"); null = not stated
  precheck boolean,                         -- true = listed; null = not listed (unknown, never "no")
  precheck_hours text,                      -- only when stated separately
  source_url text not null check (source_url ~ '^https://'),
  checked_on date not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'retired')),
  approved_at timestamptz,
  primary key (airport, terminal, checkpoint)
);

create table if not exists public.clear_lanes (
  airport text not null check (airport ~ '^[A-Z]{3}$'),
  checkpoint text not null,                 -- CLEAR's own name; not joined to security_checkpoints (no source maps them)
  hours text,                               -- null = CLEAR doesn't list hours there
  source_url text not null check (source_url ~ '^https://'),
  checked_on date not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'retired')),
  approved_at timestamptz,
  primary key (airport, checkpoint)
);

create table if not exists public.border_gates (
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  name text not null,                       -- "Biomig", "ePassport gates"
  us_passport text not null check (us_passport in ('yes', 'registration', 'no', 'unknown')),
  direction text not null check (direction in ('arrival', 'departure', 'both')),
  airports text[] not null default '{}',    -- IATA; empty = the source names none
  conditions text,                          -- plain, from the source ("adults; no registration")
  quote text not null,                      -- the source's own words for the eligibility
  source_url text not null check (source_url ~ '^https://'),
  checked_on date not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'retired')),
  approved_at timestamptz,
  primary key (country_code, name, direction)
);

create table if not exists public.program_sources (
  url text primary key check (url ~ '^https://'),
  dataset text not null check (dataset in ('airport_programs', 'security_checkpoints', 'clear_lanes', 'border_gates')),
  fingerprint text,                         -- hash of the page's checkpoint/hours/eligibility text
  last_status integer,
  last_checked_at timestamptz,
  last_changed_at timestamptz,
  last_error text
);

do $$
declare t text;
begin
  foreach t in array array['airport_programs', 'security_checkpoints', 'clear_lanes', 'border_gates', 'program_sources'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  foreach t in array array['airport_programs', 'security_checkpoints', 'clear_lanes', 'border_gates'] loop
    execute format('drop policy if exists "approved rows are public" on public.%I', t);
    execute format('create policy "approved rows are public" on public.%I for select using (status = ''approved'')', t);
  end loop;
end $$;

-- First rows, approved by the owner on 2026-12-29.
insert into public.security_checkpoints (airport, terminal, checkpoint, hours, precheck, source_url, checked_on, status, approved_at) values
  ('MIA', 'North Terminal (Concourse D)', '1', '4:00 am – 8:15 pm', true, 'https://www.miami-airport.com/airport-security.asp', '2026-12-29', 'approved', now()),
  ('MIA', 'North Terminal (Concourse D)', '2', '3:30 am – 11:45 pm', null, 'https://www.miami-airport.com/airport-security.asp', '2026-12-29', 'approved', now()),
  ('MIA', 'North Terminal (Concourse D)', '3', '4:00 am – 9:45 pm', null, 'https://www.miami-airport.com/airport-security.asp', '2026-12-29', 'approved', now()),
  ('MIA', 'North Terminal (Concourse D)', '4', '4:00 am – 8:15 pm', null, 'https://www.miami-airport.com/airport-security.asp', '2026-12-29', 'approved', now()),
  ('MIA', 'North Terminal (Concourse D)', 'DFIS', '5:15 am – 9:30 pm', null, 'https://www.miami-airport.com/airport-security.asp', '2026-12-29', 'approved', now()),
  ('MIA', 'Central Terminal', '5', '4:00 am – 10:45 pm', true, 'https://www.miami-airport.com/airport-security.asp', '2026-12-29', 'approved', now()),
  ('MIA', 'Central Terminal', '6', '3:30 am – 10:45 pm', true, 'https://www.miami-airport.com/airport-security.asp', '2026-12-29', 'approved', now()),
  ('MIA', 'Central Terminal', '7', '4:00 am – 8:15 pm', true, 'https://www.miami-airport.com/airport-security.asp', '2026-12-29', 'approved', now()),
  ('MIA', 'South Terminal', '8', '4:00 am – 8:15 pm', true, 'https://www.miami-airport.com/airport-security.asp', '2026-12-29', 'approved', now()),
  ('MIA', 'South Terminal', '9', 'open 24 hours', true, 'https://www.miami-airport.com/airport-security.asp', '2026-12-29', 'approved', now()),
  ('MIA', 'South Terminal', '10', '4:15 am – 7:15 pm', true, 'https://www.miami-airport.com/airport-security.asp', '2026-12-29', 'approved', now())
on conflict do nothing;

insert into public.clear_lanes (airport, checkpoint, hours, source_url, checked_on, status, approved_at) values
  ('MIA', 'E', '4:15 am – 8:30 pm', 'https://www.clearme.com/all-locations/miami-international-airport', '2026-12-29', 'approved', now()),
  ('MIA', 'F', '4:15 am – 8:00 pm', 'https://www.clearme.com/all-locations/miami-international-airport', '2026-12-29', 'approved', now()),
  ('MIA', 'G', '4:15 am – 7:00 pm', 'https://www.clearme.com/all-locations/miami-international-airport', '2026-12-29', 'approved', now()),
  ('MIA', 'H', 'Sun–Fri 4:15 am – 7:30 pm; Sat 4:15 am – 7:00 pm', 'https://www.clearme.com/all-locations/miami-international-airport', '2026-12-29', 'approved', now()),
  ('MIA', 'J', '4:15 am – 9:00 pm', 'https://www.clearme.com/all-locations/miami-international-airport', '2026-12-29', 'approved', now())
on conflict do nothing;

insert into public.border_gates (country_code, name, us_passport, direction, airports, conditions, quote, source_url, checked_on, status, approved_at) values
  ('CO', 'Biomig', 'yes', 'departure', array['BOG', 'MDE', 'CTG', 'CLO', 'BAQ', 'PEI'],
   'Foreign adults, leaving Colombia only; no registration.',
   'Los extranjeros no necesitan registrarse para usar el servicio al salir de Colombia.',
   'https://www.migracioncolombia.gov.co/tramites-y-servicios/aplicativos/biomig', '2026-12-29', 'approved', now())
on conflict do nothing;

insert into public.program_sources (url, dataset) values
  ('https://www.miami-airport.com/airport-security.asp', 'security_checkpoints'),
  ('https://www.clearme.com/all-locations/miami-international-airport', 'clear_lanes'),
  ('https://www.migracioncolombia.gov.co/tramites-y-servicios/aplicativos/biomig', 'border_gates')
on conflict do nothing;

-- Monthly check of every source (the 2nd, 08:40 UTC).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'program-sources-monthly') then
    perform cron.unschedule('program-sources-monthly');
  end if;
end $$;

select cron.schedule(
  'program-sources-monthly',
  '40 8 2 * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/program-sources',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_secret')
    ),
    body := jsonb_build_object('run', 'check'),
    timeout_milliseconds := 120000
  );
  $$
);

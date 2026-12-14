-- Entry/exit forms: curated, owner-approved rules for the Entry card (Going in /
-- Leaving), the brief and timed reminder texts. Travel Buddy's own
-- registration field fills in where no approved curated rule exists.
--
-- A rule is used only when status = 'approved' (set by the owner after review).
-- Every fact must come from the official site (official_url / source_urls).

-- Travel Buddy: keep the registration link and note (e.g. eTravel "min 72h"),
-- not just its name.
alter table public.visa_requirements
  add column if not exists registration_link text,
  add column if not exists registration_detail text;

create table if not exists public.entry_forms (
  id uuid primary key default gen_random_uuid(),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  name text not null,                       -- "Check-Mig"
  short_label text not null,                -- "Colombia entry form" (direction added when texting)
  direction text not null check (direction in ('entry', 'exit', 'both')),
  -- Window, in hours before the anchor. opens null = any time; closes 0 = at the anchor.
  anchor text not null check (anchor in ('departure', 'arrival')),  -- the flight into/out of the country
  opens_hours_before integer check (opens_hours_before is null or opens_hours_before > 0),
  closes_hours_before integer not null default 0 check (closes_hours_before >= 0),
  requirement text not null check (requirement in ('required', 'recommended')),
  official_url text not null check (official_url ~ '^https://'),
  fee text,                                 -- "Free" / "£20"; null = official site doesn't say
  scam_warning boolean not null default true, -- "Free on the official site" / avoid paid look-alikes
  exempt_nationalities text[] not null default '{}',
  air_only boolean not null default false,  -- e.g. not needed at land borders
  notes text,                               -- details for the trip page (plain, sourced)
  source_urls text[] not null default '{}',
  last_verified date not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'retired')),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (country_code, name, direction)
);

alter table public.entry_forms enable row level security;
drop policy if exists "approved entry forms are public" on public.entry_forms;
create policy "approved entry forms are public" on public.entry_forms
  for select using (status = 'approved');

-- Seeds: all PENDING until the owner approves each one.
insert into public.entry_forms
  (country_code, name, short_label, direction, anchor, opens_hours_before, closes_hours_before, requirement,
   official_url, fee, scam_warning, exempt_nationalities, air_only, notes, source_urls, last_verified)
values
  ('CO', 'Check-Mig', 'Colombia entry form', 'entry', 'departure', 72, 1, 'recommended',
   'https://apps.migracioncolombia.gov.co/pre-registro/', 'Free', true, '{}', true,
   'Online pre-registration with Migración Colombia, filed separately for entering and leaving. Opens 72 hours and closes 1 hour before the flight. Free. Not used at land borders. Migración Colombia calls it non-mandatory; it speeds up passport control.',
   array['https://www.migracioncolombia.gov.co/detalle-noticia/agenda-migcol/comunicaciones-y-prensa/con-checkmig-y-biomig-migracion-colombia-agiliza-el',
         'https://www.migracioncolombia.gov.co/preguntas-frecuentes-importadas'],
   '2026-12-14'),
  ('CO', 'Check-Mig', 'Colombia exit form', 'exit', 'departure', 72, 1, 'recommended',
   'https://apps.migracioncolombia.gov.co/pre-registro/', 'Free', true, '{}', true,
   'Online pre-registration with Migración Colombia for leaving Colombia by air. Opens 72 hours and closes 1 hour before the flight. Free.',
   array['https://www.migracioncolombia.gov.co/detalle-noticia/agenda-migcol/comunicaciones-y-prensa/con-checkmig-y-biomig-migracion-colombia-agiliza-el'],
   '2026-12-14'),
  ('TH', 'Thailand Digital Arrival Card (TDAC)', 'Thailand arrival card', 'entry', 'arrival', 72, 0, 'required',
   'https://tdac.immigration.go.th/arrival-card/', null, true, '{TH}', false,
   'Required for all non-Thai nationals entering Thailand by air, land or sea. Submit within 3 days before arrival.',
   array['https://tdac.immigration.go.th/manual/en/index.html'],
   '2026-12-14'),
  ('PH', 'eTravel', 'Philippines eTravel', 'entry', 'arrival', 72, 0, 'required',
   'https://etravel.gov.ph/', 'Free', true, '{}', false,
   'Electronic travel declaration for arriving passengers. Free on the official site or the eGovPH app.',
   array['https://etravel.gov.ph/', 'https://immigration.gov.ph/bi-reminds-travelers-to-register-with-etravel-for-seamless-processing/'],
   '2026-12-14'),
  ('ID', 'All Indonesia Arrival Card', 'Indonesia arrival card', 'entry', 'arrival', 72, 0, 'required',
   'https://allindonesia.imigrasi.go.id/', null, true, '{}', false,
   'Digital arrival card covering immigration, customs and health; replaced the e-CD customs declaration.',
   array['https://allindonesia.imigrasi.go.id/'],
   '2026-12-14'),
  ('JP', 'Visit Japan Web', 'Japan arrival forms (Visit Japan Web)', 'entry', 'arrival', null, 0, 'recommended',
   'https://services.digital.go.jp/en/visit-japan-web/', null, true, '{}', false,
   'Register immigration and customs details in advance and show the QR code on arrival. Paper forms are still accepted.',
   array['https://services.digital.go.jp/en/visit-japan-web/'],
   '2026-12-14')
on conflict (country_code, name, direction) do nothing;

-- Short qualifier shown after required/recommended on the Entry card, e.g.
-- "recommended · airlines may ask for it · free". Curated, per rule.
alter table public.entry_forms add column if not exists requirement_note text
  check (requirement_note is null or char_length(requirement_note) <= 40);

update public.entry_forms set requirement_note = 'airlines may ask for it'
 where country_code = 'CO' and name = 'Check-Mig' and requirement_note is null;

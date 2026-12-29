-- BWI's TSA PreCheck lanes (approved by the owner 2026-12-29), read word for
-- word that day from BWI's TSA Pre page, which also states each checkpoint's
-- hours, so it becomes these rows' source:
--   A, C: "TSA Pre opens based on operational need. Checkpoint closes at 8:00pm."
--   B:    "TSA Pre closes at 9:00pm."   D/E: "TSA Pre line closes at 9pm."
update public.security_checkpoints set
  precheck = true,
  precheck_hours = case checkpoint
    when 'Checkpoint A' then 'opens based on operational need; checkpoint closes 8:00 pm'
    when 'Checkpoint B' then 'closes 9:00 pm'
    when 'Checkpoint C' then 'opens based on operational need; checkpoint closes 8:00 pm'
    when 'Checkpoint D/E' then 'closes 9 pm'
  end,
  source_url = 'https://bwiairport.com/flying-with-us/security/tsa-pre/',
  checked_on = '2026-12-29'
where airport = 'BWI' and terminal = 'Terminal' and checkpoint in ('Checkpoint A', 'Checkpoint B', 'Checkpoint C', 'Checkpoint D/E');

insert into public.airport_programs (airport, program, available, detail, country_code, source_url, checked_on, status, approved_at) values
  ('BWI', 'precheck', true, 'TSA PreCheck at listed checkpoints', 'US', 'https://bwiairport.com/flying-with-us/security/tsa-pre/', '2026-12-29', 'approved', now())
on conflict do nothing;

insert into public.program_sources (url, dataset) values
  ('https://bwiairport.com/flying-with-us/security/tsa-pre/', 'security_checkpoints')
on conflict do nothing;

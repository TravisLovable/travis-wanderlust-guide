-- Why the last read of a country's embassy feed failed ("HTTP 403 text/html:
-- Technical Difficulties", "TimeoutError: …"); null after a good read.
alter table public.embassy_alerts add column if not exists last_error text;

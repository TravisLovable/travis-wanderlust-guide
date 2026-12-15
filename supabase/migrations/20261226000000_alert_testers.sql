-- Beta allowlist for trip alerts: listed users get real texts; everyone else
-- stays record-only while ALERTS_MODE is not "live". Caps, quiet hours and the
-- daily limit apply to everyone either way. Server-only (no client policies).
create table if not exists public.alert_testers (
  user_id uuid primary key references public.users(id) on delete cascade,
  note text,
  added_at timestamptz not null default now()
);
alter table public.alert_testers enable row level security;
revoke all on public.alert_testers from anon, authenticated;

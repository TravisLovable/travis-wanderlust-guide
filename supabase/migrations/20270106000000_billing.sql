-- Billing: who may monitor trips.
--
-- Access = an active subscription (RevenueCat, kept current by the
-- revenuecat-webhook function) OR the comp flag on the user (free access for
-- beta testers and friends; separate from alert_testers, which only decides
-- who gets real texts while alerts are in record-only mode).
--
-- Enforced in three places, all on the server:
--   1. saveTrip() (watch-trip and both texting paths) refuses without access;
--   2. this trigger: no trip becomes 'watching' without access, whoever writes
--      it (so the app's pause/resume switch can't bypass it);
--   3. trip-alerts and flight-watch skip trips whose owner has no access.

-- ------------------------------------------------------------ subscriptions

create table if not exists public.subscriptions (
  user_id uuid primary key references public.users(id) on delete cascade,
  -- active: paid or in trial; cancelled: won't renew, still active until expires_at;
  -- billing_issue: renewal failed, Apple is retrying (access until expires_at);
  -- expired / refunded: no access.
  status text not null check (status in ('active', 'cancelled', 'billing_issue', 'expired', 'refunded')),
  product text,                    -- e.g. "travis_annual", "travis_monthly"
  expires_at timestamptz,
  is_trial boolean not null default false,
  store text,                      -- APP_STORE (others later)
  original_transaction_id text,
  last_event text,                 -- RevenueCat event type that last changed the row
  last_event_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.subscriptions enable row level security;
-- Users read their own row (the Subscription screen); only the server writes.
drop policy if exists subscriptions_select_own on public.subscriptions;
create policy subscriptions_select_own on public.subscriptions
  for select using (user_id in (select id from public.users where auth_id = auth.uid()));
revoke insert, update, delete on public.subscriptions from anon, authenticated;

-- ------------------------------------------------------------ comp access

alter table public.users
  add column if not exists comp_access boolean not null default false,
  add column if not exists comp_note text;

-- Users can edit their own profile row (RLS), so the comp flag is guarded:
-- only the server (service role, or a database admin) can change it.
-- Free access for new sign-ups until purchases go live (approved). Turn off with:
--   update public.ops_settings set value = 'false'::jsonb, updated_at = now() where key = 'free_for_new_users';
insert into public.ops_settings (key, value) values ('free_for_new_users', 'true'::jsonb)
on conflict (key) do nothing;

-- Read with owner rights (ops_settings has no client policies). The guard
-- below must NOT be security definer: it checks current_user to tell the app
-- (anon/authenticated) from the server.
create or replace function public.free_for_new_users() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true'::jsonb from public.ops_settings where key = 'free_for_new_users'), false);
$$;
-- Any role that can insert a profile calls it through the trigger (it only says true/false).
grant execute on function public.free_for_new_users() to anon, authenticated, service_role;

create or replace function public.guard_comp_access() returns trigger
language plpgsql as $$
begin
  -- New sign-ups get free access while purchases aren't live yet
  -- (ops_settings.free_for_new_users; set it to false when they go live).
  if tg_op = 'INSERT' and public.free_for_new_users() then
    new.comp_access := true;
    new.comp_note := 'beta: free until purchases go live';
  elsif current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.comp_access := false;
      new.comp_note := null;
    else
      new.comp_access := old.comp_access;
      new.comp_note := old.comp_note;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists users_guard_comp_access on public.users;
create trigger users_guard_comp_access before insert or update on public.users
  for each row execute function public.guard_comp_access();

-- ------------------------------------------------------------ has_access

create or replace function public.has_access(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select comp_access from public.users where id = uid), false)
      or exists (
        select 1 from public.subscriptions s
        where s.user_id = uid
          and s.status in ('active', 'cancelled', 'billing_issue')
          and (s.expires_at is null or s.expires_at > now())
      );
$$;
revoke all on function public.has_access(uuid) from public, anon;
grant execute on function public.has_access(uuid) to authenticated, service_role;

-- The signed-in user's own access (the app asks before showing the paywall).
create or replace function public.my_access() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select public.has_access(id) from public.users where auth_id = auth.uid()), false);
$$;
revoke all on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- ------------------------------------------------------------ trips

-- 'pending': saved from the app before the traveler's opt-in text arrived.
-- Listed, but nothing runs until the text links the phone (then 'watching').
alter table public.trips drop constraint if exists trips_status_check;
alter table public.trips add constraint trips_status_check
  check (status in ('watching', 'pending', 'paused', 'past', 'removed'));

-- No trip becomes 'watching' without access, from any writer.
create or replace function public.guard_trip_watching() returns trigger
language plpgsql as $$
begin
  if new.status = 'watching'
     and (tg_op = 'INSERT' or old.status is distinct from 'watching')
     and not public.has_access(new.user_id) then
    raise exception 'subscription required' using errcode = 'P0001';
  end if;
  -- Pending → watching happens only when the opt-in text arrives (server side).
  if tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'watching'
     and current_user in ('anon', 'authenticated') then
    raise exception 'waiting for the opt-in text' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists trips_guard_watching on public.trips;
create trigger trips_guard_watching before insert or update of status on public.trips
  for each row execute function public.guard_trip_watching();

-- Which of these users have access (alerts: one query per run). Server only.
create or replace function public.users_with_access(ids uuid[]) returns setof uuid
language sql stable security definer set search_path = public as $$
  select u from unnest(ids) as u where public.has_access(u);
$$;
revoke all on function public.users_with_access(uuid[]) from public, anon, authenticated;
grant execute on function public.users_with_access(uuid[]) to service_role;

-- Free access for everyone already on Travis (approved). Runs as the migration
-- role, so the comp guard above doesn't apply. New sign-ups after this go
-- through the paywall.
update public.users set comp_access = true, comp_note = 'beta: free access for existing users'
where comp_access = false;

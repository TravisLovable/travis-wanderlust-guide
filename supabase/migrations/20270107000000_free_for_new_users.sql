-- Free access for new sign-ups until purchases go live (approved).
-- (Missed the #123 merge by a minute; 20270106 is already applied.)
-- Turn off when purchases go live; people who signed up before keep it:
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
  -- New sign-ups get free access while purchases aren't live yet.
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

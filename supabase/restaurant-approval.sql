-- New restaurant listings require explicit platform-admin approval.
alter table public.restaurants alter column is_active set default false;

create or replace function public.guard_restaurant_approval()
returns trigger
language plpgsql
set search_path = public, auth
as $$
begin
  if new.is_active is distinct from old.is_active
    and coalesce(auth.role(), '') <> 'service_role'
    and current_user not in ('postgres', 'supabase_admin')
    and not public.is_platform_admin() then
    raise exception 'Only a BiteBox platform admin can approve or pause a restaurant';
  end if;
  return new;
end;
$$;

drop trigger if exists restaurants_approval_guard on public.restaurants;
create trigger restaurants_approval_guard
  before update of is_active on public.restaurants
  for each row execute procedure public.guard_restaurant_approval();

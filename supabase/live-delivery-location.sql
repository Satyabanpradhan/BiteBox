-- Run once in the Supabase SQL Editor after schema.sql.
create table if not exists public.delivery_locations (
  order_id uuid primary key references public.orders(id) on delete cascade,
  delivery_partner_id uuid not null default auth.uid() references public.users(id),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy_meters double precision check (accuracy_meters is null or accuracy_meters between 0 and 100000),
  updated_at timestamptz not null default now()
);

create or replace function public.set_delivery_location_partner()
returns trigger
language plpgsql
security invoker
set search_path = public, auth
as $$
begin
  if tg_op = 'INSERT' then
    new.delivery_partner_id := auth.uid();
  elsif new.delivery_partner_id is distinct from old.delivery_partner_id then
    raise exception 'A delivery location cannot be reassigned';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists delivery_locations_guard on public.delivery_locations;
create trigger delivery_locations_guard
  before insert or update on public.delivery_locations
  for each row execute procedure public.set_delivery_location_partner();

create or replace function public.clear_completed_delivery_location()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.delivery_locations where order_id = new.id;
  return new;
end;
$$;
revoke all on function public.clear_completed_delivery_location() from public;

drop trigger if exists clear_completed_delivery_location on public.orders;
create trigger clear_completed_delivery_location
  after update of status on public.orders
  for each row
  when (old.status = 'picked_up' and new.status <> 'picked_up')
  execute procedure public.clear_completed_delivery_location();

alter table public.delivery_locations enable row level security;
revoke all on public.delivery_locations from public, anon;
grant select, insert, update, delete on public.delivery_locations to authenticated;

drop policy if exists "Order customer and assigned partner read live location" on public.delivery_locations;
create policy "Order customer and assigned partner read live location"
  on public.delivery_locations for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id
        and o.status = 'picked_up'
      and (
        o.customer_id = auth.uid()
        or (
          o.delivery_partner_id = auth.uid()
          and exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'delivery_partner')
        )
      )
    )
  );

drop policy if exists "Assigned partner shares location for active delivery" on public.delivery_locations;
create policy "Assigned partner shares location for active delivery"
  on public.delivery_locations for insert to authenticated
  with check (
    delivery_partner_id = auth.uid()
    and exists (
      select 1 from public.orders o
      join public.users u on u.id = auth.uid()
      where o.id = order_id
        and o.delivery_partner_id = auth.uid()
        and o.status = 'picked_up'
        and u.role = 'delivery_partner'
    )
  );

drop policy if exists "Assigned partner updates location for active delivery" on public.delivery_locations;
create policy "Assigned partner updates location for active delivery"
  on public.delivery_locations for update to authenticated
  using (
    delivery_partner_id = auth.uid()
    and exists (
      select 1 from public.orders o
      where o.id = order_id
        and o.delivery_partner_id = auth.uid()
        and o.status = 'picked_up'
        and exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'delivery_partner')
    )
  )
  with check (
    delivery_partner_id = auth.uid()
    and exists (
      select 1 from public.orders o
      where o.id = order_id
        and o.delivery_partner_id = auth.uid()
        and o.status = 'picked_up'
        and exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'delivery_partner')
    )
  );

drop policy if exists "Assigned partner deletes location for active delivery" on public.delivery_locations;
create policy "Assigned partner deletes location for active delivery"
  on public.delivery_locations for delete to authenticated
  using (
    delivery_partner_id = auth.uid()
    and exists (
      select 1 from public.orders o
      where o.id = order_id
        and o.delivery_partner_id = auth.uid()
        and o.status = 'picked_up'
        and exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'delivery_partner')
    )
  );

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'delivery_locations'
  ) then
    alter publication supabase_realtime add table public.delivery_locations;
  end if;
end
$$;

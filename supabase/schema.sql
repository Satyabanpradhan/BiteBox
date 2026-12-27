-- Apply this file in the Supabase SQL Editor.
create extension if not exists pgcrypto;
create extension if not exists postgis with schema extensions;

do $$ begin
  create type public.user_role as enum ('customer', 'restaurant_admin', 'delivery_partner', 'admin');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.order_status as enum (
    'pending_payment', 'confirmed', 'preparing', 'ready_for_pickup', 'picked_up', 'delivered', 'cancelled'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.payment_status as enum ('pending', 'paid', 'failed', 'refunded');
exception when duplicate_object then null;
end $$;

create table if not exists public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  phone text,
  role public.user_role not null default 'customer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.restaurants (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.users(id) on delete set null,
  name text not null,
  description text,
  cuisine_type text[] not null default '{}',
  address text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  location extensions.geography(point, 4326)
    generated always as (extensions.st_setsrid(extensions.st_makepoint(longitude, latitude), 4326)::extensions.geography) stored,
  image_url text,
  rating numeric(2,1) check (rating between 0 and 5),
  estimated_delivery_minutes integer not null default 30 check (estimated_delivery_minutes > 0),
  delivery_fee numeric(10,2) not null default 0 check (delivery_fee >= 0),
  minimum_order numeric(10,2) not null default 0 check (minimum_order >= 0),
  is_pure_veg boolean not null default false,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name text not null,
  description text,
  price numeric(10,2) not null check (price >= 0),
  image_url text,
  preview_video_url text,
  is_vegetarian boolean not null default false,
  protein_grams numeric(6,2) check (protein_grams is null or protein_grams >= 0),
  tax_rate numeric(5,4) not null default 0.05 check (tax_rate between 0 and 1),
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.users(id),
  restaurant_id uuid not null references public.restaurants(id),
  delivery_partner_id uuid references public.users(id),
  customer_name text not null,
  customer_phone text not null,
  status public.order_status not null default 'confirmed',
  payment_method text not null default 'razorpay' check (payment_method in ('razorpay', 'cash')),
  payment_status public.payment_status not null default 'pending',
  razorpay_order_id text unique,
  razorpay_payment_id text,
  delivery_address text not null,
  delivery_latitude double precision check (delivery_latitude is null or delivery_latitude between -90 and 90),
  delivery_longitude double precision check (delivery_longitude is null or delivery_longitude between -180 and 180),
  item_total numeric(10,2) not null check (item_total >= 0),
  delivery_fee numeric(10,2) not null default 0 check (delivery_fee >= 0),
  tax_total numeric(10,2) not null default 0 check (tax_total >= 0),
  total numeric(10,2) not null check (total >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  menu_item_id uuid references public.menu_items(id) on delete set null,
  item_name text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(10,2) not null check (unit_price >= 0),
  tax_rate numeric(5,4) not null default 0.05 check (tax_rate between 0 and 1),
  line_subtotal numeric(10,2) not null check (line_subtotal >= 0),
  tax_amount numeric(10,2) not null default 0 check (tax_amount >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.group_carts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  participant_ids uuid[] not null default '{}',
  share_code text not null unique default encode(gen_random_bytes(8), 'hex'),
  name text not null default 'Group order',
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  is_open boolean not null default true,
  expires_at timestamptz not null default now() + interval '24 hours',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists restaurants_location_idx on public.restaurants using gist (location);
create index if not exists restaurants_active_idx on public.restaurants (is_active);
create index if not exists menu_items_restaurant_available_idx on public.menu_items (restaurant_id, is_available);
create index if not exists orders_customer_created_idx on public.orders (customer_id, created_at desc);
create index if not exists orders_restaurant_status_idx on public.orders (restaurant_id, status, created_at desc);
create index if not exists orders_delivery_partner_status_idx on public.orders (delivery_partner_id, status);
create index if not exists group_carts_participant_ids_idx on public.group_carts using gin (participant_ids);

create or replace function public.nearby_restaurant_ids(
  p_latitude double precision,
  p_longitude double precision,
  p_radius_meters integer default 15000
)
returns table (restaurant_id uuid, distance_meters double precision)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select r.id,
    extensions.st_distance(
      r.location,
      extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography
    ) as distance_meters
  from public.restaurants r
  where r.is_active
    and p_latitude between -90 and 90
    and p_longitude between -180 and 180
    and p_radius_meters between 100 and 50000
    and extensions.st_dwithin(
      r.location,
      extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
      p_radius_meters
    )
  order by distance_meters;
$$;

revoke all on function public.nearby_restaurant_ids(double precision, double precision, integer) from public;
grant execute on function public.nearby_restaurant_ids(double precision, double precision, integer) to anon, authenticated;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.user_has_role(p_user_id uuid, p_role public.user_role)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (select 1 from public.users where id = p_user_id and role = p_role);
$$;
revoke all on function public.user_has_role(uuid, public.user_role) from public;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (select 1 from public.users where id = auth.uid() and role = 'admin');
$$;
revoke all on function public.is_platform_admin() from public;
grant execute on function public.is_platform_admin() to authenticated;

create or replace function public.restaurant_delivery_partners(p_restaurant_id uuid)
returns table (id uuid, full_name text, phone text)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null
    or not public.user_has_role(auth.uid(), 'restaurant_admin')
    or not exists (
      select 1 from public.restaurants
      where restaurants.id = p_restaurant_id and owner_id = auth.uid()
    ) then
    raise exception 'Only the restaurant owner can view delivery partners';
  end if;
  return query
    select users.id, users.full_name, users.phone
    from public.users
    where users.role = 'delivery_partner'
    order by users.full_name nulls last;
end;
$$;
revoke all on function public.restaurant_delivery_partners(uuid) from public;
grant execute on function public.restaurant_delivery_partners(uuid) to authenticated;

create or replace function public.create_user_profile()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  insert into public.users (id, full_name, phone)
  values (
    new.id,
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'phone', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists auth_user_profile_created on auth.users;
create trigger auth_user_profile_created
  after insert on auth.users
  for each row execute procedure public.create_user_profile();

create or replace function public.prevent_user_role_change()
returns trigger
language plpgsql
as $$
begin
  if new.role is distinct from old.role
    and coalesce(auth.role(), '') <> 'service_role'
    and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'Only a trusted administrator can change user roles';
  end if;
  return new;
end;
$$;

create or replace function public.guard_order_update()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;
  if new.customer_id is distinct from old.customer_id
    or new.restaurant_id is distinct from old.restaurant_id
    or new.customer_name is distinct from old.customer_name
    or new.customer_phone is distinct from old.customer_phone
    or new.delivery_address is distinct from old.delivery_address
    or new.delivery_latitude is distinct from old.delivery_latitude
    or new.delivery_longitude is distinct from old.delivery_longitude
    or new.payment_method is distinct from old.payment_method
    or new.item_total is distinct from old.item_total
    or new.delivery_fee is distinct from old.delivery_fee
    or new.tax_total is distinct from old.tax_total
    or new.total is distinct from old.total
    or new.payment_status is distinct from old.payment_status
    or new.razorpay_order_id is distinct from old.razorpay_order_id
    or new.razorpay_payment_id is distinct from old.razorpay_payment_id then
    raise exception 'Order totals and payment details can only be changed by the payment service';
  end if;
  if new.delivery_partner_id is distinct from old.delivery_partner_id
    and not exists (
      select 1 from public.restaurants r
      join public.users u on u.id = auth.uid()
      where r.id = old.restaurant_id and r.owner_id = auth.uid() and u.role = 'restaurant_admin'
    ) then
    raise exception 'Only the restaurant can assign a delivery partner';
  end if;
  if new.delivery_partner_id is distinct from old.delivery_partner_id and new.delivery_partner_id is not null
    and not public.user_has_role(new.delivery_partner_id, 'delivery_partner') then
    raise exception 'Assigned user must have the delivery partner role';
  end if;
  if new.status is distinct from old.status then
    if new.status in ('preparing', 'ready_for_pickup', 'picked_up', 'delivered')
      and new.payment_method = 'razorpay' and new.payment_status <> 'paid' then
      raise exception 'Razorpay orders must be paid before preparation or delivery';
    end if;
    if new.status = 'delivered' and old.status <> 'picked_up' then
      raise exception 'An order must be picked up before it can be delivered';
    end if;
    if new.status = 'picked_up' and old.status <> 'ready_for_pickup' then
      raise exception 'An order must be ready before it can be picked up';
    end if;
    if new.status = 'ready_for_pickup' and old.status <> 'preparing' then
      raise exception 'An order must be preparing before it is ready for pickup';
    end if;
    if new.status = 'preparing' and old.status <> 'confirmed' then
      raise exception 'Only confirmed orders can move to preparing';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists users_role_guard on public.users;
create trigger users_role_guard
  before update on public.users
  for each row execute procedure public.prevent_user_role_change();

drop trigger if exists users_updated_at on public.users;
create trigger users_updated_at before update on public.users for each row execute procedure public.set_updated_at();
drop trigger if exists restaurants_updated_at on public.restaurants;
create trigger restaurants_updated_at before update on public.restaurants for each row execute procedure public.set_updated_at();
drop trigger if exists menu_items_updated_at on public.menu_items;
create trigger menu_items_updated_at before update on public.menu_items for each row execute procedure public.set_updated_at();
drop trigger if exists orders_updated_at on public.orders;
create trigger orders_updated_at before update on public.orders for each row execute procedure public.set_updated_at();
drop trigger if exists orders_guard_update on public.orders;
create trigger orders_guard_update before update on public.orders for each row execute procedure public.guard_order_update();
drop trigger if exists group_carts_updated_at on public.group_carts;
create trigger group_carts_updated_at before update on public.group_carts for each row execute procedure public.set_updated_at();

create or replace function public.join_group_cart(p_share_code text)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  joined_cart_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in before joining a group cart';
  end if;
  update public.group_carts cart
  set participant_ids = array(
    select distinct participant_id
    from unnest(array_append(cart.participant_ids, auth.uid())) as participants(participant_id)
  )
  where share_code = p_share_code
    and is_open
    and expires_at > now()
  returning id into joined_cart_id;
  if joined_cart_id is null then
    raise exception 'This group cart does not exist or has expired';
  end if;
  return joined_cart_id;
end;
$$;

revoke all on function public.join_group_cart(text) from public;
grant execute on function public.join_group_cart(text) to authenticated;

create or replace function public.change_group_cart_item(
  p_group_cart_id uuid,
  p_menu_item_id uuid,
  p_delta integer
)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  cart_row public.group_carts%rowtype;
  item_row public.menu_items%rowtype;
  current_quantity integer;
  cart_restaurant_id uuid;
  next_items jsonb;
begin
  if auth.uid() is null or p_delta = 0 or abs(p_delta) > 50 then
    raise exception 'Invalid group cart change';
  end if;
  select * into cart_row
  from public.group_carts
  where id = p_group_cart_id
    and is_open
    and expires_at > now()
    and (owner_id = auth.uid() or auth.uid() = any(participant_ids))
  for update;
  if not found then
    raise exception 'Group cart does not exist or is no longer open';
  end if;

  select coalesce((entry ->> 'quantity')::integer, 0)
    into current_quantity
  from jsonb_array_elements(cart_row.items) as entries(entry)
  where entry ->> 'menu_item_id' = p_menu_item_id::text
  limit 1;
  current_quantity := coalesce(current_quantity, 0);
  if current_quantity + p_delta < 0 or current_quantity + p_delta > 50 then
    raise exception 'Group cart quantity must be between 0 and 50';
  end if;
  if current_quantity = 0 and p_delta < 0 then
    return;
  end if;

  if p_delta > 0 then
    select m.* into item_row
    from public.menu_items m
    join public.restaurants r on r.id = m.restaurant_id and r.is_active
    where m.id = p_menu_item_id and m.is_available;
    if not found then
      raise exception 'Dish is unavailable';
    end if;

    select m.restaurant_id into cart_restaurant_id
    from jsonb_array_elements(cart_row.items) as entries(entry)
    join public.menu_items m on m.id = (entry ->> 'menu_item_id')::uuid
    limit 1;
    if cart_restaurant_id is not null and cart_restaurant_id <> item_row.restaurant_id then
      raise exception 'A group order can contain dishes from one restaurant only';
    end if;
  end if;

  if current_quantity = 0 then
    next_items := cart_row.items || jsonb_build_array(jsonb_build_object(
      'menu_item_id', p_menu_item_id,
      'quantity', p_delta,
      'added_by', auth.uid()
    ));
  else
    select coalesce(jsonb_agg(
      case
        when entry ->> 'menu_item_id' = p_menu_item_id::text
          and current_quantity + p_delta > 0
        then jsonb_set(entry, '{quantity}', to_jsonb(current_quantity + p_delta))
        else entry
      end
    ), '[]'::jsonb)
    into next_items
    from jsonb_array_elements(cart_row.items) as entries(entry)
    where entry ->> 'menu_item_id' <> p_menu_item_id::text
       or current_quantity + p_delta > 0;
  end if;

  update public.group_carts
  set items = next_items
  where id = p_group_cart_id;
end;
$$;

revoke all on function public.change_group_cart_item(uuid, uuid, integer) from public;
grant execute on function public.change_group_cart_item(uuid, uuid, integer) to authenticated;

alter table public.users enable row level security;
alter table public.restaurants enable row level security;
alter table public.menu_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.group_carts enable row level security;

drop policy if exists "Users read own profile" on public.users;
create policy "Users read own profile" on public.users for select to authenticated using (id = auth.uid());
drop policy if exists "Users update own contact details" on public.users;
create policy "Users update own contact details" on public.users for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "Platform admins read all restaurants" on public.restaurants;
create policy "Platform admins read all restaurants" on public.restaurants for select to authenticated
  using (public.is_platform_admin());
drop policy if exists "Platform admins update restaurants" on public.restaurants;
create policy "Platform admins update restaurants" on public.restaurants for update to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());

drop policy if exists "Public read active restaurants" on public.restaurants;
create policy "Public read active restaurants" on public.restaurants for select to anon, authenticated
  using (is_active or owner_id = auth.uid());
drop policy if exists "Restaurant owners update their restaurants" on public.restaurants;
create policy "Restaurant owners update their restaurants" on public.restaurants for update to authenticated
  using (
    owner_id = auth.uid()
    and exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'restaurant_admin')
  )
  with check (
    owner_id = auth.uid()
    and exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'restaurant_admin')
  );
drop policy if exists "Restaurant admins create restaurants" on public.restaurants;
create policy "Restaurant admins create restaurants" on public.restaurants for insert to authenticated
  with check (
    owner_id = auth.uid()
    and exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'restaurant_admin')
  );

drop policy if exists "Read available dishes from active restaurants" on public.menu_items;
create policy "Read available dishes from active restaurants" on public.menu_items for select to anon, authenticated
  using (
    (is_available and exists (select 1 from public.restaurants r where r.id = restaurant_id and r.is_active))
    or exists (select 1 from public.restaurants r where r.id = restaurant_id and r.owner_id = auth.uid())
  );
drop policy if exists "Restaurant owners manage dishes" on public.menu_items;
create policy "Restaurant owners manage dishes" on public.menu_items for all to authenticated
  using (
    exists (
      select 1 from public.restaurants r
      join public.users u on u.id = auth.uid()
      where r.id = restaurant_id and r.owner_id = auth.uid() and u.role = 'restaurant_admin'
    )
  )
  with check (
    exists (
      select 1 from public.restaurants r
      join public.users u on u.id = auth.uid()
      where r.id = restaurant_id and r.owner_id = auth.uid() and u.role = 'restaurant_admin'
    )
  );

drop policy if exists "Customers and assigned operators read orders" on public.orders;
create policy "Customers and assigned operators read orders" on public.orders for select to authenticated
  using (
    customer_id = auth.uid()
    or delivery_partner_id = auth.uid()
    or exists (
      select 1 from public.restaurants r
      join public.users u on u.id = auth.uid()
      where r.id = restaurant_id and r.owner_id = auth.uid() and u.role = 'restaurant_admin'
    )
  );
drop policy if exists "Platform admins read all orders" on public.orders;
create policy "Platform admins read all orders" on public.orders for select to authenticated
  using (public.is_platform_admin());
-- Order creation and payments must go through a server-side endpoint that validates prices.
drop policy if exists "Restaurant admins update their order statuses" on public.orders;
create policy "Restaurant admins update their order statuses" on public.orders for update to authenticated
  using (
    exists (
      select 1 from public.restaurants r
      join public.users u on u.id = auth.uid()
      where r.id = restaurant_id and r.owner_id = auth.uid() and u.role = 'restaurant_admin'
    )
  )
  with check (
    exists (
      select 1 from public.restaurants r
      join public.users u on u.id = auth.uid()
      where r.id = restaurant_id and r.owner_id = auth.uid() and u.role = 'restaurant_admin'
    )
    and status in ('confirmed', 'preparing', 'ready_for_pickup', 'cancelled')
  );
drop policy if exists "Assigned delivery partners update delivery status" on public.orders;
create policy "Assigned delivery partners update delivery status" on public.orders for update to authenticated
  using (
    delivery_partner_id = auth.uid()
    and exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'delivery_partner')
  )
  with check (
    delivery_partner_id = auth.uid()
    and exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'delivery_partner')
    and status in ('picked_up', 'delivered')
  );

drop policy if exists "Order participants read order items" on public.order_items;
create policy "Order participants read order items" on public.order_items for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id
        and (o.customer_id = auth.uid() or o.delivery_partner_id = auth.uid()
          or exists (
            select 1 from public.restaurants r
            join public.users u on u.id = auth.uid()
            where r.id = o.restaurant_id and r.owner_id = auth.uid() and u.role = 'restaurant_admin'
          ))
    )
  );
drop policy if exists "Platform admins read all order items" on public.order_items;
create policy "Platform admins read all order items" on public.order_items for select to authenticated
  using (public.is_platform_admin());

drop policy if exists "Group members read shared carts" on public.group_carts;
create policy "Group members read shared carts" on public.group_carts for select to authenticated
  using (owner_id = auth.uid() or auth.uid() = any(participant_ids));
drop policy if exists "Authenticated users create own group carts" on public.group_carts;
create policy "Authenticated users create own group carts" on public.group_carts for insert to authenticated
  with check (owner_id = auth.uid() and auth.uid() = any(participant_ids));
drop policy if exists "Group members update shared carts" on public.group_carts;

-- Supabase Realtime needs the tables in its publication for order and group-cart changes.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders'
  ) then
    alter publication supabase_realtime add table public.orders;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_carts'
  ) then
    alter publication supabase_realtime add table public.group_carts;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'restaurants'
  ) then
    alter publication supabase_realtime add table public.restaurants;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'menu_items'
  ) then
    alter publication supabase_realtime add table public.menu_items;
  end if;
end $$;

grant select on public.restaurants, public.menu_items to anon, authenticated;
grant select, update on public.users to authenticated;
grant insert, update, select on public.restaurants, public.menu_items to authenticated;
grant select, update on public.orders to authenticated;
grant select on public.order_items to authenticated;
grant select, insert on public.group_carts to authenticated;
grant all on public.users, public.restaurants, public.menu_items, public.orders,
  public.order_items, public.group_carts to service_role;

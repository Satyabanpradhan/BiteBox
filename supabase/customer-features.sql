-- Customer address book and verified-order restaurant reviews.
create table if not exists public.customer_addresses (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 40),
  recipient_name text not null check (char_length(recipient_name) between 1 and 100),
  recipient_phone text not null check (char_length(recipient_phone) between 8 and 20),
  address_line text not null check (char_length(address_line) between 1 and 500),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists customer_addresses_customer_idx
  on public.customer_addresses (customer_id, is_default desc, created_at desc);
create unique index if not exists customer_addresses_single_default
  on public.customer_addresses (customer_id) where is_default;

drop trigger if exists customer_addresses_updated_at on public.customer_addresses;
create trigger customer_addresses_updated_at
  before update on public.customer_addresses
  for each row execute procedure public.set_updated_at();

create or replace function public.set_default_customer_address()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null or new.customer_id <> auth.uid() then
    raise exception 'A saved address must belong to the signed-in customer';
  end if;
  if new.is_default then
    update public.customer_addresses
    set is_default = false
    where customer_id = new.customer_id and id is distinct from new.id and is_default;
  end if;
  return new;
end;
$$;

drop trigger if exists customer_addresses_default_guard on public.customer_addresses;
create trigger customer_addresses_default_guard
  before insert or update of is_default on public.customer_addresses
  for each row execute procedure public.set_default_customer_address();

alter table public.customer_addresses enable row level security;
drop policy if exists "Customers manage their saved addresses" on public.customer_addresses;
create policy "Customers manage their saved addresses" on public.customer_addresses
  for all to authenticated
  using (customer_id = auth.uid())
  with check (customer_id = auth.uid());
grant select, insert, update, delete on public.customer_addresses to authenticated;

create table if not exists public.restaurant_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  customer_id uuid not null references public.users(id) on delete cascade,
  rating integer not null check (rating between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists restaurant_reviews_restaurant_idx
  on public.restaurant_reviews (restaurant_id, created_at desc);
create index if not exists restaurant_reviews_customer_idx
  on public.restaurant_reviews (customer_id, created_at desc);

create or replace function public.guard_restaurant_review()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  order_row public.orders%rowtype;
begin
  if auth.uid() is null or new.customer_id <> auth.uid() then
    raise exception 'A review must belong to the signed-in customer';
  end if;
  if tg_op = 'UPDATE' and (
    new.order_id is distinct from old.order_id
    or new.restaurant_id is distinct from old.restaurant_id
    or new.customer_id is distinct from old.customer_id
  ) then
    raise exception 'A review cannot be moved to another order or customer';
  end if;
  select * into order_row from public.orders where id = new.order_id;
  if not found or order_row.customer_id <> auth.uid()
    or order_row.restaurant_id <> new.restaurant_id or order_row.status <> 'delivered' then
    raise exception 'Only a delivered order can be reviewed by its customer';
  end if;
  return new;
end;
$$;

drop trigger if exists restaurant_reviews_guard on public.restaurant_reviews;
create trigger restaurant_reviews_guard
  before insert or update on public.restaurant_reviews
  for each row execute procedure public.guard_restaurant_review();
drop trigger if exists restaurant_reviews_updated_at on public.restaurant_reviews;
create trigger restaurant_reviews_updated_at
  before update on public.restaurant_reviews
  for each row execute procedure public.set_updated_at();

create or replace function public.refresh_restaurant_rating()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target_restaurant_id uuid;
begin
  target_restaurant_id := case when tg_op = 'DELETE' then old.restaurant_id else new.restaurant_id end;
  update public.restaurants
  set rating = (select round(avg(rating)::numeric, 1) from public.restaurant_reviews where restaurant_id = target_restaurant_id)
  where id = target_restaurant_id;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists restaurant_reviews_refresh_rating on public.restaurant_reviews;
create trigger restaurant_reviews_refresh_rating
  after insert or update or delete on public.restaurant_reviews
  for each row execute procedure public.refresh_restaurant_rating();

alter table public.restaurant_reviews enable row level security;
drop policy if exists "Customers read their restaurant reviews" on public.restaurant_reviews;
create policy "Customers read their restaurant reviews" on public.restaurant_reviews
  for select to authenticated using (customer_id = auth.uid());
drop policy if exists "Customers review their delivered orders" on public.restaurant_reviews;
create policy "Customers review their delivered orders" on public.restaurant_reviews
  for insert to authenticated
  with check (
    customer_id = auth.uid()
    and exists (
      select 1 from public.orders o
      where o.id = order_id and o.customer_id = auth.uid()
        and o.restaurant_id = restaurant_id and o.status = 'delivered'
    )
  );
drop policy if exists "Customers update their restaurant reviews" on public.restaurant_reviews;
create policy "Customers update their restaurant reviews" on public.restaurant_reviews
  for update to authenticated
  using (customer_id = auth.uid())
  with check (customer_id = auth.uid());
drop policy if exists "Customers delete their restaurant reviews" on public.restaurant_reviews;
create policy "Customers delete their restaurant reviews" on public.restaurant_reviews
  for delete to authenticated using (customer_id = auth.uid());
grant select, insert, update, delete on public.restaurant_reviews to authenticated;

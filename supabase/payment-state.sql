-- Keep Razorpay orders out of restaurant preparation until payment is captured.
alter type public.order_status add value if not exists 'pending_payment' before 'confirmed';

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

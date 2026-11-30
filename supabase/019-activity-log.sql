-- Rainbow Colour Lab · Album Desk · 019
-- Activity log: who logged in, submitted / changed / deleted orders, and changed rates,
-- customers, items, sizes and user accounts. Only admin can read it; nobody can edit it.
-- Entries are written by database triggers, so they cannot be skipped from the app.
-- Run once in Supabase → SQL Editor, after 018.

begin;

create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_name text,
  actor_role text,
  action text not null,
  target text,
  summary text not null,
  details jsonb
);
create index if not exists activity_log_at_idx on public.activity_log (at desc);

alter table public.activity_log enable row level security;
drop policy if exists "admin reads activity" on public.activity_log;
create policy "admin reads activity" on public.activity_log
  for select to authenticated using (public.is_admin());

-- ── Helpers ──
create or replace function public.write_activity(
  p_action text,
  p_target text,
  p_summary text,
  p_details jsonb default null,
  p_actor uuid default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := coalesce(p_actor, auth.uid());
  v_name text;
  v_role text;
begin
  select username, role into v_name, v_role from profiles where id = v_actor;
  insert into activity_log (actor_id, actor_name, actor_role, action, target, summary, details)
  values (v_actor, coalesce(v_name, case when v_actor is null then 'system' end), v_role, p_action, p_target, p_summary, p_details);
exception when others then
  -- Logging must never block a save or a login
  null;
end $$;

revoke execute on function public.write_activity(text, text, text, jsonb, uuid) from public, anon, authenticated;

create or replace function public.money_text(p numeric) returns text
language sql immutable as $$
  select '₹' || coalesce(trim_scale(p)::text, '0')
$$;

create or replace function public.size_label(p_size_id bigint, p_finish text) returns text
language sql stable security definer set search_path = public as $$
  select i.name || coalesce(' ' || nullif(s.size, ''), '') || coalesce(' ' || nullif(p_finish, ''), '')
  from item_sizes s join items i on i.id = s.item_id
  where s.id = p_size_id
$$;

create or replace function public.order_lines_text(p_order_no bigint) returns text
language sql stable security definer set search_path = public as $$
  select string_agg(l.item_name || coalesce(' ' || nullif(l.size, ''), '') || ' ×' || l.qty, ', ' order by l.sort)
  from order_lines l where l.order_no = p_order_no
$$;

-- Logout comes from the app (the database cannot see it). Only 'logout' is accepted.
create or replace function public.log_client_event(p_action text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_action = 'logout' and auth.uid() is not null then
    perform write_activity('logout', null, 'Logged out');
  end if;
end $$;

revoke execute on function public.log_client_event(text) from public, anon;
grant execute on function public.log_client_event(text) to authenticated;

-- ── Logins and password changes (Supabase auth users) ──
create or replace function public.log_auth_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
begin
  select username into v_name from profiles where id = new.id;
  if new.last_sign_in_at is distinct from old.last_sign_in_at and new.last_sign_in_at is not null then
    perform write_activity('login', v_name, 'Logged in', null, new.id);
  end if;
  if new.encrypted_password is distinct from old.encrypted_password then
    perform write_activity('user.password', v_name, format('Password changed for %s', coalesce(v_name, new.email)));
  end if;
  return null;
exception when others then
  return null;
end $$;

drop trigger if exists auth_users_activity on auth.users;
create trigger auth_users_activity
  after update on auth.users
  for each row execute function public.log_auth_user();

-- ── Customer rates ──
create or replace function public.log_customer_rate() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_size_id bigint;
  v_finish text;
  v_cust_id bigint;
  v_cust text;
  v_size text;
  v_old text := 'default';
  v_new text := 'default';
begin
  if tg_op = 'DELETE' then
    v_size_id := old.item_size_id; v_finish := old.finish; v_cust_id := old.customer_id;
  else
    v_size_id := new.item_size_id; v_finish := new.finish; v_cust_id := new.customer_id;
  end if;

  select size into v_size from item_sizes where id = v_size_id;
  select name into v_cust from customers where id = v_cust_id;
  -- 12x30 / 12x24 copies follow 12x36 automatically; customer / size being deleted logs on its own
  if v_size is null or v_cust is null or v_size in ('12x30', '12x24') then
    return null;
  end if;

  if tg_op = 'UPDATE' then
    if old.rate = new.rate and old.billing = new.billing then
      return null;
    end if;
  end if;
  if tg_op <> 'INSERT' then
    v_old := money_text(old.rate) || case when old.billing = 'fixed' then ' fixed total' else '' end;
  end if;
  if tg_op <> 'DELETE' then
    v_new := money_text(new.rate) || case when new.billing = 'fixed' then ' fixed total' else '' end;
  end if;

  perform write_activity(
    'rate.customer',
    v_cust,
    format('Rate · %s · %s: %s → %s', v_cust, size_label(v_size_id, v_finish), v_old, v_new),
    jsonb_build_object('customer_id', v_cust_id, 'item_size_id', v_size_id, 'finish', v_finish, 'from', v_old, 'to', v_new)
  );
  return null;
end $$;

drop trigger if exists customer_rates_activity on public.customer_rates;
create trigger customer_rates_activity
  after insert or update or delete on public.customer_rates
  for each row execute function public.log_customer_rate();

-- ── Default prices ──
create or replace function public.log_default_price() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_size_id bigint;
  v_finish text;
  v_size text;
  v_old text := 'none';
  v_new text := 'none';
begin
  if tg_op = 'DELETE' then
    v_size_id := old.item_size_id; v_finish := old.finish;
  else
    v_size_id := new.item_size_id; v_finish := new.finish;
  end if;

  select size into v_size from item_sizes where id = v_size_id;
  if v_size is null or v_size in ('12x30', '12x24') then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    if old.default_rate = new.default_rate then
      return null;
    end if;
  end if;
  if tg_op <> 'INSERT' then v_old := money_text(old.default_rate); end if;
  if tg_op <> 'DELETE' then v_new := money_text(new.default_rate); end if;

  perform write_activity(
    'rate.default',
    size_label(v_size_id, v_finish),
    format('Default rate · %s: %s → %s', size_label(v_size_id, v_finish), v_old, v_new),
    jsonb_build_object('item_size_id', v_size_id, 'finish', v_finish, 'from', v_old, 'to', v_new)
  );
  return null;
end $$;

drop trigger if exists item_size_prices_activity on public.item_size_prices;
create trigger item_size_prices_activity
  after insert or update or delete on public.item_size_prices
  for each row execute function public.log_default_price();

-- ── Customers ──
create or replace function public.log_customer() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_changes text[] := array[]::text[];
begin
  if tg_op = 'INSERT' then
    perform write_activity('customer.create', new.name,
      format('New customer · %s (%s)%s', new.name, new.customer_type, coalesce(' · ' || nullif(new.phone, ''), '')),
      to_jsonb(new));
  elsif tg_op = 'DELETE' then
    perform write_activity('customer.delete', old.name, format('Deleted customer · %s', old.name), to_jsonb(old));
  else
    if new.name is distinct from old.name then v_changes := v_changes || format('name %s → %s', old.name, new.name); end if;
    if new.phone is distinct from old.phone then v_changes := v_changes || format('phone %s → %s', coalesce(old.phone, '—'), coalesce(new.phone, '—')); end if;
    if new.city is distinct from old.city then v_changes := v_changes || format('city %s → %s', coalesce(old.city, '—'), coalesce(new.city, '—')); end if;
    if new.customer_type is distinct from old.customer_type then v_changes := v_changes || format('type %s → %s', old.customer_type, new.customer_type); end if;
    if new.two_bill_prints is distinct from old.two_bill_prints then
      v_changes := v_changes || format('bill copies %s → %s', case when old.two_bill_prints then 2 else 1 end, case when new.two_bill_prints then 2 else 1 end);
    end if;
    if cardinality(v_changes) = 0 then
      return null;
    end if;
    perform write_activity('customer.update', new.name,
      format('Customer · %s: %s', new.name, array_to_string(v_changes, ', ')),
      jsonb_build_object('before', to_jsonb(old), 'after', to_jsonb(new)));
  end if;
  return null;
end $$;

drop trigger if exists customers_activity on public.customers;
create trigger customers_activity
  after insert or update or delete on public.customers
  for each row execute function public.log_customer();

-- ── Items ──
create or replace function public.log_item() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_changes text[] := array[]::text[];
begin
  if tg_op = 'INSERT' then
    perform write_activity('item.create', new.name, format('New item · %s (%s)', new.name, new.category), to_jsonb(new));
  elsif tg_op = 'DELETE' then
    perform write_activity('item.delete', old.name, format('Deleted item · %s', old.name), to_jsonb(old));
  else
    if new.name is distinct from old.name then v_changes := v_changes || format('name %s → %s', old.name, new.name); end if;
    if new.active is distinct from old.active then v_changes := v_changes || case when new.active then 'turned on' else 'turned off' end; end if;
    if new.category is distinct from old.category then v_changes := v_changes || format('section %s → %s', old.category, new.category); end if;
    if to_jsonb(new) - 'sort' - 'name' - 'active' - 'category' is distinct from to_jsonb(old) - 'sort' - 'name' - 'active' - 'category' then
      v_changes := v_changes || 'settings changed'::text;
    end if;
    if cardinality(v_changes) = 0 then
      return null;
    end if;
    perform write_activity('item.update', new.name,
      format('Item · %s: %s', new.name, array_to_string(v_changes, ', ')),
      jsonb_build_object('before', to_jsonb(old), 'after', to_jsonb(new)));
  end if;
  return null;
end $$;

drop trigger if exists items_activity on public.items;
create trigger items_activity
  after insert or update or delete on public.items
  for each row execute function public.log_item();

-- ── Item sizes ──
create or replace function public.log_item_size() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_item text;
  v_changes text[] := array[]::text[];
begin
  if tg_op = 'DELETE' then
    select name into v_item from items where id = old.item_id;
    if v_item is null then return null; end if;
    perform write_activity('size.delete', v_item, format('Deleted size · %s %s', v_item, old.size), to_jsonb(old));
    return null;
  end if;

  select name into v_item from items where id = new.item_id;
  if tg_op = 'INSERT' then
    perform write_activity('size.create', v_item, format('New size · %s %s', v_item, new.size), to_jsonb(new));
  else
    if new.size is distinct from old.size then v_changes := v_changes || format('size %s → %s', old.size, new.size); end if;
    if new.active is distinct from old.active then v_changes := v_changes || case when new.active then 'turned on' else 'turned off' end; end if;
    if cardinality(v_changes) = 0 then
      return null;
    end if;
    perform write_activity('size.update', v_item,
      format('Size · %s %s: %s', v_item, old.size, array_to_string(v_changes, ', ')),
      jsonb_build_object('before', to_jsonb(old), 'after', to_jsonb(new)));
  end if;
  return null;
end $$;

drop trigger if exists item_sizes_activity on public.item_sizes;
create trigger item_sizes_activity
  after insert or update or delete on public.item_sizes
  for each row execute function public.log_item_size();

-- ── Orders: submitted (once the total is saved, so lines and total are known) ──
create or replace function public.log_order_amount() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_cust text;
begin
  select customer_name into v_cust from orders where order_no = coalesce(new.order_no, old.order_no);
  if tg_op = 'INSERT' then
    perform write_activity('order.create', v_cust,
      format('Order #%s submitted · %s · %s · total %s', new.order_no, v_cust, coalesce(order_lines_text(new.order_no), 'no lines'), money_text(new.total)),
      jsonb_build_object('order_no', new.order_no, 'total', new.total));
  elsif tg_op = 'UPDATE' then
    if new.advance is distinct from old.advance then
      perform write_activity('order.advance', v_cust,
        format('Order #%s advance · %s: %s → %s', new.order_no, v_cust, money_text(old.advance), money_text(new.advance)),
        jsonb_build_object('order_no', new.order_no, 'from', old.advance, 'to', new.advance));
    end if;
    if new.total is distinct from old.total then
      perform write_activity('order.total', v_cust,
        format('Order #%s total · %s: %s → %s', new.order_no, v_cust, money_text(old.total), money_text(new.total)),
        jsonb_build_object('order_no', new.order_no, 'from', old.total, 'to', new.total));
    end if;
  end if;
  return null;
end $$;

drop trigger if exists order_amounts_activity on public.order_amounts;
create trigger order_amounts_activity
  after insert or update on public.order_amounts
  for each row execute function public.log_order_amount();

-- ── Orders: status / details changed ──
create or replace function public.log_order_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_changes text[] := array[]::text[];
begin
  if new.status is distinct from old.status then v_changes := v_changes || format('status %s → %s', old.status, new.status); end if;
  if new.album_name is distinct from old.album_name then v_changes := v_changes || format('album %s → %s', coalesce(old.album_name, '—'), coalesce(new.album_name, '—')); end if;
  if new.notes is distinct from old.notes then v_changes := v_changes || 'notes changed'::text; end if;
  if new.phone is distinct from old.phone then v_changes := v_changes || format('phone %s → %s', coalesce(old.phone, '—'), coalesce(new.phone, '—')); end if;
  if new.order_date is distinct from old.order_date then v_changes := v_changes || format('date %s → %s', old.order_date, new.order_date); end if;
  if cardinality(v_changes) = 0 then
    return null;
  end if;
  perform write_activity('order.update', new.customer_name,
    format('Order #%s · %s: %s', new.order_no, new.customer_name, array_to_string(v_changes, ', ')),
    jsonb_build_object('order_no', new.order_no));
  return null;
end $$;

drop trigger if exists orders_activity_update on public.orders;
create trigger orders_activity_update
  after update on public.orders
  for each row execute function public.log_order_update();

-- ── Orders: deleted (before delete, while lines and total still exist) ──
create or replace function public.log_order_delete() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_total numeric;
begin
  select total into v_total from order_amounts where order_no = old.order_no;
  perform write_activity('order.delete', old.customer_name,
    format('Order #%s deleted · %s · %s%s', old.order_no, old.customer_name, coalesce(order_lines_text(old.order_no), 'no lines'),
      coalesce(' · total ' || money_text(v_total), '')),
    jsonb_build_object('order_no', old.order_no, 'order_date', old.order_date, 'total', v_total));
  return old;
end $$;

drop trigger if exists orders_activity_delete on public.orders;
create trigger orders_activity_delete
  before delete on public.orders
  for each row execute function public.log_order_delete();

-- ── User accounts ──
create or replace function public.log_profile() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_changes text[] := array[]::text[];
begin
  if tg_op = 'INSERT' then
    perform write_activity('user.create', new.username,
      format('New account · %s (%s)%s', new.username, new.role, case when new.approved then '' else ' · waiting for approval' end),
      null, coalesce(auth.uid(), new.id));
  elsif tg_op = 'DELETE' then
    perform write_activity('user.delete', old.username, format('Deleted account · %s (%s)', old.username, old.role));
  else
    if new.approved is distinct from old.approved then
      v_changes := v_changes || case when new.approved then 'approved' else 'blocked' end;
    end if;
    if new.role is distinct from old.role then v_changes := v_changes || format('role %s → %s', old.role, new.role); end if;
    if new.username is distinct from old.username then v_changes := v_changes || format('login id %s → %s', old.username, new.username); end if;
    if cardinality(v_changes) = 0 then
      return null;
    end if;
    perform write_activity('user.update', new.username,
      format('Account · %s: %s', new.username, array_to_string(v_changes, ', ')));
  end if;
  return null;
end $$;

drop trigger if exists profiles_activity on public.profiles;
create trigger profiles_activity
  after insert or update or delete on public.profiles
  for each row execute function public.log_profile();

commit;

notify pgrst, 'reload schema';

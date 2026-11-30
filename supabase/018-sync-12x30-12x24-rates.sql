-- Rainbow Colour Lab · Album Desk · 018
-- Keep 12x30 / 12x24 rate rows identical to the 12x36 row for the same item + finish,
-- in both the default price list and every customer's rate list.
-- Billing already uses the 12x36 rate for these sizes; this only removes stale copies.
-- No 12x36 rate is changed. Run once in Supabase → SQL Editor, after 017.

begin;

-- ── One-time sync: customer rates ──
insert into public.customer_rates (customer_id, item_size_id, finish, rate, billing)
select r.customer_id, alias.id, r.finish, r.rate, r.billing
from public.customer_rates r
join public.item_sizes base on base.id = r.item_size_id and base.size = '12x36'
join public.item_sizes alias on alias.item_id = base.item_id and alias.size in ('12x30', '12x24')
on conflict (customer_id, item_size_id, finish) do update
  set rate = excluded.rate, billing = excluded.billing;

-- ── One-time sync: default prices ──
insert into public.item_size_prices (item_size_id, finish, default_rate)
select alias.id, p.finish, p.default_rate
from public.item_size_prices p
join public.item_sizes base on base.id = p.item_size_id and base.size = '12x36'
join public.item_sizes alias on alias.item_id = base.item_id and alias.size in ('12x30', '12x24')
on conflict (item_size_id, finish) do update
  set default_rate = excluded.default_rate;

-- ── Customer rates: 12x36 changes flow to 12x30 / 12x24 ──
create or replace function public.sync_alias_customer_rates()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_size_id bigint;
  v_item bigint;
begin
  if tg_op = 'DELETE' then
    v_size_id := old.item_size_id;
  else
    v_size_id := new.item_size_id;
  end if;
  select item_id into v_item from item_sizes where id = v_size_id and size = '12x36';
  if v_item is null then
    return null;
  end if;

  if tg_op = 'DELETE' then
    delete from customer_rates r
    using item_sizes alias
    where alias.item_id = v_item and alias.size in ('12x30', '12x24')
      and r.item_size_id = alias.id
      and r.customer_id = old.customer_id
      and r.finish = old.finish;
  else
    insert into customer_rates (customer_id, item_size_id, finish, rate, billing)
    select new.customer_id, alias.id, new.finish, new.rate, new.billing
    from item_sizes alias
    where alias.item_id = v_item and alias.size in ('12x30', '12x24')
    on conflict (customer_id, item_size_id, finish) do update
      set rate = excluded.rate, billing = excluded.billing;
  end if;
  return null;
end $$;

drop trigger if exists customer_rates_sync_alias on public.customer_rates;
create trigger customer_rates_sync_alias
  after insert or update or delete on public.customer_rates
  for each row execute function public.sync_alias_customer_rates();

-- ── Customer rates: a direct write to a 12x30 / 12x24 row always takes the 12x36 value ──
create or replace function public.guard_alias_customer_rate()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_base customer_rates%rowtype;
begin
  select r.* into v_base
  from item_sizes alias
  join item_sizes base on base.item_id = alias.item_id and base.size = '12x36'
  join customer_rates r on r.item_size_id = base.id
  where alias.id = new.item_size_id and alias.size in ('12x30', '12x24')
    and r.customer_id = new.customer_id and r.finish = new.finish;
  if found then
    new.rate := v_base.rate;
    new.billing := v_base.billing;
  end if;
  return new;
end $$;

drop trigger if exists customer_rates_guard_alias on public.customer_rates;
create trigger customer_rates_guard_alias
  before insert or update on public.customer_rates
  for each row execute function public.guard_alias_customer_rate();

-- ── Default prices: 12x36 changes flow to 12x30 / 12x24 ──
create or replace function public.sync_alias_default_prices()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_item bigint;
begin
  select item_id into v_item from item_sizes where id = new.item_size_id and size = '12x36';
  if v_item is null then
    return null;
  end if;
  insert into item_size_prices (item_size_id, finish, default_rate)
  select alias.id, new.finish, new.default_rate
  from item_sizes alias
  where alias.item_id = v_item and alias.size in ('12x30', '12x24')
  on conflict (item_size_id, finish) do update
    set default_rate = excluded.default_rate;
  return null;
end $$;

drop trigger if exists item_size_prices_sync_alias on public.item_size_prices;
create trigger item_size_prices_sync_alias
  after insert or update on public.item_size_prices
  for each row execute function public.sync_alias_default_prices();

commit;

-- Check: both counts should be 0
select
  (select count(*)
     from customer_rates a
     join item_sizes asz on asz.id = a.item_size_id and asz.size in ('12x30', '12x24')
     join item_sizes bsz on bsz.item_id = asz.item_id and bsz.size = '12x36'
     join customer_rates b on b.item_size_id = bsz.id and b.customer_id = a.customer_id and b.finish = a.finish
    where a.rate <> b.rate or a.billing <> b.billing) as customer_rows_out_of_sync,
  (select count(*)
     from item_size_prices a
     join item_sizes asz on asz.id = a.item_size_id and asz.size in ('12x30', '12x24')
     join item_sizes bsz on bsz.item_id = asz.item_id and bsz.size = '12x36'
     join item_size_prices b on b.item_size_id = bsz.id and b.finish = a.finish
    where a.default_rate <> b.default_rate) as default_rows_out_of_sync;

-- Rainbow Colour Lab · Album Desk · 022
-- Repairing: an order can be a repair job made of sheets and / or 1 cover.
--   Sheets and covers are priced at the customer's normal sheet and cover rates.
--   "Repairing charge" (default ₹300, per customer) is added once, only when sheets are repaired.
--   No Bunch. A repairing order cannot contain anything else.
-- Run once in Supabase → SQL Editor, after 021. No existing rate is changed.

begin;

alter table public.items drop constraint if exists items_category_check;
alter table public.items
  add constraint items_category_check
  check (category in ('sheet', 'cover', 'box', 'product', 'bunch', 'repair'));

-- Repairing charge · ₹300 default
with ins as (
  insert into public.items (name, category, sort, active)
  select 'Repairing charge', 'repair', 60, true
  where not exists (select 1 from public.items where category = 'repair' and name = 'Repairing charge')
  returning id
),
sized as (
  insert into public.item_sizes (item_id, size, sort, active)
  select id, '', 1, true from ins
  returning id
)
insert into public.item_size_prices (item_size_id, finish, default_rate)
select id, '', 300 from sized
on conflict (item_size_id, finish) do nothing;

create or replace function public.create_order(
  p_customer_id bigint,
  p_album_name text,
  p_notes text,
  p_phone text,
  p_order_date date,
  p_lines jsonb,
  p_advance numeric default 0
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cust customers%rowtype;
  v_order_no bigint;
  v_item items%rowtype;
  v_size item_sizes%rowtype;
  v_rate_size_id bigint;
  v_line jsonb;
  v_line_id bigint;
  v_qty int;
  v_rate numeric;
  v_billing text;
  v_amount numeric;
  v_total numeric := 0;
  v_sort int := 0;
  v_finish text;
  v_finish_key text;
  v_pack text := null;
  v_loose boolean;
  v_coating boolean;
  v_line_category text;
  v_counts boolean;
  v_has_album_sheets boolean := false;
  v_repair boolean;
  v_has_repair boolean := false;
  v_has_other boolean := false;
  v_repair_sheets boolean := false;
  v_repair_covers int := 0;
  v_phone text := nullif(trim(coalesce(p_phone, '')), '');
  v_advance numeric := coalesce(p_advance, 0);
begin
  if not public.is_staff() then
    raise exception 'Your account is waiting for admin approval';
  end if;

  select * into v_cust from customers where id = p_customer_id;
  if not found then
    raise exception 'Customer not found';
  end if;

  if v_advance < 0 then
    raise exception 'Advance cannot be negative';
  end if;
  if v_advance > 0 and v_cust.customer_type <> 'counter' then
    raise exception 'Advance is only for counter customers';
  end if;

  if v_phone is not null and coalesce(v_cust.phone, '') = '' then
    update customers set phone = v_phone where id = v_cust.id;
  end if;

  insert into orders (customer_id, customer_name, phone, album_name, notes, order_date, created_by)
  values (
    v_cust.id,
    v_cust.name,
    coalesce(v_phone, v_cust.phone),
    nullif(trim(coalesce(p_album_name, '')), ''),
    nullif(trim(coalesce(p_notes, '')), ''),
    coalesce(p_order_date, (now() at time zone 'Asia/Kolkata')::date),
    auth.uid()
  )
  returning order_no into v_order_no;

  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_qty := nullif(v_line ->> 'qty', '')::int;
    continue when v_qty is null or v_qty <= 0;

    select * into v_size from item_sizes where id = (v_line ->> 'item_size_id')::bigint;
    if not found then
      raise exception 'Unknown item size in order';
    end if;
    select * into v_item from items where id = v_size.item_id;

    continue when v_item.category in ('bunch', 'repair');

    v_repair := coalesce((v_line ->> 'repair')::boolean, false);
    if v_repair then
      if v_item.category not in ('sheet', 'cover') then
        raise exception 'Repairing can only have sheets and a cover';
      end if;
      if v_size.loose_only then
        raise exception '% % is only for loose sheets', v_item.name, v_size.size;
      end if;
      v_has_repair := true;
    else
      v_has_other := true;
    end if;

    v_finish := null;
    if coalesce(array_length(v_item.finishes, 1), 0) > 0 then
      v_finish := nullif(trim(coalesce(v_line ->> 'finish', '')), '');
      if v_finish is null or not (v_finish = any (v_item.finishes)) then
        raise exception 'Choose % for %', array_to_string(v_item.finishes, ' or '), v_item.name;
      end if;
    end if;
    v_finish_key := coalesce(v_finish, '');

    -- Repair: up to 1 cover (qty 1); sheets bring the repairing charge
    if v_repair then
      if v_item.category = 'cover' then
        v_repair_covers := v_repair_covers + 1;
        if v_repair_covers > 1 then
          raise exception 'Repairing can have only one cover';
        end if;
        v_qty := 1;
      else
        v_repair_sheets := true;
      end if;
    -- Cover and box/combo are mutually exclusive, one each, qty 1. Other products are free.
    elsif v_item.category in ('cover', 'box') then
      if v_pack is not null and v_pack <> v_item.category then
        raise exception 'An album can have either a cover or a box/combo, not both';
      end if;
      if v_pack = v_item.category then
        raise exception 'An album can have only one %', case when v_item.category = 'box' then 'box or combo' else 'cover' end;
      end if;
      v_pack := v_item.category;
      v_qty := 1;
    end if;

    v_loose := not v_repair and v_item.category = 'sheet' and coalesce((v_line ->> 'loose')::boolean, false);
    v_line_category := case when v_repair then 'repair' when v_loose then 'loose' else v_item.category end;

    if v_loose then
      if not v_item.loose_allowed then
        raise exception 'Loose sheets can only be Normal High or NTR Slim';
      end if;
      if v_size.size not in ('12x36', '12x18') then
        raise exception 'Loose sheets come in 12x36 or 12x18 only';
      end if;
    elsif v_size.loose_only then
      raise exception '% % is only for loose sheets', v_item.name, v_size.size;
    end if;
    v_coating := v_loose and coalesce((v_line ->> 'coating')::boolean, false);
    -- Repair lines: counts_in_total marks repaired sheets (for the "Repaired sheets" count), not the cover
    if v_repair then
      v_counts := v_item.category = 'sheet';
    else
      v_counts := not (
        v_item.category = 'sheet'
        and v_cust.customer_type = any (coalesce(v_item.quota_exempt_for, array[]::text[]))
      );
    end if;

    if v_item.category = 'sheet' and not v_loose and not v_repair then
      v_has_album_sheets := true;
    end if;

    -- Display sizes 12x30 / 12x24 always charge the 12x36 rate
    v_rate_size_id := v_size.id;
    if v_size.size in ('12x30', '12x24') then
      select s.id into v_rate_size_id
      from item_sizes s
      where s.item_id = v_size.item_id and s.size = '12x36'
      limit 1;
      if v_rate_size_id is null then
        v_rate_size_id := v_size.id;
      end if;
    end if;

    select r.rate, r.billing into v_rate, v_billing
    from customer_rates r
    where r.customer_id = v_cust.id and r.item_size_id = v_rate_size_id and r.finish = v_finish_key;

    if not found then
      v_rate := coalesce(
        (select default_rate from item_size_prices
          where item_size_id = v_rate_size_id and finish = v_finish_key),
        0
      );
      v_billing := 'per_unit';
    end if;

    -- Coating: +₹5 on Gloss; Matt + coating stays at the Matt rate
    if v_coating and v_finish_key <> 'Matt' then
      v_rate := v_rate + 5;
    end if;

    -- Fixed total only applies when the item allows it (Minibook today)
    if v_billing = 'fixed' and v_item.allows_fixed_billing then
      v_amount := v_rate;
    else
      v_amount := v_rate * v_qty;
    end if;

    v_sort := v_sort + 1;
    insert into order_lines (order_no, item_id, item_size_id, item_name, finish, category, size, qty, sort, counts_in_total, coating)
    values (
      v_order_no, v_item.id, v_size.id,
      case when v_finish is null then v_item.name else v_item.name || ' ' || v_finish end
        || case when v_coating then ' + Coating' else '' end,
      v_finish, v_line_category, v_size.size, v_qty, v_sort, v_counts, v_coating
    )
    returning id into v_line_id;

    insert into order_line_amounts (line_id, rate, amount)
    values (v_line_id, v_rate, v_amount);

    v_total := v_total + v_amount;
  end loop;

  if v_sort = 0 then
    raise exception 'Add at least one item with a quantity';
  end if;

  if v_has_repair and v_has_other then
    raise exception 'A repairing order cannot have other items. Make a separate order for them.';
  end if;

  -- Repairing charge: once per order, only when sheets are repaired
  if v_repair_sheets then
    select * into v_item from items where category = 'repair' and name = 'Repairing charge' limit 1;
    if found then
      select * into v_size from item_sizes where item_id = v_item.id order by sort limit 1;
      if found then
        v_rate := coalesce(
          (select rate from customer_rates
            where customer_id = v_cust.id and item_size_id = v_size.id and finish = ''),
          (select default_rate from item_size_prices
            where item_size_id = v_size.id and finish = ''),
          300
        );
        v_sort := v_sort + 1;
        insert into order_lines (order_no, item_id, item_size_id, item_name, finish, category, size, qty, sort, counts_in_total)
        values (v_order_no, v_item.id, v_size.id, v_item.name, null, 'repair', v_size.size, 1, v_sort, false)
        returning id into v_line_id;
        insert into order_line_amounts (line_id, rate, amount)
        values (v_line_id, v_rate, v_rate);
        v_total := v_total + v_rate;
      end if;
    end if;
  end if;

  -- Bunch: album sheets (not loose) with no cover and no box/combo
  if v_has_album_sheets and v_pack is null then
    select * into v_item from items where category = 'bunch' and name = 'Bunch' and active limit 1;
    if found then
      select * into v_size from item_sizes where item_id = v_item.id and active order by sort limit 1;
      if found then
        v_rate := coalesce(
          (select rate from customer_rates
            where customer_id = v_cust.id and item_size_id = v_size.id and finish = ''),
          (select default_rate from item_size_prices
            where item_size_id = v_size.id and finish = ''),
          50
        );
        v_sort := v_sort + 1;
        insert into order_lines (order_no, item_id, item_size_id, item_name, finish, category, size, qty, sort)
        values (v_order_no, v_item.id, v_size.id, v_item.name, null, 'bunch', v_size.size, 1, v_sort)
        returning id into v_line_id;
        insert into order_line_amounts (line_id, rate, amount)
        values (v_line_id, v_rate, v_rate);
        v_total := v_total + v_rate;
      end if;
    end if;
  end if;

  insert into order_amounts (order_no, total, advance) values (v_order_no, v_total, v_advance);

  return jsonb_build_object('order_no', v_order_no);
end $$;

revoke execute on function public.create_order(bigint, text, text, text, date, jsonb, numeric) from public, anon;
grant execute on function public.create_order(bigint, text, text, text, date, jsonb, numeric) to authenticated;

-- Activity log: show the advance on the "order submitted" entry
create or replace function public.log_order_amount() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_cust text;
begin
  select customer_name into v_cust from orders where order_no = coalesce(new.order_no, old.order_no);
  if tg_op = 'INSERT' then
    perform write_activity('order.create', v_cust,
      format('Order #%s submitted · %s · %s · total %s%s', new.order_no, v_cust, coalesce(order_lines_text(new.order_no), 'no lines'),
        money_text(new.total), case when new.advance > 0 then ' · advance ' || money_text(new.advance) else '' end),
      jsonb_build_object('order_no', new.order_no, 'total', new.total, 'advance', new.advance));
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

commit;

notify pgrst, 'reload schema';

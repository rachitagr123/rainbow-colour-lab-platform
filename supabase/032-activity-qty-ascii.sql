-- Rainbow Colour Lab · Album Desk · 032
-- Use ASCII "x" in activity line text so qty does not show as "√ó" in the UI.
-- Run once in Supabase → SQL Editor, after 031.

begin;

create or replace function public.order_lines_text(p_order_no text) returns text
language sql stable security definer set search_path = public as $$
  select string_agg(
    l.item_name || coalesce(' ' || nullif(l.size, ''), '') || ' x' || l.qty,
    ', ' order by l.sort
  )
  from order_lines l where l.order_no = p_order_no
$$;

commit;

notify pgrst, 'reload schema';

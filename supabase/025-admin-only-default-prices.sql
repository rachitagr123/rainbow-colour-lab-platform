-- Rainbow Colour Lab · Album Desk · 025
-- Default price list (item_size_prices) is admin-only to edit.
-- Managers can still read defaults when editing a customer’s rate list.
-- Run once in Supabase → SQL Editor, after 024.

begin;

drop policy if exists "office prices" on public.item_size_prices;
drop policy if exists "office reads default prices" on public.item_size_prices;
drop policy if exists "admin writes default prices" on public.item_size_prices;
drop policy if exists "admin updates default prices" on public.item_size_prices;
drop policy if exists "admin deletes default prices" on public.item_size_prices;

create policy "office reads default prices" on public.item_size_prices
  for select to authenticated using (public.is_office());

create policy "admin writes default prices" on public.item_size_prices
  for insert to authenticated with check (public.is_admin());

create policy "admin updates default prices" on public.item_size_prices
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "admin deletes default prices" on public.item_size_prices
  for delete to authenticated using (public.is_admin());

commit;

notify pgrst, 'reload schema';

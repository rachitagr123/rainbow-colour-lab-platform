-- Rainbow Colour Lab · Album Desk · 024
-- Log print slip, print-all-day, and WhatsApp opens from the app.
-- Run once in Supabase → SQL Editor, after 023.

begin;

drop function if exists public.log_client_event(text);
drop function if exists public.log_client_event(text, text, text, jsonb);

create function public.log_client_event(
  p_action text,
  p_target text default null,
  p_summary text default null,
  p_details jsonb default null
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return;
  end if;

  if p_action = 'logout' then
    perform write_activity('logout', null, 'Logged out');
  elsif p_action = 'order.print' then
    perform write_activity(
      'order.print',
      p_target,
      coalesce(nullif(trim(p_summary), ''), 'Printed order slip'),
      p_details
    );
  elsif p_action = 'order.print_day' then
    perform write_activity(
      'order.print_day',
      p_target,
      coalesce(nullif(trim(p_summary), ''), 'Printed all albums for the day'),
      p_details
    );
  elsif p_action = 'order.whatsapp' then
    perform write_activity(
      'order.whatsapp',
      p_target,
      coalesce(nullif(trim(p_summary), ''), 'Opened WhatsApp for order'),
      p_details
    );
  end if;
end $$;

revoke execute on function public.log_client_event(text, text, text, jsonb) from public, anon;
grant execute on function public.log_client_event(text, text, text, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';

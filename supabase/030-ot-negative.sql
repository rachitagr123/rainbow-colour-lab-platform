-- Allow negative OT (late arrival beyond time stayed after scheduled end).
-- Example: shift 11:00–20:00, in 11:40, out 20:30 → OT −10 minutes.

begin;

alter table public.attendance_extras
  drop constraint if exists attendance_extras_ot_hours_check;

-- Activity log: show OT when non-zero (including shortfall).
create or replace function public.log_attendance_extras_activity() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_parts text[] := '{}';
begin
  select name into v_name from employees where id = coalesce(new.employee_id, old.employee_id);
  if tg_op = 'DELETE' then
    perform write_activity(
      'attendance.extras',
      v_name,
      format('Cleared clock / advance · %s · %s', coalesce(v_name, 'employee'), old.day)
    );
    return old;
  end if;
  if new.clock_in is not null or new.clock_out is not null then
    v_parts := v_parts || format(
      'in %s out %s',
      coalesce(to_char(new.clock_in, 'HH24:MI'), '—'),
      coalesce(to_char(new.clock_out, 'HH24:MI'), '—')
    );
  end if;
  if coalesce(new.ot_hours, 0) <> 0 then
    v_parts := v_parts || format('OT %s h', trim_scale(new.ot_hours));
  end if;
  if coalesce(new.advance_rs, 0) > 0 then
    v_parts := v_parts || format('advance %s', money_text(new.advance_rs));
  end if;
  perform write_activity(
    'attendance.extras',
    v_name,
    format(
      'Clock / OT / advance · %s · %s%s',
      coalesce(v_name, 'employee'),
      new.day,
      case when array_length(v_parts, 1) is null then '' else ' · ' || array_to_string(v_parts, ', ') end
    ),
    to_jsonb(new)
  );
  return new;
end $$;

commit;

notify pgrst, 'reload schema';

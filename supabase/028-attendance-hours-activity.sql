-- Rainbow Colour Lab · Album Desk · 028
-- Employee working hours + daily clock in/out for OT; attendance activity log.
-- OT = minutes after the employee’s work_end (no half-hour rounding).
-- If clock in/out are blank, assume normal hours (OT = 0).
-- Run once in Supabase → SQL Editor, after 027.

begin;

alter table public.employees
  add column if not exists work_start time,
  add column if not exists work_end time;

alter table public.attendance_extras
  add column if not exists clock_in time,
  add column if not exists clock_out time;

-- Keep ot_hours as a cached value (set by the app from clock times). Allow finer minutes.
alter table public.attendance_extras
  alter column ot_hours type numeric(8, 4);

comment on column public.employees.work_start is 'Scheduled start of shift (admin / both-scope manager).';
comment on column public.employees.work_end is 'Scheduled end of shift; OT is time after this.';
comment on column public.attendance_extras.clock_in is 'Actual in time for the day; blank = normal hours.';
comment on column public.attendance_extras.clock_out is 'Actual out time; OT when later than work_end.';

-- ── Activity: employees ──
create or replace function public.log_employee_activity() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_changes text[] := '{}';
begin
  if tg_op = 'INSERT' then
    perform write_activity(
      'employee.create',
      new.name,
      format(
        'New employee · %s%s%s',
        new.name,
        coalesce(' · ' || new.phone, ''),
        case when new.work_start is not null and new.work_end is not null
          then format(' · %s–%s', to_char(new.work_start, 'HH24:MI'), to_char(new.work_end, 'HH24:MI'))
          else '' end
      ),
      to_jsonb(new)
    );
  elsif tg_op = 'DELETE' then
    perform write_activity('employee.delete', old.name, format('Deleted employee · %s', old.name), to_jsonb(old));
  else
    if new.name is distinct from old.name then v_changes := v_changes || format('name %s → %s', old.name, new.name); end if;
    if new.phone is distinct from old.phone then v_changes := v_changes || format('phone %s → %s', coalesce(old.phone, '—'), coalesce(new.phone, '—')); end if;
    if new.active is distinct from old.active then v_changes := v_changes || case when new.active then 'marked working' else 'marked left' end; end if;
    if new.work_start is distinct from old.work_start or new.work_end is distinct from old.work_end then
      v_changes := v_changes || format(
        'hours %s–%s → %s–%s',
        coalesce(to_char(old.work_start, 'HH24:MI'), '—'),
        coalesce(to_char(old.work_end, 'HH24:MI'), '—'),
        coalesce(to_char(new.work_start, 'HH24:MI'), '—'),
        coalesce(to_char(new.work_end, 'HH24:MI'), '—')
      );
    end if;
    if new.notes is distinct from old.notes then v_changes := v_changes || 'notes changed'; end if;
    if array_length(v_changes, 1) is null then return new; end if;
    perform write_activity('employee.update', new.name, format('%s · %s', new.name, array_to_string(v_changes, ', ')), to_jsonb(new));
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists employees_activity on public.employees;
create trigger employees_activity
  after insert or update or delete on public.employees
  for each row execute function public.log_employee_activity();

-- ── Activity: salaries (admin) ──
create or replace function public.log_employee_salary_activity() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
begin
  select name into v_name from employees where id = coalesce(new.employee_id, old.employee_id);
  if tg_op = 'DELETE' then
    perform write_activity('employee.salary', v_name, format('Cleared salary · %s', coalesce(v_name, 'employee')));
  else
    perform write_activity(
      'employee.salary',
      v_name,
      format('Salary · %s · %s', coalesce(v_name, 'employee'), money_text(new.monthly_salary)),
      jsonb_build_object('employee_id', new.employee_id, 'monthly_salary', new.monthly_salary)
    );
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists employee_salaries_activity on public.employee_salaries;
create trigger employee_salaries_activity
  after insert or update or delete on public.employee_salaries
  for each row execute function public.log_employee_salary_activity();

-- ── Activity: day status ──
create or replace function public.log_attendance_day_activity() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
begin
  select name into v_name from employees where id = coalesce(new.employee_id, old.employee_id);
  if tg_op = 'DELETE' then
    perform write_activity(
      'attendance.day',
      v_name,
      format('Attendance · %s · %s · present (cleared %s)', coalesce(v_name, 'employee'), old.day, old.status)
    );
  else
    perform write_activity(
      'attendance.day',
      v_name,
      format('Attendance · %s · %s · %s', coalesce(v_name, 'employee'), new.day, new.status),
      jsonb_build_object('employee_id', new.employee_id, 'day', new.day, 'status', new.status)
    );
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists attendance_days_activity on public.attendance_days;
create trigger attendance_days_activity
  after insert or update or delete on public.attendance_days
  for each row execute function public.log_attendance_day_activity();

-- ── Activity: clock / OT / advance ──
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
  if coalesce(new.ot_hours, 0) > 0 then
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

drop trigger if exists attendance_extras_activity on public.attendance_extras;
create trigger attendance_extras_activity
  after insert or update or delete on public.attendance_extras
  for each row execute function public.log_attendance_extras_activity();

commit;

notify pgrst, 'reload schema';

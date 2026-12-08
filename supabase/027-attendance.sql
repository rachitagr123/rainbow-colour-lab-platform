-- Rainbow Colour Lab · Album Desk · 027
-- Attendance module: employees, daily attendance (present / half / absent), OT hours, advances, salaries.
-- Access: admin, and managers with customer_scope = 'both'. Salaries are admin-only.
-- Sundays are holidays and are never stored. A weekday with no row counts as present.
-- Run once in Supabase → SQL Editor, after 026.

begin;

create or replace function public.can_attendance() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and approved
      and (role = 'admin' or (role = 'manager' and customer_scope = 'both'))
  )
$$;

revoke execute on function public.can_attendance() from public, anon;
grant execute on function public.can_attendance() to authenticated;

create table if not exists public.employees (
  id bigint generated always as identity primary key,
  name text not null check (length(trim(name)) > 0),
  phone text,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.employee_salaries (
  employee_id bigint primary key references public.employees(id) on delete cascade,
  monthly_salary numeric(12, 2) not null default 0 check (monthly_salary >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.attendance_days (
  employee_id bigint not null references public.employees(id) on delete cascade,
  day date not null check (extract(isodow from day) <> 7),
  status text not null check (status in ('half', 'absent')),
  updated_at timestamptz not null default now(),
  primary key (employee_id, day)
);

create table if not exists public.attendance_extras (
  employee_id bigint not null references public.employees(id) on delete cascade,
  day date not null,
  ot_hours numeric(5, 2) not null default 0 check (ot_hours >= 0),
  advance_rs numeric(12, 2) not null default 0 check (advance_rs >= 0),
  updated_at timestamptz not null default now(),
  primary key (employee_id, day)
);

create index if not exists attendance_days_day_idx on public.attendance_days (day);
create index if not exists attendance_extras_day_idx on public.attendance_extras (day);

alter table public.employees enable row level security;
alter table public.employee_salaries enable row level security;
alter table public.attendance_days enable row level security;
alter table public.attendance_extras enable row level security;

drop policy if exists "attendance employees" on public.employees;
create policy "attendance employees" on public.employees
  for all to authenticated using (public.can_attendance()) with check (public.can_attendance());

drop policy if exists "admin salaries" on public.employee_salaries;
create policy "admin salaries" on public.employee_salaries
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "attendance days" on public.attendance_days;
create policy "attendance days" on public.attendance_days
  for all to authenticated using (public.can_attendance()) with check (public.can_attendance());

drop policy if exists "attendance extras" on public.attendance_extras;
create policy "attendance extras" on public.attendance_extras
  for all to authenticated using (public.can_attendance()) with check (public.can_attendance());

grant select, insert, update, delete on public.employees, public.employee_salaries,
  public.attendance_days, public.attendance_extras to authenticated;

commit;

notify pgrst, 'reload schema';

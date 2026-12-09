-- Rainbow Colour Lab · Album Desk · 029
-- Monthly incentive (bonus) per employee — admin only, added to payable, not used for OT.
-- Run once in Supabase → SQL Editor, after 028.

begin;

alter table public.employee_salaries
  add column if not exists monthly_incentive numeric(12, 2) not null default 0
    check (monthly_incentive >= 0);

comment on column public.employee_salaries.monthly_incentive is
  'Fixed monthly bonus. Admin only. Added to payable; not used in OT / day-rate math.';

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
      format(
        'Pay · %s · salary %s · incentive %s',
        coalesce(v_name, 'employee'),
        money_text(new.monthly_salary),
        money_text(coalesce(new.monthly_incentive, 0))
      ),
      jsonb_build_object(
        'employee_id', new.employee_id,
        'monthly_salary', new.monthly_salary,
        'monthly_incentive', coalesce(new.monthly_incentive, 0)
      )
    );
  end if;
  return coalesce(new, old);
end $$;

commit;

notify pgrst, 'reload schema';

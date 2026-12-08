import { supabase } from '../supabase'

export type DayStatus = 'present' | 'half' | 'absent'

export interface Employee {
  id: number
  name: string
  phone: string | null
  notes: string | null
  active: boolean
}

export interface MonthData {
  /** `${employeeId}::${day}` → half / absent. Missing weekday = present. */
  status: Map<string, DayStatus>
  ot: Map<string, number>
  advance: Map<string, number>
}

/** Salary rules: a month is always 26 paid days and a day is 8 hours. */
export const PAID_DAYS = 26
export const DAY_HOURS = 8

export const dayKey = (employeeId: number, day: string) => `${employeeId}::${day}`

export function monthDays(ym: string) {
  const [y, m] = ym.split('-').map(Number)
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length: count }, (_, i) => {
    const day = `${ym}-${String(i + 1).padStart(2, '0')}`
    return { day, date: i + 1, sunday: new Date(`${day}T00:00:00Z`).getUTCDay() === 0 }
  })
}

export function isSunday(day: string) {
  return new Date(`${day}T00:00:00Z`).getUTCDay() === 0
}

export function shiftMonth(ym: string, delta: number) {
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7)
}

export async function listEmployees() {
  const { data, error } = await supabase.from('employees').select('id, name, phone, notes, active').order('name')
  if (error) throw error
  return (data ?? []) as Employee[]
}

export async function saveEmployee(e: { id?: number; name: string; phone: string; notes: string; active: boolean }) {
  const payload = { name: e.name.trim(), phone: e.phone.trim() || null, notes: e.notes.trim() || null, active: e.active }
  const { data, error } = e.id
    ? await supabase.from('employees').update(payload).eq('id', e.id).select('id').single()
    : await supabase.from('employees').insert(payload).select('id').single()
  if (error) throw error
  return (data as { id: number }).id
}

export async function deleteEmployee(id: number) {
  const { error } = await supabase.from('employees').delete().eq('id', id)
  if (error) throw error
}

/** Admin only — RLS returns nothing for managers. */
export async function listSalaries() {
  const { data, error } = await supabase.from('employee_salaries').select('employee_id, monthly_salary')
  if (error) throw error
  return new Map((data ?? []).map((r) => [r.employee_id as number, Number(r.monthly_salary)]))
}

export async function saveSalary(employeeId: number, salary: number) {
  const { error } = await supabase
    .from('employee_salaries')
    .upsert({ employee_id: employeeId, monthly_salary: salary, updated_at: new Date().toISOString() })
  if (error) throw error
}

export async function loadMonth(from: string, to: string): Promise<MonthData> {
  const [days, extras] = await Promise.all([
    supabase.from('attendance_days').select('employee_id, day, status').gte('day', from).lte('day', to),
    supabase.from('attendance_extras').select('employee_id, day, ot_hours, advance_rs').gte('day', from).lte('day', to),
  ])
  if (days.error) throw days.error
  if (extras.error) throw extras.error
  const status = new Map<string, DayStatus>()
  for (const r of days.data ?? []) status.set(dayKey(r.employee_id as number, r.day as string), r.status as DayStatus)
  const ot = new Map<string, number>()
  const advance = new Map<string, number>()
  for (const r of extras.data ?? []) {
    const key = dayKey(r.employee_id as number, r.day as string)
    if (Number(r.ot_hours)) ot.set(key, Number(r.ot_hours))
    if (Number(r.advance_rs)) advance.set(key, Number(r.advance_rs))
  }
  return { status, ot, advance }
}

export async function setDayStatus(employeeId: number, day: string, status: DayStatus) {
  if (isSunday(day)) return
  const { error } =
    status === 'present'
      ? await supabase.from('attendance_days').delete().eq('employee_id', employeeId).eq('day', day)
      : await supabase
          .from('attendance_days')
          .upsert({ employee_id: employeeId, day, status, updated_at: new Date().toISOString() })
  if (error) throw error
}

export async function setDayExtras(employeeId: number, day: string, otHours: number, advanceRs: number) {
  const { error } =
    otHours === 0 && advanceRs === 0
      ? await supabase.from('attendance_extras').delete().eq('employee_id', employeeId).eq('day', day)
      : await supabase.from('attendance_extras').upsert({
          employee_id: employeeId,
          day,
          ot_hours: otHours,
          advance_rs: advanceRs,
          updated_at: new Date().toISOString(),
        })
  if (error) throw error
}

export interface EmployeeMonth {
  absentDays: string[]
  halfDays: string[]
  absent: number
  half: number
  /** Full absent days + half days counted as 0.5. */
  daysOff: number
  workingDays: number
  totalDays: number
  otHours: number
  advance: number
}

export function summarize(employeeId: number, ym: string, data: MonthData): EmployeeMonth {
  const days = monthDays(ym)
  const absentDays: string[] = []
  const halfDays: string[] = []
  let otHours = 0
  let advance = 0
  for (const d of days) {
    const key = dayKey(employeeId, d.day)
    const s = d.sunday ? undefined : data.status.get(key)
    if (s === 'absent') absentDays.push(d.day)
    if (s === 'half') halfDays.push(d.day)
    otHours += data.ot.get(key) ?? 0
    advance += data.advance.get(key) ?? 0
  }
  const working = days.filter((d) => !d.sunday).length
  const daysOff = absentDays.length + halfDays.length * 0.5
  return {
    absentDays,
    halfDays,
    absent: absentDays.length,
    half: halfDays.length,
    daysOff,
    workingDays: working,
    totalDays: days.length,
    otHours,
    advance,
  }
}

export function salaryFor(salary: number, m: EmployeeMonth) {
  const dayRate = salary / PAID_DAYS
  const hourRate = dayRate / DAY_HOURS
  const otPay = m.otHours * hourRate
  const deduction = m.daysOff * dayRate
  return { dayRate, hourRate, otPay, deduction, payable: salary + otPay - deduction - m.advance }
}

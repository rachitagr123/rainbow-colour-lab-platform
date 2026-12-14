import { supabase } from '../supabase'

export type DayStatus = 'present' | 'half' | 'absent'

export interface Employee {
  id: number
  name: string
  phone: string | null
  notes: string | null
  active: boolean
  /** HH:MM scheduled start, or null if not set. */
  work_start: string | null
  /** HH:MM scheduled end — OT is time after this. */
  work_end: string | null
}

export interface DayClock {
  clockIn: string | null
  clockOut: string | null
}

export interface MonthData {
  /** `${employeeId}::${day}` → half / absent. Missing weekday = present. */
  status: Map<string, DayStatus>
  ot: Map<string, number>
  advance: Map<string, number>
  clock: Map<string, DayClock>
}

/** Salary rules: a month is always 26 paid days and a day is 8 hours. */
export const PAID_DAYS = 26
export const DAY_HOURS = 8

export const dayKey = (employeeId: number, day: string) => `${employeeId}::${day}`

/** Normalise Postgres `time` / `HH:MM:SS` to `HH:MM`. */
export function asTime(v: string | null | undefined): string | null {
  if (!v) return null
  const m = String(v).match(/^(\d{1,2}):(\d{2})/)
  if (!m) return null
  return `${m[1].padStart(2, '0')}:${m[2]}`
}

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/**
 * Net OT hours: minutes after scheduled end minus late arrival.
 * Can be negative when late exceeds time stayed after end (or they leave early).
 * Examples (shift 11:00–20:00):
 *   in 11:40, out 20:40 → 0
 *   in 11:40, out 20:30 → −10m
 *   in 11:00, out 20:40 → +40m
 * Blank in/out → 0. Needs work_end; work_start measures lateness.
 */
export function otHoursFrom(
  workEnd: string | null,
  clockIn: string | null,
  clockOut: string | null,
  workStart: string | null = null,
): number {
  const end = asTime(workEnd)
  const inn = asTime(clockIn)
  const out = asTime(clockOut)
  if (!end || !inn || !out) return 0
  const afterEnd = toMinutes(out) - toMinutes(end)
  const start = asTime(workStart)
  const late = start ? Math.max(0, toMinutes(inn) - toMinutes(start)) : 0
  return (afterEnd - late) / 60
}

/** e.g. 1.25 → "1h 15m", −1/6 → "−10m", 0.5 → "30m". */
export function formatOt(hours: number): string {
  if (!hours) return '0'
  const sign = hours < 0 ? '−' : ''
  const total = Math.round(Math.abs(hours) * 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h && m) return `${sign}${h}h ${m}m`
  if (h) return `${sign}${h}h`
  return `${sign}${m}m`
}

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
  const { data, error } = await supabase
    .from('employees')
    .select('id, name, phone, notes, active, work_start, work_end')
    .order('name')
  if (error) throw error
  return ((data ?? []) as Employee[]).map((e) => ({
    ...e,
    work_start: asTime(e.work_start),
    work_end: asTime(e.work_end),
  }))
}

export async function saveEmployee(e: {
  id?: number
  name: string
  phone: string
  notes: string
  active: boolean
  work_start: string
  work_end: string
}) {
  const payload = {
    name: e.name.trim(),
    phone: e.phone.trim() || null,
    notes: e.notes.trim() || null,
    active: e.active,
    work_start: asTime(e.work_start) || null,
    work_end: asTime(e.work_end) || null,
  }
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

export interface EmployeePay {
  salary: number
  /** Fixed monthly bonus — not used for OT / day-rate. */
  incentive: number
}

/** Admin only — RLS returns nothing for managers. */
export async function listSalaries() {
  const { data, error } = await supabase.from('employee_salaries').select('employee_id, monthly_salary, monthly_incentive')
  if (error) throw error
  return new Map(
    (data ?? []).map((r) => [
      r.employee_id as number,
      { salary: Number(r.monthly_salary), incentive: Number(r.monthly_incentive ?? 0) } satisfies EmployeePay,
    ]),
  )
}

export async function saveSalary(employeeId: number, salary: number, incentive: number) {
  const { error } = await supabase.from('employee_salaries').upsert({
    employee_id: employeeId,
    monthly_salary: salary,
    monthly_incentive: incentive,
    updated_at: new Date().toISOString(),
  })
  if (error) throw error
}

export async function loadMonth(from: string, to: string): Promise<MonthData> {
  const [days, extras] = await Promise.all([
    supabase.from('attendance_days').select('employee_id, day, status').gte('day', from).lte('day', to),
    supabase
      .from('attendance_extras')
      .select('employee_id, day, ot_hours, advance_rs, clock_in, clock_out')
      .gte('day', from)
      .lte('day', to),
  ])
  if (days.error) throw days.error
  if (extras.error) throw extras.error
  const status = new Map<string, DayStatus>()
  for (const r of days.data ?? []) status.set(dayKey(r.employee_id as number, r.day as string), r.status as DayStatus)
  const ot = new Map<string, number>()
  const advance = new Map<string, number>()
  const clock = new Map<string, DayClock>()
  for (const r of extras.data ?? []) {
    const key = dayKey(r.employee_id as number, r.day as string)
    const clockIn = asTime(r.clock_in as string | null)
    const clockOut = asTime(r.clock_out as string | null)
    if (clockIn || clockOut) clock.set(key, { clockIn, clockOut })
    if (Number(r.ot_hours)) ot.set(key, Number(r.ot_hours))
    if (Number(r.advance_rs)) advance.set(key, Number(r.advance_rs))
  }
  return { status, ot, advance, clock }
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

/** Round OT to the minute so DB and UI stay aligned. */
export function roundOtHours(hours: number): number {
  return Math.round(hours * 60) / 60
}

export async function setDayExtras(
  employeeId: number,
  day: string,
  opts: {
    workStart?: string | null
    workEnd: string | null
    clockIn: string | null
    clockOut: string | null
    advanceRs: number
  },
) {
  const clockIn = asTime(opts.clockIn)
  const clockOut = asTime(opts.clockOut)
  const otHours = roundOtHours(otHoursFrom(opts.workEnd, clockIn, clockOut, opts.workStart ?? null))
  const advanceRs = opts.advanceRs
  const empty = !clockIn && !clockOut && advanceRs === 0
  const { error } = empty
    ? await supabase.from('attendance_extras').delete().eq('employee_id', employeeId).eq('day', day)
    : await supabase.from('attendance_extras').upsert({
        employee_id: employeeId,
        day,
        clock_in: clockIn,
        clock_out: clockOut,
        ot_hours: otHours,
        advance_rs: advanceRs,
        updated_at: new Date().toISOString(),
      })
  if (error) throw error
}

/**
 * Write corrected OT hours back to the DB for any day whose saved OT
 * doesn’t match In/Out + working hours (e.g. old formula or failed negative save).
 * Returns how many rows were updated.
 */
export async function syncOtHours(employees: Employee[], data: MonthData): Promise<number> {
  const byId = new Map(employees.map((e) => [e.id, e]))
  const jobs: Promise<boolean>[] = []
  for (const [key, clock] of data.clock) {
    const sep = key.indexOf('::')
    const id = Number(key.slice(0, sep))
    const day = key.slice(sep + 2)
    const e = byId.get(id)
    if (!e?.work_end || !clock.clockIn || !clock.clockOut) continue
    const correct = roundOtHours(otHoursFrom(e.work_end, clock.clockIn, clock.clockOut, e.work_start))
    const stored = roundOtHours(data.ot.get(key) ?? 0)
    if (correct === stored) continue
    jobs.push(
      setDayExtras(id, day, {
        workStart: e.work_start,
        workEnd: e.work_end,
        clockIn: clock.clockIn,
        clockOut: clock.clockOut,
        advanceRs: data.advance.get(key) ?? 0,
      }).then(
        () => true,
        () => false,
      ),
    )
  }
  const results = await Promise.all(jobs)
  return results.filter(Boolean).length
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

/**
 * Prefer OT recalculated from clock in/out + the employee’s working hours.
 * Falls back to the stored ot_hours value when clocks are missing (legacy rows).
 * This keeps month/salary views in sync even if DB still has an old OT figure.
 */
export function otForDay(
  employeeId: number,
  day: string,
  data: MonthData,
  employee?: Pick<Employee, 'work_start' | 'work_end'> | null,
): number {
  const key = dayKey(employeeId, day)
  const clock = data.clock.get(key)
  if (clock?.clockIn && clock?.clockOut && employee) {
    return otHoursFrom(employee.work_end, clock.clockIn, clock.clockOut, employee.work_start)
  }
  return data.ot.get(key) ?? 0
}

/** Rebuild the OT map from clocks so reports don’t use stale saved OT. */
export function withOtFromClocks(data: MonthData, employees: Employee[]): MonthData {
  const byId = new Map(employees.map((e) => [e.id, e]))
  const ot = new Map(data.ot)
  for (const [key, clock] of data.clock) {
    const id = Number(key.slice(0, key.indexOf('::')))
    const e = byId.get(id)
    if (!e || !clock.clockIn || !clock.clockOut) continue
    const hours = roundOtHours(otHoursFrom(e.work_end, clock.clockIn, clock.clockOut, e.work_start))
    if (hours) ot.set(key, hours)
    else ot.delete(key)
  }
  return { ...data, ot }
}

export function summarize(
  employeeId: number,
  ym: string,
  data: MonthData,
  employee?: Pick<Employee, 'work_start' | 'work_end'> | null,
): EmployeeMonth {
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
    otHours += otForDay(employeeId, d.day, data, employee)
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
    otHours: roundOtHours(otHours),
    advance,
  }
}

/** Day/OT rates use salary only. Incentive is added flat to payable. */
export function salaryFor(salary: number, m: EmployeeMonth, incentive = 0) {
  const dayRate = salary / PAID_DAYS
  const hourRate = dayRate / DAY_HOURS
  const otPay = m.otHours * hourRate
  const deduction = m.daysOff * dayRate
  return {
    dayRate,
    hourRate,
    otPay,
    deduction,
    incentive,
    payable: salary + incentive + otPay - deduction - m.advance,
  }
}

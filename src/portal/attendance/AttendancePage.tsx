import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth'
import { money, prettyDate, shiftDate, todayIST } from '../format'
import { errorMessage } from '../supabase'
import {
  DAY_HOURS,
  PAID_DAYS,
  dayKey,
  deleteEmployee,
  isSunday,
  listEmployees,
  listSalaries,
  loadMonth,
  monthDays,
  salaryFor,
  saveEmployee,
  saveSalary,
  setDayExtras,
  setDayStatus,
  shiftMonth,
  summarize,
  type DayStatus,
  type Employee,
  type MonthData,
} from './attendanceApi'
import './attendance.css'

type Tab = 'day' | 'month' | 'employees' | 'report'
type Msg = { ok: boolean; text: string } | null

const STATUS_LABEL: Record<DayStatus, string> = { present: 'Present', half: 'Half day', absent: 'Absent' }
const STATUS_SHORT: Record<DayStatus, string> = { present: 'P', half: 'H', absent: 'A' }
const NEXT_STATUS: Record<DayStatus, DayStatus> = { present: 'absent', absent: 'half', half: 'present' }

const num = (v: string) => Number(v.replace(/[^\d.]/g, '')) || 0
const hrs = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))
const monthLabel = (ym: string) =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const shortDay = (d: string) => String(Number(d.slice(8)))

function StatusToggle({ value, onChange, disabled }: { value: DayStatus; onChange: (s: DayStatus) => void; disabled?: boolean }) {
  return (
    <div className="a-status" role="radiogroup" aria-label="Attendance">
      {(['present', 'half', 'absent'] as DayStatus[]).map((s) => (
        <button
          type="button"
          key={s}
          role="radio"
          aria-checked={value === s}
          disabled={disabled}
          className={value === s ? `is-${s}` : ''}
          onClick={() => onChange(s)}
        >
          {STATUS_LABEL[s]}
        </button>
      ))}
    </div>
  )
}

function DayTab({ employees, data, date, setDate, onChanged }: {
  employees: Employee[]
  data: MonthData
  date: string
  setDate: (d: string) => void
  onChanged: () => void
}) {
  const [msg, setMsg] = useState<Msg>(null)
  const [draft, setDraft] = useState<Record<number, { ot: string; adv: string }>>({})
  const sunday = isSunday(date)
  const active = employees.filter((e) => e.active)

  const run = async (call: Promise<void>) => {
    setMsg(null)
    try {
      await call
      onChanged()
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    }
  }

  const extrasOf = (id: number) => ({
    ot: draft[id]?.ot ?? String(data.ot.get(dayKey(id, date)) ?? ''),
    adv: draft[id]?.adv ?? String(data.advance.get(dayKey(id, date)) ?? ''),
  })

  const saveExtras = (id: number) => {
    const x = extrasOf(id)
    const ot = Math.round(num(x.ot) * 2) / 2
    const adv = num(x.adv)
    if (ot === (data.ot.get(dayKey(id, date)) ?? 0) && adv === (data.advance.get(dayKey(id, date)) ?? 0)) return
    run(setDayExtras(id, date, ot, adv)).then(() => setDraft((d) => {
      const next = { ...d }
      delete next[id]
      return next
    }))
  }

  const counts = active.reduce(
    (c, e) => {
      const s = data.status.get(dayKey(e.id, date)) ?? 'present'
      c[s] += 1
      return c
    },
    { present: 0, half: 0, absent: 0 } as Record<DayStatus, number>,
  )

  return (
    <div className="p-card">
      <div className="p-toolbar">
        <div className="p-filters">
          <div className="p-datepick">
            <button type="button" onClick={() => setDate(shiftDate(date, -1))} aria-label="Previous day">
              ‹
            </button>
            <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
            <button type="button" onClick={() => setDate(shiftDate(date, 1))} aria-label="Next day">
              ›
            </button>
          </div>
          {date !== todayIST() && (
            <button type="button" className="p-btn p-btn--sm" onClick={() => setDate(todayIST())}>
              Today
            </button>
          )}
          {!sunday && (
            <span className="p-muted">
              {counts.present} present · {counts.half} half day · {counts.absent} absent
            </span>
          )}
        </div>
      </div>
      {msg && <div className={`p-alert ${msg.ok ? 'p-alert--ok' : 'p-alert--error'}`}>{msg.text}</div>}
      {active.length === 0 && <div className="p-empty">No employees yet. Add them in the Employees tab.</div>}
      {sunday && active.length > 0 && <div className="a-holiday">{prettyDate(date)} is a Sunday — holiday for everyone.</div>}
      {!sunday && active.length > 0 && (
        <div className="p-table-wrap">
          <table className="p-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Attendance</th>
                <th>OT (hrs)</th>
                <th>Advance (₹)</th>
              </tr>
            </thead>
            <tbody>
              {active.map((e) => {
                const x = extrasOf(e.id)
                return (
                  <tr key={e.id}>
                    <td>
                      <b>{e.name}</b>
                    </td>
                    <td>
                      <StatusToggle
                        value={data.status.get(dayKey(e.id, date)) ?? 'present'}
                        onChange={(s) => run(setDayStatus(e.id, date, s))}
                      />
                    </td>
                    <td>
                      <input
                        className="p-input a-num"
                        inputMode="decimal"
                        placeholder="0"
                        value={x.ot}
                        onChange={(ev) => setDraft((d) => ({ ...d, [e.id]: { ...x, ot: ev.target.value.replace(/[^\d.]/g, '') } }))}
                        onBlur={() => saveExtras(e.id)}
                      />
                    </td>
                    <td>
                      <input
                        className="p-input a-num"
                        inputMode="decimal"
                        placeholder="0"
                        value={x.adv}
                        onChange={(ev) => setDraft((d) => ({ ...d, [e.id]: { ...x, adv: ev.target.value.replace(/[^\d.]/g, '') } }))}
                        onBlur={() => saveExtras(e.id)}
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="p-hints">Everyone is present unless marked. OT can be in half hours (e.g. 1.5). Changes save automatically.</p>
    </div>
  )
}

function MonthTab({ employees, data, ym, onChanged }: { employees: Employee[]; data: MonthData; ym: string; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const days = monthDays(ym)
  const active = employees.filter((e) => e.active)
  const today = todayIST()

  const cycle = async (id: number, day: string) => {
    if (day > today) return
    setError(null)
    try {
      await setDayStatus(id, day, NEXT_STATUS[data.status.get(dayKey(id, day)) ?? 'present'])
      onChanged()
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <div className="p-card">
      <div className="p-card__head">
        <h2>{monthLabel(ym)}</h2>
        <small>Click a day to switch Present → Absent → Half day · future days open once they arrive</small>
      </div>
      {error && <div className="p-alert p-alert--error">{error}</div>}
      {active.length === 0 ? (
        <div className="p-empty">No employees yet.</div>
      ) : (
        <div className="a-grid-wrap">
          <table className="a-grid">
            <thead>
              <tr>
                <th className="a-name">Employee</th>
                {days.map((d) => (
                  <th key={d.day} className={d.sunday ? 'is-sun' : d.day > today ? 'is-future' : ''}>
                    {d.date}
                  </th>
                ))}
                <th>Absent</th>
                <th>Half</th>
                <th>OT hrs</th>
              </tr>
            </thead>
            <tbody>
              {active.map((e) => {
                const s = summarize(e.id, ym, data)
                return (
                  <tr key={e.id}>
                    <td className="a-name">{e.name}</td>
                    {days.map((d) => {
                      if (d.sunday) return <td key={d.day} className="a-cell is-sun">–</td>
                      if (d.day > today) return <td key={d.day} className="a-cell is-future" title="Opens on this day" />
                      const st = data.status.get(dayKey(e.id, d.day)) ?? 'present'
                      return (
                        <td key={d.day} className={`a-cell is-${st}`} onClick={() => cycle(e.id, d.day)} title={`${prettyDate(d.day)} · ${STATUS_LABEL[st]}`}>
                          {STATUS_SHORT[st]}
                        </td>
                      )
                    })}
                    <td>{s.absent}</td>
                    <td>{s.half}</td>
                    <td>{hrs(s.otHours)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function EmployeesTab({ employees, salaries, isAdmin, onChanged }: {
  employees: Employee[]
  salaries: Map<number, number>
  isAdmin: boolean
  onChanged: () => void
}) {
  const blank = { name: '', phone: '', notes: '', active: true, salary: '' }
  const [editId, setEditId] = useState<number | 'new' | null>(null)
  const [form, setForm] = useState(blank)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<Msg>(null)

  const startEdit = (e: Employee | null) => {
    setMsg(null)
    setEditId(e ? e.id : 'new')
    setForm(
      e
        ? { name: e.name, phone: e.phone ?? '', notes: e.notes ?? '', active: e.active, salary: String(salaries.get(e.id) ?? '') }
        : blank,
    )
  }

  const save = async () => {
    if (!form.name.trim()) return setMsg({ ok: false, text: 'Enter the employee name' })
    setBusy(true)
    setMsg(null)
    try {
      const id = await saveEmployee({ ...form, id: editId === 'new' || editId === null ? undefined : editId })
      if (isAdmin) await saveSalary(id, num(form.salary))
      setEditId(null)
      setMsg({ ok: true, text: `${form.name.trim()} saved.` })
      onChanged()
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  const remove = async (e: Employee) => {
    if (!window.confirm(`Delete ${e.name}? Their attendance, OT and advance history is deleted too.`)) return
    try {
      await deleteEmployee(e.id)
      if (editId === e.id) setEditId(null)
      onChanged()
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) })
    }
  }

  return (
    <div className="p-cols p-cols--wide">
      <div className="p-card">
        <div className="p-card__head">
          <h2>Employees</h2>
          <button type="button" className="p-btn p-btn--sm p-btn--grad" onClick={() => startEdit(null)}>
            + Add employee
          </button>
        </div>
        {msg && !editId && <div className={`p-alert ${msg.ok ? 'p-alert--ok' : 'p-alert--error'}`}>{msg.text}</div>}
        {employees.length === 0 ? (
          <div className="p-empty">No employees yet.</div>
        ) : (
          <div className="p-table-wrap">
            <table className="p-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Phone</th>
                  {isAdmin && <th className="r">Salary / month</th>}
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {employees.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <b>{e.name}</b>
                      {e.notes && <div className="p-muted">{e.notes}</div>}
                    </td>
                    <td className="p-muted">{e.phone || '—'}</td>
                    {isAdmin && <td className="r p-money">{salaries.has(e.id) ? money(salaries.get(e.id)) : '—'}</td>}
                    <td>
                      <span className={`p-pill ${e.active ? 'p-pill--green' : 'p-pill--grey'}`}>{e.active ? 'Working' : 'Left'}</span>
                    </td>
                    <td className="r p-nowrap">
                      <button type="button" className="p-btn p-btn--sm" onClick={() => startEdit(e)}>
                        Edit
                      </button>{' '}
                      <button type="button" className="p-btn p-btn--sm p-btn--danger" onClick={() => remove(e)}>
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editId !== null && (
        <div className="p-card">
          <div className="p-card__head">
            <h2>{editId === 'new' ? 'New employee' : 'Edit employee'}</h2>
            <button type="button" className="p-btn p-btn--sm" onClick={() => setEditId(null)}>
              Close
            </button>
          </div>
          <div className="p-grid">
            <label className="p-field">
              <span>Name</span>
              <input className="p-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
            </label>
            <label className="p-field">
              <span>
                Phone <small>· optional</small>
              </span>
              <input className="p-input" inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </label>
            <label className="p-field">
              <span>
                Notes <small>· optional</small>
              </span>
              <input className="p-input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </label>
            {isAdmin && (
              <label className="p-field">
                <span>
                  Monthly salary (₹) <small>· admin only</small>
                </span>
                <input
                  className="p-input"
                  inputMode="decimal"
                  value={form.salary}
                  onChange={(e) => setForm({ ...form, salary: e.target.value.replace(/[^\d.]/g, '') })}
                />
              </label>
            )}
            <label className="p-opt">
              <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
              <div>
                <b>Currently working</b>
                <span>Untick when someone leaves — they disappear from daily entry but their history stays.</span>
              </div>
            </label>
            {msg && <div className={`p-alert ${msg.ok ? 'p-alert--ok' : 'p-alert--error'}`}>{msg.text}</div>}
            <button type="button" className="p-btn p-btn--grad p-btn--block" disabled={busy} onClick={save}>
              {busy ? 'Saving…' : 'Save employee'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function ReportTab({ employees, data, salaries, ym, isAdmin }: {
  employees: Employee[]
  data: MonthData
  salaries: Map<number, number>
  ym: string
  isAdmin: boolean
}) {
  const [withSalary, setWithSalary] = useState(isAdmin)
  const salaryView = isAdmin && withSalary
  const rows = employees
    .map((e) => ({ e, s: summarize(e.id, ym, data) }))
    .filter(({ e, s }) => e.active || s.daysOff > 0 || s.otHours > 0 || s.advance > 0)
  const totalDays = monthDays(ym).length

  const totals = rows.reduce(
    (t, { e, s }) => {
      const salary = salaries.get(e.id) ?? 0
      const pay = salaryFor(salary, s)
      return {
        salary: t.salary + salary,
        otHours: t.otHours + s.otHours,
        ot: t.ot + pay.otPay,
        advance: t.advance + s.advance,
        payable: t.payable + pay.payable,
      }
    },
    { salary: 0, otHours: 0, ot: 0, advance: 0, payable: 0 },
  )

  return (
    <>
      <div className="p-card no-print">
        <div className="p-toolbar">
          <div className="p-filters">
            {isAdmin && (
              <label className="p-check">
                <input type="checkbox" checked={withSalary} onChange={(e) => setWithSalary(e.target.checked)} />
                Include salary &amp; payable
              </label>
            )}
            <button type="button" className="p-btn p-btn--grad" onClick={() => window.print()} disabled={rows.length === 0}>
              🖨 Print {salaryView ? 'salary report' : 'attendance summary'}
            </button>
          </div>
        </div>
        {salaryView && (
          <p className="p-hints">
            Per day = salary ÷ {PAID_DAYS}. Per hour = per day ÷ {DAY_HOURS}. Payable = salary + OT − (absent days + ½ × half days) × per day −
            advance.
          </p>
        )}
      </div>

      <div className="p-card p-print-area p-monthly-print a-report">
        <h2>
          {salaryView ? 'Salary report' : 'Attendance summary'} · {monthLabel(ym)}
        </h2>
        {rows.length === 0 ? (
          <div className="p-empty">No employees.</div>
        ) : (
          <div className="p-table-wrap">
            <table className="p-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Absent on</th>
                  <th className="r">Absent</th>
                  <th className="r">Half days</th>
                  <th className="r">Total days</th>
                  <th className="r">OT hrs</th>
                  <th className="r">Advance</th>
                  {salaryView && (
                    <>
                      <th className="r">Salary</th>
                      <th className="r">OT ₹</th>
                      <th className="r">Payable</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ e, s }) => {
                  const salary = salaries.get(e.id) ?? 0
                  const pay = salaryFor(salary, s)
                  const dates = [
                    ...s.absentDays.map((d) => shortDay(d)),
                    ...s.halfDays.map((d) => `${shortDay(d)}½`),
                  ].sort((a, b) => parseInt(a) - parseInt(b))
                  return (
                    <tr key={e.id}>
                      <td>
                        <b>{e.name}</b>
                      </td>
                      <td className="a-dates">{dates.length ? dates.join(', ') : '—'}</td>
                      <td className="r">{s.absent}</td>
                      <td className="r">{s.half}</td>
                      <td className="r">{totalDays}</td>
                      <td className="r">{hrs(s.otHours)}</td>
                      <td className="r p-money">{money(s.advance)}</td>
                      {salaryView && (
                        <>
                          <td className="r p-money">{money(salary)}</td>
                          <td className="r p-money">{money(Math.round(pay.otPay))}</td>
                          <td className="r p-money">
                            <b>{money(Math.round(pay.payable))}</b>
                          </td>
                        </>
                      )}
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={5}>{rows.length} employees</td>
                  <td className="r">{hrs(totals.otHours)}</td>
                  <td className="r">{money(totals.advance)}</td>
                  {salaryView && (
                    <>
                      <td className="r">{money(totals.salary)}</td>
                      <td className="r">{money(Math.round(totals.ot))}</td>
                      <td className="r">{money(Math.round(totals.payable))}</td>
                    </>
                  )}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <p className="p-hints">Total days includes Sundays. Sundays are holidays and are never marked absent. ½ = half day.</p>
      </div>
    </>
  )
}

export default function AttendancePage() {
  const { isAdmin } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) || 'day'
  const date = params.get('date') || todayIST()
  const ym = params.get('month') || date.slice(0, 7)
  const viewMonth = tab === 'day' ? date.slice(0, 7) : ym

  const [employees, setEmployees] = useState<Employee[]>([])
  const [salaries, setSalaries] = useState<Map<number, number>>(new Map())
  const [data, setData] = useState<MonthData>({ status: new Map(), ot: new Map(), advance: new Map() })
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const reload = () => setVersion((v) => v + 1)

  const bounds = useMemo(() => {
    const days = monthDays(viewMonth)
    return { from: days[0].day, to: days[days.length - 1].day }
  }, [viewMonth])

  useEffect(() => {
    let alive = true
    Promise.all([listEmployees(), isAdmin ? listSalaries() : Promise.resolve(new Map<number, number>()), loadMonth(bounds.from, bounds.to)])
      .then(([emps, sal, month]) => {
        if (!alive) return
        setEmployees(emps)
        setSalaries(sal)
        setData(month)
        setError(null)
      })
      .catch((e) => alive && setError(errorMessage(e)))
    return () => {
      alive = false
    }
  }, [bounds, isAdmin, version])

  const set = (next: Record<string, string>) => {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(next)) p.set(k, v)
    setParams(p, { replace: true })
  }

  const TABS: [Tab, string][] = [
    ['day', 'Daily entry'],
    ['month', 'Month view'],
    ['employees', 'Employees'],
    ['report', isAdmin ? 'Reports & salary' : 'Monthly summary'],
  ]

  return (
    <>
      <div className="p-head no-print">
        <div>
          <h1>Attendance</h1>
          <p>
            Shop employees only. Everyone is present unless marked absent or half day. Sundays are holidays.
            {isAdmin ? ' Salaries are visible to admin only.' : ''}
          </p>
        </div>
        {tab !== 'day' && tab !== 'employees' && (
          <div className="p-head__actions">
            <div className="p-datepick">
              <button type="button" onClick={() => set({ month: shiftMonth(ym, -1) })} aria-label="Previous month">
                ‹
              </button>
              <input type="month" value={ym} onChange={(e) => e.target.value && set({ month: e.target.value })} />
              <button type="button" onClick={() => set({ month: shiftMonth(ym, 1) })} aria-label="Next month">
                ›
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="a-tabs no-print">
        {TABS.map(([t, label]) => (
          <button key={t} type="button" className={`p-btn p-btn--sm${tab === t ? ' p-btn--grad' : ''}`} onClick={() => set({ tab: t })}>
            {label}
          </button>
        ))}
      </div>

      {error && <div className="p-alert p-alert--error">{error}</div>}

      {tab === 'day' && (
        <DayTab key={date} employees={employees} data={data} date={date} setDate={(d) => set({ date: d })} onChanged={reload} />
      )}
      {tab === 'month' && <MonthTab employees={employees} data={data} ym={ym} onChanged={reload} />}
      {tab === 'employees' && <EmployeesTab employees={employees} salaries={salaries} isAdmin={isAdmin} onChanged={reload} />}
      {tab === 'report' && <ReportTab employees={employees} data={data} salaries={salaries} ym={ym} isAdmin={isAdmin} />}
    </>
  )
}

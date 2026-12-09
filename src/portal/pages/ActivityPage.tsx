import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { shiftDate, todayIST } from '../format'
import { errorMessage, supabase } from '../supabase'

interface Activity {
  id: number
  at: string
  actor_name: string | null
  actor_role: string | null
  action: string
  target: string | null
  summary: string
}

const GROUPS = {
  all: { label: 'Everything', match: () => true },
  login: { label: 'Logins & logouts', match: (a: string) => a === 'login' || a === 'logout' },
  order: { label: 'Orders', match: (a: string) => a.startsWith('order.') && !a.startsWith('order.print') && a !== 'order.whatsapp' },
  print: {
    label: 'Prints & WhatsApp',
    match: (a: string) => a === 'order.print' || a === 'order.print_day' || a === 'order.whatsapp',
  },
  rate: { label: 'Rate changes', match: (a: string) => a.startsWith('rate.') },
  customer: { label: 'Customers', match: (a: string) => a.startsWith('customer.') },
  attendance: {
    label: 'Attendance',
    match: (a: string) => a.startsWith('attendance.') || a.startsWith('employee.'),
  },
  catalogue: { label: 'Items & sizes', match: (a: string) => a.startsWith('item.') || a.startsWith('size.') },
  user: { label: 'User accounts', match: (a: string) => a.startsWith('user.') },
} as const
type Group = keyof typeof GROUPS

const ACTION_LABEL: Record<string, string> = {
  login: 'Login',
  logout: 'Logout',
  'order.create': 'Order submitted',
  'order.update': 'Order changed',
  'order.advance': 'Advance',
  'order.total': 'Order total',
  'order.delete': 'Order deleted',
  'order.print': 'Printed slip',
  'order.print_day': 'Printed all day',
  'order.whatsapp': 'WhatsApp',
  'rate.customer': 'Customer rate',
  'rate.default': 'Default rate',
  'customer.create': 'New customer',
  'customer.update': 'Customer changed',
  'customer.delete': 'Customer deleted',
  'employee.create': 'New employee',
  'employee.update': 'Employee changed',
  'employee.delete': 'Employee deleted',
  'employee.salary': 'Employee salary',
  'attendance.day': 'Attendance mark',
  'attendance.extras': 'Clock / OT / advance',
  'item.create': 'New item',
  'item.update': 'Item changed',
  'item.delete': 'Item deleted',
  'size.create': 'New size',
  'size.update': 'Size changed',
  'size.delete': 'Size deleted',
  'user.create': 'New account',
  'user.update': 'Account changed',
  'user.delete': 'Account deleted',
  'user.password': 'Password changed',
}

const ACTION_PILL = (action: string) => {
  if (action === 'login' || action === 'logout') return 'p-pill--grey'
  if (action.endsWith('.delete')) return 'p-pill--red'
  if (action.startsWith('rate.')) return 'p-pill--amber'
  if (action === 'order.create') return 'p-pill--green'
  if (action === 'order.print' || action === 'order.print_day' || action === 'order.whatsapp') return 'p-pill--grey'
  if (action.startsWith('attendance.') || action.startsWith('employee.')) return 'p-pill--amber'
  return 'p-pill--violet'
}

const timeIST = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' })

export default function ActivityPage() {
  const [params, setParams] = useSearchParams()
  const date = params.get('date') || todayIST()
  const [result, setResult] = useState<{ date: string; rows?: Activity[]; error?: string } | null>(null)
  const [group, setGroup] = useState<Group>('all')
  const [user, setUser] = useState('')
  const [q, setQ] = useState('')

  useEffect(() => {
    let alive = true
    supabase
      .from('activity_log')
      .select('id, at, actor_name, actor_role, action, target, summary')
      .gte('at', `${date}T00:00:00+05:30`)
      .lt('at', `${shiftDate(date, 1)}T00:00:00+05:30`)
      .order('at', { ascending: false })
      .limit(2000)
      .then(({ data, error }) => {
        if (!alive) return
        setResult(error ? { date, error: errorMessage(error) } : { date, rows: (data ?? []) as Activity[] })
      })
    return () => {
      alive = false
    }
  }, [date])

  const current = result?.date === date ? result : null
  const rows = current?.rows ?? null
  const users = useMemo(() => [...new Set((rows ?? []).map((r) => r.actor_name ?? 'system'))].sort(), [rows])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (rows ?? []).filter(
      (r) =>
        GROUPS[group].match(r.action) &&
        (!user || (r.actor_name ?? 'system') === user) &&
        (!s || r.summary.toLowerCase().includes(s) || (r.actor_name ?? '').toLowerCase().includes(s)),
    )
  }, [rows, group, user, q])

  const setDate = (d: string) => setParams(d === todayIST() ? {} : { date: d })

  return (
    <>
      <div className="p-head">
        <div>
          <h1>Activity log</h1>
          <p>
            Every login, order, print, WhatsApp open and change in Album Desk, with who did it. Only admin can see this page. Prints are
            listed on the day they were printed (not the album date) — use “Prints &amp; WhatsApp” to filter.
          </p>
        </div>
      </div>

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
            <select className="p-input p-select p-filter" value={group} onChange={(e) => setGroup(e.target.value as Group)} aria-label="Type">
              {(Object.keys(GROUPS) as Group[]).map((g) => (
                <option key={g} value={g}>
                  {GROUPS[g].label}
                </option>
              ))}
            </select>
            <select className="p-input p-select p-filter" value={user} onChange={(e) => setUser(e.target.value)} aria-label="User">
              <option value="">All users</option>
              {users.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <input className="p-input p-search" placeholder="Search customer, order no., item…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>

        {current?.error && <div className="p-alert p-alert--error">{current.error}</div>}
        {!rows && !current?.error && <div className="p-empty">Loading…</div>}
        {rows && shown.length === 0 && <div className="p-empty">No activity for this day{rows.length ? ' with these filters' : ''}.</div>}

        {shown.length > 0 && (
          <div className="p-table-wrap">
            <table className="p-table p-activity">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>User</th>
                  <th>What</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    <td className="p-nowrap p-muted">{timeIST(r.at)}</td>
                    <td className="p-nowrap">
                      <b>{r.actor_name ?? 'system'}</b>
                      {r.actor_role && (
                        <span className={`p-role${r.actor_role === 'admin' ? ' p-role--admin' : ''}${r.actor_role === 'manager' ? ' p-role--manager' : ''}`}>
                          {r.actor_role}
                        </span>
                      )}
                    </td>
                    <td className="p-nowrap">
                      <span className={`p-pill ${ACTION_PILL(r.action)}`}>{ACTION_LABEL[r.action] ?? r.action}</span>
                    </td>
                    <td>{r.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows && rows.length > 0 && (
          <div className="p-muted p-activity__count">
            Showing {shown.length} of {rows.length} entries
          </div>
        )}
      </div>
    </>
  )
}

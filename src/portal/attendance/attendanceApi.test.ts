import { describe, expect, it, vi } from 'vitest'

vi.mock('../supabase', () => ({ supabase: {} }))

const { dayKey, monthDays, salaryFor, summarize } = await import('./attendanceApi')
type MonthData = import('./attendanceApi').MonthData

const empty = (): MonthData => ({ status: new Map(), ot: new Map(), advance: new Map() })

describe('attendance month', () => {
  it('counts every calendar day and flags Sundays (Dec 2026 has 4 Sundays)', () => {
    const days = monthDays('2026-12')
    expect(days).toHaveLength(31)
    expect(days.filter((d) => d.sunday).map((d) => d.date)).toEqual([6, 13, 20, 27])
  })

  it('ignores any status saved on a Sunday', () => {
    const data = empty()
    data.status.set(dayKey(1, '2026-12-06'), 'absent')
    data.status.set(dayKey(1, '2026-12-07'), 'absent')
    data.status.set(dayKey(1, '2026-12-08'), 'half')
    const s = summarize(1, '2026-12', data)
    expect(s.absent).toBe(1)
    expect(s.half).toBe(1)
    expect(s.daysOff).toBe(1.5)
    expect(s.totalDays).toBe(31)
  })
})

describe('salary', () => {
  it('pays salary + OT − days off − advance, with 26 days and 8-hour days', () => {
    const data = empty()
    data.status.set(dayKey(1, '2026-12-01'), 'absent')
    data.status.set(dayKey(1, '2026-12-02'), 'half')
    data.ot.set(dayKey(1, '2026-12-03'), 2.5)
    data.ot.set(dayKey(1, '2026-12-04'), 1.5)
    data.advance.set(dayKey(1, '2026-12-05'), 1000)
    const pay = salaryFor(13000, summarize(1, '2026-12', data))
    // per day 500, per hour 62.5 → OT 4h = 250, days off 1.5 = 750
    expect(pay.dayRate).toBe(500)
    expect(pay.hourRate).toBe(62.5)
    expect(pay.otPay).toBe(250)
    expect(pay.deduction).toBe(750)
    expect(pay.payable).toBe(13000 + 250 - 750 - 1000)
  })
})

import { describe, expect, it, vi } from 'vitest'

vi.mock('../supabase', () => ({ supabase: {} }))

const { dayKey, formatOt, monthDays, otHoursFrom, roundOtHours, salaryFor, summarize, withOtFromClocks } =
  await import('./attendanceApi')
type MonthData = import('./attendanceApi').MonthData
type Employee = import('./attendanceApi').Employee

const empty = (): MonthData => ({ status: new Map(), ot: new Map(), advance: new Map(), clock: new Map() })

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

describe('OT from clock times', () => {
  it('is zero when in/out are blank (normal hours)', () => {
    expect(otHoursFrom('19:00', null, null)).toBe(0)
    expect(otHoursFrom('19:00', '10:00', null)).toBe(0)
  })

  it('counts only minutes after work end, down to 1 minute', () => {
    expect(otHoursFrom('19:00', '10:00', '19:00', '10:00')).toBe(0)
    expect(otHoursFrom('19:00', '10:00', '19:01', '10:00')).toBeCloseTo(1 / 60, 6)
    expect(otHoursFrom('19:00', '10:00', '20:15', '10:00')).toBeCloseTo(1.25, 6)
    expect(otHoursFrom('19:00', '10:00', '21:00', '10:00')).toBe(2)
  })

  it('subtracts late arrival from time stayed after end (can go negative)', () => {
    // Amit: 11:00–20:00, in 11:40, out 20:40 → late 40m cancels after-end 40m
    expect(otHoursFrom('20:00', '11:40', '20:40', '11:00')).toBe(0)
    // Late 40m, out 20:30 → −10m
    expect(otHoursFrom('20:00', '11:40', '20:30', '11:00')).toBeCloseTo(-10 / 60, 6)
    // Late 40m, stayed 60m past end → OT 20m
    expect(otHoursFrom('20:00', '11:40', '21:00', '11:00')).toBeCloseTo(20 / 60, 6)
    // On time in, 40m past end → full OT
    expect(otHoursFrom('20:00', '11:00', '20:40', '11:00')).toBeCloseTo(40 / 60, 6)
    // Early in does not create OT by itself
    expect(otHoursFrom('20:00', '10:30', '20:00', '11:00')).toBe(0)
  })

  it('formats OT for display', () => {
    expect(formatOt(0)).toBe('0')
    expect(formatOt(2)).toBe('2h')
    expect(formatOt(0.5)).toBe('30m')
    expect(formatOt(1.25)).toBe('1h 15m')
    expect(formatOt(-10 / 60)).toBe('−10m')
    expect(formatOt(-1.25)).toBe('−1h 15m')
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
    const pay = salaryFor(13000, summarize(1, '2026-12', data), 2000)
    // per day 500, per hour 62.5 → OT 4h = 250, days off 1.5 = 750; incentive 2000 flat
    expect(pay.dayRate).toBe(500)
    expect(pay.hourRate).toBe(62.5)
    expect(pay.otPay).toBe(250)
    expect(pay.deduction).toBe(750)
    expect(pay.incentive).toBe(2000)
    expect(pay.payable).toBe(13000 + 2000 + 250 - 750 - 1000)
  })

  it('subtracts pay when OT hours are negative', () => {
    const data = empty()
    data.ot.set(dayKey(1, '2026-12-07'), -10 / 60)
    const pay = salaryFor(13000, summarize(1, '2026-12', data), 0)
    // hour rate 62.5 → −10m = −62.5/6
    expect(pay.otPay).toBeCloseTo((-10 / 60) * 62.5, 6)
    expect(pay.payable).toBeCloseTo(13000 + pay.otPay, 6)
    expect(pay.payable).toBeLessThan(13000)
  })
})

describe('OT from clocks overrides stale stored OT', () => {
  it('recomputes −35m when stored value was wrongly +20m', () => {
    const emp: Employee = {
      id: 1,
      name: 'Amit',
      phone: null,
      notes: null,
      active: true,
      work_start: '11:00',
      work_end: '20:00',
    }
    const data = empty()
    // Stale DB value from before late-arrival fix
    data.ot.set(dayKey(1, '2026-12-14'), 20 / 60)
    data.clock.set(dayKey(1, '2026-12-14'), { clockIn: '11:40', clockOut: '20:05' })
    const fixed = withOtFromClocks(data, [emp])
    expect(fixed.ot.get(dayKey(1, '2026-12-14'))).toBe(roundOtHours(-35 / 60))
    expect(summarize(1, '2026-12', fixed, emp).otHours).toBe(roundOtHours(-35 / 60))
  })

  it('month summary OT is the sum of every day', () => {
    const emp: Employee = {
      id: 1,
      name: 'Amit',
      phone: null,
      notes: null,
      active: true,
      work_start: '11:00',
      work_end: '20:00',
    }
    const data = empty()
    data.clock.set(dayKey(1, '2026-12-01'), { clockIn: '11:00', clockOut: '21:00' }) // +1h
    data.clock.set(dayKey(1, '2026-12-02'), { clockIn: '11:40', clockOut: '20:05' }) // −35m
    const fixed = withOtFromClocks(data, [emp])
    expect(roundOtHours(summarize(1, '2026-12', fixed, emp).otHours)).toBe(roundOtHours(1 - 35 / 60))
  })
})

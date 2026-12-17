import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Slip } from './Slip'
import type { FullOrder } from './types'

const order = (patch: Partial<FullOrder>): FullOrder => ({
  order_no: '70',
  order_date: '2026-12-01',
  customer_id: 1,
  customer_name: 'Test Studio',
  customer_type: 'counter',
  phone: '9999999999',
  album_name: null,
  notes: null,
  status: 'new',
  created_by: null,
  created_at: '2026-12-01T10:00:00Z',
  lines: [
    {
      id: 1,
      order_no: '70',
      item_id: 2,
      item_size_id: 2,
      item_name: 'Normal High Gloss',
      finish: 'Gloss',
      category: 'sheet',
      size: '12x36',
      qty: 10,
      sort: 1,
      counts_in_total: true,
      rate: 30,
      amount: 300,
    },
  ],
  total: 300,
  advance: 100,
  ...patch,
})

const text = () => document.body.textContent ?? ''

describe('printed slip', () => {
  it('shows the lab numbers and email on one line, and no album line', () => {
    render(<Slip order={order({})} showPrices={false} />)
    expect(text()).toContain('Mob: +91-79876-27054,+91-93005-99405,+91-94253-24286 · Email:')
    expect(text()).not.toMatch(/Album:/)
  })

  it('shows advance and balance for counter customers', () => {
    render(<Slip order={order({ customer_type: 'counter' })} showPrices />)
    expect(text()).toContain('ADVANCE')
    expect(text()).toContain('BALANCE')
  })

  it('shows a repairing order with its own repaired-sheets count', () => {
    const base = order({}).lines[0]
    render(
      <Slip
        order={order({
          customer_type: 'collection',
          lines: [
            { ...base, id: 1, category: 'repair', qty: 4, counts_in_total: true },
            { ...base, id: 2, item_name: 'Cover Normal', finish: null, category: 'repair', qty: 1, counts_in_total: false },
            { ...base, id: 3, item_name: 'Repairing charge', finish: null, size: '', category: 'repair', qty: 1, counts_in_total: false },
          ],
        })}
        showPrices={false}
      />,
    )
    expect(text()).toContain('REPAIRING')
    expect(text()).toContain('Repaired sheets4')
    expect(text()).not.toContain('Total sheets')
  })

  it('has no advance or balance for collection customers', () => {
    render(<Slip order={order({ customer_type: 'collection', advance: 0 })} showPrices />)
    expect(text()).toContain('TOTAL')
    expect(text()).not.toContain('ADVANCE')
    expect(text()).not.toContain('BALANCE')
  })
})

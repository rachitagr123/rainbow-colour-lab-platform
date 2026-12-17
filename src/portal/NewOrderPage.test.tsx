import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Customer, Item, ItemSize } from './types'

const auth = vi.hoisted(() => ({
  isOffice: false,
  isAdmin: false,
  profile: { id: '1', username: 'staff', role: 'staff' as const, approved: true, full_name: null, customer_scope: 'both' as const },
}))

vi.mock('./auth', () => ({ useAuth: () => auth }))
vi.mock('./supabase', () => ({ supabase: {}, errorMessage: (e: unknown) => String(e) }))

const item = (i: Pick<Item, 'id' | 'name' | 'category' | 'sort'> & Partial<Item>): Item => ({
  active: true,
  finishes: null,
  quota_exempt_for: null,
  allows_fixed_billing: false,
  loose_allowed: false,
  ...i,
})
const items: Item[] = [
  item({ id: 2, name: 'Normal High', category: 'sheet', sort: 1, finishes: ['Gloss', 'Matt'], loose_allowed: true }),
  item({ id: 11, name: 'NTR Slim', category: 'sheet', sort: 2, finishes: ['Gloss', 'Matt'], loose_allowed: true }),
  item({ id: 12, name: 'NTR Heavy', category: 'sheet', sort: 3, finishes: ['Gloss', 'Matt'], loose_allowed: true }),
  item({ id: 16, name: 'Normal Velvet', category: 'sheet', sort: 3 }),
  item({ id: 22, name: 'Crystal', category: 'sheet', sort: 10, quota_exempt_for: ['collection', 'counter'] }),
  item({ id: 23, name: 'Emboss Sheet', category: 'sheet', sort: 11, quota_exempt_for: ['counter'] }),
  item({ id: 3, name: 'Cover Normal', category: 'cover', sort: 20 }),
  item({ id: 8, name: '5 in 1 combo', category: 'box', sort: 40 }),
  item({ id: 40, name: 'QR Code', category: 'product', sort: 50 }),
  item({ id: 60, name: 'Repairing charge', category: 'repair', sort: 60 }),
]
const size = (id: number, item_id: number, s: string, loose_only = false): ItemSize => ({ id, item_id, size: s, sort: id, active: true, loose_only })
const sizes: ItemSize[] = [
  size(1, 2, '12x36'),
  size(7, 2, '8x24'),
  size(9, 2, '12x18', true),
  size(10, 11, '12x36'),
  size(12, 11, '12x18', true),
  size(15, 12, '12x36'),
  size(17, 12, '12x18', true),
  size(13, 16, '12x36'),
  size(2, 22, '12x18'),
  size(3, 23, '12x18'),
  size(4, 3, '12x36'),
  size(5, 8, '12x36'),
  size(6, 40, ''),
  size(14, 60, ''),
]
const customers: Customer[] = []

vi.mock('./api', () => ({
  listItems: () => Promise.resolve(items),
  listItemSizes: () => Promise.resolve(sizes),
  listCustomers: () => Promise.resolve(customers),
  itemLabel: (i: Item) => i.name,
}))

const { default: NewOrderPage } = await import('./pages/NewOrderPage')

const exemptHints = () =>
  Array.from(document.querySelectorAll('.p-hints'), (h) => h.textContent ?? '').filter((t) => t.includes('billed separately'))

const section = (heading: string) => screen.getAllByRole('heading', { level: 2 }).find((h) => h.textContent === heading)!.closest('section')!
const optionTexts = (select: HTMLElement) => Array.from((select as HTMLSelectElement).options, (o) => o.textContent)

const renderForm = async () => {
  render(
    <MemoryRouter>
      <NewOrderPage />
    </MemoryRouter>,
  )
  await waitFor(() => expect(exemptHints().length).toBeGreaterThan(0))
}

describe('new order form', () => {
  beforeEach(() => {
    auth.isOffice = false
  })

  it('shows the sections in order', async () => {
    await renderForm()
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings).toEqual(['1Customer', '2Sheets', '3Loose sheets', '4Cover', '5Box & combos', '6Other products', '7Repairing', '8Notes', 'Order summary'])
  })

  it('never shows a rupee amount to staff', async () => {
    await renderForm()
    expect(document.body.textContent).not.toMatch(/₹\s?\d/)
    expect(screen.getByText(/get Bunch added automatically/)).toBeInTheDocument()
  })

  it('shows the Bunch price to managers and admins', async () => {
    auth.isOffice = true
    await renderForm()
    expect(screen.getByText(/get Bunch ₹50 added automatically/)).toBeInTheDocument()
  })

  it('tells a collection customer only Crystal is outside the sheet total', async () => {
    await renderForm()
    expect(exemptHints()).toEqual(['Crystal is billed separately and not counted in the total.'])
  })

  it('never offers the loose-only 12x18 in the Sheets section', async () => {
    await renderForm()
    const sheets = section('2Sheets')
    const [type, , sizeSelect] = within(sheets).getAllByRole('combobox')
    expect(optionTexts(type)).toContain('Normal Velvet')
    expect(optionTexts(sizeSelect)).toEqual(['12x36', '8x24'])
    expect(within(sheets).queryByRole('combobox', { name: 'Coating' })).toBeNull()
  })

  it('offers Normal High / NTR Slim / NTR Heavy, 12x36 / 12x18 and a coating choice in Loose sheets', async () => {
    await renderForm()
    const loose = section('3Loose sheets')
    fireEvent.click(within(loose).getByRole('button', { name: /Add loose sheet type/ }))
    const [type, finish, coating, sizeSelect] = within(loose).getAllByRole('combobox')
    expect(optionTexts(type)).toEqual(['Select…', 'Normal High', 'NTR Slim', 'NTR Heavy'])
    expect(optionTexts(finish)).toEqual(['Gloss', 'Matt'])
    expect(optionTexts(coating)).toEqual(['No coating', 'Coating'])
    expect(optionTexts(sizeSelect)).toEqual(['12x36', '12x18'])
  })

  it('shows the coating price only to managers and admins', async () => {
    await renderForm()
    expect(section('3Loose sheets').textContent).not.toMatch(/coating \+₹/)
    cleanup()
    auth.isOffice = true
    await renderForm()
    expect(section('3Loose sheets').textContent).toMatch(/coating \+₹5 on Gloss/)
  })

  it('cannot submit with neither sheets nor other products', async () => {
    await renderForm()
    expect(screen.getByRole('button', { name: /Add sheets or a product/ })).toBeDisabled()
  })

  it('has no album name field and no advance field until a counter customer is picked', async () => {
    await renderForm()
    expect(screen.queryByText(/Album \/ design name/)).toBeNull()
    expect(screen.queryByText(/Advance paid/)).toBeNull()
  })

  it('locks the album sections once a repairing row is added', async () => {
    await renderForm()
    expect(screen.queryByText(/sections 2 to 6 are locked/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Add repair sheet/ }))
    expect(screen.getByText(/sections 2 to 6 are locked/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Add repair cover/ })).toBeInTheDocument()
  })

  it('says other products can be ordered alone', async () => {
    await renderForm()
    expect(screen.getByText(/Can be ordered alone/)).toBeInTheDocument()
  })
})

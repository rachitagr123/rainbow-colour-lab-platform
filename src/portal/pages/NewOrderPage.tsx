import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { itemLabel, listCustomers, listItems, listItemSizes } from '../api'
import { useAuth } from '../auth'
import { todayIST } from '../format'
import { errorMessage, supabase } from '../supabase'
import { CustomerTypeTag, CustomerTypeToggle } from '../CustomerTypeToggle'
import { orderFormReady, quotaError, quotaFor, type Quota } from '../sheetQuota'
import {
  COATING_PLUS,
  LOOSE_SIZES,
  type Category,
  type Customer,
  type CustomerScope,
  type CustomerType,
  type Item,
  type ItemSize,
  staffSeesCustomerType,
} from '../types'

function customersForScope(list: Customer[], scope: CustomerScope | undefined, isAdmin: boolean) {
  return list.filter((c) => staffSeesCustomerType(c.customer_type, scope, isAdmin))
}

function typeOptionsForScope(scope: CustomerScope | undefined, isAdmin: boolean): CustomerType[] {
  if (isAdmin || !scope || scope === 'both') return ['counter', 'collection']
  return [scope]
}

interface Row {
  key: number
  itemId: number | ''
  sizeId: number | ''
  qty: string
  /** Gloss / Matt for items that have a finish choice; '' means the item's first finish (Gloss). */
  finish: string
  /** Loose sheets only. */
  coating: boolean
}

let rowKey = 0

/** A new row for the item, keeping the previous row's size text when that item has it. */
function newRow(sizes: ItemSize[], itemId: number | '', preferSize?: string): Row {
  const options = sizes.filter((s) => s.item_id === itemId)
  const size = options.find((s) => s.size === preferSize) ?? options[0]
  return { key: ++rowKey, itemId, sizeId: size?.id ?? '', qty: '', finish: '', coating: false }
}

function CustomerPicker({
  customers,
  selected,
  onSelect,
  onCreated,
  typeOptions,
}: {
  customers: Customer[]
  selected: Customer | null
  onSelect: (c: Customer | null) => void
  onCreated: (c: Customer) => void
  typeOptions: CustomerType[]
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')
  const [newType, setNewType] = useState<CustomerType | ''>('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [keyboard, setKeyboard] = useState(false)
  const blurTimer = useRef<number | undefined>(undefined)

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? customers.filter((c) => c.name.toLowerCase().includes(q) || (c.phone ?? '').replace(/\D/g, '').includes(q))
      : customers
    return list.slice(0, 8)
  }, [customers, query])

  const pick = (c: Customer) => {
    onSelect(c)
    setQuery('')
    setOpen(false)
  }

  const startAdd = () => {
    setAdding(true)
    setOpen(false)
    setNewName(query.trim())
    setNewPhone('')
    setNewType(typeOptions.length === 1 ? typeOptions[0] : '')
    setError(null)
  }

  const saveNew = async () => {
    if (!newName.trim()) return setError('Enter the customer name')
    if (!newType) return setError('Choose Collection or Counter')
    setSaving(true)
    setError(null)
    const { data, error: err } = await supabase
      .from('customers')
      .insert({ name: newName.trim(), phone: newPhone.trim() || null, customer_type: newType })
      .select()
      .single()
    setSaving(false)
    if (err) return setError(errorMessage(err))
    onCreated(data as Customer)
    setAdding(false)
    setQuery('')
  }

  if (selected) {
    return (
      <div className="p-field">
        <span>Customer name</span>
        <div className="p-picked">
          <div>
            <b>
              {selected.name} <CustomerTypeTag type={selected.customer_type} />
            </b>
            <small>{selected.phone || 'No phone saved'}</small>
          </div>
          <button type="button" className="p-btn p-btn--sm" onClick={() => onSelect(null)}>
            Change
          </button>
        </div>
      </div>
    )
  }

  if (adding) {
    return (
      <div className="p-field">
        <span>New customer</span>
        <div className="p-newcust">
          <input className="p-input" placeholder="Customer / studio name" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
          <input className="p-input" placeholder="WhatsApp number" inputMode="tel" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
          <CustomerTypeToggle value={newType} onChange={setNewType} options={typeOptions} />
          {error && <div className="p-alert p-alert--error">{error}</div>}
          <div className="p-row-actions">
            <button type="button" className="p-btn p-btn--grad p-btn--sm" onClick={saveNew} disabled={saving}>
              {saving ? 'Saving…' : 'Save customer'}
            </button>
            <button type="button" className="p-btn p-btn--sm" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    )
  }

  const typeKey = (next: string) => {
    setQuery(next)
    setOpen(true)
    setActive(0)
  }

  return (
    <div className="p-field">
      <span className="p-field__row">
        <span>
          Customer name <small>· type a few letters</small>
        </span>
        <button
          type="button"
          className={`p-btn p-btn--sm p-kbd-toggle${keyboard ? ' is-active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setKeyboard((k) => !k)
            setOpen(true)
          }}
        >
          ⌨ {keyboard ? 'Hide keyboard' : 'Keyboard'}
        </button>
      </span>
      <input
        className="p-input"
        value={query}
        placeholder="Search customer…"
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
          setActive(0)
        }}
        onFocus={() => {
          window.clearTimeout(blurTimer.current)
          setOpen(true)
        }}
        onBlur={() => {
          blurTimer.current = window.setTimeout(() => setOpen(false), 150)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActive((a) => Math.min(a + 1, matches.length))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((a) => Math.max(a - 1, 0))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            if (matches[active]) pick(matches[active])
            else startAdd()
          }
        }}
      />
      {keyboard && <OnScreenKeyboard value={query} onChange={typeKey} onClose={() => setKeyboard(false)} />}
      {open && (
        <div className="p-ac">
          {matches.map((c, i) => (
            <button
              type="button"
              key={c.id}
              className={`p-ac__item${i === active ? ' is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(c)}
            >
              <b>
                {c.name} <CustomerTypeTag type={c.customer_type} />
              </b>
            </button>
          ))}
          {matches.length === 0 && <div className="p-ac__empty">No saved customer matches “{query}”.</div>}
          <button
            type="button"
            className={`p-ac__new${active === matches.length ? ' is-active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={startAdd}
          >
            + Add {query.trim() ? `“${query.trim()}”` : 'a new customer'} (name + phone)
          </button>
        </div>
      )}
    </div>
  )
}

const KEY_ROWS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM']

/** Tap-to-type letters for computers with a poor physical keyboard. Keeps focus in the search box. */
function OnScreenKeyboard({ value, onChange, onClose }: { value: string; onChange: (v: string) => void; onClose: () => void }) {
  const keep = (e: { preventDefault: () => void }) => e.preventDefault()
  return (
    <div className="p-kbd" role="group" aria-label="On-screen keyboard">
      {KEY_ROWS.map((row, i) => (
        <div className="p-kbd__row" key={row}>
          {[...row].map((k) => (
            <button type="button" key={k} className="p-kbd__key" onMouseDown={keep} onClick={() => onChange(value + k)}>
              {k}
            </button>
          ))}
          {i === KEY_ROWS.length - 1 && (
            <button
              type="button"
              className="p-kbd__key p-kbd__key--wide"
              onMouseDown={keep}
              onClick={() => onChange(value.slice(0, -1))}
              aria-label="Backspace"
            >
              ⌫
            </button>
          )}
        </div>
      ))}
      <div className="p-kbd__row">
        <button type="button" className="p-kbd__key p-kbd__key--wide" onMouseDown={keep} onClick={() => onChange('')}>
          Clear
        </button>
        <button type="button" className="p-kbd__key p-kbd__key--space" onMouseDown={keep} onClick={() => onChange(value + ' ')}>
          Space
        </button>
        <button type="button" className="p-kbd__key p-kbd__key--wide p-kbd__key--done" onMouseDown={keep} onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}

function LineRows({
  rows,
  items,
  sizes,
  onChange,
  addLabel,
  hintLabel,
  single = false,
  defaultQty,
  footer,
  withCoating = false,
}: {
  rows: Row[]
  items: Item[]
  sizes: ItemSize[]
  onChange: (rows: Row[]) => void
  addLabel: string
  hintLabel: string
  /** One row only, with quantity fixed at 1 (cover, box). */
  single?: boolean
  /** Quantity pre-filled on new rows. */
  defaultQty?: string
  footer?: ReactNode
  /** Show the Coating yes / no choice (loose sheets). */
  withCoating?: boolean
}) {
  const update = (key: number, patch: Partial<Row>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const sizeText = (id: number | '') => sizes.find((s) => s.id === id)?.size
  const addRow = () => {
    const row = newRow(sizes, items[0]?.id ?? '', sizeText(rows.at(-1)?.sizeId ?? ''))
    onChange([...rows, { ...row, qty: single ? '1' : (defaultQty ?? '') }])
  }

  const changeItem = (r: Row, itemId: number | '') => {
    const next = newRow(sizes, itemId, sizeText(r.sizeId))
    update(r.key, { itemId, sizeId: next.sizeId, finish: '' })
  }
  const finishesOf = (itemId: number | '') => items.find((i) => i.id === itemId)?.finishes ?? []

  return (
    <>
      {rows.length > 0 && (
        <div className="p-lines">
          <div className="p-line p-line--head">
            <span>Type</span>
            <span>Size</span>
            <span>Qty</span>
            <span />
          </div>
          {rows.map((r) => {
            const finishes = finishesOf(r.itemId)
            return (
            <div className="p-line" key={r.key}>
              <div className={`p-typecell${finishes.length ? ' has-finish' : ''}${withCoating ? ' has-coating' : ''}`}>
                <select className="p-input p-select" value={r.itemId} onChange={(e) => changeItem(r, Number(e.target.value) || '')}>
                  <option value="">Select…</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name}
                    </option>
                  ))}
                </select>
                {finishes.length > 0 && (
                  <select
                    className="p-input p-select"
                    value={r.finish || finishes[0]}
                    onChange={(e) => update(r.key, { finish: e.target.value })}
                    aria-label="Finish"
                  >
                    {finishes.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                )}
                {withCoating && (
                  <select
                    className="p-input p-select"
                    value={r.coating ? 'yes' : 'no'}
                    onChange={(e) => update(r.key, { coating: e.target.value === 'yes' })}
                    aria-label="Coating"
                  >
                    <option value="no">No coating</option>
                    <option value="yes">Coating</option>
                  </select>
                )}
              </div>
              <select
                className="p-input p-select"
                value={r.sizeId}
                disabled={!r.itemId || sizes.filter((s) => s.item_id === r.itemId).length <= 1}
                onChange={(e) => update(r.key, { sizeId: Number(e.target.value) || '' })}
              >
                {!r.sizeId && <option value="">Size…</option>}
                {sizes
                  .filter((s) => s.item_id === r.itemId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.size || '—'}
                    </option>
                  ))}
              </select>
              {single ? (
                <input className="p-input is-readonly" value="1" readOnly title="Always 1 per album" />
              ) : (
                <input
                  className="p-input"
                  inputMode="numeric"
                  value={r.qty}
                  onChange={(e) => update(r.key, { qty: e.target.value.replace(/\D/g, '') })}
                  placeholder="0"
                />
              )}
              <button type="button" className="p-del" aria-label="Remove row" onClick={() => onChange(rows.filter((x) => x.key !== r.key))}>
                ×
              </button>
            </div>
            )
          })}
        </div>
      )}
      {!(single && rows.length > 0) && (
        <div className="p-add-row">
          <button type="button" className="p-add" onClick={addRow}>
            + {addLabel}
          </button>
          {footer}
        </div>
      )}
      {items.length > 0 && (
        <p className="p-hints">
          <b>
            {hintLabel}
            {single ? ' (1 per album)' : ''}:
          </b>{' '}
          {items.map((i) => itemLabel(i)).join(' · ')}
        </p>
      )}
    </>
  )
}

function SheetSection({
  num,
  title,
  subtitle,
  total,
  onTotal,
  quota,
  rows,
  items,
  sizes,
  onChange,
  addLabel,
  exemptNames,
  withCoating = false,
}: {
  num: number
  title: string
  subtitle: string
  total: string
  onTotal: (v: string) => void
  quota: Quota
  rows: Row[]
  items: Item[]
  sizes: ItemSize[]
  onChange: (rows: Row[]) => void
  addLabel: string
  exemptNames: string[]
  withCoating?: boolean
}) {
  const done = quota.target > 0 && quota.left === 0
  return (
    <section className="p-card">
      <div className="p-card__head">
        <h2>
          <span className="p-num">{num}</span>
          {title}
        </h2>
        <small>{subtitle}</small>
      </div>
      <div className="p-grid p-g2 p-sheet-quota">
        <label className="p-field">
          <span>Total number of sheets</span>
          <input className="p-input" inputMode="numeric" value={total} onChange={(e) => onTotal(e.target.value.replace(/\D/g, ''))} placeholder="e.g. 50" />
        </label>
        <label className="p-field">
          <span>Sheets left to assign</span>
          <input
            className={`p-input is-readonly${quota.target > 0 && quota.left !== 0 ? ' p-quota-left' : ''}${done ? ' p-quota-done' : ''}`}
            value={total === '' ? '—' : String(quota.left)}
            readOnly
            title="Goes down as you fill quantities below"
          />
        </label>
      </div>
      <LineRows
        rows={rows}
        items={items}
        sizes={sizes}
        onChange={onChange}
        addLabel={addLabel}
        hintLabel="Sheet types available"
        withCoating={withCoating}
        footer={
          <span className={`p-total-pill${done ? ' is-done' : ''}`}>
            {quota.target > 0
              ? done
                ? `All ${quota.target} sheets assigned`
                : `Assigned ${quota.count} of ${quota.target} · ${quota.left} left`
              : `Assigned: ${quota.count} sheets`}
          </span>
        }
      />
      {exemptNames.length > 0 && (
        <p className="p-hints">
          <b>{exemptNames.join(' & ')}</b> {exemptNames.length > 1 ? 'are' : 'is'} billed separately and not counted in the total.
        </p>
      )}
    </section>
  )
}

export default function NewOrderPage() {
  const navigate = useNavigate()
  const { isOffice, isAdmin, profile } = useAuth()
  const [items, setItems] = useState<Item[]>([])
  const [sizes, setSizes] = useState<ItemSize[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const scope = profile?.customer_scope
  const visibleCustomers = useMemo(() => customersForScope(customers, scope, isAdmin), [customers, scope, isAdmin])
  const typeOptions = useMemo(() => typeOptionsForScope(scope, isAdmin), [scope, isAdmin])

  const [customer, setCustomer] = useState<Customer | null>(null)
  const [phone, setPhone] = useState('')
  const [date, setDate] = useState(todayIST())
  const [advance, setAdvance] = useState('')
  const [notes, setNotes] = useState('')
  /** rows.repair holds repaired sheets; the one repaired cover lives in repairCover. */
  const [rows, setRows] = useState<Record<Category, Row[]>>({ sheet: [], loose: [], cover: [], box: [], product: [], repair: [], bunch: [] })
  const [repairCover, setRepairCover] = useState<Row[]>([])
  /** Target sheet counts; counted sheet quantities must add up to these before submit. */
  const [sheetTotal, setSheetTotal] = useState('')
  const [looseTotal, setLooseTotal] = useState('')
  const [autoPrint, setAutoPrint] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([listItems(), listItemSizes(), listCustomers()])
      .then(([its, szs, cs]) => {
        const sellable = its.filter((i) => szs.some((s) => s.item_id === i.id))
        setItems(sellable)
        setSizes(szs)
        setCustomers(cs)
        const firstSheet = sellable.find((i) => i.category === 'sheet')
        const sheetSzs = szs.filter((s) => !s.loose_only)
        setRows((r) => ({ ...r, sheet: r.sheet.length ? r.sheet : [newRow(sheetSzs, firstSheet?.id ?? '')] }))
      })
      .catch((e) => setLoadError(errorMessage(e)))
  }, [])

  /** Cover and box/combo — picking one clears the other. Other products are independent. */
  const PACK: Category[] = ['cover', 'box']

  const byCat = (cat: Category) => items.filter((i) => i.category === cat)
  const sheetSizes = sizes.filter((s) => !s.loose_only)
  const looseItems = byCat('sheet').filter((i) => i.loose_allowed)
  const looseSizes = sizes.filter((s) => LOOSE_SIZES.includes(s.size) && looseItems.some((i) => i.id === s.item_id))
  const setCat = (cat: Category) => (next: Row[]) =>
    setRows((r) => {
      const updated: Record<Category, Row[]> = { ...r, [cat]: next }
      if (PACK.includes(cat) && next.length > 0) {
        for (const other of PACK) {
          if (other !== cat) updated[other] = []
        }
      }
      return updated
    })

  const selectCustomer = (c: Customer | null) => {
    setCustomer(c)
    setPhone(c?.phone ?? '')
    setAdvance('')
  }

  const isFilled = (r: Row) => Boolean(r.sizeId) && Number(r.qty) > 0
  const filled = [
    ...(Object.entries(rows) as [Category, Row[]][]).flatMap(([cat, list]) =>
      list.filter(isFilled).map((r) => ({ ...r, loose: cat === 'loose', repair: cat === 'repair' })),
    ),
    ...repairCover.filter(isFilled).map((r) => ({ ...r, loose: false, repair: true })),
  ]
  /** A repairing order cannot have anything else, so each side locks the other. */
  const repairUsed = rows.repair.length > 0 || repairCover.length > 0
  const otherUsed =
    sheetTotal !== '' ||
    looseTotal !== '' ||
    (['sheet', 'loose', 'cover', 'box', 'product'] as Category[]).some((cat) => rows[cat].some(isFilled))
  const hasRepair = rows.repair.some(isFilled) || repairCover.some(isFilled)
  const repairSheets = rows.repair.filter(isFilled).reduce((s, r) => s + Number(r.qty), 0)
  const finishOf = (r: Row) => {
    const finishes = items.find((i) => i.id === r.itemId)?.finishes ?? []
    return finishes.length ? r.finish || finishes[0] : null
  }
  const rowName = (r: Row & { loose: boolean; repair: boolean }) => {
    const name = items.find((i) => i.id === r.itemId)?.name ?? ''
    const finish = finishOf(r)
    return `${finish ? `${name} ${finish}` : name}${r.loose && r.coating ? ' + Coating' : ''}${r.loose ? ' (loose)' : ''}${r.repair ? ' (repair)' : ''}`
  }
  const sizeName = (id: number | '') => sizes.find((s) => s.id === id)?.size ?? ''

  const customerType = customer?.customer_type ?? 'collection'
  const exemptItems = byCat('sheet').filter((i) => i.quota_exempt_for?.includes(customerType))
  const isExempt = (r: Row) => exemptItems.some((i) => i.id === r.itemId)
  const sheetQ = quotaFor(sheetTotal, rows.sheet, isExempt)
  const looseQ = quotaFor(looseTotal, rows.loose, isExempt)
  const anyTotal = sheetQ.target > 0 || looseQ.target > 0
  const usingSheets = anyTotal || sheetQ.count > 0 || looseQ.count > 0
  const hasProducts = rows.product.some(isFilled)
  const ready = orderFormReady(sheetQ, looseQ, hasProducts || hasRepair)
  const isCounter = customer?.customer_type === 'counter'

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!customer) return setError('Select or add a customer first.')
    if (filled.length === 0) return setError('Add at least one item with a quantity.')
    if (usingSheets) {
      if (!anyTotal) return setError('Enter the total number of sheets (or loose sheets) first.')
      const quotaMsg = quotaError('sheets', sheetQ) ?? quotaError('loose sheets', looseQ)
      if (quotaMsg) return setError(quotaMsg)
    } else if (!hasProducts && !hasRepair) {
      return setError('Add sheets, an other product such as Minibook, or a repairing job.')
    }

    const advanceAmount = isCounter ? Number(advance) || 0 : 0

    setSubmitting(true)
    const { data, error: err } = await supabase.rpc('create_order', {
      p_customer_id: customer.id,
      p_album_name: '',
      p_notes: notes,
      p_phone: phone,
      p_order_date: date,
      p_lines: filled.map((r) => ({
        item_size_id: r.sizeId,
        qty: Number(r.qty),
        finish: finishOf(r),
        loose: r.loose,
        coating: r.loose && r.coating,
        repair: r.repair,
      })),
      ...(advanceAmount > 0 ? { p_advance: advanceAmount } : {}),
    })
    setSubmitting(false)
    if (err) return setError(errorMessage(err))
    const { order_no } = data as { order_no: string }
    navigate(`/admin/orders/${encodeURIComponent(order_no)}?new=1${autoPrint ? '&print=1' : ''}`)
  }

  if (loadError) return <div className="p-alert p-alert--error">Could not load data: {loadError}</div>

  return (
    <form onSubmit={submit}>
      <div className="p-head">
        <div>
          <h1>New album order</h1>
          <p>
            Pick the customer, then sheets and a cover or box/combo — or order other products alone (Minibook, Keyring, QR,
            calendars). Albums with sheets but no cover or box/combo get Bunch
            {isOffice ? ' ₹50' : ''} added automatically (not loose sheets).
          </p>
        </div>
      </div>

      <div className="p-order-layout">
        <div className="p-stack">
          <section className="p-card">
            <div className="p-card__head">
              <h2>
                <span className="p-num">1</span>Customer
              </h2>
              <small>Pick a saved customer or add a new one</small>
            </div>
            <div className="p-grid p-g2">
              <CustomerPicker
                customers={visibleCustomers}
                selected={customer}
                onSelect={selectCustomer}
                onCreated={(c) => {
                  setCustomers((cs) => [...cs, c].sort((a, b) => a.name.localeCompare(b.name)))
                  selectCustomer(c)
                }}
                typeOptions={typeOptions}
              />
              <div className="p-grid p-g2 p-align-start">
                <label className="p-field">
                  <span>
                    WhatsApp number <small>· auto-filled</small>
                  </span>
                  <input className="p-input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" />
                </label>
                <label className="p-field">
                  <span>Date</span>
                  <input className="p-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
                </label>
                <label className="p-field">
                  <span>
                    Order no. <small>· auto</small>
                  </span>
                  <input className="p-input is-readonly" value="Given on submit" readOnly />
                </label>
                {isCounter && (
                  <label className="p-field">
                    <span>
                      Advance paid <small>· counter only</small>
                    </span>
                    <input
                      className="p-input"
                      inputMode="decimal"
                      value={advance}
                      onChange={(e) => setAdvance(e.target.value.replace(/[^\d.]/g, ''))}
                      placeholder="₹ amount received now"
                    />
                  </label>
                )}
              </div>
            </div>
          </section>

          {repairUsed && (
            <div className="p-alert p-lock-note">
              Repairing order — sections 2 to 6 are locked. Remove the repairing rows to make a normal album order.
            </div>
          )}
          <div className={`p-stack${repairUsed ? ' p-locked' : ''}`} inert={repairUsed}>
          <SheetSection
            num={2}
            title="Sheets"
            subtitle="Enter the album total first, then split it across sheet types"
            total={sheetTotal}
            onTotal={setSheetTotal}
            quota={sheetQ}
            rows={rows.sheet}
            items={byCat('sheet')}
            sizes={sheetSizes}
            onChange={setCat('sheet')}
            addLabel="Add another sheet type"
            exemptNames={exemptItems.map((i) => i.name)}
          />

          <SheetSection
            num={3}
            title="Loose sheets"
            subtitle={`Normal High, NTR Slim or NTR Heavy · 12x36 or 12x18 · no Bunch charge${isOffice ? ` · coating +₹${COATING_PLUS} on Gloss` : ''}`}
            total={looseTotal}
            onTotal={setLooseTotal}
            quota={looseQ}
            rows={rows.loose}
            items={looseItems}
            sizes={looseSizes}
            onChange={setCat('loose')}
            addLabel="Add loose sheet type"
            exemptNames={exemptItems.filter((i) => i.loose_allowed).map((i) => i.name)}
            withCoating
          />

          <section className="p-card">
            <div className="p-card__head">
              <h2>
                <span className="p-num">4</span>Cover
              </h2>
              <small>Choosing a cover clears box/combo</small>
            </div>
            <LineRows rows={rows.cover} items={byCat('cover')} sizes={sizes} onChange={setCat('cover')} addLabel="Add cover" hintLabel="Covers available" single />
          </section>

          <section className="p-card">
            <div className="p-card__head">
              <h2>
                <span className="p-num">5</span>Box &amp; combos
              </h2>
              <small>Choosing a box or combo clears cover · qty always 1</small>
            </div>
            <LineRows rows={rows.box} items={byCat('box')} sizes={sizes} onChange={setCat('box')} addLabel="Add box or combo" hintLabel="Boxes & combos available" single />
          </section>

          <section className="p-card">
            <div className="p-card__head">
              <h2>
                <span className="p-num">6</span>Other products
              </h2>
              <small>Can be ordered alone — no album sheets needed</small>
            </div>
            <LineRows
              rows={rows.product}
              items={byCat('product')}
              sizes={sizes}
              onChange={setCat('product')}
              addLabel="Add product"
              hintLabel="Other products available"
              defaultQty="1"
            />
          </section>
          </div>

          <section className={`p-card${otherUsed && !repairUsed ? ' p-locked' : ''}`} inert={otherUsed && !repairUsed}>
            <div className="p-card__head">
              <h2>
                <span className="p-num">7</span>Repairing
              </h2>
              <small>Repair work on an album · sheets and up to 1 cover · made as its own order</small>
            </div>
            {!byCat('repair').length ? (
              <p className="p-hints">Repairing will be available after the database update (022) is run.</p>
            ) : otherUsed && !repairUsed ? (
              <p className="p-hints">Clear sections 2 to 6 to make a repairing order — it cannot be mixed with other items.</p>
            ) : (
              <>
                <p className="p-sub-label">Sheets to repair</p>
                <LineRows
                  rows={rows.repair}
                  items={byCat('sheet')}
                  sizes={sheetSizes}
                  onChange={setCat('repair')}
                  addLabel="Add repair sheet"
                  hintLabel="Sheet types"
                />
                <p className="p-sub-label">Cover to repair</p>
                <LineRows
                  rows={repairCover}
                  items={byCat('cover')}
                  sizes={sizes}
                  onChange={setRepairCover}
                  addLabel="Add repair cover"
                  hintLabel="Covers"
                  single
                />
                <p className="p-hints">
                  The repairing charge{isOffice ? ' (₹300 default, set per customer)' : ''} is added once when sheets are repaired. A
                  cover-only repair is billed the cover only. No Bunch.
                </p>
              </>
            )}
          </section>

          <section className="p-card">
            <div className="p-card__head">
              <h2>
                <span className="p-num">8</span>Notes
              </h2>
              <small>Printed on the slip</small>
            </div>
            <textarea className="p-input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Cover name in gold foil. Delivery before Saturday." />
          </section>
        </div>

        <aside className="p-aside">
          <div className="p-card">
            <div className="p-card__head">
              <h2>Order summary</h2>
              <span className="p-pill p-pill--violet">Draft</span>
            </div>
            <div className="p-sum-big">
              <span>Total sheets</span>
              <b>{anyTotal ? sheetQ.target + looseQ.target : '—'}</b>
            </div>
            <div className="p-sum-row">
              <span>Sheets assigned</span>
              <b>
                {sheetQ.count}
                {sheetQ.target > 0 ? ` · ${sheetQ.left} left` : ''}
              </b>
            </div>
            {(looseQ.target > 0 || looseQ.count > 0) && (
              <div className="p-sum-row">
                <span>Loose sheets assigned</span>
                <b>
                  {looseQ.count}
                  {looseQ.target > 0 ? ` · ${looseQ.left} left` : ''}
                </b>
              </div>
            )}
            {repairUsed && (
              <div className="p-sum-row">
                <span>Repaired sheets</span>
                <b>{repairSheets}</b>
              </div>
            )}
            <div className="p-sum-row">
              <span>Customer</span>
              <b>{customer?.name ?? '—'}</b>
            </div>
            {isCounter && (
              <div className="p-sum-row">
                <span>Advance</span>
                <b>{Number(advance) > 0 ? `₹${advance}` : '—'}</b>
              </div>
            )}
            {filled.length === 0 ? (
              <div className="p-sum-row">
                <span>Items</span>
                <b>—</b>
              </div>
            ) : (
              filled.map((r) => (
                <div className="p-sum-row" key={r.key}>
                  <span>{rowName(r)}</span>
                  <b>{`${sizeName(r.sizeId)} · ${r.qty}`}</b>
                </div>
              ))
            )}

            <label className="p-opt">
              <input type="checkbox" checked={autoPrint} onChange={(e) => setAutoPrint(e.target.checked)} />
              <div>
                <b>Print slip after saving</b>
                <span>A4, without rates or amounts</span>
              </div>
            </label>
            <div className="p-opt p-opt--static">
              <span className="p-wa-dot">✓</span>
              <div>
                <b>WhatsApp button on next screen</b>
                <span>Opens WhatsApp with the slip text ready to send</span>
              </div>
            </div>

            {error && <div className="p-alert p-alert--error">{error}</div>}

            <button className="p-btn p-btn--grad p-btn--lg p-btn--block" disabled={submitting || !ready}>
              {submitting
                ? 'Saving…'
                : ready
                  ? 'Submit order'
                  : usingSheets
                    ? 'Assign all sheets to submit'
                    : 'Add sheets or a product'}
            </button>
            <div className="p-lock">🔒 Rates &amp; totals are never shown to staff</div>
          </div>
        </aside>
      </div>
    </form>
  )
}

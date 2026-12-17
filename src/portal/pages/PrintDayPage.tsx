import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { logPrintOnce } from '../activity'
import { loadOrdersBetween } from '../api'
import { useAuth } from '../auth'
import { prettyDate } from '../format'
import { Slip } from '../Slip'
import { errorMessage } from '../supabase'
import { staffSeesCustomerType, type FullOrder } from '../types'

function slipCount(orders: FullOrder[]) {
  return orders.reduce((n, o) => n + (o.two_bill_prints ? 2 : 1), 0)
}

export default function PrintDayPage() {
  const { date = '' } = useParams()
  const { isAdmin, profile } = useAuth()
  const [orders, setOrders] = useState<FullOrder[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [withPrices, setWithPrices] = useState(true)
  const ordersRef = useRef(orders)
  const withPricesRef = useRef(withPrices)
  ordersRef.current = orders
  withPricesRef.current = withPrices

  const logDayPrint = (list: FullOrder[]) => {
    if (!list.length) return
    const slips = slipCount(list)
    const nos = list.map((o) => o.order_no)
    logPrintOnce('order.print_day', `date:${date}`, {
      target: `date:${date}`,
      summary: `Printed all albums · ${prettyDate(date)} · ${list.length} orders · ${slips} slips${
        withPricesRef.current ? ' with prices' : ' without prices'
      } (orders ${nos[0]}${nos.length > 1 ? `–${nos[nos.length - 1]}` : ''})`,
      details: {
        kind: 'day',
        date,
        album_count: list.length,
        slip_count: slips,
        with_prices: withPricesRef.current,
        order_nos: nos,
      },
    })
  }

  useEffect(() => {
    const prev = document.title
    document.title = `Albums ${date}`
    return () => {
      document.title = prev
    }
  }, [date])

  useEffect(() => {
    loadOrdersBetween(date, date, true)
      .then((list) => {
        const scoped = list.filter((o) => staffSeesCustomerType(o.customer_type, profile?.customer_scope, isAdmin))
        setOrders([...scoped].sort((a, b) => a.created_at.localeCompare(b.created_at)))
      })
      .catch((e) => setError(errorMessage(e)))
  }, [date, isAdmin, profile?.customer_scope])

  // Ctrl/Cmd+P fallback when the Print button was not used.
  useEffect(() => {
    const mql = window.matchMedia('print')
    const onChange = (e: MediaQueryListEvent) => {
      if (!e.matches || !ordersRef.current?.length) return
      logDayPrint(ordersRef.current)
    }
    if (mql.addEventListener) mql.addEventListener('change', onChange)
    else mql.addListener(onChange)
    return () => {
      if (mql.removeEventListener) mql.removeEventListener('change', onChange)
      else mql.removeListener(onChange)
    }
  }, [date])

  const printAll = () => {
    if (!orders?.length) return
    logDayPrint(orders)
    window.print()
  }

  return (
    <div className="p-printday">
      <div className="p-printbar no-print">
        <div className="p-printbar__inner">
          <div>
            <h1>Print · {prettyDate(date, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}</h1>
            <p>
              {orders
                ? `${orders.length} albums · ${slipCount(orders)} slips (1 each, or 2 if customer is marked) · A4`
                : 'Loading…'}
            </p>
          </div>
          <div className="p-printbar__right">
            <label className="p-check">
              <input type="checkbox" checked={withPrices} onChange={(e) => setWithPrices(e.target.checked)} />
              Include rates &amp; totals
            </label>
            <Link className="p-btn" to={`/admin/orders?date=${date}`}>
              ← Back
            </Link>
            <button type="button" className="p-btn p-btn--grad" disabled={!orders?.length} onClick={printAll}>
              🖨 Print {orders ? slipCount(orders) : ''} slips
            </button>
          </div>
        </div>
      </div>

      {error && <div className="p-alert p-alert--error">{error}</div>}
      {orders && orders.length === 0 && <div className="p-empty">No albums on this date.</div>}

      <div className="p-print-area p-print-list">
        {orders?.flatMap((o) =>
          Array.from({ length: o.two_bill_prints ? 2 : 1 }, (_, i) => (
            <div className="p-print-page" key={`${o.order_no}-${i + 1}`}>
              <Slip order={o} showPrices={withPrices} />
            </div>
          )),
        )}
      </div>
    </div>
  )
}

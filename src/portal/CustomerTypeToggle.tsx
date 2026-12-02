import { CUSTOMER_SCOPE_LABEL, CUSTOMER_TYPE_LABEL, type CustomerScope, type CustomerType } from './types'

export function CustomerTypeToggle({
  value,
  onChange,
  options = ['counter', 'collection'],
}: {
  value: CustomerType | ''
  onChange: (t: CustomerType) => void
  /** Limit which types can be chosen (e.g. staff locked to counter). */
  options?: CustomerType[]
}) {
  return (
    <div className="p-toggle" role="radiogroup" aria-label="Customer type">
      {options.map((t) => (
        <button
          type="button"
          key={t}
          role="radio"
          aria-checked={value === t}
          className={value === t ? 'is-active' : ''}
          onClick={() => onChange(t)}
        >
          {CUSTOMER_TYPE_LABEL[t]}
        </button>
      ))}
    </div>
  )
}

export function CustomerScopeToggle({
  value,
  onChange,
  size = 'md',
}: {
  value: CustomerScope
  onChange: (s: CustomerScope) => void
  size?: 'sm' | 'md'
}) {
  return (
    <div className={`p-toggle${size === 'sm' ? ' p-toggle--sm' : ''}`} role="radiogroup" aria-label="Booking type">
      {(Object.keys(CUSTOMER_SCOPE_LABEL) as CustomerScope[]).map((s) => (
        <button
          type="button"
          key={s}
          role="radio"
          aria-checked={value === s}
          className={value === s ? 'is-active' : ''}
          onClick={() => onChange(s)}
        >
          {CUSTOMER_SCOPE_LABEL[s]}
        </button>
      ))}
    </div>
  )
}

export function CustomerTypeTag({ type }: { type: CustomerType }) {
  return <span className={`p-ctype p-ctype--${type}`}>{CUSTOMER_TYPE_LABEL[type]}</span>
}

export function CustomerScopeTag({ scope }: { scope: CustomerScope }) {
  return <span className={`p-ctype p-ctype--scope p-ctype--${scope === 'both' ? 'both' : scope}`}>{CUSTOMER_SCOPE_LABEL[scope]}</span>
}

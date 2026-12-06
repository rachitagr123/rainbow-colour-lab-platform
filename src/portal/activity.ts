import { supabase } from './supabase'

type ClientAction = 'logout' | 'order.print' | 'order.print_day' | 'order.whatsapp'

/** Fire-and-forget client activity (print, WhatsApp, logout). Never throws. */
export async function logClientEvent(
  action: ClientAction,
  opts?: { target?: string | null; summary?: string | null; details?: Record<string, unknown> | null },
) {
  try {
    const { error } = await supabase.rpc('log_client_event', {
      p_action: action,
      p_target: opts?.target ?? null,
      p_summary: opts?.summary ?? null,
      p_details: opts?.details ?? null,
    })
    if (error) console.warn('activity log failed:', action, error.message)
  } catch (e) {
    console.warn('activity log failed:', action, e)
  }
}

/** Avoid double-logging when both the Print button and a print-media fallback fire. */
let lastPrintLogAt = 0
let lastPrintLogKey = ''

export function logPrintOnce(
  action: 'order.print' | 'order.print_day',
  key: string,
  opts: { target?: string | null; summary: string; details?: Record<string, unknown> | null },
) {
  const now = Date.now()
  if (key === lastPrintLogKey && now - lastPrintLogAt < 4000) return
  lastPrintLogAt = now
  lastPrintLogKey = key
  void logClientEvent(action, opts)
}

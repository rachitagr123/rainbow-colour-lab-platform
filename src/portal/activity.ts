import { supabase } from './supabase'

/** Fire-and-forget client activity (print, WhatsApp, logout). Never throws. */
export function logClientEvent(
  action: 'logout' | 'order.print' | 'order.print_day' | 'order.whatsapp',
  opts?: { target?: string | null; summary?: string | null; details?: Record<string, unknown> | null },
) {
  return supabase
    .rpc('log_client_event', {
      p_action: action,
      p_target: opts?.target ?? null,
      p_summary: opts?.summary ?? null,
      p_details: opts?.details ?? null,
    })
    .then(
      () => undefined,
      () => undefined,
    )
}

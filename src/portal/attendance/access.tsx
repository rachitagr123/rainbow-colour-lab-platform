import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../auth'

/** Admin, or a manager with both Counter and Collection booking access. Staff never. */
// eslint-disable-next-line react-refresh/only-export-components
export function useCanAttendance() {
  const { isAdmin, profile } = useAuth()
  return isAdmin || (Boolean(profile?.approved) && profile?.role === 'manager' && profile.customer_scope === 'both')
}

export function RequireAttendance() {
  return useCanAttendance() ? <Outlet /> : <Navigate to="/admin" replace />
}

import { createContext, useContext } from 'react'

export type ToastType = 'success' | 'error' | 'warning' | 'info'

export type Toast = {
  id: number
  type: ToastType
  title: string
  message: string
  exiting?: boolean
}

export type ToastContextValue = {
  toasts: Toast[]
  notify: (type: ToastType, title: string, message: string, duration?: number) => void
  dismiss: (id: number) => void
}

export const ToastContext = createContext<ToastContextValue | null>(null)

export function useNotifications() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useNotifications must be used inside ToastProvider')
  return context
}

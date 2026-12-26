import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'

export type ToastType = 'success' | 'error' | 'warning' | 'info'
export type Toast = {
  id: number
  type: ToastType
  title: string
  message: string
}

type ToastContextValue = {
  toasts: Toast[]
  notify: (type: ToastType, title: string, message: string, duration?: number) => void
  dismiss: (id: number) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(1)
  const timers = useRef(new Map<number, number>())
  const signatures = useRef(new Set<string>())

  const dismiss = useCallback((id: number) => {
    const toast = toasts.find((item) => item.id === id)
    if (toast) signatures.current.delete(`${toast.type}:${toast.title}:${toast.message}`)
    const timer = timers.current.get(id)
    if (timer) window.clearTimeout(timer)
    timers.current.delete(id)
    setToasts((current) => current.filter((item) => item.id !== id))
  }, [toasts])

  const notify = useCallback((type: ToastType, title: string, message: string, duration = 5000) => {
    const signature = `${type}:${title}:${message}`
    if (signatures.current.has(signature)) return
    signatures.current.add(signature)
    const id = nextId.current++
    setToasts((current) => [...current.slice(-4), { id, type, title, message }])
    const timer = window.setTimeout(() => {
      signatures.current.delete(signature)
      timers.current.delete(id)
      setToasts((current) => current.filter((item) => item.id !== id))
    }, duration)
    timers.current.set(id, timer)
  }, [])

  return (
    <ToastContext.Provider value={{ toasts, notify, dismiss }}>
      {children}
      <div className="toast-region" role="region" aria-label="Notifications" aria-live="polite">
        {toasts.map((toast) => (
          <div className={`toast toast-${toast.type}`} key={toast.id} role={toast.type === 'error' ? 'alert' : 'status'}>
            <span className="toast-icon" aria-hidden="true">{toast.type === 'success' ? '✓' : toast.type === 'error' ? '!' : toast.type === 'warning' ? '!' : 'i'}</span>
            <div className="toast-copy"><strong>{toast.title}</strong><span>{toast.message}</span></div>
            <button type="button" onClick={() => dismiss(toast.id)} aria-label={`Dismiss ${toast.title}`}>×</button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useNotifications() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useNotifications must be used inside ToastProvider')
  return context
}

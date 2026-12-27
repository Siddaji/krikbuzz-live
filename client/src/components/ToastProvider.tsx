import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ToastContext, type Toast, type ToastType } from './toastContext'

const EXIT_ANIMATION_MS = 220

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(1)
  const timers = useRef(new Map<number, number>())
  const exitTimers = useRef(new Map<number, number>())
  const signatures = useRef(new Set<string>())
  const signatureById = useRef(new Map<number, string>())

  const clearEntry = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timers.current.delete(id)
    }
    const exitTimer = exitTimers.current.get(id)
    if (exitTimer !== undefined) {
      window.clearTimeout(exitTimer)
      exitTimers.current.delete(id)
    }
    const signature = signatureById.current.get(id)
    if (signature) {
      signatures.current.delete(signature)
      signatureById.current.delete(id)
    }
  }, [])

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timers.current.delete(id)
    }
    if (exitTimers.current.has(id)) return

    const signature = signatureById.current.get(id)
    if (signature) {
      signatures.current.delete(signature)
      signatureById.current.delete(id)
    }

    setToasts((current) =>
      current.map((item) => (item.id === id ? { ...item, exiting: true } : item)),
    )

    const exitTimer = window.setTimeout(() => {
      exitTimers.current.delete(id)
      setToasts((current) => current.filter((item) => item.id !== id))
    }, EXIT_ANIMATION_MS)
    exitTimers.current.set(id, exitTimer)
  }, [])

  const notify = useCallback((type: ToastType, title: string, message: string, duration = 5000) => {
    const signature = `${type}:${title}:${message}`
    if (signatures.current.has(signature)) return
    signatures.current.add(signature)
    const id = nextId.current++
    signatureById.current.set(id, signature)

    setToasts((current) => {
      const next = [...current, { id, type, title, message }]
      if (next.length > 5) {
        const dropped = next.slice(0, next.length - 5)
        dropped.forEach((item) => clearEntry(item.id))
        return next.slice(-5)
      }
      return next
    })

    const timer = window.setTimeout(() => {
      dismiss(id)
    }, duration)
    timers.current.set(id, timer)
  }, [clearEntry, dismiss])

  useEffect(() => {
    const activeTimers = timers.current
    const activeExitTimers = exitTimers.current
    const activeSignatures = signatures.current
    const activeSignatureMap = signatureById.current
    return () => {
      activeTimers.forEach((timer) => window.clearTimeout(timer))
      activeTimers.clear()
      activeExitTimers.forEach((timer) => window.clearTimeout(timer))
      activeExitTimers.clear()
      activeSignatures.clear()
      activeSignatureMap.clear()
    }
  }, [])

  return (
    <ToastContext.Provider value={{ toasts, notify, dismiss }}>
      {children}
      <div className="toast-region" role="region" aria-label="Notifications" aria-live="polite">
        {toasts.map((toast) => (
          <div
            className={`toast toast-${toast.type}${toast.exiting ? ' toast-exiting' : ''}`}
            key={toast.id}
            role={toast.type === 'error' ? 'alert' : 'status'}
            aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
          >
            <span className="toast-icon" aria-hidden="true">
              {toast.type === 'success' ? '✓' : toast.type === 'error' ? '!' : toast.type === 'warning' ? '!' : 'i'}
            </span>
            <div className="toast-copy">
              <strong>{toast.title}</strong>
              <span>{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              aria-label={`Dismiss ${toast.title}`}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

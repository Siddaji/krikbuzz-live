import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from './ToastProvider'
import { useNotifications } from './toastContext'

function Harness() {
  const { notify } = useNotifications()
  return (
    <div>
      <button type="button" onClick={() => {
        notify('success', 'Saved', 'Prediction saved')
        notify('success', 'Saved', 'Prediction saved')
      }}>
        Duplicate
      </button>
      <button type="button" onClick={() => notify('error', 'Error title', 'Something went wrong', 3000)}>
        Error
      </button>
      <button type="button" onClick={() => notify('warning', 'Warn title', 'Check input', 2000)}>
        Warning
      </button>
      <button type="button" onClick={() => notify('info', 'Info title', 'FYI message', 1500)}>
        Info
      </button>
    </div>
  )
}

describe('ToastProvider', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders accessible success feedback and suppresses duplicate notifications', () => {
    render(<ToastProvider><Harness /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }))
    expect(screen.getAllByText('Saved')).toHaveLength(1)
    expect(screen.getByText('Prediction saved')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Saved')
    expect(screen.getByRole('region', { name: 'Notifications' })).toBeInTheDocument()
  })

  it('uses alert role for error notifications and status for non-error types', () => {
    render(<ToastProvider><Harness /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Error' }))
    fireEvent.click(screen.getByRole('button', { name: 'Warning' }))
    fireEvent.click(screen.getByRole('button', { name: 'Info' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Error title')
    expect(screen.getAllByRole('status')).toHaveLength(2)
  })

  it('allows manual dismissal with exit animation cleanup', () => {
    vi.useFakeTimers()
    render(<ToastProvider><Harness /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }))
    expect(screen.getByText('Saved')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Saved' }))
    expect(screen.getByRole('status')).toHaveClass('toast-exiting')

    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
  })

  it('auto-dismisses after the configured duration and allows re-triggering', () => {
    vi.useFakeTimers()
    render(<ToastProvider><Harness /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Info' }))
    expect(screen.getByText('Info title')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(1500)
    })
    expect(screen.getByRole('status')).toHaveClass('toast-exiting')

    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(screen.queryByText('Info title')).not.toBeInTheDocument()

    // Can re-trigger identical toast after dismissal
    fireEvent.click(screen.getByRole('button', { name: 'Info' }))
    expect(screen.getByText('Info title')).toBeInTheDocument()
  })
})

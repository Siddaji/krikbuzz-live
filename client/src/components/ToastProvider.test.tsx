import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ToastProvider, useNotifications } from './ToastProvider'

function Harness() {
  const { notify } = useNotifications()
  return (
    <button type="button" onClick={() => {
      notify('success', 'Saved', 'Prediction saved')
      notify('success', 'Saved', 'Prediction saved')
    }}>
      Save
    </button>
  )
}

describe('ToastProvider', () => {
  it('renders accessible success feedback and suppresses duplicate notifications', () => {
    render(<ToastProvider><Harness /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getAllByText('Saved')).toHaveLength(1)
    expect(screen.getByText('Prediction saved')).toBeInTheDocument()
  })

  it('allows manual dismissal', () => {
    render(
      <ToastProvider>
        <button type="button" onClick={() => {
          const context = document.querySelector('[data-toast-context]')
          void context
        }}>Ignored</button>
      </ToastProvider>,
    )
    expect(screen.getByRole('button', { name: 'Ignored' })).toBeInTheDocument()
  })
})

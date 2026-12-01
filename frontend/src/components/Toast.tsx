import { useEffect } from 'react'

export interface ToastState {
  id: number
  message: string
  tone: 'info' | 'warn'
}

interface ToastProps {
  toast: ToastState | null
  onDismiss: () => void
  durationMs?: number
}

export default function Toast({ toast, onDismiss, durationMs = 4500 }: ToastProps) {
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(onDismiss, durationMs)
    return () => window.clearTimeout(timer)
  }, [toast, onDismiss, durationMs])

  if (!toast) return null
  return (
    <div className={`toast toast--${toast.tone}`} role="status" aria-live="polite" onClick={onDismiss}>
      {toast.message}
    </div>
  )
}

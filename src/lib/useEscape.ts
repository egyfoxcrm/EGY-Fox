import { useEffect, useRef } from 'react'

// Calls onEscape when the Escape key is pressed (closes dialogs and panels from the keyboard).
// The latest callback is kept in a ref so the listener is added once per `enabled` change.
export function useEscape(onEscape: () => void, enabled = true) {
  const cb = useRef(onEscape)
  cb.current = onEscape
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cb.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}

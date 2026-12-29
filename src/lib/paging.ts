import { useEffect, useRef, useState } from 'react'

// Shared helpers for lists that load 50 rows at a time and update one row at a time from realtime.

export const PAGE = 50

/** A search box value as an `ilike` pattern for PostgREST `or` filters; null when empty.
 *  Characters that would break the filter syntax (or act as wildcards) are dropped. */
export function ilikePattern(raw: string): string | null {
  const s = raw.replace(/[%_*\\,()"]/g, ' ').replace(/\s+/g, ' ').trim()
  return s ? `"%${s}%"` : null
}

/** Puts `row` into a list sorted newest first by `key`, replacing any row with the same id. */
export function upsertSorted<T extends { id: string }>(list: T[], row: T, key: keyof T): T[] {
  const rest = list.filter((x) => x.id !== row.id)
  const i = rest.findIndex((x) => String(x[key]) < String(row[key]))
  if (i === -1) return [...rest, row]
  return [...rest.slice(0, i), row, ...rest.slice(i)]
}

/** Appends a page, skipping rows already in the list (cursor pages overlap on equal timestamps). */
export function appendPage<T extends { id: string }>(list: T[], page: T[]): T[] {
  const seen = new Set(list.map((x) => x.id))
  return [...list, ...page.filter((x) => !seen.has(x.id))]
}

/** `value`, updated only after it stops changing for `ms` (search boxes: one query, not one per key). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms)
    return () => window.clearTimeout(id)
  }, [value, ms])
  return v
}

/** Calls `onVisible` when the returned element scrolls into view ("Load more" at the end of a list). */
export function useLoadMoreSentinel(onVisible: () => void, enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  const cb = useRef(onVisible)
  useEffect(() => {
    cb.current = onVisible
  })
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) cb.current()
    })
    io.observe(el)
    return () => io.disconnect()
  }, [enabled])
  return ref
}

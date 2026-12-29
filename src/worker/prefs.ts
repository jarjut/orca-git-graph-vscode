import { createHash } from 'node:crypto'
import type { Column, Order, Prefs } from '../shared/protocol.ts'

type Store = { get: (key: string) => Promise<unknown>; set: (key: string, value: any) => Promise<unknown> }

const COLUMNS: Column[] = ['graph', 'date', 'author', 'commit']
const ORDERS: Order[] = ['date', 'author-date', 'topo']

/** Keeps only what would still give a usable table. */
export function cleanPrefs(value: unknown): Prefs {
  const raw = (value ?? {}) as { widths?: Record<string, unknown>; hidden?: unknown; order?: unknown }
  const widths: Prefs['widths'] = {}
  for (const column of COLUMNS) {
    const width = raw.widths?.[column]
    if (typeof width === 'number' && width >= 40 && width <= 800) widths[column] = Math.round(width)
  }
  const hidden = Array.isArray(raw.hidden) ? COLUMNS.filter((c) => c !== 'graph' && (raw.hidden as unknown[]).includes(c)) : []
  const view = (raw as { fileView?: unknown }).fileView
  return {
    widths, hidden, order: ORDERS.includes(raw.order as Order) ? (raw.order as Order) : null,
    ...(view === 'File Tree' || view === 'File List' ? { fileView: view } : {})
  }
}

export function createPrefs(storage: Store) {
  const key = (repo: string) => `prefs-${createHash('sha1').update(repo).digest('hex')}`
  return {
    /** null when nothing was ever saved, so the settings' defaults apply. */
    get: async (repo: string): Promise<Prefs | null> => {
      const stored = await storage.get(key(repo))
      return stored ? cleanPrefs(stored) : null
    },
    async set(repo: string, value: unknown): Promise<Prefs> {
      const prefs = cleanPrefs(value)
      await storage.set(key(repo), prefs)
      return prefs
    }
  }
}

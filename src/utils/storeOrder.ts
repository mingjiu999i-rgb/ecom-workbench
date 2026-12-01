import type { Client, Store } from '../types/models'

export type StoreOrderMode = 'default' | 'client' | 'custom'
export type StoreOrderPreference = { mode: StoreOrderMode; ids: string[] }
export const storeOrderKey = 'pdd-settlement-store-order-v1'

export function parseStoreOrder(raw: string | null): StoreOrderPreference {
  try {
    const value: unknown = raw ? JSON.parse(raw) : null
    if (!value || typeof value !== 'object') return { mode: 'default', ids: [] }
    const entry = value as { mode?: unknown; ids?: unknown }
    const mode: StoreOrderMode = entry.mode === 'client' || entry.mode === 'custom' ? entry.mode : 'default'
    const ids = Array.isArray(entry.ids) ? [...new Set(entry.ids.filter((id): id is string => typeof id === 'string' && id.length > 0))] : []
    return { mode, ids }
  } catch { return { mode: 'default', ids: [] } }
}

export function activeStoreOrder(stores: Store[], preference: StoreOrderPreference): string[] {
  const active = stores.filter(store => store.storeStatus !== '暂停')
  const valid = new Set(active.map(store => store.id))
  return [...preference.ids.filter(id => valid.has(id)), ...active.map(store => store.id).filter(id => !preference.ids.includes(id))]
}

export function sortStores(stores: Store[], clients: Client[], preference: StoreOrderPreference): Store[] {
  if (preference.mode === 'default') return [...stores]
  if (preference.mode === 'client') {
    const names = new Map(clients.map(client => [client.id, client.name]))
    return [...stores].sort((a, b) => (names.get(a.clientId) || '').localeCompare(names.get(b.clientId) || '', 'zh-CN')
      || a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id))
  }
  const order = new Map(activeStoreOrder(stores, preference).map((id, index) => [id, index]))
  return [...stores].sort((a, b) => (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER))
}

export function moveStore(ids: string[], id: string, direction: 'up' | 'down' | 'top'): string[] {
  const index = ids.indexOf(id)
  if (index < 0) return [...ids]
  const next = [...ids]
  next.splice(index, 1)
  const destination = direction === 'top' ? 0 : direction === 'up' ? Math.max(0, index - 1) : Math.min(next.length, index + 1)
  next.splice(destination, 0, id)
  return next
}

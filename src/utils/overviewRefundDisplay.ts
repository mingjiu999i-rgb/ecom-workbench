import type { WorkbenchData } from '../types/models'
import { getOverviewRefundActivity, overviewRefundDetailClients, type RefundChange, summarizeOverviewRefundTotals } from './overviewRefundActivity'

type Summary = ReturnType<typeof summarizeOverviewRefundTotals>
type Store = Summary['stores'][number]
export type RankedRefundStore = { clientId: string; clientName: string; store: Store }
const cents = (amount: number) => Math.round((amount + Number.EPSILON) * 100)

export function visibleRefundClients(summary: Summary, onlyAdded: boolean) {
  return overviewRefundDetailClients(summary).map(client => ({ ...client,
    stores: client.stores.filter(store => !onlyAdded || store.added == null || store.unknownBalances > 0 || store.added > 0),
  })).filter(client => client.stores.length > 0)
}

export function rankedRefundStores(summary: Summary, onlyAdded: boolean): RankedRefundStore[] {
  return visibleRefundClients(summary, onlyAdded).flatMap(client => client.stores.map(store => ({ clientId: client.clientId, clientName: client.name, store })))
    .sort((a, b) => (b.store.added ?? -Infinity) - (a.store.added ?? -Infinity)
      || a.clientName.localeCompare(b.clientName, 'zh-CN') || a.store.name.localeCompare(b.store.name, 'zh-CN'))
}

export type RefundOrderDayChange = { orderDate: string; before: number; after: number; added: number; change: number; observations: number }
export function refundOrderDayChanges(data: WorkbenchData, today: string, storeId: string): RefundOrderDayChange[] {
  const changes = (getOverviewRefundActivity(data)?.changes || []).filter(row => row.date === today && row.storeId === storeId)
    .sort((a, b) => a.observedAt.localeCompare(b.observedAt) || a.id.localeCompare(b.id))
  const byDay = new Map<string, RefundChange[]>()
  changes.forEach(change => byDay.set(change.orderDate, [...(byDay.get(change.orderDate) || []), change]))
  return [...byDay.entries()].map(([orderDate, rows]) => ({ orderDate, before: rows[0].before, after: rows[rows.length - 1].after,
    added: rows.reduce((sum, row) => sum + Math.max(0, cents(row.amount)), 0) / 100,
    change: rows.reduce((sum, row) => sum + cents(row.amount), 0) / 100, observations: rows.length,
  })).sort((a, b) => b.orderDate.localeCompare(a.orderDate))
}

import type { WorkbenchData } from '../types/models'
import { getOverviewRefundActivity, overviewRefundDetailClients, type RefundChange, summarizeOverviewRefundTotals } from './overviewRefundActivity'

type Summary = ReturnType<typeof summarizeOverviewRefundTotals>
type Store = Summary['stores'][number]
export type RankedRefundStore = { clientId: string; clientName: string; store: Store }
export type RefundDaySort = 'added' | 'refundRate' | 'date'
const cents = (amount: number) => Math.round((amount + Number.EPSILON) * 100)
const finite = (amount: unknown): amount is number => typeof amount === 'number' && Number.isFinite(amount)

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

function dailyOriginalSales(data: WorkbenchData, storeId: string, orderDate: string): number | null {
  const records = (data.collectionRecords || []).filter(row => row.storeId === storeId && row.date === orderDate)
  if (!records.length || records.some(row => !finite(row.originalSales))) return null
  return records.reduce((sum, row) => sum + cents(row.originalSales), 0) / 100
}

export type RefundOrderDayChange = {
  orderDate: string; originalSales: number | null; before: number; after: number
  added: number; change: number; refundRate: number | null; addedRefundRate: number | null
  observations: number
}

export function refundOrderDayChanges(data: WorkbenchData, today: string, storeId: string, sortBy: RefundDaySort = 'date'): RefundOrderDayChange[] {
  const changes = (getOverviewRefundActivity(data)?.changes || []).filter(row => row.date === today && row.storeId === storeId)
    .sort((a, b) => a.observedAt.localeCompare(b.observedAt) || a.id.localeCompare(b.id))
  const byDay = new Map<string, RefundChange[]>()
  changes.forEach(change => byDay.set(change.orderDate, [...(byDay.get(change.orderDate) || []), change]))
  const rows = [...byDay.entries()].map(([orderDate, list]) => {
    const before = list[0].before
    const after = list[list.length - 1].after
    const added = list.reduce((sum, row) => sum + Math.max(0, cents(row.amount)), 0) / 100
    const change = list.reduce((sum, row) => sum + cents(row.amount), 0) / 100
    const originalSales = dailyOriginalSales(data, storeId, orderDate)
    const refundRate = originalSales != null && originalSales > 0 ? after / originalSales : null
    const addedRefundRate = originalSales != null && originalSales > 0 ? added / originalSales : null
    return { orderDate, originalSales, before, after, added, change, refundRate, addedRefundRate, observations: list.length }
  })
  if (sortBy === 'added') {
    return rows.sort((a, b) => b.added - a.added || b.orderDate.localeCompare(a.orderDate))
  }
  if (sortBy === 'refundRate') {
    return rows.sort((a, b) => (b.refundRate ?? -Infinity) - (a.refundRate ?? -Infinity) || b.added - a.added || b.orderDate.localeCompare(a.orderDate))
  }
  return rows.sort((a, b) => b.orderDate.localeCompare(a.orderDate))
}

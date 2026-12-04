import type { CollectionRecord, ProfitRecord, Store, WorkbenchData } from '../types/models'
import { roundMoney, shiftDate, validDate } from './performanceSummary'
import { initialStoreProductProfit } from './profitBaselines'
import { sortStores, type StoreOrderPreference } from './storeOrder'

export type SnapshotMode = '7d' | '14d' | 'day' | 'custom'
export type SingleDayCompare = 'prev_day' | 'prev_7d_avg'
export type SnapshotSortBy = 'default' | 'sales_desc' | 'initialProfit_desc' | 'initialMargin_asc'

export interface StoreSnapshotOptions {
  mode: SnapshotMode
  singleDate: string
  dayCompare: SingleDayCompare
  customStart: string
  customEnd: string
  clientId: string
  showPaused: boolean
  sortBy: SnapshotSortBy
  storeOrder: StoreOrderPreference
}

export interface SnapshotPeriodMetrics {
  start: string
  end: string
  spanDays: number
  savedDays: number
  savedCollectionDays: number
  missingDates: string[]
  hasData: boolean
  originalSales: number | null
  initialProfit: number | null
  initialMargin: number | null
  initialMissingDates: string[]
  missingCostDays: number
}

export interface SnapshotMoneyDelta {
  current: number | null
  previous: number | null
  diff: number | null
  ratio: number | null
  tone: 'good' | 'bad' | 'neutral'
  previousAveragedDays: number | null
}

export interface SnapshotRateDelta {
  current: number | null
  previous: number | null
  diffPp: number | null
  tone: 'good' | 'bad' | 'neutral'
}

export interface StoreSnapshotRow {
  store: Store
  clientName: string
  latestSavedDate: string | null
  compareLabel: string
  compareAsDailyAverage: boolean
  current: SnapshotPeriodMetrics
  previous: SnapshotPeriodMetrics | null
  deltas: {
    sales: SnapshotMoneyDelta
    initialProfit: SnapshotMoneyDelta
    initialMargin: SnapshotRateDelta
  }
}

export interface StoreSnapshotResult {
  validRange: boolean
  latestGlobalDate: string | null
  rows: StoreSnapshotRow[]
}

const num = (value: number | null | undefined) => Number.isFinite(value) ? Number(value) : 0
const sum = <T,>(rows: T[], get: (row: T) => number | null | undefined) => roundMoney(rows.reduce((total, row) => total + num(get(row)), 0))

function listDatesInRange(start: string, end: string, maxDays = 62): string[] {
  if (!validDate(start) || !validDate(end) || start > end) return []
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1
  if (days <= 0 || days > maxDays) return []
  return Array.from({ length: days }, (_, index) => shiftDate(start, index))
}

function emptyPeriod(start = '', end = '', spanDays = 0): SnapshotPeriodMetrics {
  return {
    start, end, spanDays, savedDays: 0, savedCollectionDays: 0, missingDates: [], hasData: false,
    originalSales: null, initialProfit: null, initialMargin: null,
    initialMissingDates: [], missingCostDays: 0,
  }
}

export function summarizeStorePeriod(data: WorkbenchData, storeId: string, start: string, end: string, spanDays: number): SnapshotPeriodMetrics {
  if (!validDate(start) || !validDate(end) || start > end) return emptyPeriod(start, end, spanDays)
  const inRange = (row: { storeId: string; date: string }) => row.storeId === storeId && row.date >= start && row.date <= end
  const collections: CollectionRecord[] = data.collectionRecords.filter(inRange)
  const products: ProfitRecord[] = data.profitRecords.filter(inRange)
  const hasData = collections.length > 0 || products.length > 0
  if (!hasData) return emptyPeriod(start, end, spanDays)

  const collectionDates = new Set(collections.map(row => row.date))
  const savedDateSet = new Set([...collectionDates, ...products.map(row => row.date)])
  const expectedDates = listDatesInRange(start, end, 62)
  const missingDates = expectedDates.length ? expectedDates.filter(date => !collectionDates.has(date)) : []

  const originalSales = collections.length ? sum(collections, row => row.originalSales) : null

  const scopes = [...savedDateSet].sort().map(date => ({ storeId, date }))
  const baselineDates = new Set(
    (data.profitBaselines || [])
      .filter(row => row.storeId === storeId && row.products.length > 0 && row.products.every(item => Number.isFinite(item.estimatedProfit)))
      .map(row => row.date),
  )
  const initialMissingDates = scopes.filter(scope => !baselineDates.has(scope.date)).map(scope => scope.date)
  const initialProfit = initialStoreProductProfit(data, scopes)
  const initialMargin = initialProfit != null && originalSales != null && originalSales > 0
    ? initialProfit / originalSales
    : null
  const missingCostDays = collections.filter(row => row.missingCostOrders > 0 || row.productCost == null).length

  return {
    start, end, spanDays,
    savedDays: savedDateSet.size,
    savedCollectionDays: collectionDates.size,
    missingDates,
    hasData,
    originalSales,
    initialProfit,
    initialMargin,
    initialMissingDates,
    missingCostDays,
  }
}

function moneyDelta(current: number | null, previousTotal: number | null, averageDays: number | null): SnapshotMoneyDelta {
  const previous = previousTotal != null && averageDays != null && averageDays > 0
    ? roundMoney(previousTotal / averageDays)
    : previousTotal
  if (current == null || previous == null) {
    return { current, previous, diff: null, ratio: null, tone: 'neutral', previousAveragedDays: averageDays }
  }
  const diff = roundMoney(current - previous)
  const tone = Math.abs(diff) < 0.005 ? 'neutral' : diff > 0 ? 'good' : 'bad'
  if (previous <= 0) {
    // When previous profit is zero or negative, percentage ratio is misleading; keep diff & tone only.
    return { current, previous, diff, ratio: null, tone, previousAveragedDays: averageDays }
  }
  const ratio = diff / previous
  return { current, previous, diff, ratio, tone: Math.abs(ratio) < 0.0005 ? 'neutral' : tone, previousAveragedDays: averageDays }
}

function rateDelta(current: number | null, previous: number | null): SnapshotRateDelta {
  if (current == null || previous == null) {
    return { current, previous, diffPp: null, tone: 'neutral' }
  }
  const diffPp = roundMoney((current - previous) * 100)
  const tone = Math.abs(diffPp) < 0.005 ? 'neutral' : diffPp > 0 ? 'good' : 'bad'
  return { current, previous, diffPp, tone }
}

export function formatShortRange(start: string, end: string): string {
  if (!validDate(start) || !validDate(end)) return ''
  return start === end ? start.slice(5) : `${start.slice(5)} ~ ${end.slice(5)}`
}

export function latestSavedStoreDate(data: WorkbenchData, storeId: string): string | null {
  let latest = ''
  data.collectionRecords.forEach(row => { if (row.storeId === storeId && validDate(row.date) && row.date > latest) latest = row.date })
  if (!latest) {
    data.profitRecords.forEach(row => { if (row.storeId === storeId && validDate(row.date) && row.date > latest) latest = row.date })
  }
  return latest || null
}

export function latestSavedGlobalDate(data: WorkbenchData): string | null {
  let latest = ''
  data.collectionRecords.forEach(row => { if (validDate(row.date) && row.date > latest) latest = row.date })
  if (!latest) {
    data.profitRecords.forEach(row => { if (validDate(row.date) && row.date > latest) latest = row.date })
  }
  return latest || null
}

export function buildStoreSnapshots(data: WorkbenchData, options: StoreSnapshotOptions): StoreSnapshotResult {
  const latestGlobalDate = latestSavedGlobalDate(data)
  const validRange = options.mode === 'custom'
    ? validDate(options.customStart) && validDate(options.customEnd) && options.customStart <= options.customEnd
    : options.mode === 'day'
      ? validDate(options.singleDate)
      : true

  const clientMap = new Map(data.clients.map(client => [client.id, client.name]))
  const filteredStores = data.stores.filter(store => {
    if (!options.showPaused && store.storeStatus === '暂停') return false
    if (options.clientId && store.clientId !== options.clientId) return false
    return true
  })
  const orderedStores = sortStores(filteredStores, data.clients, options.storeOrder)

  if (!validRange) {
    return { validRange: false, latestGlobalDate, rows: [] }
  }

  const rows: StoreSnapshotRow[] = orderedStores.map(store => {
    const latestSavedDate = latestSavedStoreDate(data, store.id)
    let start = '', end = '', spanDays = 0, prevStart = '', prevEnd = '', prevSpanDays = 0
    let compareAsDailyAverage = false

    if (options.mode === '7d' || options.mode === '14d') {
      spanDays = options.mode === '7d' ? 7 : 14
      if (latestSavedDate) {
        end = latestSavedDate
        start = shiftDate(end, -(spanDays - 1))
        prevEnd = shiftDate(start, -1)
        prevStart = shiftDate(start, -spanDays)
        prevSpanDays = spanDays
      }
    } else if (options.mode === 'day') {
      start = options.singleDate
      end = options.singleDate
      spanDays = 1
      if (options.dayCompare === 'prev_day') {
        prevStart = shiftDate(start, -1)
        prevEnd = prevStart
        prevSpanDays = 1
      } else {
        prevEnd = shiftDate(start, -1)
        prevStart = shiftDate(start, -7)
        prevSpanDays = 7
        compareAsDailyAverage = true
      }
    } else {
      start = options.customStart
      end = options.customEnd
      spanDays = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1
      prevEnd = shiftDate(start, -1)
      prevStart = shiftDate(start, -spanDays)
      prevSpanDays = spanDays
    }

    const current = start && end ? summarizeStorePeriod(data, store.id, start, end, spanDays) : emptyPeriod('', '', spanDays)
    const previous = prevStart && prevEnd && validDate(prevStart) && validDate(prevEnd)
      ? summarizeStorePeriod(data, store.id, prevStart, prevEnd, prevSpanDays)
      : null

    const avgDays = compareAsDailyAverage && previous && previous.savedCollectionDays > 0
      ? previous.savedCollectionDays
      : null
    const compareLabel = prevStart && prevEnd
      ? compareAsDailyAverage
        ? `${formatShortRange(prevStart, prevEnd)} 日均`
        : formatShortRange(prevStart, prevEnd)
      : ''

    return {
      store,
      clientName: clientMap.get(store.clientId) || '未关联甲方',
      latestSavedDate,
      compareLabel,
      compareAsDailyAverage,
      current,
      previous,
      deltas: {
        sales: moneyDelta(current.originalSales, previous?.originalSales ?? null, avgDays),
        initialProfit: moneyDelta(current.initialProfit, previous?.initialProfit ?? null, avgDays),
        initialMargin: rateDelta(current.initialMargin, previous?.initialMargin ?? null),
      },
    }
  })

  if (options.sortBy === 'sales_desc') {
    rows.sort((a, b) => (b.current.originalSales ?? -Infinity) - (a.current.originalSales ?? -Infinity))
  } else if (options.sortBy === 'initialProfit_desc') {
    rows.sort((a, b) => (b.current.initialProfit ?? -Infinity) - (a.current.initialProfit ?? -Infinity))
  } else if (options.sortBy === 'initialMargin_asc') {
    rows.sort((a, b) => (a.current.initialMargin ?? Infinity) - (b.current.initialMargin ?? Infinity))
  }

  return { validRange: true, latestGlobalDate, rows }
}

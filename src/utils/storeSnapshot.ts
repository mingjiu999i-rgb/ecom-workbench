import type { CollectionRecord, ProfitRecord, Store, WorkbenchData } from '../types/models'
import { roundMoney, shiftDate, summarizePerformance, validDate } from './performanceSummary'
import { initialStoreProductProfit } from './profitBaselines'
import { sortStores, type StoreOrderPreference } from './storeOrder'

export type SnapshotMode = '7d' | '14d' | 'day' | 'custom'
export type SingleDayCompare = 'prev_day' | 'prev_7d_avg'
export type SnapshotSortBy = 'default' | 'sales_desc' | 'refundRate_desc' | 'latestMargin_asc'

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
  effectiveSales: number | null
  shippedRefund: number | null
  refundRate: number | null
  initialProfit: number | null
  initialMargin: number | null
  latestProfit: number | null
  latestMargin: number | null
  marginErosionPp: number | null
  eligibleOrders: number | null
  settledOrders: number | null
  completionRate: number | null
  mature: boolean
  legacyRefund: boolean
  missingCostDays: number
  latestProfitIssue: string | null
  initialMissingCount: number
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
    initialMargin: SnapshotRateDelta
    shippedRefund: SnapshotMoneyDelta
    refundRate: SnapshotRateDelta
    latestMargin: SnapshotRateDelta
    completionRate: SnapshotRateDelta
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
    originalSales: null, effectiveSales: null, shippedRefund: null, refundRate: null,
    initialProfit: null, initialMargin: null, latestProfit: null, latestMargin: null,
    marginErosionPp: null, eligibleOrders: null, settledOrders: null, completionRate: null, mature: false,
    legacyRefund: false, missingCostDays: 0, latestProfitIssue: null,
    initialMissingCount: 0,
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

  const summary = summarizePerformance(data, start, end, new Set([storeId]))
  const originalSales = collections.length ? sum(collections, row => row.originalSales) : null

  const legacyRefund = collections.some(row => row.orderShippedRefund == null && row.refundBasis === 'refund_completed_at')
  const shippedRefund = collections.length && !legacyRefund
    ? sum(collections, row => row.orderShippedRefund ?? row.shippedRefund)
    : null
  const refundRate = shippedRefund != null && originalSales != null && originalSales > 0
    ? shippedRefund / originalSales
    : null

  const scopes = [...savedDateSet].sort().map(date => ({ storeId, date }))
  const baselineDates = new Set((data.profitBaselines || []).filter(row => row.storeId === storeId && row.products.length > 0 && row.products.every(item => Number.isFinite(item.estimatedProfit))).map(row => row.date))
  const initialMissingCount = scopes.filter(scope => !baselineDates.has(scope.date)).length
  const initialProfit = initialStoreProductProfit(data, scopes)
  const initialMargin = initialProfit != null && originalSales != null && originalSales > 0
    ? initialProfit / originalSales
    : null

  const missingAmounts = products.some(row => ![row.estimatedProfit, row.operationFee, row.amount, row.cost, row.promotion].every(Number.isFinite))
  const profitIssues = summary.issues.filter(issue => issue.kind === 'cost' || issue.kind === 'profit')
  const missingPromotion = collections.some(row => 'promotionFeeKnown' in row && (row as { promotionFeeKnown?: boolean }).promotionFeeKnown === false)
  const latestProfitIssue = !products.length ? '暂无已保存产品利润'
    : missingAmounts ? '缺少已保存的预估利润或费用金额'
      : missingPromotion ? '缺少原成交日推广费'
        : profitIssues.length ? [...new Set(profitIssues.map(issue => issue.message))].join('；') : null

  const latestProfit = latestProfitIssue ? null : sum(products, row => row.estimatedProfit)
  const effectiveSales = products.length ? sum(products, row => row.amount) : null
  const latestMargin = latestProfit != null && effectiveSales != null && effectiveSales > 0
    ? latestProfit / effectiveSales
    : null
  const marginErosionPp = initialMargin != null && latestMargin != null
    ? roundMoney((latestMargin - initialMargin) * 100)
    : null
  const hasOrderCounts = collections.length > 0 && collections.every(row => Number.isFinite(row.eligibleOrders) && Number.isFinite(row.settledOrders))
  const eligibleOrders = hasOrderCounts ? collections.reduce((total, row) => total + row.eligibleOrders, 0) : null
  const settledOrders = hasOrderCounts ? collections.reduce((total, row) => total + row.settledOrders, 0) : null
  const completionRate = eligibleOrders != null && eligibleOrders > 0 && settledOrders != null
    ? settledOrders / eligibleOrders
    : null
  const mature = eligibleOrders != null && eligibleOrders > 0 && settledOrders != null && settledOrders >= eligibleOrders
  const missingCostDays = collections.filter(row => row.missingCostOrders > 0 || row.productCost == null).length

  return {
    start, end, spanDays,
    savedDays: savedDateSet.size,
    savedCollectionDays: collectionDates.size,
    missingDates,
    hasData,
    originalSales,
    effectiveSales,
    shippedRefund,
    refundRate,
    initialProfit,
    initialMargin,
    latestProfit,
    latestMargin,
    marginErosionPp,
    eligibleOrders,
    settledOrders,
    completionRate,
    mature,
    legacyRefund,
    missingCostDays,
    latestProfitIssue,
    initialMissingCount,
  }
}

function moneyDelta(current: number | null, previousTotal: number | null, inverse: boolean, averageDays: number | null): SnapshotMoneyDelta {
  const previous = previousTotal != null && averageDays != null && averageDays > 0
    ? roundMoney(previousTotal / averageDays)
    : previousTotal
  if (current == null || previous == null) {
    return { current, previous, diff: null, ratio: null, tone: 'neutral', previousAveragedDays: averageDays }
  }
  const diff = roundMoney(current - previous)
  if (previous === 0) {
    return { current, previous, diff, ratio: null, tone: 'neutral', previousAveragedDays: averageDays }
  }
  const ratio = diff / previous
  const tone = Math.abs(ratio) < 0.0005 ? 'neutral' : (inverse ? diff < 0 : diff > 0) ? 'good' : 'bad'
  return { current, previous, diff, ratio, tone, previousAveragedDays: averageDays }
}

function rateDelta(current: number | null, previous: number | null, inverse: boolean): SnapshotRateDelta {
  if (current == null || previous == null) {
    return { current, previous, diffPp: null, tone: 'neutral' }
  }
  const diffPp = roundMoney((current - previous) * 100)
  const tone = Math.abs(diffPp) < 0.005 ? 'neutral' : (inverse ? diffPp < 0 : diffPp > 0) ? 'good' : 'bad'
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
        sales: moneyDelta(current.originalSales, previous?.originalSales ?? null, false, avgDays),
        initialMargin: rateDelta(current.initialMargin, previous?.initialMargin ?? null, false),
        shippedRefund: moneyDelta(current.shippedRefund, previous?.shippedRefund ?? null, true, avgDays),
        refundRate: rateDelta(current.refundRate, previous?.refundRate ?? null, true),
        latestMargin: rateDelta(current.latestMargin, previous?.latestMargin ?? null, false),
        completionRate: rateDelta(current.completionRate, previous?.completionRate ?? null, false),
      },
    }
  })

  if (options.sortBy === 'sales_desc') {
    rows.sort((a, b) => (b.current.originalSales ?? -Infinity) - (a.current.originalSales ?? -Infinity))
  } else if (options.sortBy === 'refundRate_desc') {
    rows.sort((a, b) => (b.current.refundRate ?? -Infinity) - (a.current.refundRate ?? -Infinity))
  } else if (options.sortBy === 'latestMargin_asc') {
    rows.sort((a, b) => (a.current.latestMargin ?? Infinity) - (b.current.latestMargin ?? Infinity))
  }

  return { validRange: true, latestGlobalDate, rows }
}

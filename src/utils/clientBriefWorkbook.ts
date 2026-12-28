import * as XLSX from 'xlsx-js-style'
import type { CollectionRecord, ProfitRecord, Store, WorkbenchData } from '../types/models'
import { normalizeCollectionRefunds } from './collectionRefunds'
import { overviewDay, summarizeOverviewRefundTotals } from './overviewRefundActivity'
import {
  filterStoreFulfillmentDeductions,
  formatFulfillmentCategorySummary,
  summarizeFulfillmentTotals,
} from './storeFulfillmentDeductions'
import { refundOrderDayChanges } from './overviewRefundDisplay'
import type { SettlementExportOptions } from './settlementWorkbook'
import { summarizeSpecSales } from './specSales'

const colorfulPotatoId = 'product-e5910c4f-73e5-4304-aa32-53df57597b74'
const freshPotatoId = 'product-0c800d64-ca10-49eb-82ed-97f086be95f0'

const C = {
  navy: '1E3A5F',
  slate: '334E68',
  cardBg: 'F8FAFC',
  cardBorder: 'CBD5E1',
  refundCardBg: 'FFF5F5',
  refundCardBorder: 'FCA5A5',
  profitBgPos: 'ECFDF5',
  profitBgNeg: 'FEF2F2',
  softBlue: 'EFF6FF',
  softAmber: 'FFFBEB',
  softTeal: 'F0FDFA',
  white: 'FFFFFF',
  line: 'E2E8F0',
  text: '0F172A',
  secondary: '475569',
  muted: '64748B',
  green: '15803D',
  red: 'DC2626',
  stripe: 'F8FAFC',
} as const

const border = {
  top: { style: 'thin', color: { rgb: C.line } },
  bottom: { style: 'thin', color: { rgb: C.line } },
  left: { style: 'thin', color: { rgb: C.line } },
  right: { style: 'thin', color: { rgb: C.line } },
} as const

const cardBox = (isTop: boolean, isBottom: boolean, isLeft: boolean, isRight: boolean, rgb: string = C.cardBorder): NonNullable<XLSX.CellStyle['border']> => ({
  ...(isTop ? { top: { style: 'medium' as const, color: { rgb } } } : {}),
  ...(isBottom ? { bottom: { style: 'medium' as const, color: { rgb } } } : {}),
  ...(isLeft ? { left: { style: 'medium' as const, color: { rgb } } } : {}),
  ...(isRight ? { right: { style: 'medium' as const, color: { rgb } } } : {}),
})

const moneyFmt = '#,##0.00;[Red]-#,##0.00'
const pctFmt = '0.00%'
const intFmt = '#,##0'
const roiFmt = '0.00'

const round = (value: number) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100
const sum = <T,>(rows: T[], getter: (row: T) => number) => round(rows.reduce((total, row) => total + Number(getter(row) || 0), 0))
const inRange = (date: string, startDate?: string, endDate?: string) => (!startDate || date >= startDate) && (!endDate || date <= endDate)
const shortDate = (iso: string) => iso.slice(5)
const monthKey = (iso: string) => iso.slice(0, 7)
const monthLabel = (ym: string) => `${Number(ym.slice(5))}月`
const safeFilename = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim() || '甲方简版经营日报'
const fmtMoney = (v: number) => `${v >= 0 ? '' : '-'}¥${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtSignedMoney = (v: number) => `${v >= 0 ? '+' : '-'}¥${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtPct = (v: number) => `${(v * 100).toFixed(2)}%`

function mondayOf(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

function beijingYesterday(nowIso: string) {
  const today = overviewDay(nowIso)
  const d = new Date(`${today}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

type DailyMetric = {
  date: string
  qty: number
  originalSales: number
  orderShippedRefund: number
  sales: number
  cost: number
  promo: number
  opFee: number
  profit: number
  margin: number
  roi: number | null
  refundRate: number | null
}

type PeriodSummary = {
  qty: number
  originalSales: number
  orderShippedRefund: number
  sales: number
  cost: number
  promo: number
  opFee: number
  profit: number
  margin: number
  roi: number | null
  refundRate: number | null
}

type WeekSummary = PeriodSummary & { label: string; shortLabel: string; start: string; end: string }
type MonthSummary = PeriodSummary & { month: string; label: string; start: string; end: string }
type PeriodBundle = {
  latest: DailyMetric
  weeks: WeekSummary[]
  months: MonthSummary[]
  total: PeriodSummary
}

function aggregateMetrics(rows: DailyMetric[], hasRefundBasis: boolean): PeriodSummary {
  const qty = sum(rows, r => r.qty)
  const originalSales = sum(rows, r => r.originalSales)
  const orderShippedRefund = sum(rows, r => r.orderShippedRefund)
  const sales = sum(rows, r => r.sales)
  const cost = sum(rows, r => r.cost)
  const promo = sum(rows, r => r.promo)
  const opFee = sum(rows, r => r.opFee)
  const profit = sum(rows, r => r.profit)
  const margin = sales > 0 ? profit / sales : 0
  const roi = promo > 0 ? round(sales / promo) : null
  const refundRate = hasRefundBasis && originalSales > 0 ? orderShippedRefund / originalSales : null
  return { qty, originalSales, orderShippedRefund, sales, cost, promo, opFee, profit, margin, roi, refundRate }
}

function buildPeriodBundle(days: DailyMetric[], hasRefundBasis: boolean): PeriodBundle {
  const sortedAsc = [...days].sort((a, b) => a.date.localeCompare(b.date))
  const latest = sortedAsc[sortedAsc.length - 1]
  const byWeek = new Map<string, DailyMetric[]>()
  for (const row of sortedAsc) {
    const wk = mondayOf(row.date)
    byWeek.set(wk, [...(byWeek.get(wk) || []), row])
  }
  const weeks = [...byWeek.keys()]
    .sort((a, b) => b.localeCompare(a))
    .map((wk, index) => {
      const list = byWeek.get(wk)!
      const start = list[0].date
      const end = list[list.length - 1].date
      const tag = index === 0 ? '本周' : index === 1 ? '上周' : '周汇总'
      return {
        label: `${tag}（${shortDate(start)} 至 ${shortDate(end)}）`,
        shortLabel: `${shortDate(start)}~${shortDate(end)}`,
        start,
        end,
        ...aggregateMetrics(list, hasRefundBasis),
      }
    })
  const byMonth = new Map<string, DailyMetric[]>()
  for (const row of sortedAsc) {
    const ym = monthKey(row.date)
    byMonth.set(ym, [...(byMonth.get(ym) || []), row])
  }
  const months = [...byMonth.keys()]
    .sort((a, b) => b.localeCompare(a))
    .map(ym => {
      const list = byMonth.get(ym)!
      const start = list[0].date
      const end = list[list.length - 1].date
      return {
        month: ym,
        label: `${monthLabel(ym)}累计（${shortDate(start)} 至 ${shortDate(end)}）`,
        start,
        end,
        ...aggregateMetrics(list, hasRefundBasis),
      }
    })
  return { latest, weeks, months, total: aggregateMetrics(sortedAsc, hasRefundBasis) }
}

function productLedgerRefundByDay(data: WorkbenchData, collections: CollectionRecord[]) {
  const map = new Map<string, { originalSales: number; shippedRefund: number }>()
  const collectionKeys = new Set(collections.map(row => `${row.storeId}|${row.date}`))
  for (const ledger of data.orderAccountingLedgers || []) {
    for (const date of ledger.initializedDates || []) {
      if (!collectionKeys.has(`${ledger.storeId}|${date}`)) continue
      const orders = ledger.orders.filter(order => order.date === date)
      const orderById = new Map(orders.map(order => [order.id, order]))
      const ids = new Set(orderById.keys())
      const dayRefunds = ledger.refunds.filter(refund => ids.has(refund.orderId) && refund.success)
      const unshipped = new Set(dayRefunds.filter(refund => refund.stage === '未发货').map(refund => refund.orderId))
      const shipped = new Set(dayRefunds.filter(refund => refund.stage === '已发货' && !unshipped.has(refund.orderId)).map(refund => refund.orderId))
      for (const order of orders) {
        if (order.cancelled || unshipped.has(order.id)) continue
        const key = `${order.productId}|${date}`
        const current = map.get(key) || { originalSales: 0, shippedRefund: 0 }
        current.originalSales = round(current.originalSales + order.receipt)
        map.set(key, current)
      }
      for (const fund of ledger.funds) {
        if (!ids.has(fund.orderId) || !shipped.has(fund.orderId) || fund.category !== 'refund' || fund.businessCode === '0020005') continue
        const order = orderById.get(fund.orderId)!
        const key = `${order.productId}|${date}`
        const current = map.get(key) || { originalSales: 0, shippedRefund: 0 }
        current.shippedRefund = round(current.shippedRefund + (-fund.income - fund.expense))
        map.set(key, current)
      }
    }
  }
  return map
}

function setCell(ws: XLSX.WorkSheet, r: number, c: number, v: string | number, style?: XLSX.CellStyle, numFmt?: string) {
  const addr = XLSX.utils.encode_cell({ r, c })
  const cell: XLSX.CellObject = {
    t: typeof v === 'number' ? 'n' : 's',
    v,
    s: {
      font: { name: 'Microsoft YaHei', sz: 10, color: { rgb: C.text } },
      alignment: { vertical: 'center', horizontal: typeof v === 'number' ? 'right' : 'left' },
      ...style,
    },
  }
  if (numFmt) {
    cell.z = numFmt
    cell.s = { ...(cell.s || {}), numFmt }
  }
  ws[addr] = cell
}

function writeSecTitle(ws: XLSX.WorkSheet, merges: XLSX.Range[], rh: XLSX.RowInfo[], row: number, title: string, endCol: number) {
  setCell(ws, row, 0, title, { font: { name: 'Microsoft YaHei', sz: 11, bold: true, color: { rgb: C.navy } } })
  merges.push({ s: { r: row, c: 0 }, e: { r: row, c: endCol } })
  rh[row] = { hpt: 26 }
  return row + 1
}

function writeHeader(ws: XLSX.WorkSheet, rh: XLSX.RowInfo[], row: number, cols: string[]) {
  cols.forEach((title, c) => setCell(ws, row, c, title, {
    font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: C.white } },
    fill: { patternType: 'solid', fgColor: { rgb: C.slate } },
    alignment: { vertical: 'center', horizontal: c === 0 ? 'left' : 'right' },
    border,
  }))
  rh[row] = { hpt: 26 }
  return row + 1
}

function formatRateLabel(rates: number[]) {
  const unique = [...new Set(rates.filter(r => Number.isFinite(r)).map(r => round(r * 100)))]
  if (!unique.length) return '按产品费率'
  if (unique.length === 1) return `${unique[0]}%`
  return unique.sort((a, b) => a - b).map(r => `${r}%`).join('/')
}

export function buildClientBriefWorkbook(
  data: WorkbenchData,
  options: SettlementExportOptions,
  now = new Date().toISOString(),
  extra?: { complete?: boolean },
) {
  const client = data.clients.find(item => item.id === options.clientId)
  if (!client) throw new Error('请选择有效的甲方后再导出')

  const stores: Store[] = data.stores.filter(store => store.clientId === client.id && store.storeStatus !== '暂停')
  const storeIds = new Set(stores.map(store => store.id))
  const collections = normalizeCollectionRefunds(data.collectionRecords).filter(row => storeIds.has(row.storeId) && inRange(row.date, options.startDate, options.endDate))
  const profits = data.profitRecords.filter(row => storeIds.has(row.storeId) && inRange(row.date, options.startDate, options.endDate))

  if (!collections.length && !profits.length) {
    throw new Error('所选甲方和日期范围内没有可导出的经营数据')
  }

  const allDates = [...new Set([...collections.map(r => r.date), ...profits.map(r => r.date)])].sort()
  const firstDate = allDates[0]
  const lastDate = allDates[allDates.length - 1]
  const today = overviewDay(now)
  const yesterdayIso = beijingYesterday(now)
  const latestDayPrefix = lastDate === yesterdayIso ? '昨日' : '最新日'

  // Build overall daily metrics tying out to saved collectionRecords & profitRecords
  const overallDays: DailyMetric[] = allDates.map(date => {
    const dayColls = collections.filter(c => c.date === date)
    const dayProfits = profits.filter(p => p.date === date)
    const qty = dayProfits.length ? sum(dayProfits, p => p.quantity) : sum(dayColls, c => c.orderCount)
    const originalSales = sum(dayColls, c => c.originalSales)
    const orderShippedRefund = sum(dayColls, c => c.orderShippedRefund ?? c.shippedRefund)
    const sales = dayColls.length ? sum(dayColls, c => c.effectiveSales) : sum(dayProfits, p => p.amount)
    const cost = dayColls.length && dayColls.every(c => c.productCost != null)
      ? sum(dayColls, c => Number(c.productCost))
      : sum(dayProfits, p => p.cost)
    const promo = dayColls.length ? sum(dayColls, c => c.promotionFee) : sum(dayProfits, p => p.promotion)
    const opFee = sum(dayProfits, p => p.operationFee)
    const profit = dayProfits.length ? sum(dayProfits, p => p.estimatedProfit) : round(sales - cost - promo - opFee)
    return {
      date,
      qty,
      originalSales,
      orderShippedRefund,
      sales,
      cost,
      promo,
      opFee,
      profit,
      margin: sales > 0 ? profit / sales : 0,
      roi: promo > 0 ? round(sales / promo) : null,
      refundRate: originalSales > 0 ? orderShippedRefund / originalSales : null,
    }
  })

  const overallPeriods = buildPeriodBundle(overallDays, collections.length > 0)

  // Build display product groups (respecting 余顺交 鲜土豆 + 七彩土豆 display merge)
  const mergeFreshPotato = client.name === '余顺交'
    && profits.some(row => row.productId === colorfulPotatoId)
    && data.products.some(p => p.id === colorfulPotatoId && p.clientId === client.id)
    && data.products.some(p => p.id === freshPotatoId && p.clientId === client.id)

  const displayKeyFor = (productId: string) => mergeFreshPotato && (productId === colorfulPotatoId || productId === freshPotatoId) ? freshPotatoId : productId
  const ledgerRefundMap = productLedgerRefundByDay(data, collections)
  const rawProductIds = [...new Set(profits.map(p => p.productId))]
  const groupSourceIds = new Map<string, string[]>()
  for (const pid of rawProductIds) {
    const key = displayKeyFor(pid)
    groupSourceIds.set(key, [...(groupSourceIds.get(key) || []), pid])
  }

  const productGroups = [...groupSourceIds.entries()].map(([groupKey, sourceIds]) => {
    const sourceSet = new Set(sourceIds)
    const mergedBoth = mergeFreshPotato && groupKey === freshPotatoId && sourceIds.includes(colorfulPotatoId) && sourceIds.includes(freshPotatoId)
    const baseName = data.products.find(p => p.id === groupKey)?.name || '已删除产品'
    const name = mergedBoth ? '鲜土豆（含七彩土豆）' : baseName
    const rates = sourceIds.map(id => data.products.find(p => p.id === id)?.operationRate).filter((r): r is number => typeof r === 'number')
    const rateLabel = formatRateLabel(rates)
    const days: DailyMetric[] = allDates.map(date => {
      const rows = profits.filter(p => p.date === date && sourceSet.has(p.productId))
      const qty = sum(rows, r => r.quantity)
      const sales = sum(rows, r => r.amount)
      const cost = sum(rows, r => r.cost)
      const promo = sum(rows, r => r.promotion)
      const opFee = sum(rows, r => r.operationFee)
      const profit = sum(rows, r => r.estimatedProfit)
      let originalSales = 0
      let orderShippedRefund = 0
      for (const pid of sourceIds) {
        const entry = ledgerRefundMap.get(`${pid}|${date}`)
        if (entry) {
          originalSales = round(originalSales + entry.originalSales)
          orderShippedRefund = round(orderShippedRefund + entry.shippedRefund)
        }
      }
      return {
        date,
        qty,
        originalSales,
        orderShippedRefund,
        sales,
        cost,
        promo,
        opFee,
        profit,
        margin: sales > 0 ? profit / sales : 0,
        roi: promo > 0 ? round(sales / promo) : null,
        refundRate: originalSales > 0 ? orderShippedRefund / originalSales : null,
      }
    })
    const hasLedgerRefund = days.some(d => d.originalSales > 0)
    const periods = buildPeriodBundle(days, hasLedgerRefund)
    return { key: groupKey, name, rateLabel, days, periods }
  }).sort((a, b) => b.periods.total.sales - a.periods.total.sales || a.name.localeCompare(b.name, 'zh-CN'))

  // Refund activity summary (mirroring workbench overview refund card & modal — intentionally excluding pending refund funds)
  const refundSummary = summarizeOverviewRefundTotals(data, today, storeIds)
  const refundStoreMap = new Map(refundSummary.stores.map(s => [s.storeId, s]))

  // Store-level period summary
  const storeRows = stores.map(store => {
    const sColls = collections.filter(c => c.storeId === store.id)
    const sProfits = profits.filter(p => p.storeId === store.id)
    const sales = sColls.length ? sum(sColls, c => c.effectiveSales) : sum(sProfits, p => p.amount)
    const originalSales = sum(sColls, c => c.originalSales)
    const cost = sColls.length && sColls.every(c => c.productCost != null) ? sum(sColls, c => Number(c.productCost)) : sum(sProfits, p => p.cost)
    const promo = sColls.length ? sum(sColls, c => c.promotionFee) : sum(sProfits, p => p.promotion)
    const opFee = sum(sProfits, p => p.operationFee)
    const profit = sProfits.length ? sum(sProfits, p => p.estimatedProfit) : round(sales - cost - promo - opFee)
    const periodRefund = sum(sColls, c => c.shippedRefund)
    const periodOrderRefund = sum(sColls, c => c.orderShippedRefund ?? c.shippedRefund)
    const refundRate = originalSales > 0 ? periodOrderRefund / originalSales : 0
    const netIn = sum(sColls, c => c.currentNet)
    const unsettled = sum(sColls, c => c.unsettledAmount)
    const eligible = sum(sColls, c => c.eligibleOrders)
    const settled = sum(sColls, c => c.settledOrders)
    const completion = eligible > 0 ? settled / eligible : (sColls.length ? 1 : 0)
    const rInfo = refundStoreMap.get(store.id)
    return {
      storeId: store.id,
      name: store.name,
      sales,
      originalSales,
      cost,
      promo,
      opFee,
      profit,
      periodRefund,
      refundRate,
      netIn,
      unsettled,
      completion,
      todayAdded: rInfo?.added ?? null,
      todayReduced: rInfo?.reduced ?? null,
      beforeRefund: rInfo?.before ?? null,
      afterRefund: rInfo?.after ?? null,
      hasActivity: sColls.length > 0 || sProfits.length > 0 || (rInfo?.added ?? 0) > 0,
    }
  }).filter(row => row.hasActivity).sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name, 'zh-CN'))

  const totalNetIn = sum(storeRows, s => s.netIn)
  const totalUnsettled = sum(storeRows, s => s.unsettled)
  const totalPeriodRefund = sum(storeRows, s => s.periodRefund)
  const totalEligible = sum(collections, c => c.eligibleOrders)
  const totalSettled = sum(collections, c => c.settledOrders)
  const totalCompletion = totalEligible > 0 ? totalSettled / totalEligible : 0
  const totalPeriodRefundRate = overallPeriods.total.refundRate ?? 0
  const totalMiscNet = round(
    sum(collections, c => c.basicServiceFee)
    + sum(collections, c => c.afterSaleCompensation)
    + sum(collections, c => c.smallPayment)
    - sum(collections, c => c.appealReimbursement),
  )

  // Latest-day spec sales
  const specSummary = summarizeSpecSales(data, { clientId: client.id, startDate: lastDate, endDate: lastDate })
  const specRows = specSummary.rows
    .filter((row): row is typeof row & { quantity: number } => typeof row.quantity === 'number' && row.quantity > 0)
    .sort((a, b) => b.quantity - a.quantity || a.skuCode.localeCompare(b.skuCode, 'zh-CN'))

  // Today's backfilled original order-day refund changes across client stores
  const dayRefundChanges = stores.flatMap(store =>
    refundOrderDayChanges(data, today, store.id, 'added').map(item => ({ storeName: store.name, ...item })),
  ).sort((a, b) => b.added - a.added || b.orderDate.localeCompare(a.orderDate) || a.storeName.localeCompare(b.storeName, 'zh-CN'))

  const wb = XLSX.utils.book_new()

  // ==================== Sheet 1: 经营简报（8 列清爽版） ====================
  const ws1: XLSX.WorkSheet = {}
  const merges1: XLSX.Range[] = []
  const rh1: XLSX.RowInfo[] = []
  const MAX_C1 = 7

  setCell(ws1, 0, 0, `${client.name} · 经营简报`, {
    font: { name: 'Microsoft YaHei', sz: 15, bold: true, color: { rgb: C.white } },
    fill: { patternType: 'solid', fgColor: { rgb: C.navy } },
    alignment: { vertical: 'center', horizontal: 'left' },
  })
  for (let c = 1; c <= MAX_C1; c++) setCell(ws1, 0, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.navy } } })
  merges1.push({ s: { r: 0, c: 0 }, e: { r: 0, c: MAX_C1 } })
  rh1[0] = { hpt: 34 }

  const scopeSummary = productGroups.length > 1
    ? `${storeRows.length} 家店铺 · ${productGroups.length} 个产品`
    : `${storeRows.length} 家店铺`
  setCell(ws1, 1, 0, `统计周期：${firstDate} 至 ${lastDate}（${scopeSummary}）｜ 统一公式：实际盈亏 ＝ 有效销售额 − 货品成本 − 推广费 − 运营费`, {
    font: { name: 'Microsoft YaHei', sz: 9.5, color: { rgb: C.secondary } },
    fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } },
    alignment: { vertical: 'center', horizontal: 'left' },
  })
  for (let c = 1; c <= MAX_C1; c++) setCell(ws1, 1, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } } })
  merges1.push({ s: { r: 1, c: 0 }, e: { r: 1, c: MAX_C1 } })
  rh1[1] = { hpt: 22 }
  rh1[2] = { hpt: 12 }

  // Top 4 KPI Cards
  const latestMonth = overallPeriods.months[0]
  const latestWeek = overallPeriods.weeks[0]
  const card2UsesMonth = overallPeriods.months.length > 1
  const card2Data = card2UsesMonth ? latestMonth : latestWeek
  const card2Title = card2UsesMonth
    ? `${monthLabel(latestMonth.month)}累计实际盈亏`
    : `本周实际盈亏（${latestWeek.shortLabel}）`
  const card2Sub2 = card2UsesMonth
    ? `本周（${latestWeek.shortLabel}）盈亏 ${fmtSignedMoney(latestWeek.profit)}`
    : `${monthLabel(latestMonth.month)}累计盈亏 ${fmtSignedMoney(latestMonth.profit)}`

  const todayRefundBig = refundSummary.hasData && refundSummary.added != null ? fmtMoney(refundSummary.added) : '暂无新增记录'
  const todayRefundSub1 = `本期累计退款 ${fmtMoney(totalPeriodRefund)}（退款率 ${fmtPct(totalPeriodRefundRate)}）`
  const todayRefundSub2 = refundSummary.before != null && refundSummary.after != null
    ? `导入前 ${fmtMoney(refundSummary.before)} → 当前 ${fmtMoney(refundSummary.after)} · 见「退款追踪」`
    : '按原成交日回填 · 详情见「退款追踪」'

  const cards = [
    {
      title: `${latestDayPrefix}实际盈亏（${shortDate(lastDate)}）`,
      big: fmtSignedMoney(overallPeriods.latest.profit),
      bigColor: overallPeriods.latest.profit >= 0 ? C.green : C.red,
      sub1: `有效销售 ${fmtMoney(overallPeriods.latest.sales)}  ｜  利润率 ${fmtPct(overallPeriods.latest.margin)}`,
      sub2: `${latestDayPrefix}销量 ${overallPeriods.latest.qty.toLocaleString('en-US')} 件`,
      bg: C.softAmber,
      bColor: C.cardBorder,
    },
    {
      title: card2Title,
      big: fmtSignedMoney(card2Data.profit),
      bigColor: card2Data.profit >= 0 ? C.green : C.red,
      sub1: `有效销售 ${fmtMoney(card2Data.sales)}  ｜  利润率 ${fmtPct(card2Data.margin)}`,
      sub2: card2Sub2,
      bg: C.cardBg,
      bColor: C.cardBorder,
    },
    {
      title: `全期累计实际盈亏（${shortDate(firstDate)}~${shortDate(lastDate)}）`,
      big: fmtSignedMoney(overallPeriods.total.profit),
      bigColor: overallPeriods.total.profit >= 0 ? C.green : C.red,
      sub1: `有效销售 ${fmtMoney(overallPeriods.total.sales)}  ｜  利润率 ${fmtPct(overallPeriods.total.margin)}`,
      sub2: `已到账 ${fmtMoney(totalNetIn)} · 在途 ${fmtMoney(totalUnsettled)}`,
      bg: C.softBlue,
      bColor: C.cardBorder,
    },
    {
      title: '今日新增已确认已发货退款',
      big: todayRefundBig,
      bigColor: C.red,
      sub1: todayRefundSub1,
      sub2: todayRefundSub2,
      bg: C.refundCardBg,
      bColor: C.refundCardBorder,
    },
  ]

  rh1[3] = { hpt: 22 }
  rh1[4] = { hpt: 32 }
  rh1[5] = { hpt: 18 }
  rh1[6] = { hpt: 18 }
  cards.forEach((card, idx) => {
    const c1 = idx * 2
    const c2 = c1 + 1
    const putCardRow = (r: number, text: string, font: XLSX.CellStyle['font'], isTop: boolean, isBottom: boolean) => {
      setCell(ws1, r, c1, text, {
        font,
        fill: { patternType: 'solid', fgColor: { rgb: card.bg } },
        alignment: { vertical: 'center', horizontal: 'center' },
        border: cardBox(isTop, isBottom, true, false, card.bColor),
      })
      setCell(ws1, r, c2, '', {
        fill: { patternType: 'solid', fgColor: { rgb: card.bg } },
        border: cardBox(isTop, isBottom, false, true, card.bColor),
      })
      merges1.push({ s: { r, c: c1 }, e: { r, c: c2 } })
    }
    putCardRow(3, card.title, { name: 'Microsoft YaHei', sz: 9.5, bold: true, color: { rgb: idx === 3 ? C.red : C.secondary } }, true, false)
    putCardRow(4, card.big, { name: 'Microsoft YaHei', sz: 16, bold: true, color: { rgb: card.bigColor } }, false, false)
    putCardRow(5, card.sub1, { name: 'Microsoft YaHei', sz: 9, bold: idx === 3, color: { rgb: idx === 3 ? C.navy : C.secondary } }, false, false)
    putCardRow(6, card.sub2, { name: 'Microsoft YaHei', sz: 8.5, color: { rgb: C.muted } }, false, true)
  })
  rh1[7] = { hpt: 14 }

  // Section 1: 核心经营摘要（仅留关键节点，不堆历史周）
  let r1 = 8
  r1 = writeSecTitle(ws1, merges1, rh1, r1, '一、核心经营摘要（关键节点速览｜完整每周/分月走势见「周月趋势」页）', MAX_C1)
  r1 = writeHeader(ws1, rh1, r1, ['统计维度', '有效销量(件)', '有效销售额', '货品成本', '推广费', '运营费', '实际盈亏', '利润率'])

  const summaryItems: Array<{ label: string; d: PeriodSummary; bg: string; bold: boolean }> = [
    { label: `${latestDayPrefix}（${shortDate(lastDate)}）`, d: overallPeriods.latest, bg: C.softAmber, bold: true },
    { label: overallPeriods.weeks[0].label, d: overallPeriods.weeks[0], bg: C.white, bold: false },
  ]
  if (overallPeriods.weeks.length > 1) {
    summaryItems.push({ label: overallPeriods.weeks[1].label, d: overallPeriods.weeks[1], bg: C.stripe, bold: false })
  }
  overallPeriods.months.slice(0, 3).forEach((m, i) => {
    summaryItems.push({ label: m.label, d: m, bg: i % 2 === 0 ? C.white : C.stripe, bold: false })
  })
  summaryItems.push({
    label: `全期累计（${shortDate(firstDate)} 至 ${shortDate(lastDate)}）`,
    d: overallPeriods.total,
    bg: C.softBlue,
    bold: true,
  })

  summaryItems.forEach(item => {
    const d = item.d
    rh1[r1] = { hpt: 26 }
    const vals: Array<[string | number, string | undefined]> = [
      [item.label, undefined], [d.qty, intFmt], [d.sales, moneyFmt],
      [d.cost, moneyFmt], [d.promo, moneyFmt], [d.opFee, moneyFmt],
      [d.profit, moneyFmt], [d.margin, pctFmt],
    ]
    vals.forEach(([v, fmt], c) => {
      const isProfit = c === 6
      const isExpense = c === 3 || c === 4 || c === 5
      const cellBg = isProfit ? (d.profit >= 0 ? C.profitBgPos : C.profitBgNeg) : item.bg
      const color = isProfit ? (d.profit >= 0 ? C.green : C.red) : (isExpense && !item.bold ? C.secondary : C.text)
      setCell(ws1, r1, c, v, {
        font: { name: 'Microsoft YaHei', sz: 10, bold: item.bold || isProfit || c === 2, color: { rgb: color } },
        fill: { patternType: 'solid', fgColor: { rgb: cellBg } },
        border,
      }, fmt)
    })
    r1 += 1
  })

  rh1[r1] = { hpt: 14 }
  r1 += 1

  // Section 2: 分店铺经营、今日退款动态与回款进度
  r1 = writeSecTitle(ws1, merges1, rh1, r1, `二、分店铺经营、今日退款动态与回款进度（${firstDate} 至 ${lastDate}）`, MAX_C1)
  rh1[r1] = { hpt: 24 }
  const equationText = refundSummary.before != null && refundSummary.after != null && refundSummary.added != null
    ? `  今日退款动态：系统导入前累计 ${fmtMoney(refundSummary.before)}  →  当前累计 ${fmtMoney(refundSummary.after)}  ＝  今日确认新增 +${fmtMoney(refundSummary.added)}（按原成交日回填，逐日变化见「退款追踪」页）`
    : `  本期已发货退款合计 ${fmtMoney(totalPeriodRefund)}（综合退款率 ${fmtPct(totalPeriodRefundRate)}），按原订单成交日回填，详情见「退款追踪」页`
  setCell(ws1, r1, 0, equationText, {
    font: { name: 'Microsoft YaHei', sz: 9.5, bold: true, color: { rgb: C.red } },
    fill: { patternType: 'solid', fgColor: { rgb: C.refundCardBg } },
    border,
  })
  for (let c = 1; c <= MAX_C1; c++) setCell(ws1, r1, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.refundCardBg } }, border })
  merges1.push({ s: { r: r1, c: 0 }, e: { r: r1, c: MAX_C1 } })
  r1 += 1

  r1 = writeHeader(ws1, rh1, r1, ['店铺名称', '有效销售额', '实际盈亏', '今日新增退款', '本期累计退款', '退款率', '已到账净回款', '在途未回款(待签收)'])
  storeRows.forEach((s, i) => {
    const bg = i % 2 === 1 ? C.stripe : C.white
    rh1[r1] = { hpt: 26 }
    const vals: Array<[string | number, string | undefined]> = [
      [s.name, undefined], [s.sales, moneyFmt], [s.profit, moneyFmt],
      [s.todayAdded != null ? s.todayAdded : '—', s.todayAdded != null ? moneyFmt : undefined],
      [s.periodRefund, moneyFmt], [s.refundRate, pctFmt], [s.netIn, moneyFmt], [s.unsettled, moneyFmt],
    ]
    vals.forEach(([v, fmt], c) => {
      const isProfit = c === 2
      const isAdded = c === 3 && typeof s.todayAdded === 'number' && s.todayAdded > 0
      const cellBg = isProfit ? (s.profit >= 0 ? C.profitBgPos : C.profitBgNeg) : (isAdded ? C.refundCardBg : bg)
      const color = isProfit ? (s.profit >= 0 ? C.green : C.red) : (isAdded ? C.red : (c === 5 ? C.secondary : C.text))
      setCell(ws1, r1, c, v, {
        font: { name: 'Microsoft YaHei', sz: 10, bold: isProfit || isAdded || c === 1, color: { rgb: color } },
        fill: { patternType: 'solid', fgColor: { rgb: cellBg } },
        border,
      }, fmt)
    })
    r1 += 1
  })
  {
    rh1[r1] = { hpt: 26 }
    const totalLabel = storeRows.length > 1 ? `${storeRows.length}店合计` : '合计'
    const totalAddedVal: string | number = refundSummary.added != null ? refundSummary.added : '—'
    const vals: Array<[string | number, string | undefined]> = [
      [totalLabel, undefined], [overallPeriods.total.sales, moneyFmt], [overallPeriods.total.profit, moneyFmt],
      [totalAddedVal, typeof totalAddedVal === 'number' ? moneyFmt : undefined],
      [totalPeriodRefund, moneyFmt], [totalPeriodRefundRate, pctFmt], [totalNetIn, moneyFmt], [totalUnsettled, moneyFmt],
    ]
    vals.forEach(([v, fmt], c) => {
      const isProfit = c === 2
      const isAdded = c === 3 && typeof totalAddedVal === 'number' && totalAddedVal > 0
      const cellBg = isProfit ? (overallPeriods.total.profit >= 0 ? C.profitBgPos : C.profitBgNeg) : (isAdded ? C.refundCardBg : C.softBlue)
      const color = isProfit ? (overallPeriods.total.profit >= 0 ? C.green : C.red) : (isAdded ? C.red : C.text)
      setCell(ws1, r1, c, v, {
        font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: color } },
        fill: { patternType: 'solid', fgColor: { rgb: cellBg } },
        border,
      }, fmt)
    })
    r1 += 1
  }

  rh1[r1] = { hpt: 14 }
  r1 += 1

  // Section 3 (only for 2+ products): 分产品经营表现
  let nextSecNo = 3
  const cnNo = (n: number) => ['零', '一', '二', '三', '四', '五', '六'][n] || String(n)
  if (productGroups.length >= 2) {
    r1 = writeSecTitle(ws1, merges1, rh1, r1, `${cnNo(nextSecNo)}、分产品经营表现（全期 ${firstDate} 至 ${lastDate}｜分产品周走势见「周月趋势」页）`, MAX_C1)
    nextSecNo += 1
    r1 = writeHeader(ws1, rh1, r1, ['产品名称（费率）', '有效销售额', '销售占比', '货品成本', '推广费', '运营费', '实际盈亏', '利润率'])
    const totalProdSales = sum(productGroups, p => p.periods.total.sales)
    productGroups.forEach((p, i) => {
      const d = p.periods.total
      const bg = i % 2 === 1 ? C.stripe : C.white
      rh1[r1] = { hpt: 26 }
      const vals: Array<[string | number, string | undefined]> = [
        [`${p.name}（${p.rateLabel}）`, undefined], [d.sales, moneyFmt],
        [totalProdSales > 0 ? d.sales / totalProdSales : 0, pctFmt],
        [d.cost, moneyFmt], [d.promo, moneyFmt], [d.opFee, moneyFmt],
        [d.profit, moneyFmt], [d.margin, pctFmt],
      ]
      vals.forEach(([v, fmt], c) => {
        const isProfit = c === 6
        const isExpense = c === 3 || c === 4 || c === 5
        const cellBg = isProfit ? (d.profit >= 0 ? C.profitBgPos : C.profitBgNeg) : bg
        const color = isProfit ? (d.profit >= 0 ? C.green : C.red) : (isExpense ? C.secondary : C.text)
        setCell(ws1, r1, c, v, {
          font: { name: 'Microsoft YaHei', sz: 10, bold: isProfit || c === 1, color: { rgb: color } },
          fill: { patternType: 'solid', fgColor: { rgb: cellBg } },
          border,
        }, fmt)
      })
      r1 += 1
    })
    {
      const prodTotSales = sum(productGroups, p => p.periods.total.sales)
      const prodTotCost = sum(productGroups, p => p.periods.total.cost)
      const prodTotPromo = sum(productGroups, p => p.periods.total.promo)
      const prodTotOpFee = sum(productGroups, p => p.periods.total.opFee)
      const prodTotProfit = sum(productGroups, p => p.periods.total.profit)
      rh1[r1] = { hpt: 26 }
      const vals: Array<[string | number, string | undefined]> = [
        ['全产品合计', undefined], [prodTotSales, moneyFmt], [1, pctFmt],
        [prodTotCost, moneyFmt], [prodTotPromo, moneyFmt], [prodTotOpFee, moneyFmt],
        [prodTotProfit, moneyFmt], [prodTotSales > 0 ? prodTotProfit / prodTotSales : 0, pctFmt],
      ]
      vals.forEach(([v, fmt], c) => {
        const isProfit = c === 6
        const cellBg = isProfit ? (prodTotProfit >= 0 ? C.profitBgPos : C.profitBgNeg) : C.softBlue
        const color = isProfit ? (prodTotProfit >= 0 ? C.green : C.red) : C.text
        setCell(ws1, r1, c, v, {
          font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: color } },
          fill: { patternType: 'solid', fgColor: { rgb: cellBg } },
          border,
        }, fmt)
      })
      r1 += 1
    }
    rh1[r1] = { hpt: 14 }
    r1 += 1
  }

  // Section 4 (or 3): 最新日各规格销量明细
  r1 = writeSecTitle(ws1, merges1, rh1, r1, `${cnNo(nextSecNo)}、${latestDayPrefix}（${shortDate(lastDate)}）各规格销量明细（跨店合计，按销量降序）`, MAX_C1)
  nextSecNo += 1
  const specHdr: Array<[string, number, number, 'left' | 'right']> = [
    ['规格编码', 0, 1, 'left'],
    ['售卖规格', 2, 4, 'left'],
    [`${latestDayPrefix}销量(件)`, 5, 5, 'right'],
    ['销量占比', 6, 7, 'right'],
  ]
  specHdr.forEach(([title, c1, c2, align]) => {
    for (let c = c1; c <= c2; c++) {
      setCell(ws1, r1, c, c === c1 ? title : '', {
        font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: C.white } },
        fill: { patternType: 'solid', fgColor: { rgb: C.slate } },
        alignment: { vertical: 'center', horizontal: align },
        border,
      })
    }
    if (c2 > c1) merges1.push({ s: { r: r1, c: c1 }, e: { r: r1, c: c2 } })
  })
  rh1[r1] = { hpt: 25 }
  r1 += 1

  if (specRows.length > 0) {
    const specTotal = sum(specRows, s => s.quantity)
    specRows.forEach((row, idx) => {
      const bg = idx % 2 === 1 ? C.stripe : C.white
      rh1[r1] = { hpt: 23 }
      setCell(ws1, r1, 0, row.skuCode, { fill: { patternType: 'solid', fgColor: { rgb: bg } }, border })
      setCell(ws1, r1, 1, '', { fill: { patternType: 'solid', fgColor: { rgb: bg } }, border })
      merges1.push({ s: { r: r1, c: 0 }, e: { r: r1, c: 1 } })
      for (let c = 2; c <= 4; c++) setCell(ws1, r1, c, c === 2 ? row.specification : '', { fill: { patternType: 'solid', fgColor: { rgb: bg } }, border })
      merges1.push({ s: { r: r1, c: 2 }, e: { r: r1, c: 4 } })
      setCell(ws1, r1, 5, row.quantity, { font: { name: 'Microsoft YaHei', sz: 10, bold: idx < 3, color: { rgb: C.text } }, fill: { patternType: 'solid', fgColor: { rgb: bg } }, border }, intFmt)
      setCell(ws1, r1, 6, specTotal > 0 ? row.quantity / specTotal : 0, { fill: { patternType: 'solid', fgColor: { rgb: bg } }, border }, pctFmt)
      setCell(ws1, r1, 7, '', { fill: { patternType: 'solid', fgColor: { rgb: bg } }, border })
      merges1.push({ s: { r: r1, c: 6 }, e: { r: r1, c: 7 } })
      r1 += 1
    })
    rh1[r1] = { hpt: 25 }
    setCell(ws1, r1, 0, '合计', { font: { name: 'Microsoft YaHei', sz: 10, bold: true }, fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } }, border })
    setCell(ws1, r1, 1, '', { fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } }, border })
    merges1.push({ s: { r: r1, c: 0 }, e: { r: r1, c: 1 } })
    for (let c = 2; c <= 4; c++) setCell(ws1, r1, c, c === 2 ? `${latestDayPrefix}共 ${specRows.length} 个规格出单` : '', { font: { name: 'Microsoft YaHei', sz: 10, bold: true }, fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } }, border })
    merges1.push({ s: { r: r1, c: 2 }, e: { r: r1, c: 4 } })
    setCell(ws1, r1, 5, specTotal, { font: { name: 'Microsoft YaHei', sz: 10, bold: true }, fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } }, border }, intFmt)
    setCell(ws1, r1, 6, 1, { font: { name: 'Microsoft YaHei', sz: 10, bold: true }, fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } }, border }, pctFmt)
    setCell(ws1, r1, 7, '', { fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } }, border })
    merges1.push({ s: { r: r1, c: 6 }, e: { r: r1, c: 7 } })
    r1 += 1
  } else {
    rh1[r1] = { hpt: 24 }
    const emptySpecText = extra?.complete === false
      ? '轻量秒开模式暂不含逐单规格明细；如需查看最新日规格销量，请在「经营结算」加载完成后导出。'
      : `${lastDate} 暂无可展示的规格明细记录`
    setCell(ws1, r1, 0, emptySpecText, { font: { name: 'Microsoft YaHei', sz: 9.5, color: { rgb: C.muted } }, fill: { patternType: 'solid', fgColor: { rgb: C.stripe } }, border })
    for (let c = 1; c <= MAX_C1; c++) setCell(ws1, r1, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.stripe } }, border })
    merges1.push({ s: { r: r1, c: 0 }, e: { r: r1, c: MAX_C1 } })
    r1 += 1
  }

  rh1[r1] = { hpt: 12 }
  r1 += 1

  // Optional Section: 店铺履约扣款（无单号：延迟发货 / 虚假发货 / 缺货，独立列示）
  const fulfillmentRows = filterStoreFulfillmentDeductions(data, {
    storeIds,
    startDate: options.startDate || undefined,
    endDate: options.endDate || undefined,
  })
  const fulfillmentTotals = summarizeFulfillmentTotals(fulfillmentRows)
  const hasFulfillmentDeductions = fulfillmentRows.length > 0 && Math.abs(fulfillmentTotals.netDeduction) > 0.0001
  if (hasFulfillmentDeductions) {
    const fulfillmentSummaryText = formatFulfillmentCategorySummary(fulfillmentRows)
    const adjustedNetProfit = round(overallPeriods.total.profit - fulfillmentTotals.netDeduction)
    const adjustedMargin = overallPeriods.total.sales > 0 ? adjustedNetProfit / overallPeriods.total.sales : 0
    r1 = writeSecTitle(ws1, merges1, rh1, r1, `${cnNo(nextSecNo)}、店铺履约扣款（无单号独立列示：延迟发货 / 虚假发货 / 缺货）`, MAX_C1)
    nextSecNo += 1
    const fHdr: Array<[string, number, number, 'left' | 'right']> = [
      ['项目', 0, 1, 'left'],
      ['笔数 / 利润率', 2, 2, 'right'],
      ['金额（元）', 3, 3, 'right'],
      ['分类拆分与说明', 4, 7, 'left'],
    ]
    fHdr.forEach(([title, c1, c2, align]) => {
      for (let c = c1; c <= c2; c++) {
        setCell(ws1, r1, c, c === c1 ? title : '', {
          font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: C.white } },
          fill: { patternType: 'solid', fgColor: { rgb: C.slate } },
          alignment: { vertical: 'center', horizontal: align },
          border,
        })
      }
      if (c2 > c1) merges1.push({ s: { r: r1, c: c1 }, e: { r: r1, c: c2 } })
    })
    rh1[r1] = { hpt: 25 }
    r1 += 1

    // Row 1: 店铺履约扣款合计
    rh1[r1] = { hpt: 26 }
    setCell(ws1, r1, 0, '店铺履约扣款合计', { font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: C.red } }, fill: { patternType: 'solid', fgColor: { rgb: C.refundCardBg } }, border })
    setCell(ws1, r1, 1, '', { fill: { patternType: 'solid', fgColor: { rgb: C.refundCardBg } }, border })
    merges1.push({ s: { r: r1, c: 0 }, e: { r: r1, c: 1 } })
    setCell(ws1, r1, 2, `${fulfillmentTotals.count} 笔`, { font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: C.red } }, fill: { patternType: 'solid', fgColor: { rgb: C.refundCardBg } }, alignment: { vertical: 'center', horizontal: 'right' }, border })
    setCell(ws1, r1, 3, -fulfillmentTotals.netDeduction, { font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: C.red } }, fill: { patternType: 'solid', fgColor: { rgb: C.refundCardBg } }, border }, moneyFmt)
    for (let c = 4; c <= 7; c++) {
      setCell(ws1, r1, c, c === 4 ? (fulfillmentSummaryText || '无商户订单号的店铺履约扣款') : '', {
        font: { name: 'Microsoft YaHei', sz: 9.5, color: { rgb: C.secondary } },
        fill: { patternType: 'solid', fgColor: { rgb: C.refundCardBg } },
        alignment: { vertical: 'center', horizontal: 'left' },
        border,
      })
    }
    merges1.push({ s: { r: r1, c: 4 }, e: { r: r1, c: 7 } })
    r1 += 1

    // Row 2: 扣减履约扣款后参考净盈亏
    const adjBg = adjustedNetProfit >= 0 ? C.profitBgPos : C.profitBgNeg
    const adjColor = adjustedNetProfit >= 0 ? C.green : C.red
    rh1[r1] = { hpt: 27 }
    setCell(ws1, r1, 0, '扣减履约扣款后参考净盈亏', { font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: C.navy } }, fill: { patternType: 'solid', fgColor: { rgb: adjBg } }, border })
    setCell(ws1, r1, 1, '', { fill: { patternType: 'solid', fgColor: { rgb: adjBg } }, border })
    merges1.push({ s: { r: r1, c: 0 }, e: { r: r1, c: 1 } })
    setCell(ws1, r1, 2, adjustedMargin, { font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: adjColor } }, fill: { patternType: 'solid', fgColor: { rgb: adjBg } }, border }, pctFmt)
    setCell(ws1, r1, 3, adjustedNetProfit, { font: { name: 'Microsoft YaHei', sz: 10.5, bold: true, color: { rgb: adjColor } }, fill: { patternType: 'solid', fgColor: { rgb: adjBg } }, border }, moneyFmt)
    for (let c = 4; c <= 7; c++) {
      setCell(
        ws1,
        r1,
        c,
        c === 4 ? `＝ 全期实际盈亏（${fmtMoney(overallPeriods.total.profit)}） − 店铺履约扣款（${fmtMoney(fulfillmentTotals.netDeduction)}）；独立列示，不影响上方单品与运营利润率` : '',
        {
          font: { name: 'Microsoft YaHei', sz: 9.5, color: { rgb: C.secondary } },
          fill: { patternType: 'solid', fgColor: { rgb: adjBg } },
          alignment: { vertical: 'center', horizontal: 'left' },
          border,
        },
      )
    }
    merges1.push({ s: { r: r1, c: 4 }, e: { r: r1, c: 7 } })
    r1 += 1

    rh1[r1] = { hpt: 12 }
    r1 += 1
  }

  // 3 plain-Chinese notes (ZERO mention of 退款资金待核对)
  const rateDesc = productGroups.length === 1
    ? `运营费率 ${productGroups[0].rateLabel}`
    : productGroups.map(p => `${p.name} ${p.rateLabel}`).join('、')
  const todayRefundNote = refundSummary.added != null
    ? `今天新确认的已发货退款（${fmtMoney(refundSummary.added)}）已自动回填到对应历史成交日，不重复扣减，详情见「退款追踪」页。`
    : '后续发生的已发货退款会自动回填到原订单成交日，近几天利润会随签收微调，详情见「退款追踪」页。'
  const miscNote = Math.abs(totalMiscNet) > 0.005
    ? `；另有平台杂项（技术服务费、售后补偿、小额打款及申诉补回）净扣 ${fmtMoney(totalMiscNet)} 单独备查。`
    : '。'
  const notes = [
    '口径说明（3 句话看懂本表）：',
    `1. 实际盈亏 ＝ 有效销售额 − 货品成本 − 推广费 − 运营费（${rateDesc}），各页口径完全统一。`,
    `2. 退款按原成交日回填：${todayRefundNote}`,
    `3. 在途未回款（${fmtMoney(totalUnsettled)}）为买家待确认收货的平台担保货款，签收后陆续到账，不属于亏损${miscNote}`,
  ]
  notes.forEach((line, i) => {
    rh1[r1] = { hpt: i === 0 ? 22 : 21 }
    setCell(ws1, r1, 0, line, {
      font: { name: 'Microsoft YaHei', sz: 9.5, bold: i === 0, color: { rgb: i === 0 ? C.navy : C.secondary } },
      fill: { patternType: 'solid', fgColor: { rgb: C.softTeal } },
      alignment: { vertical: 'center', horizontal: 'left' },
    })
    for (let c = 1; c <= MAX_C1; c++) setCell(ws1, r1, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.softTeal } } })
    merges1.push({ s: { r: r1, c: 0 }, e: { r: r1, c: MAX_C1 } })
    r1 += 1
  })

  ws1['!merges'] = merges1
  ws1['!rows'] = rh1
  ws1['!cols'] = [
    { wch: 28 }, { wch: 15 }, { wch: 15 }, { wch: 15 },
    { wch: 15 }, { wch: 14 }, { wch: 16 }, { wch: 20 },
  ]
  ws1['!sheetViews'] = [{ showGridLines: false }]
  ws1['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: r1 - 1, c: MAX_C1 } })
  XLSX.utils.book_append_sheet(wb, ws1, '经营简报')

  // ==================== Sheet 2: 退款追踪（1:1 复刻工作台，隐藏内部待核对） ====================
  const wsR: XLSX.WorkSheet = {}
  const mergesR: XLSX.Range[] = []
  const rhR: XLSX.RowInfo[] = []
  const MAX_CR = 7

  setCell(wsR, 0, 0, `${client.name} · 今日新增已确认已发货退款追踪`, {
    font: { name: 'Microsoft YaHei', sz: 14, bold: true, color: { rgb: C.white } },
    fill: { patternType: 'solid', fgColor: { rgb: C.navy } },
    alignment: { vertical: 'center', horizontal: 'left' },
  })
  for (let c = 1; c <= MAX_CR; c++) setCell(wsR, 0, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.navy } } })
  mergesR.push({ s: { r: 0, c: 0 }, e: { r: 0, c: MAX_CR } })
  rhR[0] = { hpt: 32 }

  setCell(wsR, 1, 0, `观察日期：${today} ｜ 退款先匹配原订单、退款成功的已发货售后记录及资金记录，再按原成交日回填；当天多次导入合并去重，不重复增加。`, {
    font: { name: 'Microsoft YaHei', sz: 9.5, color: { rgb: C.secondary } },
    fill: { patternType: 'solid', fgColor: { rgb: C.refundCardBg } },
    alignment: { vertical: 'center', horizontal: 'left' },
  })
  for (let c = 1; c <= MAX_CR; c++) setCell(wsR, 1, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.refundCardBg } } })
  mergesR.push({ s: { r: 1, c: 0 }, e: { r: 1, c: MAX_CR } })
  rhR[1] = { hpt: 22 }
  rhR[2] = { hpt: 12 }

  const eqCards = [
    { t: '导入前累计（今日基准）', v: refundSummary.before != null ? fmtMoney(refundSummary.before) : '暂无基准', color: C.text, bg: C.cardBg, b: C.cardBorder },
    { t: '导入后累计（系统当前）', v: refundSummary.after != null ? fmtMoney(refundSummary.after) : fmtMoney(totalPeriodRefund), color: C.navy, bg: C.softBlue, b: C.cardBorder },
    { t: '今日确认新增（正向合计）', v: refundSummary.added != null ? `+${fmtMoney(refundSummary.added)}` : '暂无记录', color: C.red, bg: C.refundCardBg, b: C.refundCardBorder },
    { t: '本期综合已发货退款率', v: fmtPct(totalPeriodRefundRate), color: C.secondary, bg: C.cardBg, b: C.cardBorder },
  ]
  rhR[3] = { hpt: 22 }
  rhR[4] = { hpt: 30 }
  eqCards.forEach((ec, i) => {
    const c1 = i * 2
    const c2 = c1 + 1
    setCell(wsR, 3, c1, ec.t, {
      font: { name: 'Microsoft YaHei', sz: 9.5, bold: true, color: { rgb: C.secondary } },
      fill: { patternType: 'solid', fgColor: { rgb: ec.bg } },
      alignment: { vertical: 'center', horizontal: 'center' },
      border: cardBox(true, false, true, false, ec.b),
    })
    setCell(wsR, 3, c2, '', { fill: { patternType: 'solid', fgColor: { rgb: ec.bg } }, border: cardBox(true, false, false, true, ec.b) })
    mergesR.push({ s: { r: 3, c: c1 }, e: { r: 3, c: c2 } })
    setCell(wsR, 4, c1, ec.v, {
      font: { name: 'Microsoft YaHei', sz: 15, bold: true, color: { rgb: ec.color } },
      fill: { patternType: 'solid', fgColor: { rgb: ec.bg } },
      alignment: { vertical: 'center', horizontal: 'center' },
      border: cardBox(false, true, true, false, ec.b),
    })
    setCell(wsR, 4, c2, '', { fill: { patternType: 'solid', fgColor: { rgb: ec.bg } }, border: cardBox(false, true, false, true, ec.b) })
    mergesR.push({ s: { r: 4, c: c1 }, e: { r: 4, c: c2 } })
  })
  rhR[5] = { hpt: 14 }

  let rR = 6
  rR = writeSecTitle(wsR, mergesR, rhR, rR, '一、分店铺退款汇总（按今日确认新增降序）', MAX_CR)
  rR = writeHeader(wsR, rhR, rR, ['店铺名称', '今日确认新增', '今日调减', '导入前累计', '当前系统累计', '本期累计退款', '本期退款率', '回款完成率'])
  const sortedRefundStores = [...storeRows].sort((a, b) => (b.todayAdded ?? -1) - (a.todayAdded ?? -1) || b.periodRefund - a.periodRefund || a.name.localeCompare(b.name, 'zh-CN'))
  sortedRefundStores.forEach((s, i) => {
    const bg = i % 2 === 1 ? C.stripe : C.white
    rhR[rR] = { hpt: 25 }
    const vals: Array<[string | number, string | undefined]> = [
      [s.name, undefined],
      [s.todayAdded != null ? s.todayAdded : '—', s.todayAdded != null ? moneyFmt : undefined],
      [s.todayReduced != null ? s.todayReduced : '—', s.todayReduced != null ? moneyFmt : undefined],
      [s.beforeRefund != null ? s.beforeRefund : '—', s.beforeRefund != null ? moneyFmt : undefined],
      [s.afterRefund != null ? s.afterRefund : '—', s.afterRefund != null ? moneyFmt : undefined],
      [s.periodRefund, moneyFmt],
      [s.refundRate, pctFmt],
      [s.completion, pctFmt],
    ]
    vals.forEach(([v, fmt], c) => {
      const isAdded = c === 1 && typeof s.todayAdded === 'number' && s.todayAdded > 0
      setCell(wsR, rR, c, v, {
        font: { name: 'Microsoft YaHei', sz: 10, bold: isAdded || c === 5, color: { rgb: isAdded ? C.red : C.text } },
        fill: { patternType: 'solid', fgColor: { rgb: isAdded ? C.refundCardBg : bg } },
        border,
      }, fmt)
    })
    rR += 1
  })
  {
    rhR[rR] = { hpt: 25 }
    const vals: Array<[string | number, string | undefined]> = [
      ['全部店铺合计', undefined],
      [refundSummary.added != null ? refundSummary.added : '—', refundSummary.added != null ? moneyFmt : undefined],
      [refundSummary.reduced != null ? refundSummary.reduced : '—', refundSummary.reduced != null ? moneyFmt : undefined],
      [refundSummary.before != null ? refundSummary.before : '—', refundSummary.before != null ? moneyFmt : undefined],
      [refundSummary.after != null ? refundSummary.after : '—', refundSummary.after != null ? moneyFmt : undefined],
      [totalPeriodRefund, moneyFmt],
      [totalPeriodRefundRate, pctFmt],
      [totalCompletion, pctFmt],
    ]
    vals.forEach(([v, fmt], c) => {
      const isAdded = c === 1 && typeof refundSummary.added === 'number' && refundSummary.added > 0
      setCell(wsR, rR, c, v, {
        font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: isAdded ? C.red : C.text } },
        fill: { patternType: 'solid', fgColor: { rgb: isAdded ? C.refundCardBg : C.softBlue } },
        border,
      }, fmt)
    })
    rR += 1
  }

  rhR[rR] = { hpt: 14 }
  rR += 1
  rR = writeSecTitle(wsR, mergesR, rhR, rR, `二、今日（${today}）新增退款 → 回填原成交日明细（按今日新增降序）`, MAX_CR)
  rR = writeHeader(wsR, rhR, rR, ['店铺名称', '原成交日', '当日订单成交额', '变化前退款', '变化后退款', '今日新增', '该日退款率', '回款完成率'])
  if (dayRefundChanges.length > 0) {
    dayRefundChanges.forEach((item, i) => {
      const bg = i % 2 === 1 ? C.stripe : C.white
      rhR[rR] = { hpt: 24 }
      const vals: Array<[string | number, string | undefined]> = [
        [item.storeName, undefined],
        [item.orderDate, undefined],
        [item.originalSales != null ? item.originalSales : '—', item.originalSales != null ? moneyFmt : undefined],
        [item.before, moneyFmt],
        [item.after, moneyFmt],
        [item.added, moneyFmt],
        [item.refundRate != null ? item.refundRate : '—', item.refundRate != null ? pctFmt : undefined],
        [item.completionRate != null ? item.completionRate : '—', item.completionRate != null ? pctFmt : undefined],
      ]
      vals.forEach(([v, fmt], c) => {
        const isAdded = c === 5 && item.added > 0
        setCell(wsR, rR, c, v, {
          font: { name: 'Microsoft YaHei', sz: 10, bold: isAdded, color: { rgb: isAdded ? C.red : C.text } },
          fill: { patternType: 'solid', fgColor: { rgb: isAdded ? C.refundCardBg : bg } },
          border,
        }, fmt)
      })
      rR += 1
    })
  } else {
    rhR[rR] = { hpt: 25 }
    setCell(wsR, rR, 0, '今日暂无观察到逐日新增回填的已发货退款记录。', {
      font: { name: 'Microsoft YaHei', sz: 9.5, color: { rgb: C.muted } },
      fill: { patternType: 'solid', fgColor: { rgb: C.stripe } },
      border,
    })
    for (let c = 1; c <= MAX_CR; c++) setCell(wsR, rR, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.stripe } }, border })
    mergesR.push({ s: { r: rR, c: 0 }, e: { r: rR, c: MAX_CR } })
    rR += 1
  }

  wsR['!merges'] = mergesR
  wsR['!rows'] = rhR
  wsR['!cols'] = [
    { wch: 24 }, { wch: 15 }, { wch: 15 }, { wch: 15 },
    { wch: 15 }, { wch: 15 }, { wch: 13 }, { wch: 13 },
  ]
  wsR['!sheetViews'] = [{ showGridLines: false }]
  wsR['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rR - 1, c: MAX_CR } })
  XLSX.utils.book_append_sheet(wb, wsR, '退款追踪')

  // ==================== Sheet 3: 周月趋势（全盘 + 多产品分块，完整每周/分月/累计） ====================
  const ws2: XLSX.WorkSheet = {}
  const merges2: XLSX.Range[] = []
  const rh2: XLSX.RowInfo[] = []
  const MAX_C2 = 9

  const trendHeading = productGroups.length >= 2
    ? `${client.name} · 周月趋势（全盘及各产品：每周 / 分月 / 累计）`
    : `${client.name} · 周月趋势（每周 / 分月 / 累计）`
  setCell(ws2, 0, 0, trendHeading, {
    font: { name: 'Microsoft YaHei', sz: 14, bold: true, color: { rgb: C.white } },
    fill: { patternType: 'solid', fgColor: { rgb: C.navy } },
    alignment: { vertical: 'center', horizontal: 'left' },
  })
  for (let c = 1; c <= MAX_C2; c++) setCell(ws2, 0, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.navy } } })
  merges2.push({ s: { r: 0, c: 0 }, e: { r: 0, c: MAX_C2 } })
  rh2[0] = { hpt: 32 }

  setCell(ws2, 1, 0, '完整历史每周（自然周：周一至周日，从新到旧）与分月走势统一放在本页，首页保持清爽不拥挤。', {
    font: { name: 'Microsoft YaHei', sz: 9.5, color: { rgb: C.secondary } },
    fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } },
    alignment: { vertical: 'center', horizontal: 'left' },
  })
  for (let c = 1; c <= MAX_C2; c++) setCell(ws2, 1, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } } })
  merges2.push({ s: { r: 1, c: 0 }, e: { r: 1, c: MAX_C2 } })
  rh2[1] = { hpt: 22 }
  rh2[2] = { hpt: 12 }

  const writeTrendRow = (ws: XLSX.WorkSheet, rh: XLSX.RowInfo[], row: number, label: string, d: PeriodSummary, bg: string, bold = false) => {
    rh[row] = { hpt: 24 }
    const vals: Array<[string | number, string | undefined]> = [
      [label, undefined], [d.qty, intFmt], [d.sales, moneyFmt], [d.cost, moneyFmt],
      [d.promo, moneyFmt], [d.opFee, moneyFmt], [d.profit, moneyFmt],
      [d.margin, pctFmt], [d.roi != null ? d.roi : '—', d.roi != null ? roiFmt : undefined],
      [d.refundRate != null ? d.refundRate : '—', d.refundRate != null ? pctFmt : undefined],
    ]
    vals.forEach(([v, fmt], c) => {
      const isProfit = c === 6
      const isExpense = c === 3 || c === 4 || c === 5
      const cellBg = isProfit ? (d.profit >= 0 ? C.profitBgPos : C.profitBgNeg) : bg
      const color = isProfit ? (d.profit >= 0 ? C.green : C.red) : (isExpense && !bold ? C.secondary : C.text)
      setCell(ws, row, c, v, {
        font: { name: 'Microsoft YaHei', sz: 10, bold: bold || isProfit, color: { rgb: color } },
        fill: { patternType: 'solid', fgColor: { rgb: cellBg } },
        border,
      }, fmt)
    })
    return row + 1
  }

  let r2 = 3
  const trendBlocks: Array<{ title: string; data: PeriodBundle; totalLabel: string }> = [
    {
      title: productGroups.length >= 2 ? `一、全盘每周与分月走势（${productGroups.length} 个产品合并）` : '一、全盘每周与分月走势',
      data: overallPeriods,
      totalLabel: `全期合计（${shortDate(firstDate)} 至 ${shortDate(lastDate)}）`,
    },
    ...(productGroups.length >= 2
      ? productGroups.map((p, idx) => ({
        title: `${cnNo(idx + 2)}、${p.name}（运营费率 ${p.rateLabel}）`,
        data: p.periods,
        totalLabel: `${p.name} · 全期合计`,
      }))
      : []),
  ]
  trendBlocks.forEach(blk => {
    r2 = writeSecTitle(ws2, merges2, rh2, r2, blk.title, MAX_C2)
    r2 = writeHeader(ws2, rh2, r2, ['周期维度', '有效销量(件)', '有效销售额', '货品成本', '推广费', '运营费', '实际盈亏', '利润率', '推广ROI', '退款率'])
    r2 = writeTrendRow(ws2, rh2, r2, `${latestDayPrefix}（${shortDate(lastDate)}）`, blk.data.latest, C.softAmber, true)
    blk.data.weeks.forEach((w, i) => {
      r2 = writeTrendRow(ws2, rh2, r2, w.label, w, i % 2 === 1 ? C.stripe : C.white, i === 0)
    })
    blk.data.months.forEach(m => {
      r2 = writeTrendRow(ws2, rh2, r2, m.label, m, C.softTeal, true)
    })
    r2 = writeTrendRow(ws2, rh2, r2, blk.totalLabel, blk.data.total, C.softBlue, true)
    rh2[r2] = { hpt: 16 }
    r2 += 1
  })

  ws2['!merges'] = merges2
  ws2['!rows'] = rh2
  ws2['!cols'] = [
    { wch: 28 }, { wch: 13 }, { wch: 14 }, { wch: 13 }, { wch: 13 },
    { wch: 12 }, { wch: 14 }, { wch: 11 }, { wch: 11 }, { wch: 11 },
  ]
  ws2['!sheetViews'] = [{ showGridLines: false }]
  ws2['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: r2 - 1, c: MAX_C2 } })
  XLSX.utils.book_append_sheet(wb, ws2, '周月趋势')

  // ==================== Sheet 4: 每日经营明细（按日从新到旧竖排） ====================
  const ws3: XLSX.WorkSheet = {}
  const merges3: XLSX.Range[] = []
  const rh3: XLSX.RowInfo[] = []

  setCell(ws3, 0, 0, `${client.name} · 每日经营明细（按日期从新到旧）`, {
    font: { name: 'Microsoft YaHei', sz: 14, bold: true, color: { rgb: C.white } },
    fill: { patternType: 'solid', fgColor: { rgb: C.navy } },
    alignment: { vertical: 'center', horizontal: 'left' },
  })
  for (let c = 1; c <= MAX_C2; c++) setCell(ws3, 0, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.navy } } })
  merges3.push({ s: { r: 0, c: 0 }, e: { r: 0, c: MAX_C2 } })
  rh3[0] = { hpt: 32 }

  setCell(ws3, 1, 0, '按日期从新到旧竖排，附全期合计与分月小计；口径与「经营简报」完全一致。', {
    font: { name: 'Microsoft YaHei', sz: 9.5, color: { rgb: C.secondary } },
    fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } },
    alignment: { vertical: 'center', horizontal: 'left' },
  })
  for (let c = 1; c <= MAX_C2; c++) setCell(ws3, 1, c, '', { fill: { patternType: 'solid', fgColor: { rgb: C.softBlue } } })
  merges3.push({ s: { r: 1, c: 0 }, e: { r: 1, c: MAX_C2 } })
  rh3[1] = { hpt: 22 }

  let r3 = writeHeader(ws3, rh3, 2, ['成交日期', '有效销量(件)', '有效销售额', '货品成本', '推广费', '运营费', '实际盈亏', '利润率', '推广ROI', '退款率'])
  r3 = writeTrendRow(ws3, rh3, r3, `全期合计（${shortDate(firstDate)} 至 ${shortDate(lastDate)}）`, overallPeriods.total, C.softBlue, true)
  overallPeriods.months.forEach((m, mIdx) => {
    r3 = writeTrendRow(ws3, rh3, r3, `${monthLabel(m.month)}小计（${shortDate(m.start)} 至 ${shortDate(m.end)}）`, m, C.softTeal, true)
    const monthDays = overallDays.filter(d => monthKey(d.date) === m.month).reverse()
    monthDays.forEach((d, dIdx) => {
      const isLatest = mIdx === 0 && dIdx === 0
      r3 = writeTrendRow(ws3, rh3, r3, d.date, d, isLatest ? C.softAmber : (dIdx % 2 === 1 ? C.stripe : C.white), isLatest)
    })
  })

  ws3['!merges'] = merges3
  ws3['!rows'] = rh3
  ws3['!cols'] = [
    { wch: 24 }, { wch: 13 }, { wch: 14 }, { wch: 13 }, { wch: 13 },
    { wch: 12 }, { wch: 14 }, { wch: 11 }, { wch: 11 }, { wch: 11 },
  ]
  ws3['!sheetViews'] = [{ showGridLines: false }]
  ws3['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: r3 - 1, c: MAX_C2 } })
  XLSX.utils.book_append_sheet(wb, ws3, '每日经营明细')

  const filename = `${safeFilename(client.name)}_甲方简版经营日报_${firstDate}_${lastDate}.xlsx`
  return { workbook: wb, filename }
}

export function exportClientBriefWorkbook(
  data: WorkbenchData,
  options: SettlementExportOptions,
  now = new Date().toISOString(),
  extra?: { complete?: boolean },
) {
  const { workbook, filename } = buildClientBriefWorkbook(data, options, now, extra)
  XLSX.writeFile(workbook, filename)
  return filename
}

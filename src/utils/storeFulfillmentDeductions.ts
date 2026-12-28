import JSZip from 'jszip'
import * as XLSX from '@e965/xlsx'
import type { WorkbenchData } from '../types/models'
import { reportFingerprint } from './pddLedger'

export type StoreFulfillmentDeduction = {
  key: string
  storeId: string
  date: string
  occurredAt: string
  businessCode: string
  businessName: string
  accountType: string
  income: number
  expense: number
}

export type StoreFulfillmentDeductionState = {
  version: 1
  records: StoreFulfillmentDeduction[]
}

export type FulfillmentCategorySummary = {
  key: string
  businessCode: string
  businessName: string
  accountType: string
  deductionCount: number
  deduction: number
  reimbursementCount: number
  reimbursement: number
  netDeduction: number
}

export type FulfillmentDaySummary = {
  date: string
  count: number
  delayed: number
  fake: number
  outOfStock: number
  other: number
  deduction: number
  reimbursement: number
  netDeduction: number
  items: StoreFulfillmentDeduction[]
}

export type FulfillmentTotals = {
  count: number
  delayed: number
  fake: number
  outOfStock: number
  other: number
  deduction: number
  reimbursement: number
  netDeduction: number
}

type ExtendedData = WorkbenchData & {
  storeFulfillmentDeductions?: StoreFulfillmentDeductionState
}

const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
const text = (value: unknown) => (value == null ? '' : String(value).replace(/\t/g, '').trim())
const amount = (value: unknown) => round(Number(text(value).replace(/[,¥￥]/g, '')) || 0)

function dateText(value: unknown): string {
  if (value instanceof Date) return value.toLocaleDateString('sv-SE')
  const raw = text(value).replace(/\//g, '-').replace(/年|月/g, '-').replace(/日/g, '')
  const match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  return match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : ''
}

function cellValue(value: unknown): string | number {
  if (value instanceof Date) return `${value.toLocaleDateString('sv-SE')} ${value.toTimeString().slice(0, 8)}`
  return typeof value === 'number' ? value : text(value)
}

function parseBusiness(business: string, accountType: string) {
  const split = business.indexOf('|')
  const businessCode = (split >= 0 ? business.slice(0, split) : '').trim()
  const fullName = (split >= 0 ? business.slice(split + 1) : business).trim()
  const businessName = (fullName.includes('-') ? fullName.slice(fullName.indexOf('-') + 1) : fullName) || accountType || '未识别业务'
  return { businessCode, businessName }
}

const EXCLUDED_KEYWORDS = [
  '提现', '充值', '资金划转', '转账',
  '推广消耗', '广告消耗', '推广实际扣费', '广告实际扣费', '推广费扣款', '广告费扣款',
  '技术服务费',
]

const FULFILLMENT_CODES = new Set(['0040004', '0040005', '0040006'])
const FULFILLMENT_KEYWORDS = ['延迟发货', '虚假发货', '虚假轨迹', '缺货']

export function isOrderlessFulfillmentDeduction(
  orderId: string,
  accountType: string,
  businessDescription: string,
  income: number,
  expense: number,
): boolean {
  if (/^\d{6}-\d+$/.test(text(orderId))) return false
  if (income === 0 && expense === 0) return false
  const cleanType = text(accountType)
  const cleanDesc = text(businessDescription)
  const combined = `${cleanType}|${cleanDesc}`
  const code = cleanDesc.split('|', 1)[0].trim()

  if (EXCLUDED_KEYWORDS.some(word => combined.includes(word))) return false
  if (/^(001|002|003|008)/.test(code)) return false

  if (FULFILLMENT_CODES.has(code) || FULFILLMENT_KEYWORDS.some(word => combined.includes(word))) return true
  if (expense < 0 && (/^004/.test(code) || cleanType === '扣款')) return true
  return false
}

export function fulfillmentBucket(row: Pick<StoreFulfillmentDeduction, 'businessCode' | 'businessName'>): 'delayed' | 'fake' | 'outOfStock' | 'other' {
  if (row.businessCode === '0040004' || row.businessName.includes('延迟发货')) return 'delayed'
  if (row.businessCode === '0040005' || row.businessName.includes('虚假发货') || row.businessName.includes('虚假轨迹')) return 'fake'
  if (row.businessCode === '0040006' || row.businessName.includes('缺货')) return 'outOfStock'
  return 'other'
}

export function getStoreFulfillmentDeductionState(data: WorkbenchData): StoreFulfillmentDeductionState | null {
  const raw = (data as ExtendedData).storeFulfillmentDeductions
  if (!raw || typeof raw !== 'object' || raw.version !== 1 || !Array.isArray(raw.records)) return null
  return raw
}

export function getStoreFulfillmentDeductions(data: WorkbenchData): StoreFulfillmentDeduction[] {
  return getStoreFulfillmentDeductionState(data)?.records || []
}

export function parseOrderlessFulfillmentDeductionsFromTable(storeId: string, table: unknown[][]): StoreFulfillmentDeduction[] {
  if (!storeId) return []
  const headerIndex = table.slice(0, 30).findIndex(row => {
    const set = new Set(row.map(text))
    return set.has('商户订单号') && set.has('发生时间')
  })
  if (headerIndex < 0) return []
  const headers = table[headerIndex].map(text)
  const result = new Map<string, StoreFulfillmentDeduction>()
  const ordinals = new Map<string, number>()

  for (const rawRow of table.slice(headerIndex + 1)) {
    if (!rawRow.some(cell => text(cell))) continue
    const row = Object.fromEntries(headers.map((header, idx) => [header, cellValue(rawRow[idx])])) as Record<string, string | number>
    const orderId = text(row['商户订单号'])
    const occurredAt = text(row['发生时间'])
    const date = dateText(occurredAt)
    if (!date) continue
    const income = amount(row['收入金额（+元）'])
    const expense = amount(row['支出金额（-元）'])
    const accountType = text(row['账务类型'])
    const remark = text(row['备注'])
    const businessDescription = text(row['业务描述'])
    if (!isOrderlessFulfillmentDeduction(orderId, accountType, businessDescription, income, expense)) continue

    const { businessCode, businessName } = parseBusiness(businessDescription, accountType)
    const sig = JSON.stringify([orderId, occurredAt, income.toFixed(2), expense.toFixed(2), accountType, remark, businessDescription])
    const ordinal = (ordinals.get(sig) || 0) + 1
    ordinals.set(sig, ordinal)
    const key = `${reportFingerprint(sig)}:${ordinal}`
    result.set(key, {
      key,
      storeId,
      date,
      occurredAt,
      businessCode,
      businessName,
      accountType,
      income,
      expense,
    })
  }
  return [...result.values()].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.key.localeCompare(b.key))
}

function decodeTable(buffer: ArrayBuffer, name: string): unknown[][] {
  if (name.toLowerCase().endsWith('.csv')) {
    const bytes = new Uint8Array(buffer)
    let decoded = ''
    for (const encoding of ['utf-8', 'gb18030']) {
      try { decoded = new TextDecoder(encoding, { fatal: true }).decode(bytes); break } catch { /* try next */ }
    }
    if (!decoded) return []
    const workbook = XLSX.read(decoded.replace(/^\uFEFF/, ''), { type: 'string', cellDates: true, raw: true })
    return XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, raw: true, defval: '' }) as unknown[][]
  }
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true })
  return XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, raw: true, defval: '' }) as unknown[][]
}

export async function parseOrderlessFulfillmentDeductionsFromFiles(storeId: string, files: File[]): Promise<StoreFulfillmentDeduction[]> {
  if (!storeId || !files.length) return []
  const merged = new Map<string, StoreFulfillmentDeduction>()
  const consume = (name: string, buffer: ArrayBuffer) => {
    try {
      const table = decodeTable(buffer, name)
      for (const item of parseOrderlessFulfillmentDeductionsFromTable(storeId, table)) {
        merged.set(item.key, item)
      }
    } catch {
      // Non-fund or unsupported files are handled by the primary importer.
    }
  }
  for (const file of files) {
    if (file.name.toLowerCase().endsWith('.zip')) {
      try {
        const zip = await JSZip.loadAsync(await file.arrayBuffer())
        for (const entry of Object.values(zip.files)) {
          if (!entry.dir && /\.(csv|xls|xlsx)$/i.test(entry.name)) {
            consume(entry.name.split('/').pop() || entry.name, await entry.async('arraybuffer'))
          }
        }
      } catch {
        // Ignore invalid zip here; primary importer reports the error.
      }
    } else if (/\.(csv|xls|xlsx)$/i.test(file.name)) {
      consume(file.name, await file.arrayBuffer())
    }
  }
  return [...merged.values()].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.key.localeCompare(b.key))
}

export function mergeStoreFulfillmentDeductions(data: WorkbenchData, incoming: StoreFulfillmentDeduction[]): WorkbenchData {
  if (!incoming.length) return data
  const existing = getStoreFulfillmentDeductions(data)
  const map = new Map(existing.map(row => [`${row.storeId}|${row.key}`, row]))
  let changed = false
  for (const row of incoming) {
    const id = `${row.storeId}|${row.key}`
    const prev = map.get(id)
    if (!prev || JSON.stringify(prev) !== JSON.stringify(row)) {
      map.set(id, row)
      changed = true
    }
  }
  if (!changed) return data
  const records = [...map.values()].sort((a, b) => b.date.localeCompare(a.date) || b.occurredAt.localeCompare(a.occurredAt) || a.key.localeCompare(b.key))
  return {
    ...data,
    storeFulfillmentDeductions: { version: 1, records },
  } as ExtendedData
}

export function filterStoreFulfillmentDeductions(
  data: WorkbenchData,
  options: { storeId?: string; storeIds?: Set<string>; startDate?: string; endDate?: string } = {},
): StoreFulfillmentDeduction[] {
  const { storeId, storeIds, startDate, endDate } = options
  return getStoreFulfillmentDeductions(data)
    .filter(row => {
      if (storeId && row.storeId !== storeId) return false
      if (storeIds && !storeIds.has(row.storeId)) return false
      if (startDate && row.date < startDate) return false
      if (endDate && row.date > endDate) return false
      return true
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.occurredAt.localeCompare(a.occurredAt) || a.key.localeCompare(b.key))
}

export function summarizeFulfillmentTotals(rows: StoreFulfillmentDeduction[]): FulfillmentTotals {
  let delayed = 0; let fake = 0; let outOfStock = 0; let other = 0
  let deduction = 0; let reimbursement = 0
  for (const row of rows) {
    const ded = row.expense < 0 ? Math.abs(row.expense) : 0
    const reimb = row.income > 0 ? row.income : 0
    const net = ded - reimb
    deduction += ded
    reimbursement += reimb
    const bucket = fulfillmentBucket(row)
    if (bucket === 'delayed') delayed += net
    else if (bucket === 'fake') fake += net
    else if (bucket === 'outOfStock') outOfStock += net
    else other += net
  }
  return {
    count: rows.length,
    delayed: round(delayed),
    fake: round(fake),
    outOfStock: round(outOfStock),
    other: round(other),
    deduction: round(deduction),
    reimbursement: round(reimbursement),
    netDeduction: round(deduction - reimbursement),
  }
}

export function summarizeFulfillmentByCategory(rows: StoreFulfillmentDeduction[]): FulfillmentCategorySummary[] {
  const grouped = new Map<string, FulfillmentCategorySummary>()
  for (const row of rows) {
    const key = `${row.businessCode}|${row.businessName}|${row.accountType}`
    const current = grouped.get(key) || {
      key,
      businessCode: row.businessCode,
      businessName: row.businessName,
      accountType: row.accountType,
      deductionCount: 0,
      deduction: 0,
      reimbursementCount: 0,
      reimbursement: 0,
      netDeduction: 0,
    }
    if (row.expense < 0) {
      current.deductionCount += 1
      current.deduction = round(current.deduction + Math.abs(row.expense))
    }
    if (row.income > 0) {
      current.reimbursementCount += 1
      current.reimbursement = round(current.reimbursement + row.income)
    }
    current.netDeduction = round(current.deduction - current.reimbursement)
    grouped.set(key, current)
  }
  return [...grouped.values()].sort(
    (a, b) => b.netDeduction - a.netDeduction || b.deduction - a.deduction || a.businessCode.localeCompare(b.businessCode),
  )
}

export function summarizeFulfillmentByDay(rows: StoreFulfillmentDeduction[]): FulfillmentDaySummary[] {
  const byDate = new Map<string, StoreFulfillmentDeduction[]>()
  for (const row of rows) {
    const list = byDate.get(row.date) || []
    list.push(row)
    byDate.set(row.date, list)
  }
  return [...byDate.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, items]) => ({
      date,
      ...summarizeFulfillmentTotals(items),
      items,
    }))
}

export function summarizeFulfillmentByStore(rows: StoreFulfillmentDeduction[]): Map<string, FulfillmentTotals> {
  const byStore = new Map<string, StoreFulfillmentDeduction[]>()
  for (const row of rows) {
    const list = byStore.get(row.storeId) || []
    list.push(row)
    byStore.set(row.storeId, list)
  }
  const result = new Map<string, FulfillmentTotals>()
  for (const [storeId, items] of byStore.entries()) {
    result.set(storeId, summarizeFulfillmentTotals(items))
  }
  return result
}

const fmtYuan = (value: number) => `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function formatFulfillmentCategorySummary(rows: StoreFulfillmentDeduction[]): string {
  const categories = summarizeFulfillmentByCategory(rows).filter(item => Math.abs(item.netDeduction) > 0.0001)
  return categories.map(item => `${item.businessName} ${fmtYuan(item.netDeduction)}（${item.deductionCount}笔）`).join(' · ')
}

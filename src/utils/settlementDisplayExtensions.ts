import * as XLSX from 'xlsx-js-style'
import type { ProfitRecord, Store, WorkbenchData } from '../types/models'
import { overviewDay, summarizeOverviewRefundTotals } from './overviewRefundActivity'
import {
  filterStoreFulfillmentDeductions,
  formatFulfillmentCategorySummary,
  summarizeFulfillmentByStore,
  summarizeFulfillmentTotals,
} from './storeFulfillmentDeductions'

const colorfulId = 'product-e5910c4f-73e5-4304-aa32-53df57597b74'
const freshId = 'product-0c800d64-ca10-49eb-82ed-97f086be95f0'
const metricCount = 12
const additiveOffsets = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11] as const
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
const address = (row: number, column: number) => XLSX.utils.encode_cell({ r: row, c: column })
const known = (cell?: XLSX.CellObject): cell is XLSX.CellObject & { v: number } => typeof cell?.v === 'number' && Number.isFinite(cell.v)
const copy = (cell?: XLSX.CellObject): XLSX.CellObject => cell ? { ...cell, s: cell.s ? { ...cell.s } : undefined } : { t: 's', v: '' }
const white = { patternType: 'solid', fgColor: { rgb: 'FFFFFF' } } as const

export function mergeFreshPotatoPreview(workbook: XLSX.WorkBook, data: WorkbenchData, stores: Store[], profits: ProfitRecord[]) {
  const sheet = workbook.Sheets['产品预览']
  if (!sheet || !stores.length || stores.some(store => store.clientId !== stores[0].clientId)) return
  const clientId = stores[0].clientId
  if (data.clients.find(client => client.id === clientId)?.name !== '余顺交') return
  const colorful = data.products.find(product => product.id === colorfulId)
  const fresh = data.products.find(product => product.id === freshId)
  if (!colorful || !fresh || colorful.clientId !== clientId || fresh.clientId !== clientId) return
  const productIds = [...new Set(profits.map(row => row.productId))].sort((a, b) =>
    (data.products.find(row => row.id === a)?.name || '已删除产品').localeCompare(data.products.find(row => row.id === b)?.name || '已删除产品', 'zh-CN'))
  if (!productIds.includes(colorfulId)) return
  const headers = Object.keys(sheet).filter(key => /^B\d+$/.test(key) && sheet[key]?.v === '日期')
    .map(key => Number(key.slice(1)) - 1).sort((a, b) => a - b)
  if (headers.length !== productIds.length) return
  const starts = new Map(productIds.map((id, index) => [id, headers[index]]))
  const sourceIds = [colorfulId, freshId].filter(id => starts.has(id))
  const range = XLSX.utils.decode_range(sheet['!ref']!)
  const lastColumn = range.e.c
  const hasRecord = (id: string, column: number) => {
    const heading = sheet[address(starts.get(id)!, column)]?.v
    const month = typeof heading === 'string' && heading.endsWith('月份数据')
    const dates = [...new Set(profits.map(row => row.date))].sort()
    const months = [...new Set(dates.map(date => date.slice(0, 7)))]
    const columns = months.flatMap(key => [...dates.filter(date => date.startsWith(key)).map(date => ({ key: date, month: false })), { key, month: true }])
    const selected = columns[column - 2]
    return Boolean(selected && profits.some(row => row.productId === id && (selected.month ? row.date.startsWith(selected.key) : row.date === selected.key)))
      && Boolean(heading)
      && (month === selected?.month)
  }
  const merged = new Map<string, XLSX.CellObject>()
  const templateId = starts.has(freshId) ? freshId : colorfulId
  for (let column = 2; column <= lastColumn; column += 1) {
    const present = sourceIds.filter(id => hasRecord(id, column))
    for (const offset of additiveOffsets) {
      const template = copy(sheet[address(starts.get(templateId)! + offset, column)])
      const cells = present.map(id => sheet[address(starts.get(id)! + offset, column)])
      const value = !present.length || cells.some(cell => !known(cell)) ? '' : round(cells.reduce((sum, cell) => sum + (cell!.v as number), 0))
      merged.set(`${offset}|${column}`, { ...template, t: value === '' ? 's' : 'n', v: value })
    }
    for (const [offset, numerator] of [[8, 7], [12, 11]] as const) {
      const template = copy(sheet[address(starts.get(templateId)! + offset, column)])
      const profit = merged.get(`${numerator}|${column}`)?.v
      const sales = merged.get(`1|${column}`)?.v
      const value = typeof profit === 'number' && typeof sales === 'number' && sales > 0 ? profit / sales : ''
      merged.set(`${offset}|${column}`, { ...template, t: value === '' ? 's' : 'n', v: value })
    }
  }

  const rebuilt: XLSX.WorkSheet = { '!cols': sheet['!cols'], '!sheetViews': sheet['!sheetViews'], '!freeze': sheet['!freeze'] }
  const place = (from: number, to: number) => {
    for (let column = 0; column <= lastColumn; column += 1) rebuilt[address(to, column)] = copy(sheet[address(from, column)])
  }
  for (let row = 0; row < 3; row += 1) place(row, row)
  const groups: Array<{ id: string; source: number; merged: boolean }> = []
  let inserted = false
  for (const id of productIds) {
    if (id === colorfulId || id === freshId) {
      if (!inserted) { groups.push({ id: freshId, source: starts.get(templateId)!, merged: true }); inserted = true }
    } else groups.push({ id, source: starts.get(id)!, merged: false })
  }
  let next = 3
  const merges = [{ s: { r: 0, c: 0 }, e: { r: 0, c: lastColumn } }, { s: { r: 1, c: 0 }, e: { r: 1, c: lastColumn } }]
  for (const [index, group] of groups.entries()) {
    const start = next
    for (let offset = 0; offset <= metricCount; offset += 1) place(group.source + offset, start + offset)
    if (group.merged) {
      rebuilt[address(start, 0)] = { ...copy(rebuilt[address(start, 0)]), t: 's', v: '鲜土豆' }
      for (let column = 2; column <= lastColumn; column += 1)
        for (let offset = 1; offset <= metricCount; offset += 1)
          rebuilt[address(start + offset, column)] = merged.get(`${offset}|${column}`)!
    }
    merges.push({ s: { r: start, c: 0 }, e: { r: start + metricCount, c: 0 } })
    next = start + metricCount + 1
    if (index < groups.length - 1) {
      for (let gap = 0; gap < 2; gap += 1) for (let column = 0; column <= lastColumn; column += 1)
        rebuilt[address(next + gap, column)] = { t: 's', v: '', s: { fill: white } }
      next += 2
    }
  }
  const lastRow = next - 1
  for (let row = 0; row <= lastRow; row += 1) for (let column = 0; column <= lastColumn; column += 1) {
    const key = address(row, column)
    const cell = rebuilt[key] || (rebuilt[key] = { t: 's', v: '' })
    cell.s = { ...(cell.s || {}), fill: cell.s?.fill || white }
  }
  rebuilt.A2 = { ...rebuilt.A2, v: `${rebuilt.A2.v}｜展示合并：余顺交的七彩土豆（鲜）与鲜土豆按已保存数据合并展示为鲜土豆，底层账本与基线快照保持原记录。` }
  rebuilt['!merges'] = merges
  rebuilt['!rows'] = Array.from({ length: lastRow + 1 }, (_, row) => row < 3 ? sheet['!rows']?.[row] || { hpt: 23 } : { hpt: 23 })
  rebuilt['!rows'][1] = { hpt: 90 }
  rebuilt['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lastRow, c: lastColumn } })
  workbook.Sheets['产品预览'] = rebuilt
}

export function appendTodayRefundColumn(workbook: XLSX.WorkBook, data: WorkbenchData, stores: Store[], now = new Date().toISOString()) {
  const sheet = workbook.Sheets['总览']
  if (!sheet) return
  const summary = summarizeOverviewRefundTotals(data, overviewDay(now), new Set(stores.map(store => store.id)))
  const lastRow = XLSX.utils.decode_range(sheet['!ref']!).e.r
  const set = (row: number, value: string | number, template: XLSX.CellObject) => {
    sheet[address(row, 13)] = { ...copy(template), t: typeof value === 'number' ? 'n' : 's', v: value }
  }
  set(4, '今日新增\n已确认已发货退款', sheet.M5)
  stores.forEach((store, index) => set(index + 5, summary.stores.find(row => row.storeId === store.id)?.added ?? '', sheet[address(index + 5, 12)]))
  set(stores.length + 5, summary.added ?? '', sheet[address(stores.length + 5, 12)])
  for (let row = 0; row <= lastRow; row += 1) {
    const key = address(row, 13)
    const cell = sheet[key] || (sheet[key] = { t: 's', v: '' })
    cell.s = { ...(cell.s || {}), fill: cell.s?.fill || white }
  }
  const note = `今日新增已确认已发货退款为导出当天（北京时间）观察到的各原成交日正向新增合计，不受上方日期范围限制；留空表示当日基准或余额缺失，不代表零。`
  const noteRow = Array.from({ length: lastRow + 1 }, (_, row) => row).find(row => sheet[address(row, 0)]?.v === '说明')
  const noteCell = noteRow == null ? undefined : sheet[address(noteRow, 1)]
  if (noteCell) noteCell.v = `${noteCell.v || ''} ${note}`
  sheet['!merges'] = (sheet['!merges'] || []).map(merge => merge.e.c >= 12 && (merge.s.c === 0 || merge.s.r === noteRow) ? { ...merge, e: { ...merge.e, c: 13 } } : merge)
  sheet['!cols'] = [...(sheet['!cols'] || [])]
  sheet['!cols'][13] = { wch: 20 }
  const range = XLSX.utils.decode_range(sheet['!ref']!)
  range.e.c = 13
  sheet['!ref'] = XLSX.utils.encode_range(range)
  if (noteRow != null && sheet['!rows']?.[noteRow]) sheet['!rows'][noteRow] = { hpt: 65 }
}

export function appendProductPreviewRefundRate(workbook: XLSX.WorkBook) {
  const sheet = workbook.Sheets['产品预览']
  if (!sheet || !sheet['!ref']) return
  const range = XLSX.utils.decode_range(sheet['!ref'])
  const lastColumn = range.e.c
  const headers = Object.keys(sheet).filter(key => /^B\d+$/.test(key) && sheet[key]?.v === '日期')
    .map(key => Number(key.slice(1)) - 1).sort((a, b) => a - b)
  const insertAfter = new Map<number, number>()
  for (const start of headers) {
    const deductionRow = start + 9
    if (sheet[address(deductionRow, 1)]?.v === '退款扣款' && sheet[address(deductionRow + 1, 1)]?.v !== '退款率') {
      insertAfter.set(deductionRow, start)
    }
  }
  if (!insertAfter.size) return

  const rebuilt: XLSX.WorkSheet = { '!cols': sheet['!cols'], '!sheetViews': sheet['!sheetViews'], '!freeze': sheet['!freeze'] }
  const rows: XLSX.RowInfo[] = []
  const rowMap = new Map<number, number>()
  let targetRow = 0
  for (let sourceRow = 0; sourceRow <= range.e.r; sourceRow += 1) {
    rowMap.set(sourceRow, targetRow)
    for (let column = 0; column <= lastColumn; column += 1) {
      const key = address(sourceRow, column)
      if (sheet[key]) rebuilt[address(targetRow, column)] = copy(sheet[key])
    }
    rows.push(sheet['!rows']?.[sourceRow] || { hpt: 23 })
    targetRow += 1

    const blockStart = insertAfter.get(sourceRow)
    if (blockStart != null) {
      rebuilt[address(targetRow, 0)] = copy(sheet[address(sourceRow, 0)])
      rebuilt[address(targetRow, 1)] = { ...copy(sheet[address(sourceRow, 1)]), t: 's', v: '退款率' }
      for (let column = 2; column <= lastColumn; column += 1) {
        const salesCell = sheet[address(blockStart + 1, column)]
        const deductionCell = sheet[address(sourceRow, column)]
        const template = copy(sheet[address(blockStart + 8, column)])
        const value = known(deductionCell) && known(salesCell) && salesCell.v > 0 ? deductionCell.v / salesCell.v : ''
        rebuilt[address(targetRow, column)] = {
          ...template,
          t: value === '' ? 's' : 'n',
          v: value,
          s: { ...(template.s || {}), numFmt: template.s?.numFmt || '0.00%' },
        }
      }
      rows.push({ hpt: 23 })
      targetRow += 1
    }
  }

  const lastRow = targetRow - 1
  for (let r = 0; r <= lastRow; r += 1) {
    for (let c = 0; c <= lastColumn; c += 1) {
      const key = address(r, c)
      const cell = rebuilt[key] || (rebuilt[key] = { t: 's', v: '' })
      cell.s = { ...(cell.s || {}), fill: cell.s?.fill || white }
    }
  }
  if (typeof rebuilt.A2?.v === 'string' && !rebuilt.A2.v.includes('退款率=')) {
    rebuilt.A2 = { ...copy(rebuilt.A2), v: `${rebuilt.A2.v} 退款率=退款扣款÷订单成交额。` }
  }
  rebuilt['!merges'] = (sheet['!merges'] || []).map(merge => ({
    s: { r: rowMap.get(merge.s.r) ?? merge.s.r, c: merge.s.c },
    e: { r: rowMap.get(merge.e.r) ?? merge.e.r, c: merge.e.c },
  }))
  rebuilt['!rows'] = rows
  rebuilt['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lastRow, c: lastColumn } })
  workbook.Sheets['产品预览'] = rebuilt
}

export function appendStoreFulfillmentDeductionsDisplay(workbook: XLSX.WorkBook, data: WorkbenchData, stores: Store[]) {
  const sheet = workbook.Sheets['总览']
  if (!sheet || !sheet['!ref']) return
  const rangeMatch = String(sheet.A3?.v || '').match(/^(\d{4}-\d{2}-\d{2})\s*至\s*(\d{4}-\d{2}-\d{2})/)
  const startDate = rangeMatch?.[1] || ''
  const endDate = rangeMatch?.[2] || ''
  const rows = filterStoreFulfillmentDeductions(data, {
    storeIds: new Set(stores.map(store => store.id)),
    startDate,
    endDate,
  })
  if (!rows.length) return

  const totals = summarizeFulfillmentTotals(rows)
  const byStore = summarizeFulfillmentByStore(rows)
  const range = XLSX.utils.decode_range(sheet['!ref'])
  const col = range.e.c + 1
  const lastRow = range.e.r

  const set = (row: number, value: string | number, template: XLSX.CellObject) => {
    sheet[address(row, col)] = {
      ...copy(template),
      t: typeof value === 'number' ? 'n' : 's',
      v: value,
      s: {
        ...(template?.s || {}),
        ...(typeof value === 'number' ? { numFmt: '#,##0.00;[Red]-#,##0.00' } : {}),
      },
    }
  }

  set(4, '店铺履约扣款\n（延迟/虚假/缺货）', sheet[address(4, col - 1)] || sheet.M5)
  stores.forEach((store, index) => {
    const val = byStore.get(store.id)?.netDeduction ?? 0
    set(index + 5, val, sheet[address(index + 5, col - 1)] || sheet[address(index + 5, 12)])
  })
  set(stores.length + 5, totals.netDeduction, sheet[address(stores.length + 5, col - 1)] || sheet[address(stores.length + 5, 12)])

  for (let row = 0; row <= lastRow; row += 1) {
    const key = address(row, col)
    const cell = sheet[key] || (sheet[key] = { t: 's', v: '' })
    cell.s = { ...(cell.s || {}), fill: cell.s?.fill || white }
  }

  const note = '店铺履约扣款为无商户订单号的延迟发货、虚假发货、缺货等扣款（按发生日期归集），独立列示且不计入原订单盈亏，逐笔明细见「店铺履约扣款」工作表。'
  const noteRow = Array.from({ length: lastRow + 1 }, (_, row) => row).find(row => sheet[address(row, 0)]?.v === '说明')
  const noteCell = noteRow == null ? undefined : sheet[address(noteRow, 1)]
  if (noteCell) noteCell.v = `${noteCell.v || ''} ${note}`
  sheet['!merges'] = (sheet['!merges'] || []).map(merge =>
    merge.e.c >= col - 1 && (merge.s.c === 0 || merge.s.r === noteRow) ? { ...merge, e: { ...merge.e, c: col } } : merge,
  )
  sheet['!cols'] = [...(sheet['!cols'] || [])]
  sheet['!cols'][col] = { wch: 20 }
  range.e.c = col
  sheet['!ref'] = XLSX.utils.encode_range(range)
  if (noteRow != null && sheet['!rows']?.[noteRow]) sheet['!rows'][noteRow] = { hpt: 78 }

  const storeNames = new Map(stores.map(store => [store.id, store.name]))
  const categorySummary = formatFulfillmentCategorySummary(rows)
  const detailRows: Array<Array<string | number>> = [
    ['店铺履约扣款明细（无单号：延迟发货 / 虚假发货 / 缺货）'],
    [`${startDate && endDate ? `${startDate} 至 ${endDate}` : '全部日期'}｜共 ${totals.count} 笔，净扣款 ¥${totals.netDeduction.toFixed(2)}${categorySummary ? `（${categorySummary}）` : ''}｜按发生日期独立归集，不计入原订单与单品盈亏`],
    [],
    ['店铺', '发生日期', '发生时间', '业务代码', '扣款分类', '账务类型', '扣款金额', '补回金额', '净扣款'],
    ['合计', `${totals.count} 笔`, '', '', categorySummary || '无单号履约扣款', '', totals.deduction, totals.reimbursement, totals.netDeduction],
    ...rows.map(item => {
      const ded = item.expense < 0 ? Math.abs(item.expense) : 0
      const reimb = item.income > 0 ? item.income : 0
      return [
        storeNames.get(item.storeId) || item.storeId,
        item.date,
        item.occurredAt,
        item.businessCode || '未识别',
        item.businessName,
        item.accountType || '扣款',
        ded,
        reimb,
        round(ded - reimb),
      ]
    }),
  ]
  const detailSheet = XLSX.utils.aoa_to_sheet(detailRows)
  detailSheet['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 8 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 8 } },
  ]
  detailSheet['!cols'] = [
    { wch: 22 }, { wch: 13 }, { wch: 20 }, { wch: 12 }, { wch: 20 }, { wch: 11 }, { wch: 14 }, { wch: 14 }, { wch: 14 },
  ]
  detailSheet['!rows'] = detailRows.map((_, idx) => ({ hpt: idx === 0 ? 26 : idx === 1 ? 34 : 22 }))
  detailSheet['!sheetViews'] = [{ showGridLines: false }]
  const borderThin = { style: 'thin' as const, color: { rgb: 'D6DCE5' } }
  const detailBorder = { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin }
  const detailRange = XLSX.utils.decode_range(detailSheet['!ref']!)
  for (let r = 0; r <= detailRange.e.r; r += 1) {
    for (let c = 0; c <= 8; c += 1) {
      const cellRef = address(r, c)
      const cell = detailSheet[cellRef] || (detailSheet[cellRef] = { t: 's', v: '' })
      if (r === 0) {
        cell.s = { font: { name: 'Microsoft YaHei', sz: 14, bold: true, color: { rgb: '1F2937' } }, fill: white, alignment: { vertical: 'center' } }
      } else if (r === 1) {
        cell.s = { font: { name: 'Microsoft YaHei', sz: 9.5, italic: true, color: { rgb: '5A6577' } }, fill: white, alignment: { vertical: 'center', wrapText: true } }
      } else if (r === 3) {
        cell.s = { font: { name: 'Microsoft YaHei', sz: 10, bold: true, color: { rgb: 'FFFFFF' } }, fill: { patternType: 'solid', fgColor: { rgb: '1F3A5F' } }, alignment: { horizontal: 'center', vertical: 'center' }, border: detailBorder }
      } else if (r >= 4) {
        const isTotal = r === 4
        const isMoney = c >= 6
        cell.s = {
          font: { name: 'Microsoft YaHei', sz: 10, bold: isTotal, color: { rgb: c === 8 && typeof cell.v === 'number' && cell.v > 0 ? 'B91C1C' : '1F2937' } },
          fill: isTotal ? { patternType: 'solid', fgColor: { rgb: 'EBF3FA' } } : white,
          alignment: { horizontal: isMoney ? 'right' : 'left', vertical: 'center' },
          border: detailBorder,
          ...(isMoney ? { numFmt: '#,##0.00;[Red]-#,##0.00' } : {}),
        }
      } else {
        cell.s = { fill: white }
      }
    }
  }
  const sheetName = '店铺履约扣款'
  if (workbook.Sheets[sheetName]) {
    workbook.Sheets[sheetName] = detailSheet
  } else {
    XLSX.utils.book_append_sheet(workbook, detailSheet, sheetName)
  }
}

export function appendSettlementDisplayExtensions(workbook: XLSX.WorkBook, data: WorkbenchData, stores: Store[], profits: ProfitRecord[], now?: string) {
  mergeFreshPotatoPreview(workbook, data, stores, profits)
  appendProductPreviewRefundRate(workbook)
  appendTodayRefundColumn(workbook, data, stores, now)
  appendStoreFulfillmentDeductionsDisplay(workbook, data, stores)
}

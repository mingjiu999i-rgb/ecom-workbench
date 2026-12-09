const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
const XLSX = require('xlsx-js-style')
const { mergeFreshPotatoPreview, appendProductPreviewRefundRate, appendTodayRefundColumn } = require('../src/utils/settlementDisplayExtensions.ts')
const colorfulId = 'product-e5910c4f-73e5-4304-aa32-53df57597b74'
const freshId = 'product-0c800d64-ca10-49eb-82ed-97f086be95f0'
const otherId = 'other'
const labels = ['订单成交额', '货品成本', '商品毛利润', '推广花费', '运营费用预估', '当天销量', '初始盈亏', '初始毛利率', '退款扣款', '有效销售额', '最新盈亏', '最新毛利率']
const colorfulValues = [100, 20, 80, 5, 2, 10, 73, .73, 3, 97, 70, .7]
const freshValues = [50, 15, 35, 2, 1, 5, 32, .64, 1, 49, 31, .62]

function previewFixture({ colorful = true, fresh = true, other = true, unknown = false } = {}) {
  const data = { clients: [{ id: 'c', name: '余顺交' }, { id: 'foreign', name: '其他甲方' }], stores: [{ id: 's', clientId: 'c', name: '店' }],
    products: [{ id: colorfulId, clientId: 'c', name: '七彩土豆（鲜）' }, { id: freshId, clientId: 'c', name: '鲜土豆' }, { id: otherId, clientId: 'c', name: '土豆片' }], profitRecords: [] }
  const sources = [colorful && [colorfulId, colorfulValues], fresh && [freshId, freshValues], other && [otherId, colorfulValues]].filter(Boolean)
    .sort((a, b) => data.products.find(p => p.id === a[0]).name.localeCompare(data.products.find(p => p.id === b[0]).name, 'zh-CN'))
  const rows = [['产品利润汇总'], ['说明'], [], ...sources.flatMap(([id, values], index) => {
    const name = data.products.find(p => p.id === id).name
    const numbers = values.map((v, offset) => [null, labels[offset], unknown && id === colorfulId && offset === 1 ? '' : v, unknown && id === colorfulId && offset === 1 ? '' : v])
    return [[name, '日期', '11月29日', '11月份数据'], ...numbers, ...(index < sources.length - 1 ? [[], []] : [])]
  })]
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  sheet['!cols'] = [{ wch: 19 }, { wch: 18 }, { wch: 11 }, { wch: 15 }]
  sheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 3 } }]
  sheet['!rows'] = Array.from({ length: rows.length }, () => ({ hpt: 23 }))
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, '产品预览')
  const baseline = XLSX.utils.aoa_to_sheet([['原始基线'], [colorfulId, 8], [freshId, 9]])
  XLSX.utils.book_append_sheet(book, baseline, '初始利润基线')
  data.profitRecords = sources.map(([productId]) => ({ productId, date: '2026-11-29', storeId: 's' }))
  return { book, data, baseline: structuredClone(baseline) }
}

test('two potato product blocks merge exactly; ratios recalculate and other product and baseline stay intact', () => {
  const { book, data, baseline } = previewFixture()
  mergeFreshPotatoPreview(book, data, data.stores, data.profitRecords)
  const sheet = book.Sheets['产品预览']
  const titles = Object.keys(sheet).filter(key => /^A\d+$/.test(key) && sheet[`B${key.slice(1)}`]?.v === '日期').map(key => sheet[key].v)
  assert.deepEqual(titles, ['鲜土豆', '土豆片'])
  const start = Number(Object.keys(sheet).find(key => /^A\d+$/.test(key) && sheet[key]?.v === '鲜土豆').slice(1))
  assert.equal(sheet[`C${start + 1}`].v, 150)
  assert.equal(sheet[`C${start + 2}`].v, 35)
  assert.equal(sheet[`C${start + 7}`].v, 105)
  assert.equal(sheet[`C${start + 8}`].v, .7)
  assert.equal(sheet[`C${start + 11}`].v, 101)
  assert.equal(sheet[`C${start + 12}`].v, 101 / 150)
  assert.equal(sheet[`D${start + 1}`].v, 150)
  assert.equal(sheet['!merges'].length, 4)
  assert.equal(XLSX.utils.decode_range(sheet['!ref']).e.r, 30)
  assert.deepEqual(book.Sheets['初始利润基线'], baseline)
  assert.match(sheet.A2.v, /底层账本与基线快照保持原记录/)
})

test('a date with only one potato record keeps that source; the month combines both', () => {
  const { book, data } = previewFixture({ other: false })
  const sheet = book.Sheets['产品预览']
  const starts = Object.keys(sheet).filter(key => /^A\d+$/.test(key) && sheet[`B${key.slice(1)}`]?.v === '日期')
    .map(key => ({ row: Number(key.slice(1)), name: sheet[key].v }))
  for (const { row, name } of starts) {
    sheet[`C${row}`].v = '11月28日'
    sheet[`D${row}`].v = '11月29日'
    sheet[`E${row}`] = { t: 's', v: '11月份数据' }
    for (let offset = 1; offset <= 12; offset++) {
      const daily = structuredClone(sheet[`C${row + offset}`])
      const monthly = structuredClone(sheet[`D${row + offset}`])
      sheet[`C${row + offset}`] = name === '鲜土豆' ? daily : { t: 's', v: '' }
      sheet[`D${row + offset}`] = name === '鲜土豆' ? { t: 's', v: '' } : daily
      sheet[`E${row + offset}`] = monthly
    }
  }
  data.profitRecords.find(row => row.productId === freshId).date = '2026-11-28'
  sheet['!ref'] = `A1:E${XLSX.utils.decode_range(sheet['!ref']).e.r + 1}`
  mergeFreshPotatoPreview(book, data, data.stores, data.profitRecords)
  assert.deepEqual([book.Sheets['产品预览'].C5.v, book.Sheets['产品预览'].D5.v, book.Sheets['产品预览'].E5.v], [50, 100, 150])
  assert.deepEqual([book.Sheets['产品预览'].C6.v, book.Sheets['产品预览'].D6.v, book.Sheets['产品预览'].E6.v], [15, 20, 35])
})

test('unknown on a present source remains blank; single source retains value; foreign client unchanged', () => {
  const fixture = previewFixture({ other: false, unknown: true })
  mergeFreshPotatoPreview(fixture.book, fixture.data, fixture.data.stores, fixture.data.profitRecords)
  const sheet = fixture.book.Sheets['产品预览']
  assert.equal(sheet.C6.v, '') // Cost from colorful is unknown.
  assert.equal(sheet.C5.v, 150)
  const single = previewFixture({ fresh: false, other: false })
  mergeFreshPotatoPreview(single.book, single.data, single.data.stores, single.data.profitRecords)
  assert.equal(single.book.Sheets['产品预览'].A4.v, '鲜土豆')
  assert.equal(single.book.Sheets['产品预览'].C5.v, 100)
  const foreign = previewFixture({ other: false })
  const before = structuredClone(foreign.book.Sheets['产品预览'])
  foreign.data.clients[0].name = '其他甲方'
  mergeFreshPotatoPreview(foreign.book, foreign.data, foreign.data.stores, foreign.data.profitRecords)
  assert.deepEqual(foreign.book.Sheets['产品预览'], before)
})

test('today refund N column follows existing summary, preserves known zero and leaves missing baseline blank', () => {
  const sheet = XLSX.utils.aoa_to_sheet([['结算表'], ['副标题'], [], [], ['店铺'], ['甲店'], ['乙店'], ['甲方合计'], [], ['说明', '原说明']])
  sheet['!ref'] = 'A1:M10'
  sheet.M5 = { t: 's', v: '初始预估盈亏', s: { fill: { fgColor: { rgb: '243B64' } } } }
  for (const row of [6, 7, 8]) sheet[`M${row}`] = { t: 'n', v: 1, s: {} }
  sheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 12 } }, { s: { r: 9, c: 1 }, e: { r: 9, c: 12 } }]
  sheet['!cols'] = Array.from({ length: 13 }, () => ({ wch: 12 }))
  sheet['!rows'] = Array.from({ length: 10 }, () => ({ hpt: 23 }))
  const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, sheet, '总览')
  const stores = [{ id: 's1', name: '甲店' }, { id: 's2', name: '乙店' }]
  const data = { clients: [{ id: 'c', name: '甲方' }], stores: stores.map(store => ({ ...store, clientId: 'c' })), collectionRecords: [
    { storeId: 's1', date: '2026-11-29', shippedRefund: 30, refundBasis: 'order_paid_at' },
    { storeId: 's2', date: '2026-11-29', shippedRefund: 5, refundBasis: 'order_paid_at' }],
    overviewRefundActivity: { version: 1, initializedAt: '2026-11-30T00:00:00Z', balances: [], changes: [], dayOpening: { date: '2026-12-01', observedAt: '2026-12-01T00:00:00Z', partial: false,
      balances: [{ storeId: 's1', orderDate: '2026-11-29', amount: 10 }, { storeId: 's2', orderDate: '2026-11-29', amount: 5 }] } } }
  appendTodayRefundColumn(book, data, stores, '2026-12-01T05:00:00Z')
  assert.equal(sheet.N5.v, '今日新增\n已确认已发货退款')
  assert.deepEqual([sheet.N6.v, sheet.N7.v, sheet.N8.v], [20, 0, 20])
  assert.equal(sheet['!ref'], 'A1:N10')
  assert(sheet['!merges'].every(merge => merge.e.c === 13))
  assert.match(sheet.B10.v, /留空表示当日基准或余额缺失/)
  const missing = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(missing, XLSX.utils.aoa_to_sheet([[], [], [], [], []]), '总览')
  missing.Sheets['总览']['!ref'] = 'A1:M10'; missing.Sheets['总览'].M5 = sheet.M5
  for (const row of [6, 7, 8]) missing.Sheets['总览'][`M${row}`] = sheet[`M${row}`]
  appendTodayRefundColumn(missing, { ...data, overviewRefundActivity: undefined }, stores, '2026-12-01T05:00:00Z')
  assert.deepEqual([missing.Sheets['总览'].N6.v, missing.Sheets['总览'].N7.v, missing.Sheets['总览'].N8.v], ['', '', ''])
})

test('product preview inserts refund rate below deduction using deduction / orderSales with white daily and teal monthly fills', () => {
  const { book, data } = previewFixture()
  const preview = book.Sheets['产品预览']
  // Mimic real workbook fills on 初始毛利率 row (white daily, teal monthly) and yellow labels.
  for (const row of Object.keys(preview).filter(k => /^B\d+$/.test(k) && preview[k]?.v === '初始毛利率').map(k => Number(k.slice(1)))) {
    preview[`C${row}`].s = { numFmt: '0.00%', fill: { patternType: 'solid', fgColor: { rgb: 'FFFFFF' } } }
    preview[`D${row}`].s = { numFmt: '0.00%', fill: { patternType: 'solid', fgColor: { rgb: 'A8E3DF' } } }
  }
  mergeFreshPotatoPreview(book, data, data.stores, data.profitRecords)
  appendProductPreviewRefundRate(book)
  const sheet = book.Sheets['产品预览']
  const starts = Object.keys(sheet).filter(key => /^B\d+$/.test(key) && sheet[key]?.v === '日期')
    .map(key => Number(key.slice(1))).sort((a, b) => a - b)
  assert.equal(starts.length, 2)
  // First block is merged 鲜土豆: orderSales = 150, deduction = 4 -> refundRate = 4 / 150
  assert.equal(sheet[`B${starts[0] + 9}`].v, '退款扣款')
  assert.equal(sheet[`B${starts[0] + 10}`].v, '退款率')
  assert.equal(sheet[`B${starts[0] + 11}`].v, '有效销售额')
  assert.equal(sheet[`C${starts[0] + 10}`].v, 4 / 150)
  assert.equal(sheet[`D${starts[0] + 10}`].v, 4 / 150)
  assert.equal(sheet[`C${starts[0] + 10}`].s.numFmt, '0.00%')
  assert.equal(sheet[`C${starts[0] + 10}`].s.fill.fgColor.rgb, 'FFFFFF')
  assert.equal(sheet[`D${starts[0] + 10}`].s.fill.fgColor.rgb, 'A8E3DF')
  // Second block is 土豆片: orderSales = 100, deduction = 3 -> refundRate = 0.03
  assert.equal(sheet[`B${starts[1] + 10}`].v, '退款率')
  assert.equal(sheet[`C${starts[1] + 10}`].v, 0.03)
  assert.equal(sheet[`D${starts[1] + 10}`].v, 0.03)
  // Merges grow to cover the extra row in each block (14 rows per block -> span 13).
  const blockMerges = sheet['!merges'].filter(m => m.s.c === 0 && m.e.c === 0)
  assert.deepEqual(blockMerges, [
    { s: { r: starts[0] - 1, c: 0 }, e: { r: starts[0] - 1 + 13, c: 0 } },
    { s: { r: starts[1] - 1, c: 0 }, e: { r: starts[1] - 1 + 13, c: 0 } },
  ])
  assert.match(sheet.A2.v, /退款率=退款扣款÷订单成交额/)
  // Blank sales or unknown deduction stays blank, never zero.
  const blankFixture = previewFixture({ other: false, fresh: false })
  blankFixture.book.Sheets['产品预览'].C5 = { t: 'n', v: 0 }
  blankFixture.book.Sheets['产品预览'].D13 = { t: 's', v: '' }
  appendProductPreviewRefundRate(blankFixture.book)
  assert.equal(blankFixture.book.Sheets['产品预览'].C14.v, '')
  assert.equal(blankFixture.book.Sheets['产品预览'].D14.v, '')
})

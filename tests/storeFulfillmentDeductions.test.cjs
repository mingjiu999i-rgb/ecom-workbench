const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const ts = require('typescript')

require.extensions['.ts'] = (module, filename) => {
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  module._compile(output.outputText, filename)
}

const {
  parseOrderlessFulfillmentDeductionsFromTable,
  mergeStoreFulfillmentDeductions,
  filterStoreFulfillmentDeductions,
  summarizeFulfillmentTotals,
  summarizeFulfillmentByCategory,
  summarizeFulfillmentByDay,
  formatFulfillmentCategorySummary,
} = require('../src/utils/storeFulfillmentDeductions.ts')
const { encodeWorkbenchRows, decodeWorkbenchRows } = require('../src/services/workbenchRows.ts')
const {
  createStoreBusinessBackup,
  resetStoreBusiness,
  restoreStoreBusiness,
  storeBusinessSummary,
} = require('../src/utils/storeBusinessReset.ts')
const { createSettlementWorkbook } = require('../src/utils/settlementWorkbook.ts')
const { buildClientBriefWorkbook } = require('../src/utils/clientBriefWorkbook.ts')

const sampleFundTable = [
  ['拼多多店铺账务明细查询'],
  [''],
  ['起始时间：2026-12-22 00:00:00  终止时间：2026-12-28 23:59:59'],
  ['----------交易记录明细列表---------'],
  ['商户订单号', '发生时间', '收入金额（+元）', '支出金额（-元）', '账务类型', '备注', '业务描述'],
  // Order-linked rows (must be ignored by orderless fulfillment parser)
  ['261221-570089849193539', '2026-12-28 09:56:44', 9.09, 0, '交易收入', '-', '0010002|交易收入-订单收入'],
  ['261221-570089849193539', '2026-12-28 09:56:44', 0, -0.06, '技术服务费', '-', '0030002|技术服务费-基础技术服务费'],
  ['261221-570089849193539', '2026-12-27 10:00:00', 0, -3.00, '扣款', '-', '0040002|售后费用-售后补偿消费者'],
  ['261221-570089849193539', '2026-12-27 10:05:00', 0, -9.13, '扣款', '-', '0040003|售后费用-运费补偿'],
  // Non-fulfillment orderless rows (withdrawal + tech service fee batch refund -> must be ignored)
  ['', '2026-12-24 23:57:22', 0, -21000.00, '提现', '提现申请', '0080001|提现-提现申请'],
  ['', '2026-12-24 11:00:18', 0.12, 0, '其他', '技术服务费返还', '0030001|技术服务费-技术服务费'],
  ['', '2026-12-23 17:55:24', 0.06, 0, '其他', '技术服务费返还', '0030001|技术服务费-技术服务费'],
  // Orderless fulfillment penalty rows (must all be captured)
  ['', '2026-12-27 23:28:03', 0, -15.00, '扣款', '延迟发货5张', '0040004|售后费用-延迟发货'],
  ['', '2026-12-27 23:06:15', 0, -12.00, '扣款', '延迟发货4张', '0040004|售后费用-延迟发货'],
  ['', '2026-12-26 23:38:38', 0, -5.00, '扣款', '虚假轨迹1', '0040005|售后费用-虚假发货'],
  ['', '2026-12-26 22:32:36', 0, -3.00, '扣款', '延迟发货1张', '0040004|售后费用-延迟发货'],
  ['', '2026-12-26 22:09:14', 0, -5.00, '扣款', '缺货1', '0040006|售后费用-缺货'],
  ['', '2026-12-24 23:12:14', 0, -35.00, '扣款', '虚假轨迹2', '0040005|售后费用-虚假发货'],
  ['', '2026-12-24 22:09:52', 0, -105.00, '扣款', '延迟发货35张', '0040004|售后费用-延迟发货'],
  ['', '2026-12-23 22:06:03', 0, -5.00, '扣款', '缺货2', '0040006|售后费用-缺货'],
]

const baseData = () => ({
  clients: [{ id: 'c1', name: '测试甲方', contact: '', commissionRate: 0, note: '' }],
  stores: [{ id: 's1', clientId: 'c1', name: '测试店铺', platform: '拼多多', storeStatus: '正常' }],
  products: [{ id: 'p1', clientId: 'c1', name: '鸡蛋果', operationRate: 0.02, note: '' }],
  productLinks: [],
  skus: [],
  productCosts: [],
  operations: [],
  skuHistory: [],
  todos: [],
  profitRecords: [
    {
      id: 'pr1', storeId: 's1', productId: 'p1', date: '2026-12-24',
      amount: 1000, cost: 500, grossProfit: 500, promotion: 100, operationRate: 0.02, operationFee: 20,
      estimatedProfit: 380, quantity: 50, margin: 0.38, updatedAt: '2026-12-28T00:00:00Z',
    },
    {
      id: 'pr2', storeId: 's1', productId: 'p1', date: '2026-12-27',
      amount: 500, cost: 250, grossProfit: 250, promotion: 50, operationRate: 0.02, operationFee: 10,
      estimatedProfit: 190, quantity: 25, margin: 0.38, updatedAt: '2026-12-28T00:00:00Z',
    },
  ],
  collectionRecords: [
    {
      id: 'cr1', storeId: 's1', date: '2026-12-24', orderCount: 50, originalSales: 1000, effectiveSales: 1000,
      shippedRefund: 0, orderShippedRefund: 0, couponRefund: 0, basicServiceFee: 0, afterSaleCompensation: 0,
      smallPayment: 0, appealReimbursement: 0, productCost: 500, promotionFee: 100, estimatedProfit: 400,
      currentNet: 1000, unsettledAmount: 0, profit: 400, eligibleOrders: 50, settledOrders: 50,
      completionRate: 1, mature: true, missingCostOrders: 0, unknownFunds: 0, updatedAt: '2026-12-28T00:00:00Z',
    },
    {
      id: 'cr2', storeId: 's1', date: '2026-12-27', orderCount: 25, originalSales: 500, effectiveSales: 500,
      shippedRefund: 0, orderShippedRefund: 0, couponRefund: 0, basicServiceFee: 0, afterSaleCompensation: 0,
      smallPayment: 0, appealReimbursement: 0, productCost: 250, promotionFee: 50, estimatedProfit: 200,
      currentNet: 500, unsettledAmount: 0, profit: 200, eligibleOrders: 25, settledOrders: 25,
      completionRate: 1, mature: true, missingCostOrders: 0, unknownFunds: 0, updatedAt: '2026-12-28T00:00:00Z',
    },
  ],
  orderAccountingLedgers: [{
    storeId: 's1',
    initializedDates: ['2026-12-24', '2026-12-27'],
    orders: [
      { id: '261224-0001', date: '2026-12-24', receipt: 1000, cancelled: false, quantity: 50, productId: 'p1', unitCost: 10, supplement: false },
      { id: '261227-0001', date: '2026-12-27', receipt: 500, cancelled: false, quantity: 25, productId: 'p1', unitCost: 10, supplement: false },
    ],
    refunds: [],
    funds: [
      { key: 'f1', orderId: '261224-0001', income: 1000, expense: 0, businessCode: '0010002', category: 'positive' },
      { key: 'f2', orderId: '261227-0001', income: 500, expense: 0, businessCode: '0010002', category: 'positive' },
    ],
    promotions: [{ date: '2026-12-24', amount: 100 }, { date: '2026-12-27', amount: 50 }],
  }],
})

test('extracts only orderless fulfillment penalties, ignores withdrawals/tech-fees/order-linked rows, and deduplicates repeat imports', () => {
  const parsed = parseOrderlessFulfillmentDeductionsFromTable('s1', sampleFundTable)
  assert.equal(parsed.length, 8)
  const totals = summarizeFulfillmentTotals(parsed)
  assert.equal(totals.delayed, 135)
  assert.equal(totals.fake, 40)
  assert.equal(totals.outOfStock, 10)
  assert.equal(totals.other, 0)
  assert.equal(totals.netDeduction, 185)
  assert.equal(summarizeFulfillmentByCategory(parsed).length, 3)
  assert.equal(summarizeFulfillmentByDay(parsed).length, 4)
  assert.match(formatFulfillmentCategorySummary(parsed), /延迟发货.*135\.00/)

  // Raw remark text must never be stored on the record
  assert.equal(parsed.every(row => !('remark' in row)), true)

  // Merging into workbench data preserves unrelated financial collections by reference and deduplicates repeat merges
  const d0 = baseData()
  const d1 = mergeStoreFulfillmentDeductions(d0, parsed)
  assert.equal(d1.collectionRecords, d0.collectionRecords)
  assert.equal(d1.profitRecords, d0.profitRecords)
  assert.equal(d1.orderAccountingLedgers, d0.orderAccountingLedgers)
  const d2 = mergeStoreFulfillmentDeductions(d1, parsed)
  assert.equal(d2, d1)
})

test('storeFulfillmentDeductions encodes as a $value row for lightweight startup and survives codec round-trip', () => {
  const parsed = parseOrderlessFulfillmentDeductionsFromTable('s1', sampleFundTable)
  const doc = mergeStoreFulfillmentDeductions(baseData(), parsed)
  const rows = encodeWorkbenchRows(doc)
  const valueRow = rows.find(r => r.collection === '$value' && r.record_key === 'storeFulfillmentDeductions')
  assert.ok(valueRow, 'should encode as a $value row so startup profile loads it automatically')
  const decoded = decodeWorkbenchRows(rows)
  assert.deepEqual(decoded.storeFulfillmentDeductions, doc.storeFulfillmentDeductions)
})

test('store business reset cleans and restores storeFulfillmentDeductions by date, throughDate, and all dates', () => {
  const parsed = parseOrderlessFulfillmentDeductionsFromTable('s1', sampleFundTable)
  const doc = mergeStoreFulfillmentDeductions(baseData(), parsed)
  assert.equal(storeBusinessSummary(doc, 's1', { throughDate: '2026-12-24' }).counts.fulfillmentDeductions, 3)

  const backupThrough = createStoreBusinessBackup(doc, 's1', 'test@example.com', '2026-12-28T01:00:00Z', { throughDate: '2026-12-24' })
  const afterThrough = resetStoreBusiness(doc, backupThrough, 'test@example.com', '测试店铺')
  assert.equal(filterStoreFulfillmentDeductions(afterThrough, { storeId: 's1' }).length, 5)
  assert.equal(filterStoreFulfillmentDeductions(afterThrough, { storeId: 's1', endDate: '2026-12-24' }).length, 0)

  const restored = restoreStoreBusiness(afterThrough, backupThrough, 'test@example.com', '测试店铺', '2026-12-28T02:00:00Z')
  assert.equal(filterStoreFulfillmentDeductions(restored, { storeId: 's1' }).length, 8)
})

test('original settlement workbook and client brief workbook display fulfillment deductions without altering order profit', () => {
  const parsed = parseOrderlessFulfillmentDeductionsFromTable('s1', sampleFundTable)
  const docWithout = baseData()
  const docWith = mergeStoreFulfillmentDeductions(baseData(), parsed)

  // 1. Original settlement workbook: untouched when no fulfillment deductions
  const wbWithout = createSettlementWorkbook(docWithout, { clientId: 'c1', startDate: '2026-12-22', endDate: '2026-12-28' })
  assert.equal(wbWithout.SheetNames.includes('店铺履约扣款'), false)

  // Original settlement workbook: adds 总览 column + 店铺履约扣款 detail sheet when present
  const wbWith = createSettlementWorkbook(docWith, { clientId: 'c1', startDate: '2026-12-22', endDate: '2026-12-28' })
  assert.equal(wbWith.SheetNames.includes('店铺履约扣款'), true)
  const overview = wbWith.Sheets['总览']
  assert.match(String(overview.O5?.v || ''), /店铺履约扣款/)
  assert.equal(overview.O6?.v, 185)
  assert.equal(overview.O7?.v, 185)
  // Original profit column (F6) remains completely unchanged!
  assert.equal(overview.F6?.v, wbWithout.Sheets['总览'].F6?.v)

  // 2. Client brief workbook: shows independent fulfillment deduction block + adjusted net profit
  const briefWith = buildClientBriefWorkbook(docWith, { clientId: 'c1', startDate: '2026-12-22', endDate: '2026-12-28' })
  const sheet1 = briefWith.workbook.Sheets['经营简报']
  const allValues = Object.values(sheet1).map(c => c?.v)
  assert.ok(allValues.some(v => typeof v === 'string' && v.includes('店铺履约扣款合计')))
  assert.ok(allValues.some(v => v === -185))
  assert.ok(allValues.some(v => typeof v === 'string' && v.includes('扣减履约扣款后参考净盈亏')))
  // Total original profit = 380 + 190 = 570; adjusted = 570 - 185 = 385
  assert.ok(allValues.some(v => v === 385))
})

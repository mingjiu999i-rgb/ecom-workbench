const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const ts = require('typescript')

// Compile the production TypeScript in this isolated Node test process.
require.extensions['.ts'] = (module, filename) => {
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  module._compile(output.outputText, filename)
}
const { preparePddAccounting, reportFingerprint } = require('../src/utils/pddLedger.ts')
const { normalizeCollectionRefunds } = require('../src/utils/collectionRefunds.ts')
const { createSettlementWorkbook } = require('../src/utils/settlementWorkbook.ts')

const products = [{ id: 'product', name: '产品', operationRate: 0.02 }]
const order = (id = '251001-1', date = '2026-10-01') => ({ id, shop: '店铺', payTime: date, payDate: date, receipt: 100, status: '已发货', productId: 'link', product: '产品', specification: '一件', skuCode: 'sku', quantity: 1 })
const refund = (id = 'refund-1', orderId = '251001-1', amount = 30, status = '退款成功') => ({ id, orderId, shop: '店铺', status, stage: '已发货', refundAmount: amount, appliedAt: '2026-10-10', approvedAt: '2026-10-10', refundDate: '2026-10-10' })
const fund = (key, expense = 0, income = 0, businessCode = '0030002', category = 'other', orderId = '251001-1') => ({ key, orderId, shop: '店铺', occurredAt: '2026-10-10', income, expense, accountType: '', businessCode, businessName: '', businessDescription: '', category })
const promotion = { key: 'promo', shop: '店铺', date: '2026-10-01', amount: 20 }
const resolveCost = () => ({ cost: 30, productId: 'product', product: '产品', specification: '', skuCode: 'sku', source: 'SKU 编码' })
const input = (overrides = {}) => ({ storeId: 'store', shop: '店铺', orders: [], refunds: [], funds: [], promotions: [], reportTypes: new Set(), savedRecords: [], savedProfits: [], products, resolveCost, linkedProductId: () => 'product', ...overrides })
const records = result => result.summaries.map(({ shop, ...row }) => ({ ...row, id: row.date, storeId: 'store', refundBasis: 'order_paid_at', updatedAt: '' }))
const profitRecords = result => result.productMetrics.map(({ rate, ...row }) => ({ ...row, id: `${row.date}-${row.productId}`, storeId: 'store', operationRate: rate, updatedAt: '' }))
const initial = () => preparePddAccounting(input({ orders: [order()], promotions: [promotion], funds: [fund('credit', 0, 100, '0010002', 'positive')] }))
const next = (previous, overrides = {}) => preparePddAccounting(input({ previous: JSON.parse(JSON.stringify(previous.ledger)), savedRecords: records(previous), savedProfits: profitRecords(previous), ...overrides }))

test('refund-only refresh after reload backfills October 1 without resending fixed reports', () => {
  const first = initial()
  const funded = next(first, { funds: [fund('refund', -30, 0, '0020002', 'refund')] })
  const result = next(funded, { refunds: [refund()] })
  assert.equal(result.summaries.length, 1)
  const row = result.summaries[0]
  assert.equal(row.date, '2026-10-01')
  assert.equal(row.orderCount, 1)
  assert.equal(row.originalSales, 100)
  assert.equal(row.shippedRefund, 30)
  assert.equal(row.effectiveSales, 70)
  assert.equal(row.promotionFee, 20)
  assert.equal(row.productCost, 30)
  assert.equal(row.currentNet, 70)
  assert.equal(result.productMetrics[0].promotion, 20)
  assert.equal(result.productMetrics[0].amount, 70)
})

test('new-day orders and late fees, coupon refunds, reimbursements use original order ID', () => {
  const first = initial()
  const result = next(first, { orders: [order('251010-2', '2026-10-10')], refunds: [refund()], funds: [
    fund('fee', -5), fund('refund', -30, 0, '0020002', 'refund'),
    fund('coupon', -2, 0, '0020005', 'refund'), fund('appeal', 0, 4, '0130005'),
  ] })
  const row = result.summaries.find(row => row.date === '2026-10-01')
  assert.equal(row.shippedRefund, 30)
  assert.equal(row.couponRefund, 2)
  assert.equal(row.basicServiceFee, 5)
  assert.equal(row.appealReimbursement, 4)
  assert.equal(row.currentNet, 67)
  assert.equal(row.profit, 17)
  assert.equal(row.effectiveSales, 68)
  assert.equal(row.promotionFee, 20)
  const today = result.summaries.find(row => row.date === '2026-10-10')
  assert.equal(today.shippedRefund, 0)
  assert.equal(today.basicServiceFee, 0)
  assert.equal(today.currentNet, 0)
})

test('overlapping refund and fund uploads are idempotent, while distinct partial refunds add up', () => {
  const events = { refunds: [refund(), refund('refund-2', '251001-1', 10)], funds: [fund('fee-1', -5), fund('fee-2', -5), fund('refund-1', -30, 0, '0020002', 'refund'), fund('refund-2', -10, 0, '0020002', 'refund')] }
  const first = next(initial(), events)
  const repeated = next(first, events)
  assert.deepEqual(repeated.ledger, first.ledger)
  assert.deepEqual(repeated.summaries, first.summaries)
  assert.equal(repeated.summaries[0].shippedRefund, 40)
  assert.equal(repeated.summaries[0].basicServiceFee, 10)
})

test('funds-only import preserves previous refund, promotion and frozen cost', () => {
  const refunded = next(initial(), { refunds: [refund()], funds: [fund('refund', -30, 0, '0020002', 'refund')] })
  const result = next(refunded, { funds: [fund('fee', -5)], resolveCost: () => ({ ...resolveCost(), cost: 80 }) })
  assert.equal(result.summaries[0].shippedRefund, 30)
  assert.equal(result.summaries[0].currentNet, 65)
  assert.equal(result.summaries[0].promotionFee, 20)
  assert.equal(result.summaries[0].productCost, 30)
})

test('pending after-sale status becomes success using the same after-sale ID', () => {
  const pending = next(initial(), { refunds: [refund('refund-1', '251001-1', 30, '处理中')] })
  assert.equal(pending.summaries[0].shippedRefund, 0)
  const completed = next(pending, { refunds: [refund()], funds: [fund('refund', -30, 0, '0020002', 'refund')] })
  assert.equal(completed.ledger.refunds.length, 1)
  assert.equal(completed.summaries[0].shippedRefund, 30)
})

test('unmatched adjustments and promotion-first imports wait for the matching order', () => {
  const waiting = preparePddAccounting(input({ refunds: [refund()], funds: [fund('fee', -5), fund('refund', -30, 0, '0020002', 'refund')], promotions: [promotion] }))
  assert.equal(waiting.summaries.length, 0)
  assert.equal(waiting.unmatchedRefunds, 1)
  assert.equal(waiting.unmatchedFunds, 2)
  const result = next(waiting, { orders: [order()] })
  assert.equal(result.unmatchedRefunds, 0)
  assert.equal(result.summaries[0].date, '2026-10-01')
  assert.equal(result.summaries[0].shippedRefund, 30)
  assert.equal(result.summaries[0].basicServiceFee, 5)
  assert.equal(result.summaries[0].promotionFee, 20)
})

test('legacy summaries stay intact until a complete one-time initialization', () => {
  const savedRecords = records(initial())
  savedRecords[0].orderCount = 2
  const partial = preparePddAccounting(input({ savedRecords, orders: [order()], refunds: [refund()], funds: [fund('fee', -5), fund('credit', 0, 100, '0010002', 'positive')], reportTypes: new Set(['orders', 'refunds', 'funds']) }))
  assert.deepEqual(partial.blockedDates, ['2026-10-01'])
  assert.equal(partial.summaries.length, 0)
  const complete = preparePddAccounting(input({ previous: partial.ledger, savedRecords, orders: [order('251001-2')], reportTypes: new Set(['orders', 'refunds', 'funds']) }))
  assert.equal(complete.blockedDates.length, 0)
  assert.equal(complete.summaries[0].orderCount, 2)
})

test('cross-month refund stays with September order', () => {
  const first = preparePddAccounting(input({ orders: [order('250930-1', '2026-09-30')] }))
  const result = next(first, { refunds: [refund('refund-sep', '250930-1', 20)], funds: [fund('refund-sep', -20, 0, '0020002', 'refund', '250930-1')] })
  assert.equal(result.summaries[0].date, '2026-09-30')
  assert.equal(result.summaries[0].shippedRefund, 20)
  assert.equal(result.productMetrics[0].date, '2026-09-30')
})

test('historical refund-date display is repaired from saved order-date amount', () => {
  const row = { ...records(initial())[0], refundBasis: 'refund_completed_at', shippedRefund: 0, orderShippedRefund: 30, effectiveSales: 70 }
  const [repaired] = normalizeCollectionRefunds([row])
  assert.equal(repaired.shippedRefund, 30)
  assert.equal(repaired.refundBasis, 'order_paid_at')
  assert.equal(repaired.promotionFee, 20)
  const unrepairable = { ...row, orderShippedRefund: undefined }
  assert.equal(normalizeCollectionRefunds([unrepairable])[0].refundBasis, 'refund_completed_at')
})

test('settlement workbook uses the same order-date refund in filtered summary and daily sheet', () => {
  const result = next(initial(), { refunds: [refund()], funds: [fund('refund', -30, 0, '0020002', 'refund')] })
  const data = { clients: [{ id: 'client', name: '甲方' }], stores: [{ id: 'store', clientId: 'client', name: '店铺', storeStatus: '启用' }], products, collectionRecords: records(result), profitRecords: profitRecords(result) }
  const workbook = createSettlementWorkbook(data, { clientId: 'client', startDate: '2026-10-01', endDate: '2026-10-01' })
  assert.equal(workbook.Sheets['店铺回款'].E8.v, 30)
  assert.equal(workbook.Sheets['店铺回款'].M8.v, 20)
  assert.equal(workbook.Sheets['总览'].G7.v, 30)
})

test('product preview updates effective sales when a confirmed refund is backfilled', () => {
  const result = next(initial(), { refunds: [refund()], funds: [
    fund('refund', -30, 0, '0020002', 'refund'),
    fund('coupon', -2, 0, '0020005', 'refund'),
    fund('fee', -5), fund('compensation', -3, 0, '0040002'), fund('small', -2, 0, '0040001'),
  ] })
  const currentCollection = records(result)[0]
  const currentProfit = profitRecords(result)[0]
  const data = {
    clients: [{ id: 'client', name: '甲方' }],
    stores: [{ id: 'store', clientId: 'client', name: '店铺', storeStatus: '启用' }],
    products,
    collectionRecords: [currentCollection, { ...currentCollection, id: 'legacy', date: '2026-10-02' }],
    profitRecords: [currentProfit, { ...currentProfit, id: 'legacy', date: '2026-10-02' }],
    orderAccountingLedgers: [result.ledger],
  }
  const preview = createSettlementWorkbook(data, { clientId: 'client' }).Sheets['产品预览']
  assert.deepEqual(Array.from({ length: 13 }, (_, index) => preview[`B${index + 5}`].v), [
    '店铺成交额（对照）', '货品成本', '商品毛利润', '推广花费', '运营费用预估', '当天销量',
    '初始盈亏', '初始毛利率', '退款扣款', '退款率', '有效销售额', '最新盈亏', '最新毛利率',
  ])
  assert.equal(preview.C5.v, 100)
  assert.equal(preview.D5.v, 100)
  assert.equal(preview.E5.v, 200)
  assert.equal(preview.C6.v, 30)
  assert.equal(preview.C7.v, preview.C5.v - preview.C6.v)
  assert.equal(preview.C9.v, 2)
  assert.equal(preview.C14.v, 0.42)
  assert.equal(preview.D14.v, 0.42)
  assert.equal(preview.E14.v, 0.42)
  assert.equal(preview.C15.v, 68)
  assert.equal(preview.D15.v, 68)
  assert.equal(preview.E15.v, 136)
  assert.equal(preview.D6.v, currentProfit.cost)
  assert.equal(preview.E6.v, currentProfit.cost * 2)
  assert.equal(preview.D8.v, currentProfit.promotion)
  assert.equal(preview.E8.v, currentProfit.promotion * 2)
  assert.equal(preview.D9.v, currentProfit.operationFee)
  assert.equal(preview.E9.v, currentProfit.operationFee * 2)
  assert.equal(preview.D10.v, currentProfit.quantity)
  assert.equal(preview.E10.v, currentProfit.quantity * 2)
  assert.equal(preview.E7.v, 140)
  assert.equal(preview.E11.v, preview.E7.v - preview.E8.v - preview.E9.v)
  assert.equal(preview.C11.v, 48)
  assert.equal(preview.C12.v, 0.48)
  assert.equal(preview.C13.v, 42)
  assert.equal(preview.C16.v, 6)
  assert.equal(preview.C17.v, 0.06)
  assert.equal(preview.D11.v, preview.D7.v - preview.D8.v - preview.D9.v)
  assert.equal(preview.E13.v, 84)
  assert(!Object.values(preview).some(cell => cell?.v === '待补齐'))
  assert.equal(preview.C15.v + preview.C13.v - preview.C5.v, 10) // Service fee, compensation and small payment.
  const later = next(result, { funds: [fund('refund-later', -10, 0, '0020002', 'refund')] })
  const changed = createSettlementWorkbook({ ...data, collectionRecords: records(later), profitRecords: profitRecords(later), orderAccountingLedgers: [later.ledger] }, { clientId: 'client' }).Sheets['产品预览']
  assert.equal(changed.C5.v, 100)
  assert.equal(changed.C14.v, 0.52)
  assert.equal(changed.C15.v, 58)
  assert.equal(changed.C13.v, 52)
  assert.equal(changed.C16.v, -4)
  const mixedDay = createSettlementWorkbook({ ...data,
    stores: [...data.stores, { id: 'legacy', clientId: 'client', name: '历史店铺', storeStatus: '启用' }],
    collectionRecords: [currentCollection, { ...currentCollection, id: 'legacy', storeId: 'legacy' }],
    profitRecords: [currentProfit, { ...currentProfit, id: 'legacy', storeId: 'legacy' }],
  }, { clientId: 'client' }).Sheets['产品预览']
  assert.equal(mixedDay.C5.v, 200)
  assert.equal(mixedDay.C6.v, currentProfit.cost * 2)
  assert.equal(mixedDay.C8.v, currentProfit.promotion * 2)
  assert.equal(mixedDay.C9.v, currentProfit.operationFee * 2)
  assert.equal(mixedDay.C10.v, currentProfit.quantity * 2)
  assert.equal(mixedDay.C14.v, 0.42)
  assert.equal(mixedDay.C15.v, 136)
  assert.equal(mixedDay.C13.v, 84)
})

test('product preview attributes deductions to their order product and rejects mismatched product totals', () => {
  const otherProduct = { id: 'other-product', name: '另一产品', operationRate: 0.02 }
  const otherOrder = { ...order('251001-2'), receipt: 50, product: otherProduct.name }
  const result = preparePddAccounting(input({
    orders: [order(), otherOrder], refunds: [refund()], promotions: [promotion], products: [...products, otherProduct],
    funds: [fund('credit-a', 0, 100, '0010002', 'positive'), fund('credit-b', 0, 50, '0010002', 'positive', otherOrder.id),
      fund('refund', -30, 0, '0020002', 'refund'), fund('fee', -5, 0, '0030002', 'other', otherOrder.id)],
    resolveCost: current => ({ ...resolveCost(), cost: current.id === otherOrder.id ? 20 : 30, productId: current.id === otherOrder.id ? otherProduct.id : products[0].id }),
  }))
  const data = {
    clients: [{ id: 'client', name: '甲方' }], stores: [{ id: 'store', clientId: 'client', name: '店铺', storeStatus: '启用' }],
    products: [...products, otherProduct], collectionRecords: records(result), profitRecords: profitRecords(result), orderAccountingLedgers: [result.ledger],
  }
  const amountAt = (preview, name, metricOffset) => {
    const heading = Object.entries(preview).find(([address, cell]) => /^A\d+$/.test(address) && cell.v === name)?.[0]
    assert(heading, `missing ${name}`)
    return preview[`C${Number(heading.slice(1)) + metricOffset}`].v
  }
  const preview = createSettlementWorkbook(data, { clientId: 'client' }).Sheets['产品预览']
  assert.equal(amountAt(preview, '产品', 1), 100)
  assert.equal(amountAt(preview, '产品', 9), 30)
  assert.equal(amountAt(preview, otherProduct.name, 1), 50)
  assert.equal(amountAt(preview, otherProduct.name, 9), 5)

  const mismatched = { ...data, profitRecords: data.profitRecords.map(row => ({ ...row, amount: row.amount === 70 ? 50 : 70 })) }
  const historical = createSettlementWorkbook(mismatched, { clientId: 'client' }).Sheets['产品预览']
  assert.equal(amountAt(historical, '产品', 1), '')
  assert.equal(amountAt(historical, otherProduct.name, 1), '')

  const wrongCosts = { ...data, profitRecords: data.profitRecords.map(row => ({ ...row, cost: row.cost === 30 ? 20 : 30 })) }
  const untrusted = createSettlementWorkbook(wrongCosts, { clientId: 'client' }).Sheets['产品预览']
  assert.equal(amountAt(untrusted, '产品', 1), '')
  assert.equal(amountAt(untrusted, otherProduct.name, 1), '')
})

test('single-product preview uses saved store days only when cost and promotion reconcile', () => {
  const result = initial()
  const collection = { ...records(result)[0], originalSales: 930, effectiveSales: 928 }
  const profit = { ...profitRecords(result)[0], amount: 927, cost: 700, promotion: 20, operationFee: 18, quantity: 40 }
  const data = {
    clients: [{ id: 'client', name: '甲方' }],
    stores: [{ id: 'store', clientId: 'client', name: '店铺', storeStatus: '启用' }],
    products, collectionRecords: [collection], profitRecords: [profit], orderAccountingLedgers: [result.ledger],
  }
  const preview = createSettlementWorkbook(data, { clientId: 'client' }).Sheets['产品预览']
  assert.equal(preview.B5.v, '店铺成交额（对照）')
  assert.equal(preview.C5.v, 930)
  assert.equal(preview.C6.v, 700)
  assert.equal(preview.C8.v, 20)
  assert.equal(preview.C9.v, 18)
  assert.equal(preview.C10.v, 40)
  assert.equal(preview.C15.v, 927)
  for (const row of [7, 11, 12, 13, 14, 16, 17]) assert.equal(preview[`C${row}`].v, '')
  assert.equal(createSettlementWorkbook(data, { clientId: 'client' }).Sheets['店铺回款'].D8.v, 930)
  const reconciled = { ...data, collectionRecords: [{ ...collection, productCost: 700, promotionFee: 20, shippedRefund: 2 }] }
  const filled = createSettlementWorkbook(reconciled, { clientId: 'client' }).Sheets['产品预览']
  assert.equal(filled.C7.v, 230)
  assert.equal(filled.C11.v, 192)
  assert.equal(filled.C13.v, 2)
  assert.equal(filled.C14.v, 2 / 930)
  assert.equal(filled.C16.v, 190)
  assert.equal(filled.D16.v, 190)
  assert.equal(filled.C7.s.fill.fgColor.rgb, 'FFFFFF')
  assert.equal(filled.C14.s.fill.fgColor.rgb, 'FFFFFF')
  assert.equal(filled.D7.s.fill.fgColor.rgb, 'A8E3DF')
  assert.equal(filled.D14.s.fill.fgColor.rgb, 'A8E3DF')
  assert.equal(filled.D16.s.fill.fgColor.rgb, 'A8E3DF')
  assert(!Object.values(filled).some(cell => cell?.s?.fill?.fgColor?.rgb === 'FFF6E5'))
  const proxy = createSettlementWorkbook({ ...reconciled, profitRecords: [{ ...profit, quantity: undefined }] }, { clientId: 'client' }).Sheets['产品预览']
  assert.equal(proxy.C10.v, collection.orderCount)
  assert.match(proxy.C10.s.numFmt, /\*/)
  assert.equal(proxy.C10.s.fill.fgColor.rgb, 'FFFFFF')
  assert.equal(proxy.D10.v, collection.orderCount)
  assert.equal(proxy.D10.s.fill.fgColor.rgb, 'A8E3DF')
  const largeDifference = createSettlementWorkbook({ ...reconciled, profitRecords: [{ ...profit, amount: 800 }] }, { clientId: 'client' }).Sheets['产品预览']
  assert.equal(largeDifference.C7.v, '')
  assert.equal(largeDifference.C13.v, '')
  assert.equal(largeDifference.C14.v, '')
})

test('all clients export separate overview, product preview and store details with cross-store monthly totals', t => {
  // Keep the appended yesterday section aligned with this October 1 fixture.
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-02T04:00:00Z') })
  const first = initial()
  const baseProfit = profitRecords(first)[0]
  const data = {
    clients: [{ id: 'client', name: '甲方一' }, { id: 'other', name: '甲方二' }],
    stores: [
      { id: 'store', clientId: 'client', name: '店铺', storeStatus: '启用' },
      { id: 'second', clientId: 'client', name: '第二店铺', storeStatus: '启用' },
      { id: 'other', clientId: 'other', name: '另一甲方店', storeStatus: '启用' },
    ], products,
    collectionRecords: [...records(first), { ...records(first)[0], id: 'second', storeId: 'second' }, { ...records(first)[0], id: 'other', storeId: 'other' }],
    profitRecords: [baseProfit, { ...baseProfit, id: 'second', storeId: 'second' }, { ...baseProfit, id: 'other', storeId: 'other' }],
  }
  const workbook = createSettlementWorkbook(data, { clientId: 'client' })
  assert.deepEqual(workbook.SheetNames, ['总览', '产品预览', '店铺回款', '第二店铺回款'])
  const preview = workbook.Sheets['产品预览']
  assert.equal(preview.A1.v, '产品利润汇总')
  assert.equal(preview.C4.v, '10月1日')
  assert.equal(preview.D4.v, '10月份数据')
  assert.equal(preview.B5.v, '店铺成交额（对照）')
  assert.equal(preview.C5.v, 200)
  assert.equal(preview.D5.v, 200)
  assert.equal(preview.C15.v, 200)
  assert.equal(preview.D15.v, 200)
  assert.equal(preview.D7.v, 140)
  assert.equal(workbook.Sheets['总览'].A12.v, '规格销量汇总')
  assert(!Object.values(workbook.Sheets['总览']).some(cell => cell?.v === '销量待补明细'))
  assert.equal(workbook.Sheets['总览']['!ref'], 'A1:N16') // Keep M and append the display-only today-refund column N.
  assert(!Object.values(workbook.Sheets['总览']).some(cell => cell?.v === '产品利润汇总'))
  const other = createSettlementWorkbook(data, { clientId: 'other' })
  assert.deepEqual(other.SheetNames, ['总览', '产品预览', '另一甲方店回款'])
  assert.equal(other.Sheets['产品预览'].C15.v, 100)
  const empty = createSettlementWorkbook({ ...data, profitRecords: [] }, { clientId: 'client' })
  assert.equal(empty.Sheets['产品预览'].A4.v, '暂无已同步的产品利润数据')
})

test('fingerprints are stable and do not retain raw remarks', () => {
  assert.equal(reportFingerprint('订单|备注'), reportFingerprint('订单|备注'))
  assert.notEqual(reportFingerprint('订单|备注'), reportFingerprint('订单|另一备注'))
  assert.match(reportFingerprint('订单|备注'), /^[0-9a-f]+$/)
})


test('SKU edits affect newly imported orders but neither reimports nor refunds reprice old orders', () => {
  const first = initial()
  const result = next(first, {
    orders: [order(), order('251013-2', '2026-10-13')],
    resolveCost: () => ({ ...resolveCost(), cost: 80 }),
  })
  assert.equal(result.ledger.orders.find(row => row.id === '251001-1').unitCost, 30)
  assert.equal(result.ledger.orders.find(row => row.id === '251013-2').unitCost, 80)
  assert.equal(result.summaries.find(row => row.date === '2026-10-01').productCost, 30)
  assert.equal(result.summaries.find(row => row.date === '2026-10-13').productCost, 80)
  const adjusted = next(result, { refunds: [refund()], funds: [fund('refund', -30, 0, '0020002', 'refund')] })
  assert.equal(adjusted.summaries[0].productCost, 30)
})

test('free SKU snapshot remains zero after a price change', () => {
  const first = preparePddAccounting(input({ orders: [order()], resolveCost: () => ({ ...resolveCost(), cost: 0 }) }))
  const result = next(first, { orders: [order()] })
  assert.equal(result.summaries[0].productCost, 0)
})

test('refund amount is taken from actual principal and coupon funds, without double counting after-sale amount', () => {
  const result = next(initial(), {
    refunds: [refund('refund-1', '251001-1', 99)],
    funds: [fund('refund', -30, 0, '0020002', 'refund'), fund('coupon', -2, 0, '0020005', 'refund')],
  })
  assert.equal(result.summaries[0].shippedRefund, 30)
  assert.equal(result.summaries[0].couponRefund, 2)
  assert.equal(result.summaries[0].effectiveSales, 68)
  assert.equal(result.productMetrics[0].amount, 68)
  const unfunded = next(initial(), { refunds: [refund()] })
  assert.equal(unfunded.pendingRefundFunds, 1)
  assert.equal(unfunded.summaries[0].shippedRefund, 0)
})

test('a refund does not redistribute previously assigned promotion between products', () => {
  const twoProducts = [...products, { id: 'second', name: '产品二', operationRate: 0.02 }]
  const first = preparePddAccounting(input({
    products: twoProducts, orders: [order(), order('251001-2')], promotions: [promotion],
    resolveCost: order => ({ ...resolveCost(), productId: order.id === '251001-2' ? 'second' : 'product' }),
  }))
  const result = next(first, { products: twoProducts, refunds: [refund()], funds: [fund('refund', -30, 0, '0020002', 'refund')] })
  assert.deepEqual(result.productMetrics.map(row => row.promotion), [10, 10])
  assert.equal(result.summaries[0].promotionFee, 20)
})

test('legacy initialization cannot erase settled receipts when the wrong fund date range is uploaded', () => {
  const partial = preparePddAccounting(input({ savedRecords: records(initial()), orders: [order()], refunds: [refund()], funds: [fund('fee', -5)], reportTypes: new Set(['orders', 'refunds', 'funds']) }))
  assert.deepEqual(partial.blockedDates, ['2026-10-01'])
  assert.equal(partial.summaries.length, 0)
})

test('unshipped full refunds remove sales and cost while retaining the original promotion in product profit', () => {
  const result = next(initial(), { refunds: [{ ...refund(), stage: '未发货' }] })
  assert.equal(result.summaries[0].orderCount, 0)
  assert.equal(result.summaries[0].effectiveSales, 0)
  assert.equal(result.summaries[0].productCost, 0)
  assert.equal(result.summaries[0].promotionFee, 20)
  assert.equal(result.productMetrics[0].amount, 0)
  assert.equal(result.productMetrics[0].cost, 0)
  assert.equal(result.productMetrics[0].quantity, 0)
  assert.equal(result.productMetrics[0].promotion, 20)
  assert.equal(result.productMetrics[0].estimatedProfit, -20)
})

test('orderCount sums valid non-supplement item quantities and excludes invalid or unshipped-refunded statuses', () => {
  const result = preparePddAccounting(input({
    orders: [
      { ...order('261207-valid-1', '2026-12-07'), status: '待发货', quantity: 2, receipt: 40 },
      { ...order('261207-valid-2', '2026-12-07'), status: '已发货，待收货', quantity: 3, receipt: 60 },
      { ...order('261207-shipped-refund', '2026-12-07'), status: '已发货，退款成功', quantity: 1, receipt: 20 },
      { ...order('261207-unshipped-status', '2026-12-07'), status: '未发货，退款成功', quantity: 4, receipt: 80 },
      { ...order('261207-unshipped-aftersale', '2026-12-07'), status: '待发货', quantity: 2, receipt: 40 },
      { ...order('261207-cancelled', '2026-12-07'), status: '已取消', quantity: 1, receipt: 20 },
      { ...order('261207-pending', '2026-12-07'), status: '待成交', quantity: 1, receipt: 20 },
      { ...order('261207-unclosed', '2026-12-07'), status: '未成交，退款成功', quantity: 1, receipt: 20 },
      { ...order('261207-unpaid', '2026-12-07'), status: '待付款', quantity: 1, receipt: 20 },
      { ...order('261207-supplement', '2026-12-07'), status: '已发货', product: '补收差价', quantity: 5, receipt: 10 },
      { ...order('261207-no-paydate', ''), status: '待成交', quantity: 9, receipt: 180 },
    ],
    refunds: [
      { ...refund('ref-unshipped', '261207-unshipped-aftersale', 40), stage: '未发货' },
      { ...refund('ref-shipped', '261207-shipped-refund', 20), stage: '已发货' },
    ],
    funds: [
      fund('refund-shipped', -20, 0, '0020002', 'refund', '261207-shipped-refund'),
    ],
  }))
  assert.equal(result.summaries.length, 1)
  const row = result.summaries[0]
  assert.equal(row.date, '2026-12-07')
  // Valid non-supplement item quantities: 2 + 3 + 1 = 6 (shipped-refund kept; unshipped-status/aftersale, cancelled/pending/unclosed/unpaid, supplement excluded)
  assert.equal(row.orderCount, 6)
  // Valid eligible order count includes supplement row (4 eligible order rows), original sales = 40 + 60 + 20 + 10 = 130
  assert.equal(row.eligibleOrders, 4)
  assert.equal(row.originalSales, 130)
  assert.equal(row.shippedRefund, 20)
  assert.equal(row.effectiveSales, 110)
  assert.equal(row.productCost, 180)
})

test('importing a new date applies the new orderCount without recalculating untouched historical dates', () => {
  const first = initial()
  const historical = { ...records(first)[0], orderCount: 99 }
  const result = preparePddAccounting(input({
    previous: JSON.parse(JSON.stringify(first.ledger)),
    savedRecords: [historical],
    savedProfits: profitRecords(first),
    orders: [
      { ...order('261208-1', '2026-12-08'), status: '待发货', quantity: 2 },
      { ...order('261208-2', '2026-12-08'), status: '未发货，退款成功', quantity: 3 },
    ],
  }))
  assert.deepEqual(result.summaries.map(row => row.date), ['2026-12-08'])
  assert.equal(result.summaries[0].orderCount, 2)
  assert.equal(historical.orderCount, 99)
})

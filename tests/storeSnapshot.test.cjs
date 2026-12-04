const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const ts = require('typescript')

const compile = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText,
  filename,
)
require.extensions['.ts'] = compile
require.extensions['.tsx'] = compile
require.extensions['.css'] = () => {}

const { buildStoreSnapshots, summarizeStorePeriod } = require('../src/utils/storeSnapshot.ts')

const collection = (storeId, date, extra = {}) => ({
  id: `col-${storeId}-${date}`,
  storeId,
  date,
  orderCount: 10,
  originalSales: 10000,
  effectiveSales: 9000,
  shippedRefund: 1000,
  orderShippedRefund: 1000,
  refundBasis: 'order_paid_at',
  couponRefund: 0,
  basicServiceFee: 0,
  afterSaleCompensation: 0,
  smallPayment: 0,
  appealReimbursement: 0,
  productCost: 4000,
  promotionFee: 1500,
  estimatedProfit: 3500,
  currentNet: 8500,
  unsettledAmount: 500,
  profit: 3000,
  eligibleOrders: 10,
  settledOrders: 9,
  completionRate: 0.9,
  mature: false,
  missingCostOrders: 0,
  unknownFunds: 0,
  updatedAt: '2026-12-03T01:00:00Z',
  ...extra,
})

const product = (storeId, date, extra = {}) => ({
  id: `prof-${storeId}-${date}-p1`,
  storeId,
  productId: 'p1',
  date,
  amount: 9000,
  cost: 4000,
  grossProfit: 5000,
  promotion: 1500,
  operationRate: 0.1,
  operationFee: 900,
  estimatedProfit: 2600,
  quantity: 10,
  margin: 2600 / 9000,
  updatedAt: '2026-12-03T01:00:00Z',
  ...extra,
})

const baseline = (storeId, date, estimatedProfit = 3500) => ({
  id: `base-${storeId}-${date}`,
  storeId,
  date,
  recordedAt: '2026-12-03T01:00:00Z',
  orderCount: 10,
  collectionProfit: estimatedProfit + 1000,
  products: [{ productId: 'p1', estimatedProfit }],
})

const baseOptions = (extra = {}) => ({
  mode: '7d',
  singleDate: '2026-12-02',
  dayCompare: 'prev_day',
  customStart: '2026-11-26',
  customEnd: '2026-12-02',
  clientId: '',
  showPaused: false,
  sortBy: 'default',
  storeOrder: { mode: 'default', ids: [] },
  ...extra,
})

const fixture = () => ({
  clients: [{ id: 'c1', name: '甲方一', remark: '' }, { id: 'c2', name: '甲方二', remark: '' }],
  stores: [
    { id: 's1', clientId: 'c1', name: '店铺 A', platform: '拼多多', storeStatus: '启用' },
    { id: 's2', clientId: 'c2', name: '店铺 B', platform: '拼多多', storeStatus: '启用' },
    { id: 's3', clientId: 'c1', name: '暂停店铺', platform: '拼多多', storeStatus: '暂停' },
  ],
  products: [], productLinks: [], skus: [], productCosts: [], operations: [], skuHistory: [], todos: [],
  collectionRecords: [
    // s1 latest date = 2026-12-02 (curr 11-26..12-02, prev 11-19..11-25)
    collection('s1', '2026-12-02', { originalSales: 12000 }),
    collection('s1', '2026-12-01', { originalSales: 10000 }),
    collection('s1', '2026-11-24', { originalSales: 20000 }),
    // s2 latest date = 2026-12-01 (curr 11-25..12-01, prev 11-18..11-24)
    collection('s2', '2026-12-01', { originalSales: 8000 }),
    collection('s2', '2026-11-20', { originalSales: 10000 }),
    // s3 paused
    collection('s3', '2026-11-28', { originalSales: 5000 }),
  ],
  profitRecords: [
    product('s1', '2026-12-02'),
    product('s1', '2026-12-01'),
    product('s1', '2026-11-24'),
    product('s2', '2026-12-01'),
    product('s2', '2026-11-20'),
    product('s3', '2026-11-28'),
  ],
  profitBaselines: [
    baseline('s1', '2026-12-02', 5300),
    baseline('s1', '2026-12-01', 3500),
    baseline('s1', '2026-11-24', 8000),
    baseline('s2', '2026-12-01', 1600),
    baseline('s2', '2026-11-20', 2500),
  ],
})

test('each store compares its own latest 7-day frontend sales, initial profit and margin against its prior 7 days', () => {
  const data = fixture()
  const before = JSON.stringify(data)
  const result = buildStoreSnapshots(data, baseOptions())

  assert.equal(result.validRange, true)
  assert.equal(result.rows.length, 2)

  const s1 = result.rows[0]
  assert.equal(s1.store.id, 's1')
  assert.equal(s1.current.start, '2026-11-26')
  assert.equal(s1.current.end, '2026-12-02')
  assert.equal(s1.previous.start, '2026-11-19')
  assert.equal(s1.previous.end, '2026-11-25')
  assert.equal(s1.current.savedCollectionDays, 2)
  assert.equal(s1.current.originalSales, 22000)
  assert.equal(s1.current.initialProfit, 8800)
  assert.ok(Math.abs(s1.current.initialMargin - 8800 / 22000) < 1e-9)
  assert.equal(s1.deltas.sales.tone, 'good')
  assert.ok(Math.abs(s1.deltas.sales.ratio - 0.1) < 1e-9)
  assert.equal(s1.deltas.initialProfit.tone, 'good')
  assert.ok(Math.abs(s1.deltas.initialProfit.ratio - 0.1) < 1e-9)
  assert.equal(s1.deltas.initialMargin.diffPp, 0)

  // s2 independently uses its own latest saved date 2026-12-01
  const s2 = result.rows[1]
  assert.equal(s2.store.id, 's2')
  assert.equal(s2.current.start, '2026-11-25')
  assert.equal(s2.current.end, '2026-12-01')
  assert.equal(s2.current.initialProfit, 1600)
  assert.ok(Math.abs(s2.current.initialMargin - 0.2) < 1e-9)
  assert.equal(s2.deltas.initialMargin.diffPp, -5) // 20% - 25% = -5pp
  assert.equal(s2.deltas.initialMargin.tone, 'bad')

  assert.equal(JSON.stringify(data), before)
})

test('single-day mode supports prev_day and prev_7d_avg without zero-filling missing days', () => {
  const data = fixture()
  const dayPrev = buildStoreSnapshots(data, baseOptions({ mode: 'day', singleDate: '2026-12-02', dayCompare: 'prev_day' }))
  const s1Prev = dayPrev.rows.find(r => r.store.id === 's1')
  const s2Prev = dayPrev.rows.find(r => r.store.id === 's2')

  assert.equal(s1Prev.current.originalSales, 12000)
  assert.equal(s1Prev.previous.originalSales, 10000)
  assert.equal(s1Prev.deltas.sales.diff, 2000)
  assert.equal(s1Prev.deltas.sales.tone, 'good')

  // s2 has no record on 2026-12-02: never zero-filled
  assert.equal(s2Prev.current.hasData, false)
  assert.equal(s2Prev.current.originalSales, null)
  assert.equal(s2Prev.current.initialProfit, null)

  // Prior 7 days for s1 has 2 saved days: 12-01 (10000) + 11-26 (14000) -> avg 12000 (not / 7)
  data.collectionRecords.push(collection('s1', '2026-11-26', { originalSales: 14000 }))
  data.profitRecords.push(product('s1', '2026-11-26'))
  data.profitBaselines.push(baseline('s1', '2026-11-26', 7100))

  const dayAvg = buildStoreSnapshots(data, baseOptions({ mode: 'day', singleDate: '2026-12-02', dayCompare: 'prev_7d_avg' }))
  const s1Avg = dayAvg.rows.find(r => r.store.id === 's1')
  assert.equal(s1Avg.compareAsDailyAverage, true)
  assert.equal(s1Avg.deltas.sales.previousAveragedDays, 2)
  assert.equal(s1Avg.deltas.sales.previous, 12000)
  assert.equal(s1Avg.deltas.sales.diff, 0)
  assert.equal(s1Avg.deltas.sales.tone, 'neutral')
})

test('missing initial baselines report exact missing dates and never fabricate zero; known zero or loss remains numeric', () => {
  const data = fixture()
  data.profitBaselines = data.profitBaselines.filter(b => !(b.storeId === 's1' && b.date === '2026-12-01'))
  const period = summarizeStorePeriod(data, 's1', '2026-11-26', '2026-12-02', 7)
  assert.equal(period.initialProfit, null)
  assert.equal(period.initialMargin, null)
  assert.deepEqual(period.initialMissingDates, ['2026-12-01'])

  // Known zero & negative initial baselines remain numeric; negative previous profit avoids misleading percentage ratio
  data.profitBaselines.push(baseline('s1', '2026-12-01', -200))
  const negPrev = buildStoreSnapshots(data, baseOptions({ mode: 'day', singleDate: '2026-12-02', dayCompare: 'prev_day' }))
  const s1Row = negPrev.rows.find(r => r.store.id === 's1')
  assert.equal(s1Row.previous.initialProfit, -200)
  assert.equal(s1Row.deltas.initialProfit.diff, 5500)
  assert.equal(s1Row.deltas.initialProfit.ratio, null)
  assert.equal(s1Row.deltas.initialProfit.tone, 'good')

  data.profitBaselines = [baseline('s1', '2026-12-01', 0)]
  const zeroBase = summarizeStorePeriod(data, 's1', '2026-12-01', '2026-12-01', 1)
  assert.equal(zeroBase.initialProfit, 0)
  assert.equal(zeroBase.initialMargin, 0)
})

test('paused toggle, client filter, and frontend metric sorting behave deterministically', () => {
  const data = fixture()
  const withPaused = buildStoreSnapshots(data, baseOptions({ showPaused: true }))
  assert.equal(withPaused.rows.length, 3)

  const client2 = buildStoreSnapshots(data, baseOptions({ clientId: 'c2' }))
  assert.deepEqual(client2.rows.map(r => r.store.id), ['s2'])

  const byProfitDesc = buildStoreSnapshots(data, baseOptions({ sortBy: 'initialProfit_desc' }))
  assert.deepEqual(byProfitDesc.rows.map(r => r.store.id), ['s1', 's2'])

  const byMarginAsc = buildStoreSnapshots(data, baseOptions({ sortBy: 'initialMargin_asc' }))
  assert.deepEqual(byMarginAsc.rows.map(r => r.store.id), ['s2', 's1'])

  const invalidCustom = buildStoreSnapshots(data, baseOptions({ mode: 'custom', customStart: '2026-12-05', customEnd: '2026-12-01' }))
  assert.equal(invalidCustom.validRange, false)
  assert.deepEqual(invalidCustom.rows, [])
})

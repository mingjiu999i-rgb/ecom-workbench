const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const XLSX = require('xlsx-js-style')
const h = require('./rowHarness.cjs')

function loadTs(relPath, cache = new Map()) {
  const fullPath = path.resolve(__dirname, '..', relPath)
  if (cache.has(fullPath)) return cache.get(fullPath).exports
  const source = fs.readFileSync(fullPath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const mod = { exports: {} }
  cache.set(fullPath, mod)
  const localRequire = spec => {
    if (spec.startsWith('.')) {
      const base = path.resolve(path.dirname(fullPath), spec)
      for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}.js`]) {
        if (fs.existsSync(candidate)) return loadTs(path.relative(path.resolve(__dirname, '..'), candidate), cache)
      }
    }
    return require(spec)
  }
  new Function('require', 'module', 'exports', outputText)(localRequire, mod, mod.exports)
  return mod.exports
}

const { preparePddAccounting } = loadTs('src/utils/pddLedger.ts')
const { observeOverviewRefunds } = loadTs('src/utils/overviewRefundActivity.ts')
const {
  backupScope,
  createStoreBusinessBackup,
  describeResetScope,
  resetStoreBusiness,
  restoreStoreBusiness,
  storeBusinessSummary,
  validateStoreBusinessBackup,
} = loadTs('src/utils/storeBusinessReset.ts')
const { createWorkbenchReadBudget } = loadTs('src/utils/workbenchReadBudget.ts')
const { buildClientBriefWorkbook } = loadTs('src/utils/clientBriefWorkbook.ts')

function buildTwoMonthData() {
  const now = '2026-12-16T02:00:00Z'
  const data = {
    clients: [{ id: 'client', name: '甲方' }],
    stores: [
      { id: 'store-alpha', name: '甲店', clientId: 'client', storeStatus: '在营' },
      { id: 'store-beta', name: '乙店', clientId: 'client', storeStatus: '在营' },
    ],
    products: [{ id: 'product', name: '鲜土豆', clientId: 'client', operationRate: 0.02 }],
    productLinks: [],
    skus: [],
    productCosts: [{ id: 'cost-1', productId: 'product', skuCode: '5斤', specification: '5斤', totalCost: 10 }],
    operations: [],
    skuHistory: [],
    todos: [],
    skuPlanningDrafts: [],
    profitRecords: [],
    collectionRecords: [],
    orderAccountingLedgers: [],
    linkSalesOrders: [],
    linkSalesPromotions: [],
    profitBaselines: [],
  }
  const dates = ['2026-09-15', '2026-10-31', '2026-11-01', '2026-12-15']
  for (const store of data.stores) {
    let ledger = undefined
    for (const day of dates) {
      const orderId = `${store.id}-${day}`
      const order = { id: orderId, shop: store.name, payTime: day, payDate: day, receipt: 100, status: '已发货', productId: 'listing', product: '鲜土豆', specification: '5斤', skuCode: '5斤', quantity: 2 }
      const refund = { id: `ref-${orderId}`, orderId, shop: store.name, status: '退款成功', stage: '已发货', refundAmount: 10 }
      const fund = { key: `fund-${orderId}`, orderId, shop: store.name, income: 100, expense: 0, businessCode: '0010002', category: 'positive' }
      const refundFund = { key: `rfund-${orderId}`, orderId, shop: store.name, income: 0, expense: -10, businessCode: '0020002', category: 'refund' }
      const result = preparePddAccounting({
        storeId: store.id,
        shop: store.name,
        previous: ledger,
        orders: [order],
        refunds: [refund],
        funds: [fund, refundFund],
        promotions: [{ key: `promo-${day}`, shop: store.name, date: day, amount: 5 }],
        reportTypes: new Set(['orders', 'refunds', 'funds', 'promotions']),
        savedRecords: data.collectionRecords.filter(r => r.storeId === store.id),
        savedProfits: data.profitRecords.filter(r => r.storeId === store.id),
        resolveCost: () => ({ cost: 10, productId: 'product' }),
        linkedProductId: () => 'product',
        products: data.products,
      })
      ledger = result.ledger
      for (const summary of result.summaries) {
        if (!data.collectionRecords.some(r => r.storeId === store.id && r.date === summary.date)) {
          const { shop: _shop, ...rest } = summary
          data.collectionRecords.push({ ...rest, id: `cr-${store.id}-${summary.date}`, storeId: store.id, refundBasis: 'order_paid_at', updatedAt: now })
        }
      }
      for (const metric of result.productMetrics) {
        if (!data.profitRecords.some(r => r.storeId === store.id && r.date === metric.date && r.productId === metric.productId)) {
          const { rate, ...rest } = metric
          data.profitRecords.push({ ...rest, id: `pr-${store.id}-${metric.date}`, storeId: store.id, operationRate: rate, updatedAt: now })
        }
      }
      data.linkSalesOrders.push({ storeId: store.id, orderId, goodsId: 'listing', name: '鲜土豆', date: day, status: '已发货', receipt: 100, quantity: 2, supplement: false })
      data.linkSalesPromotions.push({ storeId: store.id, goodsId: 'listing', date: day, amount: 5 })
      data.profitBaselines.push({ id: `pb-${store.id}-${day}`, storeId: store.id, date: day, recordedAt: now, orderCount: 2, collectionProfit: 63, products: [{ productId: 'product', estimatedProfit: 63 }] })
    }
    // Add an unmatched refund/fund (no order date) — must survive cutoff cleanup
    ledger.refunds.push({ id: 'unmatched-ref', orderId: 'missing-order', stage: '已发货', amount: 15, success: true })
    ledger.funds.push({ key: 'unmatched-fund', orderId: 'missing-order', businessCode: '0020002', category: 'refund', income: 0, expense: -15 })
    data.orderAccountingLedgers.push(ledger)
  }
  return observeOverviewRefunds(data, now)
}

test('cutoff-date reset removes <= 2026-10-31 completely while preserving >= 2026-11-01, unmatched ledger entries, and other stores, and supports clean undo', () => {
  const now = '2026-12-16T02:00:00Z'
  const account = 'owner@example.invalid'
  const data = buildTwoMonthData()
  const cutoff = { throughDate: '2026-10-31' }

  const beforeSummary = storeBusinessSummary(data, 'store-alpha', cutoff)
  assert.equal(beforeSummary.hasData, true)
  assert.equal(beforeSummary.start, '2026-09-15')
  assert.equal(beforeSummary.end, '2026-10-31')
  assert.equal(beforeSummary.counts.collections, 2)
  assert.equal(beforeSummary.counts.orders, 2)
  assert.equal(beforeSummary.counts.linkOrders, 2)
  assert.equal(describeResetScope(cutoff), '2026-10-31 及以前')

  const backup = createStoreBusinessBackup(data, 'store-alpha', account, now, cutoff)
  assert.equal(backup.throughDate, '2026-10-31')
  assert.equal(backup.targetDate, undefined)
  assert.deepEqual(backupScope(backup), cutoff)
  validateStoreBusinessBackup(JSON.parse(JSON.stringify(backup)))

  const cleared = resetStoreBusiness(data, backup, account, '甲店')

  // store-alpha retains ONLY 2026-11-01 and 2026-12-15
  assert.deepEqual(cleared.collectionRecords.filter(r => r.storeId === 'store-alpha').map(r => r.date), ['2026-11-01', '2026-12-15'])
  assert.deepEqual(cleared.profitRecords.filter(r => r.storeId === 'store-alpha').map(r => r.date), ['2026-11-01', '2026-12-15'])
  assert.deepEqual(cleared.linkSalesOrders.filter(r => r.storeId === 'store-alpha').map(r => r.date).sort(), ['2026-11-01', '2026-12-15'])
  assert.deepEqual(cleared.profitBaselines.filter(r => r.storeId === 'store-alpha').map(r => r.date), ['2026-11-01', '2026-12-15'])

  const alphaLedger = cleared.orderAccountingLedgers.find(l => l.storeId === 'store-alpha')
  assert.deepEqual(alphaLedger.initializedDates, ['2026-11-01', '2026-12-15'])
  assert.deepEqual(alphaLedger.orders.map(o => o.date).sort(), ['2026-11-01', '2026-12-15'])
  // Unmatched refund/fund preserved alongside Nov+ orders
  assert.ok(alphaLedger.refunds.some(r => r.id === 'unmatched-ref'))
  assert.ok(alphaLedger.funds.some(f => f.key === 'unmatched-fund'))
  assert.ok(!alphaLedger.refunds.some(r => r.orderId === 'store-alpha-2026-10-31'))

  // store-beta completely untouched (still 4 dates)
  assert.equal(cleared.collectionRecords.filter(r => r.storeId === 'store-beta').length, 4)

  // Overview refund observation produces zero spurious delta after reset
  assert.equal(observeOverviewRefunds(cleared, now), cleared)
  assert.equal(storeBusinessSummary(cleared, 'store-alpha', cutoff).hasData, false)

  // Undo restores the removed historical dates cleanly without touching Nov+ records
  const restored = restoreStoreBusiness(cleared, backup, account, '甲店', now)
  assert.equal(restored.collectionRecords.filter(r => r.storeId === 'store-alpha').length, 4)
  assert.equal(restored.orderAccountingLedgers.find(l => l.storeId === 'store-alpha').orders.length, 4)
  assert.equal(storeBusinessSummary(restored, 'store-alpha', cutoff).hasData, true)
})

test('validateStoreBusinessBackup rejects conflicting targetDate + throughDate or out-of-range dates', () => {
  const now = '2026-12-16T02:00:00Z'
  const data = buildTwoMonthData()
  const backup = createStoreBusinessBackup(data, 'store-alpha', 'owner@example.invalid', now, { throughDate: '2026-10-31' })
  assert.throws(() => validateStoreBusinessBackup({ ...backup, targetDate: '2026-10-31' }), /日期范围冲突/)
  const tampered = structuredClone(backup)
  tampered.scope.collectionRecords[0].date = '2026-11-01'
  assert.throws(() => validateStoreBusinessBackup(tampered))
})

test('parallel linkSalesOrders read handles multi-store UUID IDs and safely falls back on prefix-colliding store IDs', async () => {
  const buildTransport = doc => {
    const rows = h.encodeWorkbenchRows(doc)
    const compare = (a, b) => a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : a.record_key < b.record_key ? -1 : a.record_key > b.record_key ? 1 : 0
    const groups = new Map()
    for (const row of rows) {
      const list = groups.get(row.collection) || []
      list.push(row)
      groups.set(row.collection, list)
    }
    for (const list of groups.values()) list.sort(compare)
    let active = 0
    let maxActive = 0
    return {
      get maxActive() { return maxActive },
      transport: {
        head: async () => ({ mode: 'rows', revision: '0' }),
        collections: async () => [...groups.keys()].sort(),
        collectionPage: async (collection, after) => {
          active++
          maxActive = Math.max(maxActive, active)
          await new Promise(resolve => setImmediate(resolve))
          try {
            return (groups.get(collection) || [])
              .filter(row => !after || compare(row, { scope: after[1], record_key: after[2] }) > 0)
              .slice(0, 3)
          } finally { active-- }
        },
        page: async () => { throw new Error('Unexpected serial page call') },
        begin: async () => { throw new Error('Read must not write') },
        stage: async () => {},
        commit: async () => '',
      },
    }
  }

  // Case 1: Fixed-length store IDs with no prefix collisions -> parallelized safely
  const doc1 = h.fixture()
  doc1.linkSalesOrders = []
  for (const sid of ['store-1111', 'store-2222', 'store-3333', 'store-4444']) {
    const ledger = h.json(doc1.orderAccountingLedgers[0])
    ledger.storeId = sid
    doc1.orderAccountingLedgers.push(ledger)
    doc1.stores.push({ ...doc1.stores[0], id: sid })
    for (let i = 0; i < 8; i++) {
      doc1.linkSalesOrders.push({ storeId: sid, orderId: `ord-${i}`, goodsId: 'g1', name: '商品', date: '2026-12-15', status: '已发货', receipt: 10, quantity: 1, supplement: false })
    }
  }
  const io1 = buildTransport(doc1)
  const loaded1 = await h.createRowWorkbenchStore(io1.transport).load({ profile: 'full' })
  assert.deepEqual(h.json(loaded1), doc1)
  assert.ok(io1.maxActive <= 4)

  // Case 2: Prefix-colliding store IDs ('s-1' and 's-10') -> exact lossless reconstruction
  const doc2 = h.fixture()
  doc2.linkSalesOrders = []
  for (const sid of ['s-1', 's-10']) {
    const ledger = h.json(doc2.orderAccountingLedgers[0])
    ledger.storeId = sid
    doc2.orderAccountingLedgers.push(ledger)
    doc2.stores.push({ ...doc2.stores[0], id: sid })
    for (let i = 0; i < 5; i++) {
      doc2.linkSalesOrders.push({ storeId: sid, orderId: `ord-${i}`, goodsId: 'g1', name: '商品', date: '2026-12-15', status: '已发货', receipt: 10, quantity: 1, supplement: false })
    }
  }
  const io2 = buildTransport(doc2)
  const loaded2 = await h.createRowWorkbenchStore(io2.transport).load({ profile: 'full' })
  assert.deepEqual(h.json(loaded2), doc2)
})

test('createWorkbenchReadBudget supports extended maxMs while preserving idle stall protection', () => {
  const originalSetTimeout = global.setTimeout
  const originalClearTimeout = global.clearTimeout
  const timers = []
  let now = 0
  global.setTimeout = (fn, delay) => {
    const entry = { fn, at: now + delay, cancelled: false }
    timers.push(entry)
    return entry
  }
  global.clearTimeout = entry => { if (entry) entry.cancelled = true }
  const advance = ms => {
    now += ms
    for (const t of timers.filter(item => !item.cancelled && item.at <= now).sort((a, b) => a.at - b.at)) {
      if (!t.cancelled) { t.cancelled = true; t.fn() }
    }
  }
  try {
    const controller = new AbortController()
    const budget = createWorkbenchReadBudget(controller, 900000)
    // Progress every 30s past 300s (5 min) should NOT abort when maxMs is 900000
    for (let i = 0; i < 12; i++) {
      advance(30000)
      assert.equal(controller.signal.aborted, false)
      budget.progress()
    }
    // Advancing past 900000ms total aborts cleanly with 900000 message
    for (let i = 0; i < 20 && !controller.signal.aborted; i++) {
      advance(30000)
      if (!controller.signal.aborted) budget.progress()
    }
    assert.equal(controller.signal.aborted, true)
    assert.match(String(controller.signal.reason.message), /900000/)
    budget.dispose()
  } finally {
    global.setTimeout = originalSetTimeout
    global.clearTimeout = originalClearTimeout
  }
})

test('clientBriefWorkbook handles lightweight mode (complete=false) cleanly with informative spec-sales note', () => {
  const data = buildTwoMonthData()
  const lightweightData = { ...data, orderAccountingLedgers: [], linkSalesOrders: [] }
  const { workbook } = buildClientBriefWorkbook(lightweightData, { clientId: 'client' }, '2026-12-16T04:00:00Z', { complete: false })
  const briefRows = XLSX.utils.sheet_to_json(workbook.Sheets['经营简报'], { header: 1, defval: '' }).flat().join('\n')
  assert.ok(briefRows.includes('轻量秒开模式暂不含逐单规格明细'))
  assert.deepEqual(workbook.SheetNames, ['经营简报', '退款追踪', '周月趋势', '每日经营明细'])
})

test('swap-with-tail compactRemove keeps diffWorkbenchRows changes O(2*k) instead of O(N) on 120,000-row linkSalesOrders', () => {
  const now = '2026-12-16T02:00:00Z'
  const account = 'owner@example.invalid'
  const data = buildTwoMonthData()
  // Put 2,000 August rows at the front and 118,000 Nov/Dec rows after them
  const oldRows = Array.from({ length: 2000 }, (_, i) => ({
    storeId: 'store-alpha', orderId: `aug-${i}`, goodsId: 'listing', name: '鲜土豆',
    date: '2026-08-15', status: '已发货', receipt: 20, quantity: 1, supplement: false,
  }))
  const keptRows = Array.from({ length: 118000 }, (_, i) => ({
    storeId: i % 2 === 0 ? 'store-alpha' : 'store-beta', orderId: `nov-${i}`, goodsId: 'listing', name: '鲜土豆',
    date: '2026-11-15', status: '已发货', receipt: 20, quantity: 1, supplement: false,
  }))
  data.linkSalesOrders = [...oldRows, ...keptRows]

  const beforeRows = h.encodeWorkbenchRows(data)
  const backup = createStoreBusinessBackup(data, 'store-alpha', account, now, { throughDate: '2026-10-31' })
  const cleared = resetStoreBusiness(data, backup, account, '甲店')
  const afterRows = h.encodeWorkbenchRows(cleared)
  const changes = h.diffWorkbenchRows(beforeRows, afterRows)

  assert.equal(cleared.linkSalesOrders.length, 118000)
  // Without swap-with-tail, deleting 2,000 front rows would emit ~120,000 changes (> 100,000 batch limit).
  // With swap-with-tail, deleting 2,000 rows emits <= 4,100 changes total!
  assert.ok(changes.length <= 4200, `Expected <= 4200 changes, got ${changes.length}`)
  // Exact set of surviving linkSalesOrders is preserved with zero data loss
  const keptIds = new Set(cleared.linkSalesOrders.map(r => r.orderId))
  assert.equal(keptIds.size, 118000)
  assert.ok(keptIds.has('nov-0') && keptIds.has('nov-117999'))
  assert.ok(!keptIds.has('aug-0'))
})

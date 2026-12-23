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

const { calculateSkuDraft, solveSkuDraftVariant, priceSetting, getSkuPlanningDrafts } = require('../src/utils/skuDrafts.ts')
const { blankDraftGridRow, toDraftGridRow, draftRowVariants, draftGridError, saveDraftGrid } = require('../src/utils/skuDraftGrid.ts')

const near = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} != ${expected}`)

const makeData = () => ({
  clients: [{ id: 'c1', name: '赵兴豪' }],
  stores: [],
  products: [{ id: 'p1', clientId: 'c1', name: '鸡蛋果' }],
  productLinks: [],
  skus: [],
  productCosts: [{ id: 'cost1', productId: 'p1', skuCode: 'JD20', specification: '2斤中果', totalCost: 20 }],
  operations: [],
  skuHistory: [],
  todos: [],
  profitRecords: [{ id: 'pr1', amount: 100 }],
  collectionRecords: [{ id: 'cr1', shippedRefund: 12 }],
  orderAccountingLedgers: [{ orders: [] }],
  overviewRefundActivity: { version: 1 },
})

test('user example: cost 20, priceA 25, roiA 10 -> 10% after-ad margin; priceB 26 -> ROI 7.65; ROI 7 -> price 26.42', () => {
  const base = calculateSkuDraft({ cost: 20, priceA: 25, roiA: 10, priceB: 26 })
  near(base.grossProfit, 5)
  near(base.grossMargin, 0.2)
  near(base.adCostA, 2.5)
  near(base.profitA, 2.5)
  near(base.marginA, 0.1)

  const forward = solveSkuDraftVariant({ cost: 20, priceA: 25, roiA: 10, mode: 'price', price: 26 })
  assert.equal(forward.state, 'ready')
  assert.equal(forward.price, 26)
  near(forward.exactRoi, 26 / 3.4)
  assert.equal(forward.roi, 7.65)
  near(forward.grossProfit, 6)
  near(forward.adCost, 26 / 7.65)
  assert.ok(forward.margin >= 0.1)

  const reverse7 = solveSkuDraftVariant({ cost: 20, priceA: 25, roiA: 10, mode: 'roi', roi: 7 })
  assert.equal(reverse7.state, 'ready')
  assert.equal(reverse7.roi, 7)
  near(reverse7.exactPrice, 20 / (1 - 0.1 - 1 / 7))
  assert.equal(reverse7.price, 26.42)
  assert.ok(reverse7.margin >= 0.1)

  const reverseRoundTrip = solveSkuDraftVariant({ cost: 20, priceA: 25, roiA: 10, mode: 'roi', roi: forward.exactRoi })
  assert.equal(reverseRoundTrip.state, 'ready')
  near(reverseRoundTrip.exactPrice, 26)
  assert.equal(reverseRoundTrip.price, 26)
})

test('reverse solving handles unreachable low ROI, zero cost, loss-making baseline, and invalid inputs', () => {
  // cost 20, priceA 25, roiA 10 -> marginA = 0.1; denominator = 0.9 - 1/roiB <= 0 when roiB <= 10/9
  assert.equal(solveSkuDraftVariant({ cost: 20, priceA: 25, roiA: 10, mode: 'roi', roi: 1 }).state, 'unreachable')
  assert.equal(solveSkuDraftVariant({ cost: 20, priceA: 25, roiA: 10, mode: 'roi', roi: 10 / 9 }).state, 'unreachable')

  // Zero cost: margin depends only on ROI (1 - 1/roi)
  const zeroCostSame = solveSkuDraftVariant({ cost: 0, priceA: 10, roiA: 4, mode: 'roi', roi: 4 })
  assert.equal(zeroCostSame.state, 'ready')
  assert.equal(zeroCostSame.price, 10)
  assert.equal(solveSkuDraftVariant({ cost: 0, priceA: 10, roiA: 4, mode: 'roi', roi: 5 }).state, 'unreachable')

  // Loss-making baseline (cost 8, priceA 10, roiA 2 -> marginA = -0.3)
  const lossReverse = solveSkuDraftVariant({ cost: 8, priceA: 10, roiA: 2, mode: 'roi', roi: 4 })
  assert.equal(lossReverse.state, 'ready')
  near(lossReverse.exactPrice, 8 / (1 - (-0.3) - 0.25))
  assert.ok(lossReverse.margin >= -0.3)

  // Missing or invalid inputs wait safely
  for (const roi of [null, 0, -2, NaN, Infinity]) {
    assert.equal(solveSkuDraftVariant({ cost: 20, priceA: 25, roiA: 10, mode: 'roi', roi }).state, 'waiting')
  }
  assert.equal(solveSkuDraftVariant({ cost: 20, priceA: 25, roiA: null, mode: 'roi', roi: 7 }).state, 'waiting')
})

test('priceSetting rounds upward to 2 decimals without inflating exact decimals', () => {
  assert.equal(priceSetting(26.4150943396), 26.42)
  assert.equal(priceSetting(26.00), 26)
  assert.equal(priceSetting(26.001), 26.01)
  for (let cents = 1; cents < 500; cents++) {
    assert.equal(priceSetting(cents / 100), cents / 100)
  }
})

test('multi-variant drafts persist losslessly, keep legacy priceB synced, and validate atomically', () => {
  const data = makeData()
  const now = '2026-12-23T08:30:00Z'
  const row = {
    ...blankDraftGridRow('plan-egg', 'p1'),
    name: '鸡蛋果 2斤中果',
    costId: 'cost1',
    cost: 20,
    priceA: '25',
    roiA: '10',
    variants: [
      { id: 'v1', label: '提价+1元', mode: 'price', price: '26', roi: '' },
      { id: 'v2', label: '低投产测算', mode: 'roi', price: '', roi: '7' },
      { id: 'v3', label: '空行将被忽略', mode: 'price', price: '', roi: '' },
    ],
  }

  assert.equal(draftGridError(data, row), '')
  const saved = saveDraftGrid(data, [row], now)
  const stored = getSkuPlanningDrafts(saved)
  assert.equal(stored.length, 1)
  assert.equal(stored[0].priceB, 26)
  assert.deepEqual(stored[0].variants, [
    { id: 'v1', label: '提价+1元', mode: 'price', price: 26, roi: null },
    { id: 'v2', label: '低投产测算', mode: 'roi', price: null, roi: 7 },
  ])

  // Round-trip back to editable grid row
  const reopened = toDraftGridRow(stored[0])
  assert.deepEqual(draftRowVariants(reopened), [
    { id: 'v1', label: '提价+1元', mode: 'price', price: '26', roi: '' },
    { id: 'v2', label: '低投产测算', mode: 'roi', price: '', roi: '7' },
  ])

  // Legacy priceB-only draft migrates seamlessly in draftRowVariants
  const legacyRow = toDraftGridRow({
    id: 'legacy-1',
    name: '旧草稿',
    productId: 'p1',
    costId: 'cost1',
    cost: 20,
    priceA: 25,
    roiA: 10,
    priceB: 27,
    updatedAt: now,
  })
  assert.deepEqual(draftRowVariants(legacyRow), [
    { id: 'legacy-1-v1', label: '方案 1', mode: 'price', price: '27', roi: '' },
  ])

  // Invalid variant input rejects save atomically without touching financial records
  const badRow = {
    ...row,
    variants: [{ id: 'bad', label: '坏数据', mode: 'roi', price: '', roi: '-3' }],
  }
  assert.match(draftGridError(data, badRow), /新投产/)
  assert.throws(() => saveDraftGrid(data, [badRow], now), /未保存任何行/)
  assert.equal(saved.profitRecords, data.profitRecords)
  assert.equal(saved.collectionRecords, data.collectionRecords)
})

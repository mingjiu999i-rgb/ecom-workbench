const assert = require('node:assert/strict')
const { test } = require('node:test')
const path = require('node:path')
const fs = require('node:fs')
const ts = require('typescript')

function loadModule(relPath, cache = new Map()) {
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
      for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}.js`, path.join(base, 'index.ts')]) {
        if (fs.existsSync(candidate)) return loadModule(path.relative(path.resolve(__dirname, '..'), candidate), cache)
      }
    }
    return require(spec)
  }
  new Function('require', 'module', 'exports', outputText)(localRequire, mod, mod.exports)
  return mod.exports
}

const { buildClientBriefWorkbook } = loadModule('src/utils/clientBriefWorkbook.ts')
const XLSX = require('xlsx-js-style')

function sheetText(wb, name) {
  const ws = wb.Sheets[name]
  assert.ok(ws, `Missing sheet ${name}`)
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' })
  return rows.flat().map(v => String(v)).join('\n')
}

function makeBaseData() {
  return {
    clients: [
      { id: 'c-single', name: '赵兴豪', notes: '' },
      { id: 'c-multi', name: '余顺交', notes: '' },
    ],
    stores: [
      { id: 's-1', clientId: 'c-single', name: '兴豪果园', storeStatus: '在营' },
      { id: 's-2', clientId: 'c-multi', name: '小良薯', storeStatus: '在营' },
      { id: 's-3', clientId: 'c-multi', name: '小良薯官方旗舰店', storeStatus: '在营' },
      { id: 's-paused', clientId: 'c-multi', name: '已停用店', storeStatus: '暂停' },
    ],
    products: [
      { id: 'p-pass', clientId: 'c-single', name: '鸡蛋果', operationRate: 0.025 },
      { id: 'product-0c800d64-ca10-49eb-82ed-97f086be95f0', clientId: 'c-multi', name: '鲜土豆', operationRate: 0.02 },
      { id: 'product-e5910c4f-73e5-4304-aa32-53df57597b74', clientId: 'c-multi', name: '七彩土豆（鲜）', operationRate: 0.02 },
      { id: 'p-chips', clientId: 'c-multi', name: '土豆片', operationRate: 0.03 },
    ],
    productLinks: [],
    productCosts: [
      { id: 'pc-1', productId: 'product-0c800d64-ca10-49eb-82ed-97f086be95f0', skuCode: '5斤大果', specification: '5斤大果', totalCost: 8.5 },
    ],
    skus: [],
    operations: [],
    skuHistory: [],
    todos: [],
    skuPlanningDrafts: [],
    collectionRecords: [
      {
        id: 'cr-1', storeId: 's-1', date: '2026-12-15', orderCount: 10,
        originalSales: 300, effectiveSales: 280, shippedRefund: 20, orderShippedRefund: 20, couponRefund: 0,
        basicServiceFee: 1, afterSaleCompensation: 0, smallPayment: 0, appealReimbursement: 0,
        productCost: 150, promotionFee: 40, estimatedProfit: 90, currentNet: 200, unsettledAmount: 79,
        profit: 10, eligibleOrders: 10, settledOrders: 7, completionRate: 0.7, mature: false,
        missingCostOrders: 0, unknownFunds: 0, refundBasis: 'order_paid_at', updatedAt: '2026-12-16T01:00:00Z',
      },
      {
        id: 'cr-2', storeId: 's-2', date: '2026-11-30', orderCount: 20,
        originalSales: 1050, effectiveSales: 1000, shippedRefund: 50, orderShippedRefund: 50, couponRefund: 0,
        basicServiceFee: 5, afterSaleCompensation: 0, smallPayment: 0, appealReimbursement: 0,
        productCost: 600, promotionFee: 100, estimatedProfit: 300, currentNet: 900, unsettledAmount: 95,
        profit: 200, eligibleOrders: 20, settledOrders: 18, completionRate: 0.9, mature: false,
        missingCostOrders: 0, unknownFunds: 0, refundBasis: 'order_paid_at', updatedAt: '2026-12-16T01:00:00Z',
      },
      {
        id: 'cr-3', storeId: 's-2', date: '2026-12-15', orderCount: 15,
        originalSales: 500, effectiveSales: 500, shippedRefund: 0, orderShippedRefund: 0, couponRefund: 0,
        basicServiceFee: 2, afterSaleCompensation: 0, smallPayment: 0, appealReimbursement: 0,
        productCost: 300, promotionFee: 50, estimatedProfit: 150, currentNet: 100, unsettledAmount: 398,
        profit: -250, eligibleOrders: 15, settledOrders: 3, completionRate: 0.2, mature: false,
        missingCostOrders: 0, unknownFunds: 0, refundBasis: 'order_paid_at', updatedAt: '2026-12-16T01:00:00Z',
      },
      {
        id: 'cr-4', storeId: 's-3', date: '2026-12-15', orderCount: 5,
        originalSales: 210, effectiveSales: 200, shippedRefund: 10, orderShippedRefund: 10, couponRefund: 0,
        basicServiceFee: 0, afterSaleCompensation: 0, smallPayment: 0, appealReimbursement: 0,
        productCost: 80, promotionFee: 30, estimatedProfit: 90, currentNet: 180, unsettledAmount: 20,
        profit: 70, eligibleOrders: 5, settledOrders: 4, completionRate: 0.8, mature: false,
        missingCostOrders: 0, unknownFunds: 0, refundBasis: 'order_paid_at', updatedAt: '2026-12-16T01:00:00Z',
      },
    ],
    profitRecords: [
      {
        id: 'pr-1', storeId: 's-1', productId: 'p-pass', date: '2026-12-15',
        quantity: 10, amount: 280, cost: 150, grossProfit: 130, promotion: 40,
        operationFee: 7, estimatedProfit: 83, margin: 83 / 280, updatedAt: '2026-12-16T01:00:00Z',
      },
      {
        id: 'pr-2', storeId: 's-2', productId: 'product-0c800d64-ca10-49eb-82ed-97f086be95f0', date: '2026-11-30',
        quantity: 18, amount: 900, cost: 540, grossProfit: 360, promotion: 90,
        operationFee: 18, estimatedProfit: 252, margin: 252 / 900, updatedAt: '2026-12-16T01:00:00Z',
      },
      {
        id: 'pr-3', storeId: 's-2', productId: 'product-e5910c4f-73e5-4304-aa32-53df57597b74', date: '2026-11-30',
        quantity: 2, amount: 100, cost: 60, grossProfit: 40, promotion: 10,
        operationFee: 2, estimatedProfit: 28, margin: 28 / 100, updatedAt: '2026-12-16T01:00:00Z',
      },
      {
        id: 'pr-4', storeId: 's-2', productId: 'product-0c800d64-ca10-49eb-82ed-97f086be95f0', date: '2026-12-15',
        quantity: 15, amount: 500, cost: 300, grossProfit: 200, promotion: 50,
        operationFee: 10, estimatedProfit: 140, margin: 140 / 500, updatedAt: '2026-12-16T01:00:00Z',
      },
      {
        id: 'pr-5', storeId: 's-3', productId: 'p-chips', date: '2026-12-15',
        quantity: 5, amount: 200, cost: 80, grossProfit: 120, promotion: 30,
        operationFee: 6, estimatedProfit: 84, margin: 84 / 200, updatedAt: '2026-12-16T01:00:00Z',
      },
    ],
    orderAccountingLedgers: [
      {
        storeId: 's-2',
        initializedDates: ['2026-12-15'],
        orders: [],
        refunds: [],
        funds: [
          // Unmatched refund fund that would produce pending refund funds internally — must NOT appear in client brief
          { id: 'f-pending', orderId: 'missing-order-999', businessCode: '0020002', category: 'refund', income: 0, expense: -84.51 },
        ],
        promotions: [],
      },
    ],
    linkSalesOrders: [
      {
        storeId: 's-2', orderId: 'o-1', date: '2026-12-15', status: '已发货',
        skuCode: '5斤大果', quantity: 15, supplement: false, conflict: false,
      },
    ],
    overviewRefundActivity: {
      version: 1,
      initializedAt: '2026-12-15T01:00:00Z',
      dayOpening: {
        date: '2026-12-16',
        observedAt: '2026-12-16T00:01:00Z',
        partial: false,
        balances: [
          { storeId: 's-2', orderDate: '2026-11-30', amount: 30 },
          { storeId: 's-3', orderDate: '2026-12-15', amount: 10 },
        ],
      },
      balances: [
        { storeId: 's-2', orderDate: '2026-11-30', amount: 50 },
        { storeId: 's-3', orderDate: '2026-12-15', amount: 10 },
      ],
      changes: [
        {
          id: 'chg-1', date: '2026-12-16', observedAt: '2026-12-16T03:00:00Z',
          storeId: 's-2', orderDate: '2026-11-30', before: 30, after: 50, amount: 20,
        },
      ],
    },
  }
}

test('single-product client generates 4 clean sheets without redundant multi-product section', () => {
  const data = makeBaseData()
  const { workbook, filename } = buildClientBriefWorkbook(data, { clientId: 'c-single' }, '2026-12-16T04:00:00Z')
  assert.equal(filename, '赵兴豪_甲方简版经营日报_2026-12-15_2026-12-15.xlsx')
  assert.deepEqual(workbook.SheetNames, ['经营简报', '退款追踪', '周月趋势', '每日经营明细'])

  const brief = sheetText(workbook, '经营简报')
  assert.ok(brief.includes('赵兴豪 · 经营简报'))
  assert.ok(brief.includes('+¥83.00'))
  assert.ok(!brief.includes('分产品经营表现'), 'Single-product brief should not include multi-product breakdown')
  assert.ok(!brief.includes('待核对'), 'Client brief must never expose internal pending refund funds')
})

test('multi-product client merges 余顺交 fresh potatoes, ties out profit to exact penny, includes refund backfill, and omits pending refund funds', () => {
  const data = makeBaseData()
  const { workbook, filename } = buildClientBriefWorkbook(data, { clientId: 'c-multi' }, '2026-12-16T04:00:00Z')
  assert.equal(filename, '余顺交_甲方简版经营日报_2026-11-30_2026-12-15.xlsx')
  assert.deepEqual(workbook.SheetNames, ['经营简报', '退款追踪', '周月趋势', '每日经营明细'])

  const brief = sheetText(workbook, '经营简报')
  const refundSheet = sheetText(workbook, '退款追踪')
  const trendSheet = sheetText(workbook, '周月趋势')
  const dailySheet = sheetText(workbook, '每日经营明细')

  // Total profit = 252 + 28 + 140 + 84 = 504.00
  assert.ok(brief.includes('+¥504.00'), 'Top card should show exact full-period profit +¥504.00')
  // Today confirmed added refund = 20.00
  assert.ok(brief.includes('¥20.00'), 'Top refund card should show today confirmed added refund ¥20.00')
  // Multi-product display merge for 余顺交
  assert.ok(brief.includes('鲜土豆（含七彩土豆）（2%）'))
  assert.ok(brief.includes('土豆片（3%）'))
  assert.ok(!brief.includes('七彩土豆（鲜）（2%）'), '七彩土豆 should be merged into 鲜土豆 for 余顺交')
  // Latest-day spec sales rendered
  assert.ok(brief.includes('5斤大果'))

  // Refund tracking sheet mirrors workbench modal + backfilled original order date
  assert.ok(refundSheet.includes('2026-11-30'), 'Backfilled original order date should appear in 退款追踪')
  assert.ok(refundSheet.includes('+¥20.00'))

  // Multi-product trend blocks exist
  assert.ok(trendSheet.includes('一、全盘每周与分月走势（2 个产品合并）'))
  assert.ok(trendSheet.includes('二、鲜土豆（含七彩土豆）（运营费率 2%）'))
  assert.ok(trendSheet.includes('三、土豆片（运营费率 3%）'))

  // Daily sheet has exact total profit 504
  const dailyRows = XLSX.utils.sheet_to_json(workbook.Sheets['每日经营明细'], { header: 1 })
  const totalRow = dailyRows.find(r => String(r[0]).startsWith('全期合计'))
  assert.ok(totalRow)
  assert.equal(totalRow[2], 1700) // effectiveSales: 1000 + 500 + 200
  assert.equal(totalRow[5], 36)   // opFee: 18 + 2 + 10 + 6
  assert.equal(totalRow[6], 504)  // profit: 252 + 28 + 140 + 84

  // Strictly NO internal pending refund funds anywhere in the workbook
  for (const name of workbook.SheetNames) {
    const content = sheetText(workbook, name)
    assert.ok(!content.includes('退款资金待核对'), `Sheet ${name} must not leak 退款资金待核对`)
    assert.ok(!content.includes('84.51'), `Sheet ${name} must not leak unmatched pending refund fund amount`)
  }
})

test('throws friendly Chinese error when selected date range has no records', () => {
  const data = makeBaseData()
  assert.throws(
    () => buildClientBriefWorkbook(data, { clientId: 'c-single', startDate: '2026-01-01', endDate: '2026-01-31' }, '2026-12-16T04:00:00Z'),
    /没有可导出的经营数据/,
  )
})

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

const { resolveProductCost } = require('../src/utils/orderCostMatching.ts')

const products = [
  { id: 'fresh', clientId: 'c1', name: '鲜土豆', operationRate: 0.1, remark: '' },
  { id: 'colorful', clientId: 'c1', name: '七彩土豆（鲜）', operationRate: 0.1, remark: '' },
]

const costs = [
  { id: 'fresh-1', productId: 'fresh', skuCode: '鲜1斤', specification: '1斤', totalCost: 3.5 },
  { id: 'fresh-5', productId: 'fresh', skuCode: '鲜5斤', specification: '5斤', totalCost: 8.5 },
  { id: 'color-9-large', productId: 'colorful', skuCode: '9斤大果', specification: '9斤大果', totalCost: 15 },
  { id: 'color-5-large', productId: 'colorful', skuCode: '5斤大果', specification: '5斤大果', totalCost: 9.8 },
]

test('non-empty SKU code matches strictly by exact SKU code and never falls back to specification text', () => {
  const order5LargeUnmatched = {
    product: '云南丽江七彩土豆红皮花心土豆现挖新鲜蔬菜批发商用饭店家用蒸煮',
    specification: '七彩土豆【好吃好看好营养】吃过必回购,净重4.9-5.1斤【大果-单果200g起】家人吃',
    skuCode: '5斤特大果',
  }
  assert.equal(resolveProductCost(order5LargeUnmatched, costs, products), undefined)

  const order5MediumUnmatched = {
    product: '云南特产红皮粉心土豆花心洋芋含花青素马铃薯批发新鲜蔬菜餐厅用',
    specification: '七彩土豆【好吃好看好营养】吃过必回购,净重5斤【中果-100g起】家人吃',
    skuCode: '5斤中果',
  }
  assert.equal(resolveProductCost(order5MediumUnmatched, costs, products), undefined)

  const exactMatch = resolveProductCost({
    product: '云南丽江七彩土豆',
    specification: '七彩土豆【好吃好看好营养】吃过必回购,净重4.9-5.1斤【大果-单果200g起】家人吃',
    skuCode: '5斤大果',
  }, costs, products)
  assert.equal(exactMatch?.source, 'SKU 编码')
  assert.equal(exactMatch?.productId, 'colorful')
  assert.equal(exactMatch?.cost, 9.8)
})

test('ambiguous SKU codes across products stay unresolved instead of falling back to specification matching', () => {
  const duplicated = [
    ...costs,
    { id: 'fresh-5-large', productId: 'fresh', skuCode: '5斤大果', specification: '5斤大果', totalCost: 7 },
  ]
  const order = {
    product: '七彩土豆',
    specification: '七彩土豆,净重4.9-5.1斤【大果-单果200g起】',
    skuCode: '5斤大果',
  }
  assert.equal(resolveProductCost(order, duplicated, products), undefined)

  const scoped = resolveProductCost(order, duplicated, products, 'colorful')
  assert.equal(scoped?.source, 'SKU 编码')
  assert.equal(scoped?.productId, 'colorful')
  assert.equal(scoped?.cost, 9.8)
})

test('non-empty unmatched SKU code still allows explicit manual selection', () => {
  const order = {
    product: '七彩土豆',
    specification: '净重4.9-5.1斤【特大果-单果350g起】',
    skuCode: '5斤特大果',
  }
  const manual = resolveProductCost(order, costs, products, '', 'color-5-large')
  assert.equal(manual?.source, '手动填写')
  assert.equal(manual?.cost, 9.8)
})

test('empty SKU code uses specification matching with numeric boundary protection', () => {
  const only1Jin = [{ id: 'fresh-1', productId: 'fresh', skuCode: '', specification: '1斤', totalCost: 3.5 }]
  const only5Jin = [{ id: 'fresh-5', productId: 'fresh', skuCode: '', specification: '5斤', totalCost: 8.5 }]

  // 5.1斤 must never match 1斤; 0.5斤 and 15斤 must never match 5斤.
  assert.equal(resolveProductCost({
    product: '土豆',
    specification: '净重4.9-5.1斤【大果-单果200g起】',
    skuCode: '',
  }, only1Jin, products), undefined)
  assert.equal(resolveProductCost({
    product: '土豆',
    specification: '净重0.5斤【试吃】',
    skuCode: '   ',
  }, only5Jin, products), undefined)
  assert.equal(resolveProductCost({
    product: '土豆',
    specification: '净重15斤【商用】',
    skuCode: '',
  }, only5Jin, products), undefined)

  // Genuine empty-code specification match still works when boundary is clean.
  const matched = resolveProductCost({
    product: '土豆',
    specification: '净重5斤【家人吃】',
    skuCode: '',
  }, only5Jin, products)
  assert.equal(matched?.source, '售卖规格')
  assert.equal(matched?.cost, 8.5)
})

test('supplement orders still never match a product cost', () => {
  assert.equal(resolveProductCost({
    product: '补收差价',
    specification: '5斤',
    skuCode: '5斤大果',
  }, costs, products, 'colorful', 'color-5-large'), undefined)
})

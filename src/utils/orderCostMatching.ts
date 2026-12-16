import type { Product, ProductCost } from '../types/models'

export type CostOrder = {
  product: string
  specification: string
  skuCode: string
}

export type ProductCostMatch = {
  cost: number
  productId: string
  product: string
  specification: string
  skuCode: string
  source: 'SKU 编码' | '售卖规格' | '手动填写'
}

export const normalizeSpecification = (value: string) => value.toLowerCase().replace(/[\s【】\[\]（）()*/×·,，+＋_—–-]/g, '')
export const isSupplementOrder = (order: CostOrder) => `${order.product}|${order.specification}|${order.skuCode}`.includes('补收差价')

function containsSpecification(text: string, candidate: string): boolean {
  if (candidate.length < 2 || text.length < 2) return false
  let index = text.indexOf(candidate)
  while (index >= 0) {
    // Never match 1斤 inside 5.1斤, 5斤 inside 15斤 / 0.5斤, or 125g inside 1125g.
    const joinsNumber = index > 0 && /[\d.]/.test(text[index - 1]) && /^\d/.test(candidate)
    const joinsSuffix = /\d$/.test(candidate) && /[\d.]/.test(text[index + candidate.length] || '')
    if (!joinsNumber && !joinsSuffix) return true
    index = text.indexOf(candidate, index + 1)
  }
  return false
}

export function resolveProductCost(order: CostOrder, costs: ProductCost[], products: Product[], linkedProductId = '', manualCostId = ''): ProductCostMatch | undefined {
  if (isSupplementOrder(order)) return undefined
  const scoped = linkedProductId ? costs.filter(cost => cost.productId === linkedProductId) : costs
  const skuCode = order.skuCode.trim()
  const exact = skuCode ? scoped.filter(cost => cost.skuCode.trim() === skuCode) : []
  let matched = exact.length === 1 ? exact[0] : undefined
  let source: ProductCostMatch['source'] = 'SKU 编码'
  // Only fall back to specification matching when the order has no SKU code.
  if (!matched && !skuCode) {
    const specification = normalizeSpecification(order.specification)
    const specificationMatches = scoped.filter(cost => {
      const candidate = normalizeSpecification(cost.specification)
      return containsSpecification(specification, candidate) || containsSpecification(candidate, specification)
    })
    if (specificationMatches.length === 1) { matched = specificationMatches[0]; source = '售卖规格' }
  }
  if (!matched && manualCostId) {
    matched = costs.find(cost => cost.id === manualCostId)
    source = '手动填写'
  }
  if (!matched) return undefined
  return {
    cost: Number(matched.totalCost),
    productId: matched.productId,
    product: products.find(product => product.id === matched?.productId)?.name || '未关联商品',
    specification: matched.specification,
    skuCode: matched.skuCode,
    source,
  }
}

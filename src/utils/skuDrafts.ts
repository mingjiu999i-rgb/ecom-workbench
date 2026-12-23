import type { WorkbenchData } from '../types/models'
import { matchBatchSkuCost } from './batchSkuMatching'

// Planning only. These records never participate in settlement or SKU updates.
export type SkuDraftVariant = {
  id: string
  label?: string
  mode: 'price' | 'roi'
  price: number | null
  roi: number | null
}

export type SkuPlanningDraft = {
  id: string; name: string; productId: string; costId: string; cost: number
  priceA: number; roiA: number | null; priceB: number | null; updatedAt: string
  variants?: SkuDraftVariant[]
}
type PlanningData = WorkbenchData & { skuPlanningDrafts?: SkuPlanningDraft[] }

export function getSkuPlanningDrafts(data: WorkbenchData): SkuPlanningDraft[] {
  return Array.isArray((data as PlanningData).skuPlanningDrafts) ? (data as PlanningData).skuPlanningDrafts! : []
}
export function putSkuPlanningDraft(data: WorkbenchData, draft: SkuPlanningDraft): WorkbenchData {
  const drafts = getSkuPlanningDrafts(data)
  return { ...data, skuPlanningDrafts: drafts.some(row => row.id === draft.id)
    ? drafts.map(row => row.id === draft.id ? { ...draft } : row) : [...drafts, { ...draft }] } as PlanningData
}
export function removeSkuPlanningDraft(data: WorkbenchData, id: string): WorkbenchData {
  return { ...data, skuPlanningDrafts: getSkuPlanningDrafts(data).filter(row => row.id !== id) } as PlanningData
}
export function matchDraftCost(data: WorkbenchData, productId: string, name: string) {
  const costs = data.productCosts.filter(row => row.productId === productId)
  const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase()
  const code = normalize(name)
  const exactCodes = code ? costs.filter(row => normalize(row.skuCode) === code) : []
  if (exactCodes.length) return exactCodes.length === 1 ? exactCodes[0].id : ''
  return matchBatchSkuCost(name, costs)
}

const nonnegative = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const positive = (value: unknown): value is number => nonnegative(value) && value > 0
export const roiSetting = (value: number) => Math.ceil(value * 100 - Number.EPSILON * 16 * Math.max(1, Math.abs(value * 100))) / 100
export const priceSetting = (value: number) => Math.ceil(value * 100 - Number.EPSILON * 16 * Math.max(1, Math.abs(value * 100))) / 100

export type BidirectionalVariantResult = {
  state: 'waiting' | 'ready' | 'no-ad-spend' | 'unreachable'
  mode: 'price' | 'roi'
  price: number | null
  exactPrice: number | null
  roi: number | null
  exactRoi: number | null
  grossProfit: number | null
  adCost: number | null
  profit: number | null
  margin: number | null
}

// Pure bidirectional solver keeping after-ad profit margin = (price - cost - price / roi) / price identical.
export function solveSkuDraftVariant(input: {
  cost: number | null
  priceA: number | null
  roiA: number | null
  mode: 'price' | 'roi'
  price?: number | null
  roi?: number | null
}): BidirectionalVariantResult {
  const empty: BidirectionalVariantResult = {
    state: 'waiting',
    mode: input.mode,
    price: null,
    exactPrice: null,
    roi: null,
    exactRoi: null,
    grossProfit: null,
    adCost: null,
    profit: null,
    margin: null,
  }
  const { cost, priceA, roiA, mode } = input
  if (!nonnegative(cost) || !positive(priceA) || !positive(roiA)) return empty

  const marginA = (priceA - cost - priceA / roiA) / priceA

  if (mode === 'price') {
    const priceB = input.price
    if (!positive(priceB)) return empty
    const budget = priceB / roiA + cost * (priceB / priceA - 1)
    const tolerance = Number.EPSILON * 16 * Math.max(1, priceB / roiA, cost, priceB)
    if (budget < -tolerance) return { ...empty, state: 'unreachable', price: priceB, exactPrice: priceB }
    if (budget <= tolerance) {
      return {
        ...empty,
        state: 'no-ad-spend',
        price: priceB,
        exactPrice: priceB,
        grossProfit: priceB - cost,
        adCost: 0,
        profit: priceB - cost,
        margin: (priceB - cost) / priceB,
      }
    }
    const exactRoi = priceB / budget
    const suggestedRoi = roiSetting(exactRoi)
    const adCost = priceB / suggestedRoi
    const profit = priceB - cost - adCost
    return {
      state: 'ready',
      mode: 'price',
      price: priceB,
      exactPrice: priceB,
      roi: suggestedRoi,
      exactRoi,
      grossProfit: priceB - cost,
      adCost,
      profit,
      margin: profit / priceB,
    }
  }

  // Reverse mode: known target ROI -> solve required selling price to preserve marginA
  const roiB = input.roi
  if (!positive(roiB)) return empty
  const denominator = 1 - marginA - 1 / roiB
  const tolerance = Number.EPSILON * 16 * Math.max(1, Math.abs(marginA), 1 / roiB)
  if (cost === 0) {
    // At zero cost, after-ad margin is 1 - 1 / roi, independent of price.
    if (Math.abs(denominator) > tolerance) return { ...empty, state: 'unreachable', roi: roiB, exactRoi: roiB }
    const adCost = priceA / roiB
    const profit = priceA - adCost
    return {
      state: 'ready',
      mode: 'roi',
      price: priceA,
      exactPrice: priceA,
      roi: roiB,
      exactRoi: roiB,
      grossProfit: priceA,
      adCost,
      profit,
      margin: profit / priceA,
    }
  }
  if (denominator <= tolerance) return { ...empty, state: 'unreachable', roi: roiB, exactRoi: roiB }
  const exactPrice = cost / denominator
  const suggestedPrice = priceSetting(exactPrice)
  const adCost = suggestedPrice / roiB
  const profit = suggestedPrice - cost - adCost
  return {
    state: 'ready',
    mode: 'roi',
    price: suggestedPrice,
    exactPrice,
    roi: roiB,
    exactRoi: roiB,
    grossProfit: suggestedPrice - cost,
    adCost,
    profit,
    margin: profit / suggestedPrice,
  }
}

export function calculateSkuDraft(input: { cost: number | null; priceA: number | null; roiA?: number | null; priceB?: number | null }) {
  const { cost, priceA, roiA, priceB } = input
  const baseValid = nonnegative(cost) && positive(priceA)
  const grossProfit = baseValid ? priceA - cost : null
  const grossMargin = baseValid ? (priceA - cost) / priceA : null
  const breakEvenRoi = baseValid && priceA > cost ? priceA / (priceA - cost) : null
  const adCostA = baseValid && positive(roiA) ? priceA / roiA : null
  const profitA = adCostA != null && baseValid ? priceA - cost - adCostA : null
  const marginA = profitA != null && positive(priceA) ? profitA / priceA : null
  let targetState: 'waiting' | 'ready' | 'no-ad-spend' | 'unreachable' = 'waiting'
  let targetRoi: number | null = null
  let suggestedRoi: number | null = null
  let profitB: number | null = null
  let marginB: number | null = null
  if (baseValid && positive(roiA) && positive(priceB) && marginA != null) {
    const solved = solveSkuDraftVariant({ cost, priceA, roiA, mode: 'price', price: priceB })
    targetState = solved.state
    targetRoi = solved.exactRoi
    suggestedRoi = solved.roi
    profitB = solved.profit
    marginB = solved.margin
  }
  return { baseValid, grossProfit, grossMargin, breakEvenRoi, adCostA, profitA, marginA,
    targetState, targetRoi, suggestedRoi, profitB, marginB }
}

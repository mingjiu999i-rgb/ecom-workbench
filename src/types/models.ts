export type Platform = '拼多多' | '淘宝' | '其他'
export type LinkStatus = '日销' | '活动' | '备用' | '已挂'
export type StoreStatus = '启用' | '暂停'
export type ActivityType = '无活动' | '平台活动' | '店铺活动' | '百亿补贴' | '其他'
export type AdjustmentType = '售价' | '到手价' | '成本' | '投产' | '活动' | '活动价' | 'SKU' | '其他'
export type AdjustmentReason = '平台比价' | '竞品变化' | '报活动' | '活动结束' | '成本变化' | '推广调整' | '测试' | '手动修改' | '其他'

export interface Client { id: string; name: string; remark: string }
export interface Store { id: string; clientId: string; name: string; platform: Platform; storeStatus: StoreStatus }
export interface Product { id: string; clientId: string; name: string; operationRate: number; remark: string; archived?: boolean }
export interface ProductCost {
  id: string; productId: string; skuCode: string; specification: string; totalCost: number
}
export interface ProductLink {
  id: string; clientId: string; storeId: string; productId: string
  linkId: string; status: LinkStatus; url: string; remark: string
}
export interface Sku {
  id: string; productLinkId: string; productCostId: string; name: string; skuId: string; specification: string
  salePrice: number; finalPrice: number; productCost: number; shippingCost: number
  packagingCost: number; otherCost: number; currentRoi: number; breakEvenRoi: number
  activity: ActivityType; activityPrice: number; remark: string
}
export interface Operation {
  id: string; createdAt: string; clientId: string; storeId: string; productId: string
  productLinkId: string; skuId: string; type: AdjustmentType; before: string
  after: string; reason: AdjustmentReason; remark: string
}
export interface SkuHistory {
  id: string; skuId: string; name: string; salePrice: number; recordedAt: string
}
export interface TodoItem {
  id: string; date: string; title: string; clientId: string; storeId: string
  completed: boolean; createdAt: string
}
export interface ProfitRecord {
  id: string; storeId: string; productId: string; date: string
  amount: number; cost: number; grossProfit: number; promotion: number
  operationRate: number; operationFee: number; estimatedProfit: number
  quantity: number; margin: number; updatedAt: string
}
export interface CollectionRecord {
  id: string; storeId: string; date: string; orderCount: number
  originalSales: number; effectiveSales: number; shippedRefund: number; orderShippedRefund?: number; refundBasis?: 'refund_completed_at' | 'order_paid_at'; couponRefund: number
  shippedRefundByOrderDate?: Record<string, number>
  basicServiceFee: number; afterSaleCompensation: number; smallPayment: number; appealReimbursement: number
  productCost: number | null; promotionFee: number; estimatedProfit: number | null
  currentNet: number; unsettledAmount: number; profit: number | null
  eligibleOrders: number; settledOrders: number; completionRate: number; mature: boolean
  missingCostOrders: number; unknownFunds: number; updatedAt: string
}
export interface OrderAccountingLedger {
  storeId: string
  initializedDates: string[]
  orders: Array<{ id: string; date: string; receipt: number; cancelled: boolean; quantity: number; productId: string; unitCost: number | null; supplement: boolean }>
  refunds: Array<{ id: string; orderId: string; success: boolean; stage: string; amount: number }>
  funds: Array<{ key: string; orderId: string; income: number; expense: number; businessCode: string; category: 'positive' | 'refund' | 'other' | 'transfer' | 'promotion' | 'unknown' }>
  promotions: Array<{ date: string; amount: number }>
}
export interface WorkbenchData {
  clients: Client[]; stores: Store[]; products: Product[]; productLinks: ProductLink[]
  skus: Sku[]; productCosts: ProductCost[]; operations: Operation[]; skuHistory: SkuHistory[]; todos: TodoItem[]
  profitRecords: ProfitRecord[]; collectionRecords: CollectionRecord[]
  orderAccountingLedgers?: OrderAccountingLedger[]
  profitBaselines?: import('../utils/profitBaselines').ProfitBaseline[]
  storeFulfillmentDeductions?: import('../utils/storeFulfillmentDeductions').StoreFulfillmentDeductionState
}

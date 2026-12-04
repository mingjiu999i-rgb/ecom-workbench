import { RotateCcw } from 'lucide-react'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { useWorkbench } from '../store/workbench'
import { observeOverviewRefunds, overviewDay, summarizeOverviewRefundTotals, summarizePendingRefundFunds } from '../utils/overviewRefundActivity'
import { rankedRefundStores, refundOrderDayChanges, visibleRefundClients, type RefundDaySort } from '../utils/overviewRefundDisplay'
import { Modal } from './Overlay'
import './overview-refund.css'

const money = (amount: number | null) => amount == null ? '待核对' : `¥${amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const changeMoney = (amount: number | null) => amount == null ? '待核对' : `${amount > 0 ? '+' : ''}${money(amount)}`
const percent = (rate: number | null) => rate == null ? '—' : `${(rate * 100).toFixed(2)}%`
const completionPercent = (rate: number | null) => rate == null ? '—' : `${(rate * 100).toFixed(1)}%`
const time = (timestamp: string) => new Date(timestamp).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })

// Only overview snapshots change here; all settlement data is preserved.
export function OverviewRefundTracker() {
  const { data, update } = useWorkbench()
  useEffect(() => {
    const observe = () => {
      const now = new Date().toISOString()
      if (observeOverviewRefunds(data, now) !== data) update(current => observeOverviewRefunds(current, now))
    }
    observe()
    // Roll the daily comparison forward even when a tab stays open overnight.
    const timer = window.setInterval(observe, 60000)
    return () => window.clearInterval(timer)
  }, [data, update])
  return null
}

export function OverviewRefundMetric({ storeIds, onViewOrder }: {
  start: string; end: string; storeIds: string[]
  onViewOrder: (storeId: string, orderDate: string) => void
}) {
  const { data, complete } = useWorkbench()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'ranked' | 'client'>('ranked')
  const [onlyAdded, setOnlyAdded] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const today = overviewDay(new Date().toISOString())
  const summary = useMemo(() => summarizeOverviewRefundTotals(data, today, new Set(storeIds)), [data, today, storeIds])
  const pending = useMemo(() => complete ? summarizePendingRefundFunds(data, new Set(storeIds)) : null, [complete, data, storeIds])
  const clients = useMemo(() => visibleRefundClients(summary, onlyAdded), [summary, onlyAdded])
  const ranked = useMemo(() => rankedRefundStores(summary, onlyAdded), [summary, onlyAdded])
  const toggle = (id: string) => setExpanded(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const viewDay = (storeId: string, orderDate: string) => { setOpen(false); onViewOrder(storeId, orderDate) }
  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])
  return <>
    <article className="metric overview-refund-metric">
      <div className="metric-icon red"><RotateCcw size={19} /></div>
      <div><span>今日新增已确认已发货退款</span>
        <button className="metric-amount" aria-label="查看今日新增退款店铺明细" onClick={() => setOpen(true)}>
          <strong>{summary.hasData ? money(summary.added) : '暂无记录'}</strong>
          <small>系统累计 {summary.hasData ? money(summary.after) : '暂无记录'}</small>
          <small>{!complete ? '退款资金待核对：未加载' : pending && pending.amount > 0 ? `退款资金待核对 ${money(pending.amount)} · 查看店铺明细` : '查看店铺明细'}</small>
        </button>
      </div>
    </article>
    {open && <Modal wide title="今日新增已确认已发货退款 · 店铺明细" onClose={() => setOpen(false)}>
      <div className="modal-body overview-refund-detail">
        <p>{today} · 仅统计所选店铺 · 已保存 {summary.recordedDays} 个成交日的数据</p>
        <div className="overview-refund-equation" aria-label="累计退款前后对比">
          <div><span>导入前累计（今日基准）</span><strong>{money(summary.before)}</strong></div>
          <span aria-hidden="true">→</span>
          <div><span>导入后累计（当前）</span><strong>{money(summary.after)}</strong></div>
          <span aria-hidden="true">=</span>
          <div><span>今日净变化</span><strong>{changeMoney(summary.amount)}</strong></div>
        </div>
        <p>卡片显示今天各原成交日已确认已发货退款的正向变化合计；调减另列。退款先匹配原订单、退款成功的已发货售后记录及资金记录，再按原成交日回填。今天多次导入合并统计，重复导入不重复增加，不受上方订单日期筛选影响。</p>
        {summary.partialDay && <div className="overview-refund-notice">{summary.baselineAt ? `从 ${time(summary.baselineAt)} 建立的基准开始比较；建立基准以前的新增金额未记录，不能倒推。` : '尚未建立导入前基准，暂时无法计算增加金额。'}</div>}
        {summary.unknownBalances > 0 && <div className="overview-refund-notice">部分历史退款金额缺失，导入前后差额暂时待核对，不以零代替。补齐后的累计金额可以展示，但无法推算缺失的历史基准。</div>}
        <div className="overview-refund-view-controls" aria-label="店铺退款明细视图">
          <label>查看方式 <select value={view} onChange={event => setView(event.target.value as 'ranked' | 'client')}><option value="ranked">按今日新增降序（逐店排行）</option><option value="client">按甲方分组</option></select></label>
          <label className="overview-refund-check"><input type="checkbox" checked={onlyAdded} onChange={event => setOnlyAdded(event.target.checked)} />仅看今日有新增（待核对仍显示）</label>
        </div>
        <div className="table-scroll overview-refund-table">
          <table><thead><tr><th>甲方 / 店铺</th><th className="overview-refund-added">今日确认新增</th><th>今日调减</th><th title="汇总全部已保存成交日的原成交额，未扣除已发货退款及优惠券退款">累计成交金额</th><th>已保存成交日</th><th>导入前累计</th><th>当前累计</th></tr></thead>
            <tbody>{view === 'client' ? clients.map(client => <Fragment key={client.clientId}>
              <tr className="overview-refund-client"><td>{client.name}</td><td className="overview-refund-added">{money(client.added)}</td><td>{money(client.reduced)}</td><td>{money(client.originalSales)}</td><td>{client.recordedDays} 天</td><td>{money(client.before)}</td><td>{money(client.after)}</td></tr>
              {client.stores.map(store => <StoreGroup key={store.storeId} data={data} today={today} store={store} label={store.name} expanded={expanded.has(store.storeId)} onToggle={() => toggle(store.storeId)} onViewDay={orderDate => viewDay(store.storeId, orderDate)} />)}
            </Fragment>) : ranked.map(row => <StoreGroup key={row.store.storeId} data={data} today={today} store={row.store} label={`${row.clientName} · ${row.store.name}`} expanded={expanded.has(row.store.storeId)} onToggle={() => toggle(row.store.storeId)} onViewDay={orderDate => viewDay(row.store.storeId, orderDate)} />)}</tbody>
            {summary.hasData && <tfoot><tr><td>全部所选店铺合计</td><td className="overview-refund-added">{money(summary.added)}</td><td>{money(summary.reduced)}</td><td>{money(summary.originalSales)}</td><td>{summary.recordedDays} 天</td><td>{money(summary.before)}</td><td>{money(summary.after)}</td></tr></tfoot>}
          </table>
        </div>
        {!summary.hasData && <div className="overview-refund-empty">所选店铺暂无已保存的退款汇总。</div>}
        {summary.hasData && (view === 'client' ? clients.length : ranked.length) === 0 && <div className="overview-refund-empty">{onlyAdded ? '今日没有新增或待核对的店铺。' : '今日暂无新增或调减退款。'}</div>}
        <p>仅显示退款有变化或待核对的店铺。新增和调减按店铺分别合计；金额来自经营结算已保存的结果，尚未成功回填的退款不会被推算进来。</p>
        <h3>当前退款资金待核对：{pending ? money(pending.amount) : '未加载 / 待核对'}</h3>
        <p>{pending ? '这是账本中累计尚未完成原订单、售后或历史日期匹配的退款本金，不代表今日新增，也不计入上方已确认金额。已知未发货退款或退款未成功的资金不列入待核对。' : '完整账本尚未加载。进入经营结算并完成读取后可核对退款资金。'}</p>
        {pending && pending.stores.length > 0 && <div className="table-scroll overview-refund-table"><table><thead><tr><th>店铺</th><th>缺原订单</th><th>缺售后记录</th><th>原日期资料待补齐</th><th>待核对合计</th></tr></thead><tbody>
          {pending.stores.map(store => <tr key={store.storeId}><td>{store.name}</td><td>{money(store.missingOrder)}</td><td>{money(store.missingAfterSale)}</td><td>{money(store.awaitingSource)}</td><td>{money(store.amount)}</td></tr>)}
        </tbody></table></div>}
      </div>
      <div className="modal-actions"><button className="button secondary" onClick={() => setOpen(false)}>关闭</button></div>
    </Modal>}
  </>
}

function StoreGroup({ data, today, store, label, expanded, onToggle, onViewDay }: {
  data: ReturnType<typeof useWorkbench>['data']; today: string
  store: ReturnType<typeof summarizeOverviewRefundTotals>['stores'][number]
  label: string; expanded: boolean; onToggle: () => void; onViewDay: (orderDate: string) => void
}) {
  const [daySort, setDaySort] = useState<RefundDaySort>('added')
  const days = useMemo(() => expanded ? refundOrderDayChanges(data, today, store.storeId, daySort) : [], [data, today, store.storeId, expanded, daySort])
  return <>
    <tr className="overview-refund-store" onClick={onToggle}><td><button type="button" className="text-button" aria-expanded={expanded} aria-label={`${expanded ? '收起' : '展开'}${label}原成交日明细`} onClick={event => { event.stopPropagation(); onToggle() }}>{expanded ? '▾' : '▸'} {label}</button></td><td className="overview-refund-added">{money(store.added)}</td><td>{money(store.reduced)}</td><td>{money(store.originalSales)}</td><td>{store.recordedDays} 天</td><td>{money(store.before)}</td><td>{money(store.after)}</td></tr>
    {expanded && <tr className="overview-refund-expanded"><td colSpan={7}>{days.length ? <>
      <div className="overview-refund-day-controls" aria-label={`${label}原成交日排序`}>
        <span>排序</span>
        <div className="overview-refund-day-tabs" role="group" aria-label="原成交日排序方式">
          {([['added', '按今日新增降序'], ['refundRate', '按退款率降序'], ['date', '按原成交日降序']] as const).map(([value, text]) => (
            <button key={value} type="button" aria-pressed={daySort === value} className={daySort === value ? 'active' : ''} onClick={() => setDaySort(value)}>{text}</button>
          ))}
        </div>
      </div>
      <table aria-label={`${label}原成交日变化`}><thead><tr><th>原成交日</th><th title="该原成交日的订单成交额，未扣除已发货退款及优惠券退款">订单成交金额</th><th>变化前</th><th>变化后</th><th>今日新增</th><th title="该原成交日截至目前的已发货退款 ÷ 订单成交金额；小字为今日新增占当日成交额">退款率</th><th title="该原成交日已入账订单数 ÷ 应入账订单数；接近或达到 100% 时说明当天结算已基本完整">回款完成率</th><th>操作</th></tr></thead><tbody>{days.map(day => <tr key={day.orderDate}>
        <td>{day.orderDate}</td>
        <td>{money(day.originalSales)}</td>
        <td>{money(day.before)}</td>
        <td>{money(day.after)}</td>
        <td className="overview-refund-added" title={day.change !== day.added ? `今日净变化 ${changeMoney(day.change)}` : undefined}>{money(day.added)}</td>
        <td className="overview-refund-rate-cell" title={day.refundRate != null ? `变化后 ${money(day.after)} ÷ 当日成交额 ${money(day.originalSales)}${day.addedRefundRate != null && day.added > 0 ? `；今日新增占当日成交额 +${percent(day.addedRefundRate)}` : ''}` : day.originalSales == null ? '缺少该原成交日的订单成交金额，无法计算退款率' : '当日订单成交金额为零，不计算退款率'}>
          {day.originalSales == null ? <span className="overview-refund-rate-muted">待核对</span>
            : day.refundRate == null ? <span className="overview-refund-rate-muted">—</span>
              : <>
                <strong className={day.refundRate >= 0.1 ? 'is-high' : ''}>{percent(day.refundRate)}</strong>
                {day.addedRefundRate != null && day.added > 0 && <small>今日 +{percent(day.addedRefundRate)}</small>}
              </>}
        </td>
        <td className="overview-refund-rate-cell" title={day.completionRate != null ? `已入账 ${day.settledOrders} 单 / 应入账 ${day.eligibleOrders} 单${day.mature ? ' · 已全部回款' : ''}` : day.eligibleOrders == null ? '缺少该原成交日的入账订单统计' : '当日应入账订单数为零，不计算回款完成率'}>
          {day.eligibleOrders == null ? <span className="overview-refund-rate-muted">待核对</span>
            : day.completionRate == null ? <span className="overview-refund-rate-muted">—</span>
              : <>
                <strong className={day.mature || day.completionRate >= 0.98 ? 'is-complete' : ''}>{completionPercent(day.completionRate)}</strong>
                <small>{day.mature ? '已完成' : `${day.settledOrders}/${day.eligibleOrders}单`}</small>
              </>}
        </td>
        <td><button type="button" className="text-button" onClick={() => onViewDay(day.orderDate)}>查看该日结算</button></td>
      </tr>)}</tbody></table>
    </> : <p>{store.added == null || store.unknownBalances > 0 ? '该店当日基准或历史金额待核对，没有可靠的逐日变化可展示。' : '该店今天没有已保存的逐笔观察变化。'}</p>}</td></tr>}
  </>
}

import { ArrowRight, ChevronLeft, ChevronRight, Info } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { usePerformanceBaselines } from '../components/usePerformanceBaselines'
import { useWorkbench } from '../store/workbench'
import { shiftDate } from '../utils/performanceSummary'
import { parseStoreOrder, storeOrderKey, type StoreOrderPreference } from '../utils/storeOrder'
import {
  buildStoreSnapshots,
  formatShortRange,
  latestSavedGlobalDate,
  type SingleDayCompare,
  type SnapshotMode,
  type SnapshotMoneyDelta,
  type SnapshotRateDelta,
  type SnapshotSortBy,
  type StoreSnapshotRow,
} from '../utils/storeSnapshot'
import './store-snapshot.css'

const fmtMoney = (value: number | null) => value == null ? '—' : `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
const fmtMoneyExact = (value: number | null) => value == null ? '—' : `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtPct = (value: number | null) => value == null ? '—' : `${(value * 100).toFixed(2)}%`
const fmtCompletion = (value: number | null) => value == null ? '—' : `${(value * 100).toFixed(1)}%`

function readStoreOrder(): StoreOrderPreference {
  try { return parseStoreOrder(window.localStorage.getItem(storeOrderKey)) }
  catch { return { mode: 'default', ids: [] } }
}

function moneyDeltaText(delta: SnapshotMoneyDelta): string {
  if (delta.ratio == null) return '环比 —'
  const arrow = Math.abs(delta.ratio) < 0.0005 ? '→' : delta.diff! > 0 ? '▲' : '▼'
  const sign = delta.diff! > 0 ? '+' : ''
  return `${arrow} ${sign}${(delta.ratio * 100).toFixed(1)}%`
}

function moneyDeltaTitle(delta: SnapshotMoneyDelta, compareLabel: string): string {
  if (delta.previous == null) return compareLabel ? `${compareLabel} 暂无已保存数据` : '上期暂无已保存数据'
  const prefix = delta.previousAveragedDays ? `${compareLabel}（按 ${delta.previousAveragedDays} 天均值）` : (compareLabel || '上期')
  if (delta.current == null) return `${prefix} ${fmtMoneyExact(delta.previous)}`
  if (delta.previous === 0) return `${prefix}金额为 ¥0.00，不计算百分比环比`
  const sign = delta.diff! >= 0 ? '+' : ''
  return `${prefix} ${fmtMoneyExact(delta.previous)} → 本期 ${fmtMoneyExact(delta.current)}（${sign}${fmtMoneyExact(delta.diff)}）`
}

function rateDeltaText(delta: SnapshotRateDelta): string {
  if (delta.diffPp == null) return '环比 —'
  const arrow = Math.abs(delta.diffPp) < 0.005 ? '→' : delta.diffPp > 0 ? '▲' : '▼'
  const sign = delta.diffPp > 0 ? '+' : ''
  return `${arrow} ${sign}${delta.diffPp.toFixed(2)}pp`
}

function rateDeltaTitle(delta: SnapshotRateDelta, compareLabel: string): string {
  if (delta.previous == null || delta.current == null) return `${compareLabel || '上期'}或本期缺少同口径数据`
  const sign = delta.diffPp! >= 0 ? '+' : ''
  return `${compareLabel || '上期'} ${fmtPct(delta.previous)} → 本期 ${fmtPct(delta.current)}（${sign}${delta.diffPp!.toFixed(2)} 个百分点）`
}

function storeTags(row: StoreSnapshotRow, mode: SnapshotMode, initialStatus: 'loading' | 'ready' | 'error') {
  const tags: Array<{ text: string; tone: 'warn' | 'danger' | 'muted' }> = []
  if (row.store.storeStatus === '暂停') tags.push({ text: '暂停', tone: 'muted' })
  if (!row.current.hasData) {
    if (mode === 'day' && row.current.start) tags.push({ text: `${row.current.start.slice(5)} 未导入`, tone: 'warn' })
    return tags
  }
  if (row.current.spanDays > 1 && row.current.savedCollectionDays < row.current.spanDays) {
    const missingHint = row.current.missingDates.length <= 2 ? `（缺 ${row.current.missingDates.map(d => d.slice(5)).join('、')}）` : ''
    tags.push({ text: `${row.current.savedCollectionDays}/${row.current.spanDays}天${missingHint}`, tone: 'warn' })
  }
  if (row.current.missingCostDays > 0) tags.push({ text: `待补成本 ${row.current.missingCostDays} 天`, tone: 'warn' })
  if (row.current.legacyRefund) tags.push({ text: '含旧退款口径', tone: 'warn' })
  if (row.deltas.refundRate.diffPp != null && row.deltas.refundRate.diffPp >= 2) tags.push({ text: '退款率升高', tone: 'danger' })
  if (initialStatus === 'ready' && row.current.initialMissingCount > 0 && row.current.initialMargin == null) {
    tags.push({ text: '含未记录初始基线', tone: 'muted' })
  }
  return tags
}

export function RefundReview() {
  const { data } = useWorkbench()
  const initial = usePerformanceBaselines()
  const navigate = useNavigate()
  const chartData = useMemo(() => ({ ...data, profitBaselines: initial.rows }), [data, initial.rows])
  const today = new Date().toLocaleDateString('sv-SE')
  const defaultDay = useMemo(() => latestSavedGlobalDate(data) || shiftDate(today, -1), [data, today])

  const [mode, setMode] = useState<SnapshotMode>('7d')
  const [singleDate, setSingleDate] = useState('')
  const [dayCompare, setDayCompare] = useState<SingleDayCompare>('prev_day')
  const [customStart, setCustomStart] = useState(() => shiftDate(defaultDay, -6))
  const [customEnd, setCustomEnd] = useState(() => defaultDay)
  const [clientId, setClientId] = useState('')
  const [sortBy, setSortBy] = useState<SnapshotSortBy>('default')
  const [showPaused, setShowPaused] = useState(false)
  const [showFormula, setShowFormula] = useState(false)

  const activeSingleDate = singleDate || defaultDay
  const storeOrder = useMemo(() => readStoreOrder(), [])

  const snapshot = useMemo(() => buildStoreSnapshots(chartData, {
    mode,
    singleDate: activeSingleDate,
    dayCompare,
    customStart,
    customEnd,
    clientId,
    showPaused,
    sortBy,
    storeOrder,
  }), [chartData, mode, activeSingleDate, dayCompare, customStart, customEnd, clientId, showPaused, sortBy, storeOrder])

  const openSettlement = (storeId: string, start: string, end: string) => {
    const query = new URLSearchParams({ store: storeId, detail: 'saved', ...(start ? { start } : {}), ...(end ? { end } : {}) })
    navigate(`/profit-preview?${query}`)
  }

  const customCompareHint = useMemo(() => {
    if (!snapshot.validRange || mode !== 'custom') return ''
    const days = Math.round((Date.parse(customEnd) - Date.parse(customStart)) / 86400000) + 1
    const prevEnd = shiftDate(customStart, -1)
    const prevStart = shiftDate(customStart, -days)
    return `自动对比前 ${days} 天（${formatShortRange(prevStart, prevEnd)}）`
  }, [snapshot.validRange, mode, customStart, customEnd])

  return <div className="page snapshot-page">
    <div className="page-heading snapshot-heading">
      <div>
        <h1>店铺数据速览</h1>
        <p>只读汇总经营结算已保存数据，各店铺独立与自身上一周期对比；缺天或未记录初始基线不补零、不推算。</p>
      </div>
      <div className="snapshot-heading-actions">
        <button type="button" className="text-button" onClick={() => setShowFormula(current => !current)}>
          <Info size={14} />{showFormula ? '收起口径' : '计算口径'}
        </button>
        <div className="snapshot-period-tabs" role="group" aria-label="统计周期">
          {([['7d', '各店近 7 天'], ['14d', '各店近 14 天'], ['day', '单日'], ['custom', '自定义区间']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={mode === value} className={mode === value ? 'active' : ''} onClick={() => setMode(value)}>{label}</button>
          ))}
        </div>
      </div>
    </div>

    {showFormula && <section className="panel snapshot-formula" aria-label="指标计算口径说明">
      <div className="snapshot-formula-head">
        <strong>指标计算口径（只读经营结算已保存结果）</strong>
        <button type="button" className="text-button" onClick={() => setShowFormula(false)}>收起</button>
      </div>
      <div className="snapshot-formula-grid">
        <div className="snapshot-formula-item"><strong>销售额（订单成交额）</strong>本期已保存订单成交额（退款前）合计。</div>
        <div className="snapshot-formula-item"><strong>初始毛利率（甲方盈利口径）</strong>已锁定初始甲方预估盈利（扣商品成本 + 推广费 + 运营费）÷ 订单成交额。</div>
        <div className="snapshot-formula-item"><strong>退货扣款 &amp; 退款率</strong>按原订单成交日回填的已发货退款；退款率 = 已发货退款 ÷ 订单成交额。</div>
        <div className="snapshot-formula-item"><strong>最新毛利率（甲方盈利口径）</strong>已保存最新甲方盈利（扣商品成本 + 推广费 + 运营费）÷ 有效订单销售额。</div>
        <div className="snapshot-formula-item"><strong>较初始折损</strong>最新毛利率 − 初始毛利率（百分点 pp），仅当两者均有完整记录时展示。</div>
        <div className="snapshot-formula-item"><strong>回款完成率</strong>已入账订单数 ÷ 应入账订单数；接近或达到 100% 说明结算基本完整，对应退款率更接近最终值。</div>
      </div>
    </section>}

    {mode === 'day' && <section className="panel snapshot-subbar" aria-label="单日选择与对比基准">
      <div className="snapshot-day-nav">
        <span>查看日期</span>
        <button type="button" className="snapshot-day-btn" onClick={() => setSingleDate(shiftDate(activeSingleDate, -1))}><ChevronLeft size={14} />前一天</button>
        <input type="date" aria-label="选择单日日期" value={activeSingleDate} onChange={event => event.target.value && setSingleDate(event.target.value)} />
        <button type="button" className="snapshot-day-btn" onClick={() => setSingleDate(shiftDate(activeSingleDate, 1))}>后一天<ChevronRight size={14} /></button>
      </div>
      <div className="snapshot-day-compare">
        <span>单日环比</span>
        <div className="snapshot-period-tabs" role="group" aria-label="单日环比基准">
          {([['prev_day', '对比前一天'], ['prev_7d_avg', '对比前 7 天日均']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={dayCompare === value} className={dayCompare === value ? 'active' : ''} onClick={() => setDayCompare(value)}>{label}</button>
          ))}
        </div>
      </div>
    </section>}

    {mode === 'custom' && <section className="panel snapshot-subbar" aria-label="自定义日期区间">
      <div className="snapshot-custom-dates">
        <label>开始日期<input type="date" aria-label="速览开始日期" value={customStart} max={customEnd || undefined} onChange={event => setCustomStart(event.target.value)} /></label>
        <span>至</span>
        <label>结束日期<input type="date" aria-label="速览结束日期" value={customEnd} min={customStart || undefined} onChange={event => setCustomEnd(event.target.value)} /></label>
      </div>
      {customCompareHint && <span>{customCompareHint}</span>}
    </section>}

    <section className="panel snapshot-filters" aria-label="筛选与排序">
      <div className="snapshot-filter-group">
        <label>甲方
          <select aria-label="按甲方筛选" value={clientId} onChange={event => setClientId(event.target.value)}>
            <option value="">全部甲方</option>
            {data.clients.map(client => <option key={client.id} value={client.id}>{client.name}</option>)}
          </select>
        </label>
        <label>排序
          <select aria-label="店铺排序" value={sortBy} onChange={event => setSortBy(event.target.value as SnapshotSortBy)}>
            <option value="default">工作台默认顺序</option>
            <option value="sales_desc">销售额从高到低</option>
            <option value="refundRate_desc">退款率从高到低</option>
            <option value="latestMargin_asc">最新毛利率从低到高</option>
          </select>
        </label>
      </div>
      <div className="snapshot-filter-right">
        <label className="snapshot-toggle">
          <input type="checkbox" checked={showPaused} onChange={event => setShowPaused(event.target.checked)} />
          <span>显示暂停店铺</span>
        </label>
        <span>共 {snapshot.rows.length} 家店铺</span>
      </div>
    </section>

    {initial.status === 'error' && <div className="snapshot-notice is-error" role="alert">
      <span>{initial.error || '初始盈利记录读取失败，未将其当作无记录。'}</span>
      <button type="button" className="text-button" onClick={initial.retry}>重新读取初始记录</button>
    </div>}

    {!snapshot.validRange ? <div className="snapshot-notice is-error" role="alert">请选择完整的有效日期范围，且开始日期不能晚于结束日期。</div>
      : !snapshot.rows.length ? <section className="panel snapshot-empty-page"><strong>当前筛选条件下暂无店铺</strong><span>可在基础资料添加店铺，或勾选“显示暂停店铺”查看。</span></section>
      : <div className="snapshot-list">
        {snapshot.rows.map(row => {
          const tags = storeTags(row, mode, initial.status)
          const rangeLabel = formatShortRange(row.current.start, row.current.end)
          const initialText = initial.status === 'loading' ? '读取中…'
            : initial.status === 'error' ? '读取失败'
              : row.current.initialMargin == null ? '未记录' : fmtPct(row.current.initialMargin)
          const initialMuted = initial.status !== 'ready' || row.current.initialMargin == null
          const latestText = row.current.latestMargin == null ? (row.current.latestProfitIssue ? '待补全' : '—') : fmtPct(row.current.latestMargin)
          const latestMuted = row.current.latestMargin == null
          const highRefund = row.current.refundRate != null && row.current.refundRate >= 0.1

          if (!row.current.hasData) {
            return <article key={row.store.id} className="panel snapshot-card is-empty">
              <div className="snapshot-card-head">
                <div className="snapshot-card-title">
                  <h2>{row.store.name}</h2>
                  <span className="snapshot-client-chip">{row.clientName}</span>
                  {tags.map(tag => <span key={tag.text} className={`snapshot-tag tone-${tag.tone}`}>{tag.text}</span>)}
                </div>
                <button type="button" className="text-button" onClick={() => openSettlement(row.store.id, row.current.start, row.current.end)}>
                  前往经营结算 <ArrowRight size={14} />
                </button>
              </div>
              <p className="snapshot-empty-desc">
                {mode === 'day'
                  ? `${activeSingleDate} 暂无已保存的经营结算记录${row.latestSavedDate ? `（该店最新已保存至 ${row.latestSavedDate}）` : ''}，不以零替代。`
                  : rangeLabel
                    ? `${rangeLabel} 暂无已保存的经营结算记录，不以零替代。`
                    : '该店铺尚未保存任何经营结算记录，请先在经营结算导入报表。'}
              </p>
            </article>
          }

          return <article key={row.store.id} className="panel snapshot-card">
            <div className="snapshot-card-head">
              <div className="snapshot-card-title">
                <h2>{row.store.name}</h2>
                <span className="snapshot-client-chip">{row.clientName}</span>
                {rangeLabel && <span className="snapshot-range">{rangeLabel}{row.compareLabel ? ` 对比 ${row.compareLabel}` : ''}</span>}
                {tags.map(tag => <span key={tag.text} className={`snapshot-tag tone-${tag.tone}`}>{tag.text}</span>)}
              </div>
              <button type="button" className="text-button" aria-label={`查看${row.store.name}经营结算`} onClick={() => openSettlement(row.store.id, row.current.start, row.current.end)}>
                查看结算 <ArrowRight size={14} />
              </button>
            </div>

            <div className="snapshot-metrics">
              <div className="snapshot-metric" title={moneyDeltaTitle(row.deltas.sales, row.compareLabel)}>
                <div className="snapshot-metric-label">销售额</div>
                <div className="snapshot-metric-value">{fmtMoney(row.current.originalSales)}</div>
                <div className="snapshot-metric-foot">
                  <span className={`snapshot-delta tone-${row.deltas.sales.tone}`}>{moneyDeltaText(row.deltas.sales)}</span>
                </div>
              </div>

              <div className="snapshot-metric" title={initial.status === 'ready' ? (row.current.initialMargin == null ? '所选日期包含未记录的初始预估盈亏，不以最新值或零替代' : rateDeltaTitle(row.deltas.initialMargin, row.compareLabel)) : '正在读取初始预估盈亏记录'}>
                <div className="snapshot-metric-label">初始毛利率</div>
                <div className={`snapshot-metric-value ${initialMuted ? 'is-muted' : ''}`}>{initialText}</div>
                <div className="snapshot-metric-foot">
                  <span className={`snapshot-delta tone-${initial.status === 'ready' ? row.deltas.initialMargin.tone : 'neutral'}`}>
                    {initial.status === 'ready' ? rateDeltaText(row.deltas.initialMargin) : '环比 —'}
                  </span>
                </div>
              </div>

              <div className="snapshot-metric" title={row.current.legacyRefund ? '包含旧版退款口径，不推算为原订单成交日退款' : moneyDeltaTitle(row.deltas.shippedRefund, row.compareLabel)}>
                <div className="snapshot-metric-label">退货扣款</div>
                <div className={`snapshot-metric-value ${row.current.shippedRefund == null ? 'is-muted' : ''}`}>{row.current.shippedRefund == null ? '待核对' : fmtMoney(row.current.shippedRefund)}</div>
                <div className="snapshot-metric-foot">
                  <span className={`snapshot-delta tone-${row.deltas.shippedRefund.tone}`}>{moneyDeltaText(row.deltas.shippedRefund)}</span>
                </div>
              </div>

              <div className="snapshot-metric" title={row.current.legacyRefund ? '包含旧版退款口径，需补导完整报表后核对退款率' : rateDeltaTitle(row.deltas.refundRate, row.compareLabel)}>
                <div className="snapshot-metric-label">退款率</div>
                <div className={`snapshot-metric-value ${row.current.refundRate == null ? 'is-muted' : highRefund ? 'is-danger' : ''}`}>{row.current.refundRate == null ? (row.current.legacyRefund ? '待核对' : '—') : fmtPct(row.current.refundRate)}</div>
                <div className="snapshot-metric-foot">
                  <span className={`snapshot-delta tone-${row.deltas.refundRate.tone}`}>{rateDeltaText(row.deltas.refundRate)}</span>
                </div>
              </div>

              <div className="snapshot-metric" title={row.current.latestProfitIssue ? `无法计算最新毛利率：${row.current.latestProfitIssue}` : rateDeltaTitle(row.deltas.latestMargin, row.compareLabel)}>
                <div className="snapshot-metric-label">最新毛利率</div>
                <div className={`snapshot-metric-value ${latestMuted ? 'is-muted' : ''}`}>{latestText}</div>
                <div className="snapshot-metric-foot">
                  <span className={`snapshot-delta tone-${row.deltas.latestMargin.tone}`}>{rateDeltaText(row.deltas.latestMargin)}</span>
                  {initial.status === 'ready' && row.current.marginErosionPp != null && (
                    <span className="snapshot-erosion" title="最新毛利率 − 初始毛利率">较初始 {row.current.marginErosionPp > 0 ? '+' : ''}{row.current.marginErosionPp.toFixed(2)}pp</span>
                  )}
                </div>
              </div>

              <div className="snapshot-metric" title={row.current.completionRate != null ? `已入账 ${row.current.settledOrders} 单 / 应入账 ${row.current.eligibleOrders} 单${row.current.mature ? ' · 已全部回款' : ''}；${rateDeltaTitle(row.deltas.completionRate, row.compareLabel)}` : row.current.eligibleOrders == null ? '缺少已保存的入账订单统计' : '应入账订单数为零，不计算回款完成率'}>
                <div className="snapshot-metric-label">回款完成率</div>
                <div className={`snapshot-metric-value ${row.current.completionRate == null ? 'is-muted' : (row.current.mature || row.current.completionRate >= 0.98) ? 'is-good' : ''}`}>{fmtCompletion(row.current.completionRate)}</div>
                <div className="snapshot-metric-foot">
                  <span className={`snapshot-delta tone-${row.deltas.completionRate.tone}`}>{rateDeltaText(row.deltas.completionRate)}</span>
                  {row.current.completionRate != null && (
                    <span className="snapshot-erosion">{row.current.mature ? '已完成' : `${row.current.settledOrders}/${row.current.eligibleOrders}单`}</span>
                  )}
                </div>
              </div>
            </div>
          </article>
        })}
      </div>}
  </div>
}

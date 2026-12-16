import { ArrowRight, ChevronLeft, ChevronRight, FileSpreadsheet, Info } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Modal } from '../components/Overlay'
import { usePerformanceBaselines } from '../components/usePerformanceBaselines'
import { useWorkbench } from '../store/workbench'
import { exportClientBriefWorkbook } from '../utils/clientBriefWorkbook'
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

const fmtMoney = (value: number | null) => value == null ? '—' : `${value < 0 ? '-¥' : '¥'}${Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
const fmtMoneyExact = (value: number | null) => value == null ? '—' : `${value < 0 ? '-¥' : '¥'}${Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtPct = (value: number | null) => value == null ? '—' : `${(value * 100).toFixed(2)}%`

function readStoreOrder(): StoreOrderPreference {
  try { return parseStoreOrder(window.localStorage.getItem(storeOrderKey)) }
  catch { return { mode: 'default', ids: [] } }
}

function moneyDeltaText(delta: SnapshotMoneyDelta): string {
  if (delta.diff == null) return '环比 —'
  if (delta.ratio != null) {
    const arrow = Math.abs(delta.ratio) < 0.0005 ? '→' : delta.diff > 0 ? '▲' : '▼'
    const sign = delta.diff > 0 ? '+' : ''
    return `${arrow} ${sign}${(delta.ratio * 100).toFixed(1)}%`
  }
  const arrow = Math.abs(delta.diff) < 0.005 ? '→' : delta.diff > 0 ? '▲' : '▼'
  const sign = delta.diff > 0 ? '+' : ''
  return `${arrow} ${sign}${fmtMoney(delta.diff)}`
}

function moneyDeltaTitle(delta: SnapshotMoneyDelta, compareLabel: string): string {
  if (delta.previous == null) return compareLabel ? `${compareLabel} 暂无已保存数据` : '上期暂无已保存数据'
  const prefix = delta.previousAveragedDays ? `${compareLabel}（按 ${delta.previousAveragedDays} 天均值）` : (compareLabel || '上期')
  if (delta.current == null) return `${prefix} ${fmtMoneyExact(delta.previous)}`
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

function missingBaselineReason(dates: string[]): string {
  if (!dates.length) return ''
  if (dates.length <= 2) return `缺 ${dates.map(d => d.slice(5)).join('、')} 初始基线`
  return `${dates.length} 天未记录初始基线`
}

function storeTags(row: StoreSnapshotRow, mode: SnapshotMode) {
  const tags: Array<{ text: string; tone: 'warn' | 'muted' }> = []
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
  return tags
}

export function RefundReview() {
  const { data, complete } = useWorkbench()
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
  const [briefOpen, setBriefOpen] = useState(false)
  const [briefClientId, setBriefClientId] = useState('')
  const [briefStart, setBriefStart] = useState('')
  const [briefEnd, setBriefEnd] = useState('')
  const [briefError, setBriefError] = useState('')

  const openBriefModal = () => {
    setBriefClientId(clientId || data.clients[0]?.id || '')
    setBriefStart('')
    setBriefEnd('')
    setBriefError('')
    setBriefOpen(true)
  }

  const runBriefExport = () => {
    setBriefError('')
    try {
      exportClientBriefWorkbook(
        data,
        { clientId: briefClientId, startDate: briefStart || undefined, endDate: briefEnd || undefined },
        undefined,
        { complete },
      )
      setBriefOpen(false)
    } catch (cause) {
      setBriefError(cause instanceof Error ? cause.message : '甲方简版日报导出失败')
    }
  }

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
        <p>聚焦各店铺近期前端卖货与初始盈利，每家店独立对比自身上一周期（退款复盘请在「总览」退款明细查看）。</p>
      </div>
      <div className="snapshot-heading-actions">
        <button type="button" className="button secondary" onClick={openBriefModal}>
          <FileSpreadsheet size={15} /><span>导出甲方简版日报</span>
        </button>
        <button type="button" className="text-button snapshot-formula-btn" onClick={() => setShowFormula(current => !current)}>
          <Info size={14} /><span>{showFormula ? '收起口径' : '计算口径'}</span>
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
        <strong>前端经营指标口径（只读经营结算已保存数据）</strong>
        <button type="button" className="text-button" onClick={() => setShowFormula(false)}>收起</button>
      </div>
      <div className="snapshot-formula-grid">
        <div className="snapshot-formula-item"><strong>订单成交额</strong>本期已保存原订单成交额合计（退款前，不扣已发货退款）。</div>
        <div className="snapshot-formula-item"><strong>初始预估盈利</strong>首次完整导入锁定的甲方预估盈利（已扣商品成本 + 推广费 + 运营费，不含后续已发货退款）。</div>
        <div className="snapshot-formula-item"><strong>初始毛利率</strong>初始预估盈利 ÷ 订单成交额；未记录初始基线的日期不以最新值或零替代。</div>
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
        <label><span>甲方</span>
          <select aria-label="按甲方筛选" value={clientId} onChange={event => setClientId(event.target.value)}>
            <option value="">全部甲方</option>
            {data.clients.map(client => <option key={client.id} value={client.id}>{client.name}</option>)}
          </select>
        </label>
        <label><span>排序</span>
          <select aria-label="店铺排序" value={sortBy} onChange={event => setSortBy(event.target.value as SnapshotSortBy)}>
            <option value="default">工作台默认顺序</option>
            <option value="sales_desc">订单成交额从高到低</option>
            <option value="initialProfit_desc">初始预估盈利从高到低</option>
            <option value="initialMargin_asc">初始毛利率从低到高</option>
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
          const tags = storeTags(row, mode)
          const rangeLabel = formatShortRange(row.current.start, row.current.end)
          const baselineReason = missingBaselineReason(row.current.initialMissingDates)
          const prevTag = mode === 'day' ? (row.compareAsDailyAverage ? '前7天日均' : row.compareLabel || '前一天') : '上期'

          const initialProfitText = initial.status === 'loading' ? '读取中…'
            : initial.status === 'error' ? '读取失败'
              : row.current.initialProfit == null ? '未记录' : fmtMoney(row.current.initialProfit)
          const initialMarginText = initial.status === 'loading' ? '读取中…'
            : initial.status === 'error' ? '读取失败'
              : row.current.initialMargin == null ? '未记录' : fmtPct(row.current.initialMargin)
          const initialMuted = initial.status !== 'ready' || row.current.initialProfit == null
          const initialNegative = initial.status === 'ready' && row.current.initialProfit != null && row.current.initialProfit < 0

          if (!row.current.hasData) {
            return <article key={row.store.id} className="panel snapshot-card is-empty">
              <div className="snapshot-card-head">
                <div className="snapshot-card-title">
                  <h2>{row.store.name}</h2>
                  <span className="snapshot-client-chip">{row.clientName}</span>
                  {tags.map(tag => <span key={tag.text} className={`snapshot-tag tone-${tag.tone}`}>{tag.text}</span>)}
                </div>
                <button type="button" className="text-button snapshot-link-btn" onClick={() => openSettlement(row.store.id, row.current.start, row.current.end)}>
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
              <button type="button" className="text-button snapshot-link-btn" aria-label={`查看${row.store.name}经营结算`} onClick={() => openSettlement(row.store.id, row.current.start, row.current.end)}>
                查看结算 <ArrowRight size={14} />
              </button>
            </div>

            <div className="snapshot-metrics">
              <div className="snapshot-metric" title={moneyDeltaTitle(row.deltas.sales, row.compareLabel)}>
                <div className="snapshot-metric-label">订单成交额</div>
                <div className="snapshot-metric-value">{fmtMoney(row.current.originalSales)}</div>
                <div className="snapshot-metric-foot">
                  <span className={`snapshot-delta tone-${row.deltas.sales.tone}`}>{moneyDeltaText(row.deltas.sales)}</span>
                  <span className="snapshot-prev">{prevTag} {row.deltas.sales.previous == null ? '暂无' : fmtMoney(row.deltas.sales.previous)}</span>
                </div>
              </div>

              <div className="snapshot-metric" title={initial.status === 'ready' ? (row.current.initialProfit == null ? (baselineReason || '所选日期包含未记录的初始预估盈亏') : moneyDeltaTitle(row.deltas.initialProfit, row.compareLabel)) : '正在读取初始预估盈亏记录'}>
                <div className="snapshot-metric-label">初始预估盈利</div>
                <div className={`snapshot-metric-value ${initialMuted ? 'is-muted' : initialNegative ? 'is-danger' : ''}`}>{initialProfitText}</div>
                <div className="snapshot-metric-foot">
                  {initial.status === 'ready' && row.current.initialProfit == null && baselineReason
                    ? <span className="snapshot-hint">{baselineReason}</span>
                    : <>
                        <span className={`snapshot-delta tone-${initial.status === 'ready' ? row.deltas.initialProfit.tone : 'neutral'}`}>
                          {initial.status === 'ready' ? moneyDeltaText(row.deltas.initialProfit) : '环比 —'}
                        </span>
                        {initial.status === 'ready' && <span className="snapshot-prev">{prevTag} {row.deltas.initialProfit.previous == null ? '未记录' : fmtMoney(row.deltas.initialProfit.previous)}</span>}
                      </>}
                </div>
              </div>

              <div className="snapshot-metric" title={initial.status === 'ready' ? (row.current.initialMargin == null ? (baselineReason || '所选日期包含未记录的初始预估盈亏，不以最新值或零替代') : rateDeltaTitle(row.deltas.initialMargin, row.compareLabel)) : '正在读取初始预估盈亏记录'}>
                <div className="snapshot-metric-label">初始毛利率</div>
                <div className={`snapshot-metric-value ${initialMuted ? 'is-muted' : initialNegative ? 'is-danger' : ''}`}>{initialMarginText}</div>
                <div className="snapshot-metric-foot">
                  {initial.status === 'ready' && row.current.initialMargin == null && baselineReason
                    ? <span className="snapshot-hint">{baselineReason}</span>
                    : <>
                        <span className={`snapshot-delta tone-${initial.status === 'ready' ? row.deltas.initialMargin.tone : 'neutral'}`}>
                          {initial.status === 'ready' ? rateDeltaText(row.deltas.initialMargin) : '环比 —'}
                        </span>
                        {initial.status === 'ready' && <span className="snapshot-prev">{prevTag} {row.deltas.initialMargin.previous == null ? '未记录' : fmtPct(row.deltas.initialMargin.previous)}</span>}
                      </>}
                </div>
              </div>
            </div>
          </article>
        })}
      </div>}
    {briefOpen && <Modal title="导出甲方简版经营日报" onClose={() => setBriefOpen(false)}>
      <div className="modal-body" style={{ display: 'grid', gap: 14 }}>
        <p style={{ margin: 0, fontSize: 13, color: '#64748b', lineHeight: 1.7 }}>
          {complete
            ? '完整经营数据已加载，本次导出包含「经营简报 / 退款追踪 / 周月趋势 / 每日明细」及最新日规格销量明细。'
            : '当前为轻量秒开模式：盈亏、退款追踪、周月趋势、分产品与各店回款全部完整导出，无需等待完整账本加载（仅暂不含最新日规格销量明细）。'}
        </p>
        <label className="field"><span>导出甲方</span>
          <select value={briefClientId} onChange={event => { setBriefClientId(event.target.value); setBriefError('') }}>
            <option value="">请选择甲方</option>
            {data.clients.map(client => <option key={client.id} value={client.id}>{client.name}</option>)}
          </select>
        </label>
        <div className="form-grid">
          <label className="field"><span>开始日期（留空为全部）</span><input type="date" value={briefStart} max={briefEnd || undefined} onChange={event => { setBriefStart(event.target.value); setBriefError('') }} /></label>
          <label className="field"><span>结束日期（留空为全部）</span><input type="date" value={briefEnd} min={briefStart || undefined} onChange={event => { setBriefEnd(event.target.value); setBriefError('') }} /></label>
        </div>
        {briefError && <div className="pdd-message error" style={{ margin: 0 }}>{briefError}</div>}
      </div>
      <div className="modal-actions">
        <button type="button" className="button secondary" onClick={() => setBriefOpen(false)}>取消</button>
        <button type="button" className="button primary" disabled={!briefClientId} onClick={runBriefExport}><FileSpreadsheet size={15} />立即导出 Excel</button>
      </div>
    </Modal>}
  </div>
}

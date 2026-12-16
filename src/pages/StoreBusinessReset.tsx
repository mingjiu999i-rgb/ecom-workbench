import { RotateCcw, ShieldAlert } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useWorkbench } from '../store/workbench'
import {
  backupScope,
  createStoreBusinessBackup,
  describeResetScope,
  resetStoreBusiness,
  restoreStoreBusiness,
  storeBusinessDates,
  storeBusinessSummary,
  validateStoreBusinessBackup,
  type StoreResetScope,
} from '../utils/storeBusinessReset'
import { readStoreResetRecovery, writeStoreResetRecovery, type StoreResetRecovery } from '../services/storeResetRecovery'
import './store-business-reset.css'

function monthEndOf(ym: string) {
  const [year, month] = ym.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${ym}-${String(lastDay).padStart(2, '0')}`
}

export function StoreBusinessReset() {
  const { data, update, userEmail, syncStatus } = useWorkbench()
  const [params] = useSearchParams()
  const [storeId, setStoreId] = useState(params.get('store') || '')
  const [resetDate, setResetDate] = useState('')
  const [customThroughDate, setCustomThroughDate] = useState('')
  const [recovery, setRecovery] = useState<StoreResetRecovery | null>(null)
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const generation = useRef(0)
  const pending = useRef(false)
  const latest = useRef({ storeId, resetDate, customThroughDate, userEmail, syncStatus })
  latest.current = { storeId, resetDate, customThroughDate, userEmail, syncStatus }
  const store = data.stores.find(row => row.id === storeId)
  const availableDates = useMemo(() => {
    if (!store) return []
    try { return storeBusinessDates(data, store.id) } catch { return [] }
  }, [data, store])
  const monthPresets = useMemo(() => {
    const months = [...new Set(availableDates.map(day => day.slice(0, 7)))].sort()
    return months.slice(0, -1).map(ym => ({ ym, cutoff: monthEndOf(ym) }))
  }, [availableDates])

  const activeScope: StoreResetScope | null = useMemo(() => {
    if (!resetDate) return null
    if (resetDate === '*') return undefined
    if (resetDate === 'through:custom') return customThroughDate ? { throughDate: customThroughDate } : null
    if (resetDate.startsWith('through:')) return { throughDate: resetDate.slice('through:'.length) }
    return resetDate
  }, [resetDate, customThroughDate])
  const scopeLabel = activeScope === null ? '' : describeResetScope(activeScope)
  const isSingleDay = typeof activeScope === 'string'

  const inspected = useMemo(() => {
    if (!store || activeScope === null) return { summary: null, error: '' }
    try { return { summary: storeBusinessSummary(data, store.id, activeScope), error: '' } }
    catch (cause) { return { summary: null, error: cause instanceof Error ? cause.message : '数据结构无法识别，已阻止操作。' } }
  }, [data, store, activeScope])

  useEffect(() => {
    const token = ++generation.current
    setRecovery(null); setLoading(true)
    void readStoreResetRecovery(userEmail, storeId).then(record => {
      if (token === generation.current) setRecovery(record)
    }).catch(() => {
      if (token === generation.current) setError('本机撤销记录读取失败；清空时会重新尝试自动暂存，暂存不成功就不会清空。')
    }).finally(() => { if (token === generation.current) setLoading(false) })
    return () => { generation.current++ }
  }, [storeId, userEmail])

  useEffect(() => {
    if (!busy) return
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', unload)
    return () => window.removeEventListener('beforeunload', unload)
  }, [busy])

  const ready = syncStatus === 'saved' && !busy && !loading
  const selectedRecovery = recovery?.backup.account === userEmail && recovery.backup.store.id === storeId ? recovery : null
  const recoveryHasData = useMemo(() => {
    if (!store || !selectedRecovery) return false
    try { return storeBusinessSummary(data, store.id, backupScope(selectedRecovery.backup)).hasData }
    catch { return true }
  }, [data, store, selectedRecovery])

  const select = (id: string) => {
    if (pending.current || id === storeId) return
    generation.current++; setStoreId(id); setResetDate(''); setCustomThroughDate(''); setRecovery(null); setConfirmation(''); setLoading(true); setMessage(''); setError('')
  }
  const selectDate = (value: string) => {
    if (pending.current) return
    setResetDate(value); setConfirmation(''); setMessage(''); setError('')
  }
  const selectCustomThrough = (value: string) => {
    if (pending.current) return
    setCustomThroughDate(value); setConfirmation(''); setMessage(''); setError('')
  }

  // With swap-with-tail removal, deleting k rows emits at most ~2k row changes (deletes + tail moves).
  // Keep each batch well under the 100,000-change / 8 MiB cloud atomic limit.
  const exceedsBatchLimit = (inspected.summary?.totalRows || 0) > 45000
  const canReset = Boolean(
    store
    && activeScope !== null
    && ready
    && confirmation === store.name
    && inspected.summary?.hasData
    && !exceedsBatchLimit
    && (!isSingleDay || availableDates.includes(activeScope)),
  )

  const reset = async (event: FormEvent) => {
    event.preventDefault()
    if (!store || activeScope === null || !canReset || pending.current) return
    pending.current = true; setBusy(true); setError('')
    const token = ++generation.current
    const label = describeResetScope(activeScope)
    try {
      const record = { id: crypto.randomUUID(), backup: createStoreBusinessBackup(data, store.id, userEmail, new Date().toISOString(), activeScope) }
      validateStoreBusinessBackup(record.backup)
      await writeStoreResetRecovery(record)
      if (token !== generation.current || latest.current.storeId !== store.id || latest.current.resetDate !== resetDate || latest.current.customThroughDate !== customThroughDate || latest.current.userEmail !== userEmail) return
      if (latest.current.syncStatus !== 'saved') throw new Error('当前有数据正在同步，请等待同步完成后重试清空。')
      // Only a committed local snapshot permits clearing; recheck current scope.
      update(current => resetStoreBusiness(current, record.backup, userEmail, confirmation))
      setRecovery(record); setConfirmation(''); setMessage(`已提交「${store.name}」${label}的经营数据清空。请等待“云端已同步”再继续下一批或重传；清错可点击“撤销本次清空”。`)
    } catch (cause) {
      if (token === generation.current) setError(cause instanceof Error ? cause.message : '自动暂存失败，未清空数据。')
    } finally {
      pending.current = false
      if (token === generation.current) setBusy(false)
    }
  }

  const undo = () => {
    if (!store || !selectedRecovery || !ready || pending.current || recoveryHasData) return
    try {
      update(current => restoreStoreBusiness(current, selectedRecovery.backup, userEmail, store.name, new Date().toISOString()))
      setError(''); setMessage(`已提交「${store.name}」撤销清空，请等待云端同步。其他店铺未变，历史金额和成本快照原样恢复。`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '撤销失败。') }
  }

  const counts = inspected.summary?.counts
  const totalRows = inspected.summary?.totalRows || 0

  return <div className="page store-reset-page"><div className="page-heading"><div><span className="eyebrow">经营数据维护 · 不改变结算算法</span><h1>单店经营数据重置</h1><p>选店铺和清理范围（支持按截止日期清理历史旧月份、单日重传或全部日期），输入店铺名确认；清空前自动暂存撤销备份。</p></div><Link className="button secondary" to="/profit-preview" onClick={event => { if (busy) event.preventDefault() }}>返回经营结算</Link></div>
    <section className="panel store-reset-warning"><ShieldAlert size={24} /><div><strong>按所选店铺和成交日期清理</strong><p>选择「截止日期及以前」或「单日」时，整套清理对应日期的每日结算汇总、产品利润、订单成本快照及其关联售后和资金、推广、商品 ID 销售索引和手填推广费，以及对应退款观察记录；晚于截止日期的所有数据与没有原订单日期的售后/资金流水均完整保留。选择全部日期时清理该店全部经营记录。</p><p>保留甲方、店铺、商品链接、SKU、成本库及 SKU 草稿，其他店铺不动。重传报表将按正常导入规则重新锁定被清理订单的成本。请先关闭其他正在导入或编辑工作台的页面和设备，避免旧页面写回数据。</p></div></section>
    <section className="panel store-reset-selection">
      <label className="field"><span>选择需要重置的店铺</span><select value={storeId} disabled={busy} onChange={event => select(event.target.value)}><option value="">请选择店铺（不支持全部清空）</option>{data.stores.map(row => <option key={row.id} value={row.id}>{data.clients.find(client => client.id === row.clientId)?.name || '未关联甲方'} · {row.name}</option>)}</select></label>
      {store && <label className="field"><span>选择需要重置的成交日期 / 历史截止日期</span><select value={resetDate} disabled={busy} onChange={event => selectDate(event.target.value)}>
        <option value="">请选择日期或截止范围</option>
        {monthPresets.length > 0 && <optgroup label="按截止日期清理历史（瘦身推荐，保留之后数据）">
          {monthPresets.map(preset => <option key={`through:${preset.cutoff}`} value={`through:${preset.cutoff}`}>{preset.cutoff} 及以前（{Number(preset.ym.slice(5))}月底）</option>)}
          <option value="through:custom">自定义截止日期（清理该日及以前）…</option>
        </optgroup>}
        {monthPresets.length === 0 && <option value="through:custom">按截止日期清理历史（清理该日及以前）…</option>}
        <optgroup label="按单日重传">
          {availableDates.map(day => <option key={day} value={day}>{day}</option>)}
        </optgroup>
        <option value="*">全部日期</option>
      </select></label>}
      {store && monthPresets.length > 0 && <div className="field" style={{ gridColumn: '1 / -1' }}>
        <span>历史月份瘦身快捷选择（整套清理该月底及以前，11月及以后数据纹丝不动）</span>
        <div className="store-reset-presets">
          {monthPresets.map(preset => (
            <button key={preset.ym} type="button" disabled={busy} className={`store-reset-preset ${resetDate === `through:${preset.cutoff}` ? 'active' : ''}`} onClick={() => selectDate(`through:${preset.cutoff}`)}>
              清理 {preset.cutoff} 及以前（{Number(preset.ym.slice(5))}月底）
            </button>
          ))}
        </div>
      </div>}
      {store && resetDate === 'through:custom' && <label className="field" style={{ gridColumn: '1 / -1' }}>
        <span>选择自定义截止日期（清理该日及以前全部历史）</span>
        <input type="date" aria-label="自定义截止日期" value={customThroughDate} disabled={busy} max={availableDates[0] || undefined} min={availableDates[availableDates.length - 1] || undefined} onChange={event => selectCustomThrough(event.target.value)} />
      </label>}
    </section>
    {(error || inspected.error) && <div className="store-reset-alert" role="alert">{error || inspected.error}</div>}
    {message && <div className="store-reset-message" role="status">{message}</div>}
    {syncStatus !== 'saved' && <div className="store-reset-alert">{syncStatus === 'saving' ? '正在同步，请等待“云端已同步”后再重传、继续下一批或撤销。' : '云端同步失败，请使用同步提示重试，不要在其他页面重新导入。'}</div>}
    {store && counts && <section className="panel store-reset-scope">
      <h2>将处理：{store.name} · {scopeLabel}</h2>
      <p>已记录的订单／汇总日期：{inspected.summary?.start ? `${inspected.summary.start} 至 ${inspected.summary.end}` : '尚无可识别日期'} ｜ 本次预计清理总记录数：<strong>{totalRows.toLocaleString('zh-CN')}</strong> 条。</p>
      {exceedsBatchLimit && <div className="store-reset-caution">本次预计清理 {totalRows.toLocaleString('zh-CN')} 条记录（含数组重排变更后可能超过单次云端写入上限）。请选更早的截止日期分批清理（例如使用「自定义截止日期」按半个月分批：8月15日 → 8月31日 → 9月15日 → 9月30日 → 10月15日 → 10月31日）。</div>}
      {!exceedsBatchLimit && totalRows > 20000 && <div className="store-reset-caution">提示：本次清理量较大（{totalRows.toLocaleString('zh-CN')} 条），提交后请耐心等待左下角显示「云端已同步」再继续下一批；如网络较慢也可用「自定义截止日期」按半个月分批清理。</div>}
      <dl>{[['每日结算汇总',counts.collections],['产品利润记录',counts.profits],['订单成本快照',counts.orders],['售后记录',counts.refunds],['资金流水',counts.funds],['店铺推广费日期',counts.promotionDays],['商品 ID 订单索引',counts.linkOrders],['商品 ID 手填推广费',counts.linkPromotions]].map(([label,count]) => <div key={String(label)}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
    </section>}
    {store && activeScope !== null && <section className="panel store-reset-actions"><h2>确认清空「{store.name}」{scopeLabel}</h2><form onSubmit={event => void reset(event)}><label className="field"><span>输入完整店铺名「{store.name}」确认</span><input disabled={busy} autoComplete="off" value={confirmation} onChange={event => setConfirmation(event.target.value)} placeholder="请输入店铺全名" /></label><button className="button store-reset-danger-button" disabled={!canReset} type="submit">{busy ? '正在自动暂存…' : `清空「${store.name}」${scopeLabel}经营数据`}</button></form>{!inspected.summary?.hasData && <p>所选范围当前没有经营记录。{ready ? <Link to={`/profit-preview?store=${encodeURIComponent(store.id)}`}>前往该店重新导入报表</Link> : '同步完成后才能开始重新导入。'}</p>}</section>}
    {store && <section className="panel store-reset-actions"><h2>清错了？撤销本次清空</h2><p>系统在清空前自动暂存原记录，无需下载。只在本机此浏览器保留每个账号、每家店最近一次记录；刷新页面后仍可读取，不跨设备同步，清理浏览器数据后不可用。</p>{selectedRecovery ? <><p>上次暂存：{new Date(selectedRecovery.backup.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} · {selectedRecovery.backup.store.name} · {describeResetScope(backupScope(selectedRecovery.backup))}</p><button className="button secondary" disabled={!ready || recoveryHasData} onClick={undo}><RotateCcw size={16} />撤销本次清空</button>{recoveryHasData && <p>本次暂存的日期已有经营数据，不能覆盖撤销；不会用旧记录覆盖重传后的新数据。</p>}</> : <p>{loading ? '正在读取自动暂存…' : '当前店铺暂无自动暂存记录。'}</p>}</section>}
  </div>
}

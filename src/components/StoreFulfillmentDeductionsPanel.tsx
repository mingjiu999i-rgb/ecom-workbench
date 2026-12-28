import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useWorkbench } from '../store/workbench'
import {
  filterStoreFulfillmentDeductions,
  mergeStoreFulfillmentDeductions,
  parseOrderlessFulfillmentDeductionsFromFiles,
  summarizeFulfillmentByCategory,
  summarizeFulfillmentByDay,
  summarizeFulfillmentTotals,
  type FulfillmentDaySummary,
  type StoreFulfillmentDeduction,
} from '../utils/storeFulfillmentDeductions'

const money = (value: number) => `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

type BatchListener = (event: { type: 'files'; storeId: string; files: File[] } | { type: 'clear' }) => void
const listeners = new Set<BatchListener>()

export function notifyFulfillmentDeductionFiles(storeId: string, files: File[]) {
  if (!storeId || !files.length) return
  for (const listener of listeners) listener({ type: 'files', storeId, files })
}

export function clearFulfillmentDeductionBatch() {
  for (const listener of listeners) listener({ type: 'clear' })
}

export function StoreFulfillmentDeductionsBatch({ storeId, importReady }: { storeId: string; importReady: boolean }) {
  const { update } = useWorkbench()
  const [batchRows, setBatchRows] = useState<StoreFulfillmentDeduction[]>([])
  const [batchStoreId, setBatchStoreId] = useState('')
  const [savedNotice, setSavedNotice] = useState(false)

  useEffect(() => {
    let activeToken = 0
    const handler: BatchListener = event => {
      activeToken += 1
      const token = activeToken
      if (event.type === 'clear') {
        setBatchRows([])
        setBatchStoreId('')
        setSavedNotice(false)
        return
      }
      setBatchRows([])
      setBatchStoreId(event.storeId)
      setSavedNotice(false)
      void parseOrderlessFulfillmentDeductionsFromFiles(event.storeId, event.files).then(rows => {
        if (token !== activeToken) return
        setBatchRows(rows)
        if (rows.length > 0) {
          update(current => mergeStoreFulfillmentDeductions(current, rows))
          setSavedNotice(true)
        }
      })
    }
    listeners.add(handler)
    return () => {
      activeToken += 1
      listeners.delete(handler)
    }
  }, [update])

  useEffect(() => {
    if (batchStoreId && batchStoreId !== storeId) {
      setBatchRows([])
      setBatchStoreId('')
      setSavedNotice(false)
    }
  }, [batchStoreId, storeId])

  const breakdown = useMemo(() => summarizeFulfillmentByCategory(batchRows), [batchRows])
  const totals = useMemo(() => summarizeFulfillmentTotals(batchRows), [batchRows])

  if (!importReady || !batchRows.length || batchStoreId !== storeId) return null

  return (
    <section className="panel table-panel pdd-deduction-panel">
      <div className="table-caption">
        <div>
          <strong>无单号店铺履约扣款（本次导入 · 独立归集）</strong>
          <span>
            抓取资金报表中无商户订单号的延迟发货、虚假发货、缺货等店铺履约扣款，独立列示且不计入原订单/单品盈亏
            {savedNotice ? '，已自动去重同步至云端。' : '。'}
          </span>
        </div>
        <div className="cost-count">
          扣款 <b>{money(totals.deduction)}</b>
          {totals.reimbursement > 0 ? <> · 补回 <b>{money(totals.reimbursement)}</b></> : null}
          {' · '}净扣款 <b>{money(totals.netDeduction)}</b>（{totals.count} 笔）
        </div>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {['业务代码', '扣款分类', '账务类型', '扣款笔数', '扣款金额', '补回笔数', '补回金额', '净扣款'].map(header => (
                <th key={header}>{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="profit-total-row">
              <td colSpan={3}><strong>无单号履约扣款合计</strong></td>
              <td>{breakdown.reduce((sum, row) => sum + row.deductionCount, 0)}</td>
              <td>{money(totals.deduction)}</td>
              <td>{breakdown.reduce((sum, row) => sum + row.reimbursementCount, 0)}</td>
              <td>{money(totals.reimbursement)}</td>
              <td className={totals.netDeduction > 0 ? 'negative' : 'positive'}>{money(totals.netDeduction)}</td>
            </tr>
            {breakdown.map(row => (
              <tr key={row.key}>
                <td><strong className="cell-main">{row.businessCode || '未识别'}</strong></td>
                <td>{row.businessName}</td>
                <td>{row.accountType || '—'}</td>
                <td>{row.deductionCount}</td>
                <td>{money(row.deduction)}</td>
                <td>{row.reimbursementCount}</td>
                <td>{money(row.reimbursement)}</td>
                <td className={row.netDeduction > 0 ? 'negative' : 'positive'}>{money(row.netDeduction)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export function StoreFulfillmentDeductionsSaved({
  storeId,
  startDate,
  endDate,
}: {
  storeId: string
  startDate: string
  endDate: string
}) {
  const { data } = useWorkbench()
  const rows = useMemo(
    () => (storeId ? filterStoreFulfillmentDeductions(data, { storeId, startDate, endDate }) : []),
    [data, storeId, startDate, endDate],
  )
  const dayRows = useMemo(() => summarizeFulfillmentByDay(rows), [rows])
  const totals = useMemo(() => summarizeFulfillmentTotals(rows), [rows])
  const monthGroups = useMemo(() => {
    const groups = new Map<string, FulfillmentDaySummary[]>()
    for (const day of dayRows) {
      const month = day.date.slice(0, 7)
      const list = groups.get(month) || []
      list.push(day)
      groups.set(month, list)
    }
    return [...groups.entries()].map(([month, days]) => ({
      month,
      days,
      totals: summarizeFulfillmentTotals(days.flatMap(item => item.items)),
    }))
  }, [dayRows])
  const monthSignature = monthGroups.map(group => group.month).join('|')
  const [expandedMonths, setExpandedMonths] = useState<Set<string>>(new Set())

  useEffect(() => {
    setExpandedMonths(monthGroups[0] ? new Set([monthGroups[0].month]) : new Set())
  }, [storeId, monthSignature])

  if (!storeId || !rows.length) return null

  const dateRangeLabel = dayRows.length > 1
    ? `${dayRows[dayRows.length - 1].date} 至 ${dayRows[0].date}`
    : dayRows[0].date

  return (
    <section className="panel table-panel saved-profit-panel">
      <div className="table-caption">
        <div>
          <strong>云端店铺履约扣款（无单号：延迟发货 / 虚假发货 / 缺货）</strong>
          <span>按发生日期独立归集，不混入原订单回款与单品毛利；当前日期筛选会同步应用到原版结算表和甲方简版导出。</span>
        </div>
        <div className="cost-count">
          筛选累计 <b>{money(totals.netDeduction)}</b> · <b>{totals.count}</b> 笔（{dayRows.length} 天）
        </div>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {['发生日期', '扣款笔数', '延迟发货 (0040004)', '虚假发货 (0040005)', '缺货 (0040006)', '其他无单号扣款', '补回金额', '当日净扣款'].map(header => (
                <th key={header}>{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="profit-total-row">
              <td><strong>筛选汇总：{dateRangeLabel}</strong></td>
              <td>{totals.count}</td>
              <td className={totals.delayed > 0 ? 'negative' : ''}>{money(totals.delayed)}</td>
              <td className={totals.fake > 0 ? 'negative' : ''}>{money(totals.fake)}</td>
              <td className={totals.outOfStock > 0 ? 'negative' : ''}>{money(totals.outOfStock)}</td>
              <td className={totals.other > 0 ? 'negative' : ''}>{money(totals.other)}</td>
              <td className={totals.reimbursement > 0 ? 'positive' : ''}>{money(totals.reimbursement)}</td>
              <td className={totals.netDeduction > 0 ? 'negative' : 'positive'}><strong>{money(totals.netDeduction)}</strong></td>
            </tr>
          </tbody>
          {monthGroups.map(group => {
            const expanded = expandedMonths.has(group.month)
            return (
              <tbody key={group.month} className="month-group">
                <tr className="month-group-row">
                  <td colSpan={8}>
                    <button
                      type="button"
                      className="month-toggle"
                      aria-expanded={expanded}
                      onClick={() =>
                        setExpandedMonths(current => {
                          const next = new Set(current)
                          if (next.has(group.month)) next.delete(group.month)
                          else next.add(group.month)
                          return next
                        })
                      }
                    >
                      {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      <strong>{group.month.replace('-', '年')}月</strong>
                      <span>{group.days.length} 天 · {group.totals.count} 笔</span>
                      <span className="month-total">净扣款 {money(group.totals.netDeduction)}</span>
                    </button>
                  </td>
                </tr>
                {expanded && group.days.map(day => (
                  <tr key={day.date}>
                    <td className="cell-main">{day.date}</td>
                    <td>{day.count}</td>
                    <td className={day.delayed > 0 ? 'negative' : ''}>{money(day.delayed)}</td>
                    <td className={day.fake > 0 ? 'negative' : ''}>{money(day.fake)}</td>
                    <td className={day.outOfStock > 0 ? 'negative' : ''}>{money(day.outOfStock)}</td>
                    <td className={day.other > 0 ? 'negative' : ''}>{money(day.other)}</td>
                    <td className={day.reimbursement > 0 ? 'positive' : ''}>{money(day.reimbursement)}</td>
                    <td className={day.netDeduction > 0 ? 'negative' : 'positive'}>{money(day.netDeduction)}</td>
                  </tr>
                ))}
              </tbody>
            )
          })}
        </table>
      </div>
    </section>
  )
}
